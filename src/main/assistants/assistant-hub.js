const { EventEmitter } = require('node:events');
const crypto = require('node:crypto');
const path = require('node:path');
const { describeRequest, covers } = require('./requests');

const NAMES = { claude: 'Claude Code', codex: 'Codex' };
const MAX_TEXT = 4000;
const MAX_REPLY = 12000;
const MAX_TURNS = 6;
const MAX_SESSIONS = 12;
const KEEP_ENDED_MS = 30 * 60 * 1000;
const KEEP_IDLE_MS = 12 * 60 * 60 * 1000;
const REPLY_GRACE_MS = 10000;
const REPLY_MAX_MS = 120000;
const READS_GRANT_MS = 15 * 60 * 1000;
const NEEDS_YOU = new Set(['idle_prompt', 'permission_prompt', 'elicitation_dialog']);
const MOVED_ON = new Set(['UserPromptSubmit', 'Stop', 'SessionEnd']);

const clip = (text, limit = MAX_TEXT) => (typeof text === 'string' ? text.slice(0, limit) : '');
const requestKey = (tool, input) => `${String(tool ?? '')}\n${JSON.stringify(input ?? null)}`;
const denial = (note) => (note ? `The user denied this request from Islet and wrote: ${note}` : 'The user denied this request from Islet.');
const EDITOR_CONTEXT = /<(ide_[a-z_]+|system-reminder)>[\s\S]*?<\/\1>/g;
const withoutEditorContext = (text) => (typeof text === 'string' ? text.replace(EDITOR_CONTEXT, '').trim() : '');

function readQuestions(input) {
  if (!input || !Array.isArray(input.questions)) return [];
  return input.questions
    .slice(0, 6)
    .filter((item) => item && typeof item.question === 'string' && item.question.trim())
    .map((item) => ({
      question: item.question,
      header: clip(item.header, 40),
      multiSelect: item.multiSelect === true,
      options: (Array.isArray(item.options) ? item.options : [])
        .slice(0, 8)
        .filter((option) => option && typeof option.label === 'string')
        .map((option) => ({ label: clip(option.label, 200), description: clip(option.description, 400) })),
    }));
}

class AssistantHub extends EventEmitter {
  constructor({ now = Date.now, repliesEnabled = () => false, replyWait = () => 'short', userIsAway = () => true } = {}) {
    super();
    this.now = now;
    this.repliesEnabled = repliesEnabled;
    this.replyWait = replyWait;
    this.userIsAway = userIsAway;
    this.sessions = new Map();
    this.approvals = [];
    this.holds = new Map();
    this.questions = [];
    this.rules = [];
    this.readsUntil = 0;
    this.readsTimer = null;
  }

  session(source, payload) {
    const id = String(payload.session_id ?? 'unknown');
    let session = this.sessions.get(id);
    if (!session) {
      const cwd = typeof payload.cwd === 'string' ? payload.cwd : '';
      session = { id, source, assistant: NAMES[source], project: path.basename(cwd) || cwd || 'Session', cwd, status: 'ready', turns: [], updatedAt: 0 };
      this.sessions.set(id, session);
    }
    session.updatedAt = this.now();
    return session;
  }

  prune() {
    const now = this.now();
    for (const [id, session] of this.sessions) {
      const limit = session.status === 'ended' ? KEEP_ENDED_MS : KEEP_IDLE_MS;
      if (now - session.updatedAt > limit && !this.waitingOn(id) && !this.holds.has(id)) this.sessions.delete(id);
    }
    while (this.sessions.size > MAX_SESSIONS) {
      const [oldest] = [...this.sessions.values()].sort((a, b) => a.updatedAt - b.updatedAt);
      this.sessions.delete(oldest.id);
    }
  }

  waitingOn(sessionId) {
    return this.approvals.some((item) => item.sessionId === sessionId);
  }

  onEvent({ source, payload }) {
    const event = payload.hook_event_name;
    if (event === 'PostToolUse') {
      const sessionId = String(payload.session_id ?? 'unknown');
      this.settle((item) => item.sessionId === sessionId && item.key === requestKey(payload.tool_name, payload.tool_input));
      return;
    }
    const session = this.session(source, payload);
    if (MOVED_ON.has(event)) {
      this.settle((item) => item.sessionId === session.id);
      this.handBackQuestions((item) => item.sessionId === session.id);
    }
    if (event === 'SessionStart' && session.status === 'ended') session.status = 'ready';
    if (event === 'UserPromptSubmit') {
      this.release(session.id);
      this.addTurn(session, payload.prompt);
    }
    if (event === 'Stop') {
      const reply = clip(payload.last_assistant_message, MAX_REPLY);
      const last = session.turns.at(-1);
      if (last) last.reply = reply;
      else session.turns = [{ prompt: '', reply }];
      session.status = 'done';
      this.emit('finished', { sessionId: session.id, source, assistant: session.assistant, project: session.project, reply: reply.slice(0, 600), canReply: this.holds.has(session.id) });
    }
    if (event === 'Notification' && NEEDS_YOU.has(payload.notification_type) && !this.waitingOn(session.id)) session.status = 'waiting';
    if (event === 'SessionEnd') {
      this.release(session.id);
      this.rules = this.rules.filter((rule) => rule.sessionId !== session.id);
      session.status = 'ended';
    }
    this.prune();
    this.emit('sessions', this.sessionList());
  }

  addTurn(session, prompt) {
    session.turns = [...session.turns, { prompt: clip(withoutEditorContext(prompt)), reply: '' }].slice(-MAX_TURNS);
    session.status = 'working';
  }

  onStop({ source, payload, respond, onClose }) {
    const id = String(payload.session_id ?? 'unknown');
    this.release(id);
    if (this.repliesEnabled() && this.userIsAway()) {
      const minutes = Number(this.replyWait());
      const limit = minutes > 0 ? minutes * 60000 : REPLY_MAX_MS;
      this.holds.set(id, { respond, source, started: this.now(), until: 0, timer: null, limit, long: minutes > 0 });
      this.extend(id, minutes > 0 ? limit : REPLY_GRACE_MS);
      onClose(() => this.endHold(id));
    } else {
      respond({});
    }
    this.onEvent({ source, payload });
  }

  leave(sessionId) {
    return this.holds.get(sessionId)?.long ? false : this.release(sessionId);
  }

  releaseAll() {
    for (const id of [...this.holds.keys()]) this.release(id);
    this.handBackQuestions(() => true);
  }

  onQuestion({ source, payload, respond, onClose }) {
    const questions = readQuestions(payload.tool_input);
    if (!questions.length || !this.userIsAway()) {
      respond({});
      return;
    }
    const session = this.session(source, payload);
    session.status = 'waiting';
    const ask = { id: crypto.randomUUID(), sessionId: session.id, source, assistant: NAMES[source], project: session.project, questions, respond };
    this.questions.push(ask);
    onClose(() => this.dropQuestion(ask.id));
    this.changedQuestions();
  }

  answerQuestions(id, answers) {
    const ask = this.questions.find((item) => item.id === id);
    if (!ask || !answers || typeof answers !== 'object') return false;
    const chosen = {};
    for (const { question } of ask.questions) {
      const value = answers[question];
      if (typeof value === 'string' && value.trim()) chosen[question] = clip(value.trim(), 1000);
    }
    if (Object.keys(chosen).length !== ask.questions.length) return false;
    ask.respond({ answers: chosen });
    this.dropQuestion(id);
    return true;
  }

  handBackQuestions(matches) {
    for (const ask of this.questions.filter(matches)) {
      ask.respond({});
      this.dropQuestion(ask.id);
    }
  }

  dropQuestion(id) {
    const ask = this.questions.find((item) => item.id === id);
    if (!ask) return;
    this.questions = this.questions.filter((item) => item.id !== id);
    const session = this.sessions.get(ask.sessionId);
    if (session?.status === 'waiting') session.status = 'working';
    this.changedQuestions();
  }

  changedQuestions() {
    this.emit('questions', this.questionList());
    this.emit('sessions', this.sessionList());
  }

  questionList() {
    return this.questions.map(({ respond, ...visible }) => visible);
  }

  extend(sessionId, ms) {
    const hold = this.holds.get(sessionId);
    if (!hold) return false;
    const now = this.now();
    hold.until = Math.min(hold.started + hold.limit, Math.max(hold.until, now + ms));
    clearTimeout(hold.timer);
    hold.timer = setTimeout(() => this.release(sessionId), hold.until - now);
    return true;
  }

  hold(sessionId, mode) {
    if (!this.extend(sessionId, mode === 'chat' ? REPLY_MAX_MS : REPLY_GRACE_MS)) return false;
    this.emit('sessions', this.sessionList());
    return true;
  }

  reply(sessionId, text) {
    const hold = this.holds.get(sessionId);
    const message = clip(text).trim();
    if (!hold || !message) return false;
    const reason = `The user sent this message from Islet, their desktop companion app, instead of typing it in the terminal. Treat it as their next message:\n\n${message}`;
    hold.respond(hold.source === 'claude' ? { decision: 'block', reason, systemMessage: `You (via Islet): ${message}` } : { decision: 'block', reason });
    this.endHold(sessionId, false);
    const session = this.sessions.get(sessionId);
    if (session) {
      session.updatedAt = this.now();
      this.addTurn(session, message);
    }
    this.emit('sessions', this.sessionList());
    return true;
  }

  release(sessionId) {
    const hold = this.holds.get(sessionId);
    if (!hold) return false;
    hold.respond({});
    this.endHold(sessionId);
    return true;
  }

  endHold(sessionId, announce = true) {
    const hold = this.holds.get(sessionId);
    if (!hold) return;
    clearTimeout(hold.timer);
    this.holds.delete(sessionId);
    if (announce) this.emit('sessions', this.sessionList());
  }

  readsAllowed() {
    return this.now() < this.readsUntil;
  }

  allowedAlready(approval) {
    if (approval.readOnly && this.readsAllowed()) return true;
    return this.rules.some((rule) => rule.sessionId === approval.sessionId && (rule.choice ? covers(rule.choice, approval) : rule.key === approval.key));
  }

  onApproval({ source, payload, respond, onClose }) {
    const session = this.session(source, payload);
    const request = describeRequest({ source, payload, project: session.project });
    if (request.tooLong) {
      respond({});
      return;
    }
    const key = requestKey(request.tool, payload.tool_input);
    if (this.allowedAlready({ ...request, sessionId: session.id, key })) {
      respond({ behavior: 'allow' });
      return;
    }
    const approval = this.approvals.find((item) => item.sessionId === session.id && item.key === key) ?? {
      id: crypto.randomUUID(),
      sessionId: session.id,
      key,
      source,
      assistant: NAMES[source],
      project: session.project,
      tool: request.tool,
      input: request.input,
      action: request.action,
      summary: request.summary,
      reason: request.reason,
      preview: request.preview,
      readOnly: request.readOnly,
      options: request.options.map((option, index) => ({ id: String(index), label: option.label })),
      choices: request.options,
      responders: new Set(),
    };
    approval.responders.add(respond);
    onClose(() => {
      approval.responders.delete(respond);
      if (approval.responders.size === 0) this.drop(approval.id);
    });
    if (approval.responders.size > 1) return;
    session.status = 'approval';
    this.approvals.push(approval);
    this.changed();
  }

  answer(approval, reply) {
    for (const respond of approval.responders) respond(reply);
    approval.responders.clear();
    this.drop(approval.id);
  }

  settle(matches, reply = {}) {
    for (const approval of this.approvals.filter(matches)) this.answer(approval, reply);
  }

  decide(id, behavior, message, option) {
    const approval = this.approvals.find((item) => item.id === id);
    if (!approval || (behavior !== 'allow' && behavior !== 'deny')) return false;
    if (behavior === 'deny') {
      this.answer(approval, { behavior, message: denial(clip(message).trim()) });
      return true;
    }
    if (option === 'reads' && approval.readOnly) {
      this.allowReads();
      this.answer(approval, { behavior });
      this.settle((item) => item.readOnly, { behavior: 'allow' });
      return true;
    }
    const choice = typeof option === 'string' && /^\d$/.test(option) ? approval.choices[Number(option)] : null;
    if (choice?.exact) this.rules.push({ sessionId: approval.sessionId, key: approval.key });
    if (choice?.update) this.rules.push({ sessionId: approval.sessionId, choice });
    this.answer(approval, choice?.update ? { behavior, updatedPermissions: [choice.update] } : { behavior });
    if (choice) this.settle((item) => item.sessionId === approval.sessionId && (choice.exact ? item.key === approval.key : covers(choice, item)), { behavior: 'allow' });
    return true;
  }

  decideAll(behavior) {
    if (behavior !== 'allow' && behavior !== 'deny') return false;
    this.settle(() => true, behavior === 'deny' ? { behavior, message: denial('') } : { behavior });
    return true;
  }

  allowReads() {
    clearTimeout(this.readsTimer);
    this.readsUntil = this.now() + READS_GRANT_MS;
    this.readsTimer = setTimeout(() => this.stopReads(), READS_GRANT_MS);
    this.emit('grants', this.grants());
  }

  stopReads() {
    clearTimeout(this.readsTimer);
    this.readsUntil = 0;
    this.emit('grants', this.grants());
  }

  grants() {
    return { readsUntil: this.readsAllowed() ? this.readsUntil : 0 };
  }

  drop(id) {
    const approval = this.approvals.find((item) => item.id === id);
    if (!approval) return;
    this.approvals = this.approvals.filter((item) => item.id !== id);
    const session = this.sessions.get(approval.sessionId);
    if (session?.status === 'approval' && !this.waitingOn(session.id)) session.status = 'working';
    this.changed();
  }

  changed() {
    this.emit('approvals', this.approvalList());
    this.emit('sessions', this.sessionList());
  }

  approvalList() {
    return this.approvals.map(({ responders, key, choices, input, ...visible }) => visible);
  }

  sessionList() {
    return [...this.sessions.values()]
      .sort((a, b) => (a.status === 'ended') - (b.status === 'ended') || b.updatedAt - a.updatedAt)
      .map((session) => {
        const held = this.holds.has(session.id);
        return { ...session, status: held && session.status === 'done' ? 'held' : session.status, turns: session.turns.map((turn) => ({ ...turn })), replyUntil: this.holds.get(session.id)?.until ?? 0 };
      });
  }

  stop() {
    clearTimeout(this.readsTimer);
    for (const id of [...this.holds.keys()]) this.release(id);
  }
}

module.exports = { AssistantHub };

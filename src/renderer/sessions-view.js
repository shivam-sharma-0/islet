import { ago } from './time.js';

const REFRESH_MS = 30000;
const STICK_TO_BOTTOM_PX = 40;
const FOCUS_DELAY_MS = 120;

export const STATUS_LABELS = {
  working: 'Working',
  approval: 'Needs approval',
  waiting: 'Waiting for you',
  held: 'Waiting for your reply',
  done: 'Finished',
  ready: 'Ready',
  ended: 'Closed',
};

const SPEAKERS = { claude: 'Claude', codex: 'Codex' };
const SVG = 'http://www.w3.org/2000/svg';

export function markHref(source) {
  return source === 'codex' ? '#i-codex' : '#i-claude';
}

function mark(source) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('class', `mark ${source}`);
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(SVG, 'use');
  use.setAttribute('href', markHref(source));
  svg.append(use);
  return svg;
}

export function firstLine(text) {
  return String(text ?? '')
    .split('\n')
    .map((line) => line.replace(/^[#>*\-\s]+/, '').replace(/[*`_]/g, '').trim())
    .find(Boolean) ?? '';
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function appendInline(parent, text) {
  for (const piece of text.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/)) {
    if (!piece) continue;
    if (piece.startsWith('**') && piece.endsWith('**') && piece.length > 4) parent.append(element('strong', '', piece.slice(2, -2)));
    else if (piece.startsWith('`') && piece.endsWith('`') && piece.length > 2) parent.append(element('code', '', piece.slice(1, -1)));
    else parent.append(document.createTextNode(piece));
  }
}

function formatted(text) {
  const body = element('div', 'text');
  const parts = text.split(/^```[^\n]*$/m);
  parts.forEach((part, index) => {
    const clean = part.replace(/^\n+|\n+$/g, '');
    if (!clean) return;
    if (index % 2) {
      body.append(element('pre', '', clean));
      return;
    }
    const prose = element('div', 'prose');
    appendInline(prose, clean.replace(/^#{1,6}\s+(.+)$/gm, '**$1**').replace(/^(\s*)[-*]\s+/gm, '$1• '));
    body.append(prose);
  });
  return body;
}

function message(kind, who, content) {
  const node = element('div', `msg ${kind}`);
  node.append(element('span', 'who', who));
  node.append(content);
  return node;
}

function clock(ms) {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function status(node, value) {
  node.className = 'status';
  node.dataset.status = value;
  node.textContent = STATUS_LABELS[value] ?? value;
}

export function createSessionsView({ api, onResize, isVisible, repliesOn = () => false }) {
  const listCard = document.getElementById('session-list');
  const list = document.getElementById('sessions');
  const summary = document.getElementById('sessions-summary');
  const empty = document.getElementById('sessions-empty');
  const emptyText = document.getElementById('sessions-empty-text');
  const connect = document.getElementById('sessions-connect');
  const chat = document.getElementById('chat');
  const chatProject = document.getElementById('chat-project');
  const chatMeta = document.getElementById('chat-meta');
  const chatStatus = document.getElementById('chat-status');
  const chatMark = document.getElementById('chat-mark');
  const log = document.getElementById('chat-log');
  const reply = document.getElementById('chat-reply');
  const replyForm = document.getElementById('chat-reply-form');
  const replyInput = document.getElementById('chat-reply-input');
  const replyWait = document.getElementById('chat-wait');
  const closedNote = document.getElementById('chat-closed');
  let sessions = [];
  let selected = null;
  let connected = false;
  let engaged = null;
  let countdown = null;

  const current = () => sessions.find((session) => session.id === selected);
  const timeLeft = (session) => (session?.replyUntil ?? 0) - Date.now();
  const speakerOf = (session) => SPEAKERS[session.source] ?? session.assistant;

  function stopCountdown() {
    clearInterval(countdown);
    countdown = null;
  }

  function tick() {
    const session = current();
    const left = timeLeft(session);
    if (!session || left <= 0 || !isVisible()) {
      stopCountdown();
      if (session && left <= 0) render();
      return;
    }
    replyWait.textContent = `${speakerOf(session)} shows as running until you reply · ${clock(left)}`;
  }

  function renderReply(session) {
    const open = timeLeft(session) > 0;
    reply.hidden = !open;
    const finished = session.status === 'done' || session.status === 'held' || session.status === 'waiting';
    closedNote.hidden = open || !finished;
    closedNote.textContent = repliesOn()
      ? `${speakerOf(session)} isn't waiting for a reply any more. Answer in VS Code or the terminal, or set a longer wait in Settings.`
      : 'Turn on "Reply from the island" in Settings to answer from here.';
    chat.classList.toggle('replying', open);
    if (!open) {
      stopCountdown();
      if (engaged === session.id) engaged = null;
      return;
    }
    replyInput.placeholder = `Reply to ${speakerOf(session)}…`;
    if (engaged !== session.id && isVisible()) {
      engaged = session.id;
      api.holdReply(session.id, 'chat');
      setTimeout(() => replyInput.focus(), FOCUS_DELAY_MS);
    }
    tick();
    if (!countdown) countdown = setInterval(tick, 1000);
  }

  function leave({ dismiss = false } = {}) {
    if (engaged && timeLeft(sessions.find((session) => session.id === engaged)) > 0) {
      if (dismiss) api.releaseReply(engaged);
      else api.leaveReply(engaged);
    }
    engaged = null;
    stopCountdown();
  }

  function preview(session) {
    const last = session.turns.at(-1);
    if (!last) return 'No messages yet';
    const busy = session.status === 'working' || session.status === 'approval';
    if (last.reply && !busy) return firstLine(last.reply);
    return last.prompt ? `You: ${firstLine(last.prompt)}` : firstLine(last.reply);
  }

  function renderList() {
    const active = sessions.filter((session) => session.status !== 'ended').length;
    const closed = sessions.length - active;
    summary.textContent = sessions.length ? [`${active} active`, closed && `${closed} closed`].filter(Boolean).join(' · ') : 'Claude Code · Codex';
    list.replaceChildren(
      ...sessions.map((session) => {
        const row = element('button', 'session');
        row.type = 'button';
        row.dataset.id = session.id;
        const top = element('span', 'session-top');
        top.append(mark(session.source), element('strong', 'session-project', session.project), element('span', 'session-when', ago(session.updatedAt)));
        const chip = element('span');
        status(chip, session.status);
        top.append(chip);
        row.append(top, element('span', 'session-preview', preview(session)));
        row.addEventListener('click', () => open(session.id));
        const item = element('li');
        item.append(row);
        return item;
      }),
    );
    empty.hidden = sessions.length > 0;
    emptyText.textContent = connected
      ? 'No sessions yet. Start Claude Code or Codex in VS Code or a terminal and it shows up here.'
      : 'Connect Claude Code or Codex in Settings to see sessions and replies here.';
    connect.hidden = connected;
  }

  function renderChat() {
    const session = current();
    const speaker = speakerOf(session);
    chatProject.textContent = session.project;
    chatMark.setAttribute('class', `mark ${session.source}`);
    chatMark.firstElementChild.setAttribute('href', markHref(session.source));
    chatMeta.textContent = `${session.assistant} · ${ago(session.updatedAt)}`;
    status(chatStatus, session.status);
    const nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < STICK_TO_BOTTOM_PX;
    const nodes = [];
    session.turns.forEach((turn, index) => {
      if (turn.prompt) nodes.push(message('you', 'You', formatted(turn.prompt)));
      if (turn.reply) nodes.push(message('assistant', speaker, formatted(turn.reply)));
      else if (index === session.turns.length - 1 && (session.status === 'working' || session.status === 'approval')) {
        const waiting = element('div', 'text muted');
        if (session.status === 'approval') waiting.textContent = 'Waiting for your approval…';
        else {
          const dots = element('span', 'listening');
          dots.append(element('i'), element('i'), element('i'));
          waiting.append(dots);
        }
        nodes.push(message('assistant', speaker, waiting));
      }
    });
    if (!nodes.length) nodes.push(element('p', 'chat-empty', 'Nothing said yet in this session.'));
    log.replaceChildren(...nodes);
    if (nearBottom || log.dataset.session !== session.id) log.scrollTop = log.scrollHeight;
    log.dataset.session = session.id;
    renderReply(session);
  }

  function render() {
    if (selected && !sessions.some((session) => session.id === selected)) selected = null;
    listCard.hidden = Boolean(selected);
    chat.hidden = !selected;
    if (selected) renderChat();
    else renderList();
    onResize();
  }

  function open(id) {
    selected = sessions.some((session) => session.id === id) ? id : null;
    delete log.dataset.session;
    render();
  }

  document.getElementById('chat-back').addEventListener('click', () => {
    leave();
    selected = null;
    render();
  });

  document.getElementById('chat-release').addEventListener('click', () => {
    leave({ dismiss: true });
    reply.hidden = true;
    chat.classList.remove('replying');
    onResize();
  });

  replyForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const text = replyInput.value.trim();
    const session = current();
    if (!text || !session) return;
    if (await api.sendReply(session.id, text)) {
      replyInput.value = '';
      engaged = null;
    } else {
      replyWait.textContent = `${speakerOf(session)} stopped waiting. Type it in the terminal instead.`;
    }
  });

  setInterval(() => isVisible() && render(), REFRESH_MS);

  return {
    update(next) {
      sessions = Array.isArray(next) ? next : [];
      render();
    },
    setConnected(value) {
      connected = Boolean(value);
      if (!selected) render();
    },
    open,
    leave,
    refresh: render,
    showList() {
      selected = null;
      render();
    },
    get sessions() {
      return sessions;
    },
  };
}

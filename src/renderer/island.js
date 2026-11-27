import { createApprovalView } from './approval-view.js';
import { createAssistantSettings } from './assistant-settings.js';
import { createFace } from './face.js';
import { createHomeView } from './home-view.js';
import { createNotesView } from './notes-view.js';
import { createQuestionView } from './question-view.js';
import { createSessionsView, firstLine, markHref } from './sessions-view.js';
import { createSettingsView } from './settings-view.js';

const TUCK_AFTER_START_MS = 3500;
const TUCK_AFTER_LEAVE_MS = 1500;
const DONE_MS = 1400;
const NOTICE_MS = 5000;
const TUCKED_SIZE = [64, 6];
const HOVER_ZONE = { halfWidth: 110, height: 22 };

const api = window.island;
const islandElement = document.getElementById('island');
const layers = {
  compact: document.getElementById('layer-compact'),
  panel: document.getElementById('layer-panel'),
  live: document.getElementById('layer-live'),
  approval: document.getElementById('layer-approval'),
  question: document.getElementById('layer-question'),
  notice: document.getElementById('layer-notice'),
  done: document.getElementById('layer-done'),
};
const pages = [...document.querySelectorAll('.page')];
const tabs = [...document.querySelectorAll('.tab[data-page]')];
const phrase = document.getElementById('translation-text');
const original = document.getElementById('original');
const hint = document.getElementById('hint');
const replaceButton = document.getElementById('replace');
const doneLabel = document.getElementById('done-label');
const targetShort = document.getElementById('target-short');
const targetName = document.getElementById('target-name');
const agentPills = [...document.querySelectorAll('.pill.agent[data-source]')];
const readsPill = document.getElementById('reads-pill');
const readsGrant = document.getElementById('reads-grant');
const readsGrantText = document.getElementById('reads-grant-text');
let readsUntil = 0;
let readsTicker = null;
const noticeMark = document.getElementById('notice-mark');
const noticeTitle = document.getElementById('notice-title');
const noticePreview = document.getElementById('notice-preview');

const state = {
  layer: 'compact',
  page: 'home',
  pointerInside: false,
  interactive: false,
  focusable: false,
  settings: {},
  catalogue: { sources: [], targets: [] },
  translation: null,
  notice: null,
};
let tuckTimer;
let doneTimer;
let noticeTimer;
let queuedNotice = null;

const face = createFace(islandElement);
const home = createHomeView({ api });
const settingsView = createSettingsView({ root: document.getElementById('settings'), api, onResize: resize });
const sessionsView = createSessionsView({
  api,
  repliesOn: () => state.settings.replyFromIsland === true,
  onResize: () => state.layer === 'panel' && resize(),
  isVisible: () => state.layer === 'panel' && state.page === 'agents',
});
const notesView = createNotesView({ api, onResize: () => state.layer === 'panel' && resize() });
const assistantSettings = createAssistantSettings({ api, onResize: resize, onStatus: (view) => sessionsView.setConnected(view?.claude?.installed || view?.codex?.installed) });
const approvals = createApprovalView({
  api,
  onOpen(isNew) {
    if (state.layer !== 'approval') show('approval');
    if (isNew) attention();
  },
  onClose() {
    if (state.layer === 'approval') show(questions.active ? 'question' : 'compact');
  },
  onResize: () => state.layer === 'approval' && resize(),
  onFocusChange: (wanted) => state.layer === 'approval' && setFocusable(wanted),
  onDecided: (behavior) => showDone(behavior === 'allow' ? { label: 'Allowed' } : { label: 'Denied', quiet: true }),
});
const questions = createQuestionView({
  api,
  onOpen(isNew) {
    if (state.layer !== 'question' && !approvals.active && state.layer !== 'done') show('question');
    if (isNew) attention();
  },
  onClose() {
    if (state.layer === 'question') show('compact');
  },
  onResize: () => state.layer === 'question' && resize(),
  onFocusChange: (wanted) => state.layer === 'question' && setFocusable(wanted),
  onAnswered: () => showDone({ label: 'Answered' }),
});

function attention() {
  islandElement.classList.remove('attention');
  void islandElement.offsetWidth;
  islandElement.classList.add('attention');
}

function restingMood() {
  return state.settings.translation === false ? 'sleep' : 'idle';
}

function size(layer) {
  if (layer === 'tucked') return TUCKED_SIZE;
  return [layers[layer].offsetWidth, layers[layer].offsetHeight];
}

function resize() {
  const [width, height] = size(state.layer);
  islandElement.style.setProperty('--w', `${width}px`);
  islandElement.style.setProperty('--h', `${height}px`);
}

function scheduleTuck(delay) {
  clearTimeout(tuckTimer);
  if (!state.settings.autoHide) return;
  tuckTimer = setTimeout(() => {
    if (state.settings.autoHide && state.layer === 'compact' && !state.pointerInside) show('tucked');
  }, delay);
}

function show(layer) {
  if (state.layer === 'panel' && layer !== 'panel') sessionsView.leave();
  state.layer = layer;
  islandElement.dataset.layer = layer;
  for (const [key, element] of Object.entries(layers)) element.classList.toggle('active', key === layer);
  resize();
  setFocusable(layer === 'panel' || (layer === 'approval' && approvals.wantsFocus) || (layer === 'question' && questions.wantsFocus));
  api.trackCursor(layer === 'compact' || layer === 'panel' || layer === 'approval' || layer === 'question');
  if (layer === 'tucked') face.setMood('sleep');
  else if (layer === 'compact' || layer === 'panel') face.setMood(restingMood());
  else if (layer === 'approval' || layer === 'question') face.setMood('idle');
  else if (layer === 'notice') face.setMood('happy');
  clearTimeout(tuckTimer);
  if (layer === 'compact' && !state.pointerInside) scheduleTuck(TUCK_AFTER_LEAVE_MS);
}

function setPage(page) {
  state.page = page;
  for (const element of pages) element.classList.toggle('active', element.dataset.page === page);
  for (const tab of tabs) tab.classList.toggle('active', tab.dataset.page === page);
  if (state.layer === 'panel') resize();
  if (page === 'agents' && state.layer === 'panel') sessionsView.refresh();
  if (page === 'notes' && state.layer === 'panel') notesView.focus();
}

function openPanel(page) {
  setPage(page);
  show('panel');
  if (page === 'agents') sessionsView.refresh();
}

function openNotes() {
  openPanel('notes');
  notesView.focus();
}

function setFocusable(focusable) {
  if (focusable === state.focusable) return;
  state.focusable = focusable;
  api.setFocusable(focusable);
}

function setInteractive(interactive) {
  if (interactive === state.interactive) return;
  state.interactive = interactive;
  api.setInteractive(interactive);
}

function inHoverZone(x, y) {
  return y <= HOVER_ZONE.height && Math.abs(x - window.innerWidth / 2) <= HOVER_ZONE.halfWidth;
}

function onPointer(x, y) {
  const inside = islandElement.contains(document.elementFromPoint(x, y));
  setInteractive(inside);
  if (inside !== state.pointerInside) {
    state.pointerInside = inside;
    if (inside) clearTimeout(tuckTimer);
    if (inside && state.layer === 'notice' && state.notice?.canReply) api.holdReply(state.notice.sessionId, 'peek');
    else if (state.layer === 'compact') scheduleTuck(TUCK_AFTER_LEAVE_MS);
  }
  if (state.layer === 'tucked' && (inside || inHoverZone(x, y))) show('compact');
}

function renderTranslation(update) {
  if (update.kind === 'clear') {
    state.translation = null;
    if (state.layer === 'live') show('compact');
    return;
  }
  if (update.kind === 'move' || state.layer === 'panel' || state.layer === 'done' || state.layer === 'approval' || state.layer === 'question') return;

  if (update.target) {
    targetShort.textContent = update.target.short;
    targetName.textContent = update.target.name;
  }

  if (update.kind === 'listening') {
    state.translation = null;
    phrase.className = 'phrase';
    phrase.innerHTML = '<span class="listening"><i></i><i></i><i></i></span>';
  } else if (update.kind === 'translation') {
    state.translation = update.stale ? null : update.translation;
    phrase.className = update.stale ? 'phrase stale' : 'phrase';
    phrase.textContent = update.translation;
  } else if (update.kind === 'stale') {
    state.translation = null;
    phrase.classList.add('stale');
  } else if (update.kind === 'error') {
    state.translation = null;
    phrase.className = 'phrase error';
    phrase.textContent = update.message;
  }

  replaceButton.disabled = !state.translation;
  if (update.original !== undefined && !update.stale) original.textContent = update.original;
  hint.innerHTML = state.settings.replaceOnCtrlEnter ? '<kbd>Ctrl</kbd> + <kbd>Enter</kbd> to send it' : 'Tap Replace to use it';
  if (state.layer !== 'live') show('live');
  face.setMood('reading');
  resize();
}

function showDone({ label = 'Replaced', quiet = false } = {}) {
  clearTimeout(doneTimer);
  doneLabel.textContent = label;
  layers.done.classList.toggle('refused', quiet);
  show('done');
  face.setMood(quiet ? 'idle' : 'happy');
  doneTimer = setTimeout(() => {
    approvals.update(pendingApprovals);
    if (approvals.active) return;
    questions.update(pendingQuestions);
    if (questions.active) {
      show('question');
      return;
    }
    show('compact');
    if (queuedNotice) showNotice(queuedNotice);
  }, DONE_MS);
}

function showNotice(notice) {
  queuedNotice = null;
  if (approvals.active || questions.active) return;
  if (state.layer === 'done') {
    queuedNotice = notice;
    return;
  }
  if (state.layer !== 'compact' && state.layer !== 'tucked' && state.layer !== 'notice') return;
  state.notice = notice;
  noticeTitle.textContent = `${notice.assistant} ${notice.canReply ? 'is waiting for your reply' : 'finished'} · ${notice.project}`;
  noticePreview.textContent = firstLine(notice.reply) || 'Done.';
  layers.notice.classList.toggle('can-reply', Boolean(notice.canReply));
  noticeMark.setAttribute('class', `notice-mark mark ${notice.source}`);
  noticeMark.firstElementChild.setAttribute('href', markHref(notice.source));
  show('notice');
  endNoticeAfter(NOTICE_MS);
}

function endNoticeAfter(delay) {
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => {
    if (state.layer !== 'notice') return;
    if (state.pointerInside) endNoticeAfter(1000);
    else show('compact');
  }, delay);
}

function renderAgentPill(list) {
  for (const pill of agentPills) {
    const active = list.filter((session) => session.source === pill.dataset.source && session.status !== 'ended');
    const name = pill.dataset.source === 'codex' ? 'Codex' : 'Claude Code';
    const needsYou = active.some((session) => session.status === 'approval' || session.status === 'waiting');
    const working = active.some((session) => session.status === 'working');
    pill.hidden = active.length === 0;
    pill.dataset.status = needsYou ? 'attention' : working ? 'working' : 'idle';
    pill.title = needsYou ? `${name} needs you` : working ? `${name} is working` : `${name} sessions`;
  }
  if (state.layer === 'compact') resize();
}

document.addEventListener('mousemove', (event) => onPointer(event.clientX, event.clientY));
document.addEventListener('mouseleave', () => onPointer(-1, -1));

islandElement.addEventListener('click', (event) => {
  if (event.target.closest('button, input, form, select')) return;
  if (state.layer === 'notice' && state.notice) {
    openPanel('agents');
    sessionsView.open(state.notice.sessionId);
  } else if (event.target.closest('.pill.agent, #reads-pill') && state.layer === 'compact') {
    sessionsView.showList();
    openPanel('agents');
  } else if (event.target.closest('#notes-pill') && state.layer === 'compact') {
    openNotes();
  } else if (state.layer === 'compact' || state.layer === 'tucked') {
    openPanel('home');
  }
});

islandElement.addEventListener('contextmenu', (event) => {
  event.preventDefault();
  api.showMenu();
});

for (const tab of tabs) tab.addEventListener('click', () => setPage(tab.dataset.page));
for (const link of document.querySelectorAll('[data-go]')) link.addEventListener('click', () => setPage(link.dataset.go));

replaceButton.addEventListener('click', () => {
  if (!state.translation) return;
  api.replace(state.translation);
  showDone();
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && state.layer === 'panel') show('compact');
});

window.addEventListener('blur', () => {
  if (state.layer === 'panel') show('compact');
});

api.onCommand((command) => {
  if (command === 'open-settings') openPanel('settings');
  if (command === 'open-home') openPanel('home');
  if (command === 'open-notes') {
    if (approvals.active) attention();
    else openNotes();
  }
  if (command === 'blurred' && state.layer === 'panel') show('compact');
  if (command === 'replaced') showDone();
  if (command === 'replace-refused') showDone({ label: 'Not replaced', quiet: true });
});

api.onCursor(({ x, y }) => face.lookAt(x - window.innerWidth / 2, y - 23));
api.onTranslation(renderTranslation);
api.onHistory((items) => home.renderHistory(items));

let pendingApprovals = [];
api.onSessions((list) => {
  sessionsView.update(list);
  if (state.notice?.canReply && !list.some((session) => session.id === state.notice.sessionId && session.replyUntil > Date.now())) {
    state.notice.canReply = false;
    layers.notice.classList.remove('can-reply');
    noticeTitle.textContent = `${state.notice.assistant} finished · ${state.notice.project}`;
  }
  renderAgentPill(list);
});
api.onFinished(showNotice);
api.onGrants(renderGrants);
document.getElementById('reads-stop').addEventListener('click', () => api.stopReads());

function renderGrants(grants) {
  readsUntil = grants?.readsUntil ?? 0;
  clearInterval(readsTicker);
  readsTicker = null;
  paintGrants();
  if (readsUntil > Date.now()) readsTicker = setInterval(paintGrants, 30000);
}

function paintGrants() {
  const left = readsUntil - Date.now();
  const active = left > 0;
  const minutes = Math.max(1, Math.ceil(left / 60000));
  readsPill.hidden = !active;
  readsPill.title = active ? `Reads allowed for ${minutes} more min` : '';
  readsGrant.hidden = !active;
  readsGrantText.textContent = active ? `File reads are allowed without asking for ${minutes} more min` : '';
  if (!active) {
    clearInterval(readsTicker);
    readsTicker = null;
  }
  if (state.layer === 'compact' || state.layer === 'panel') resize();
}
api.onNotes((items) => notesView.update(items));

let pendingQuestions = [];
api.onQuestions((list) => {
  pendingQuestions = list;
  if (state.layer === 'done' && list.length) return;
  questions.update(list);
});

api.onApprovals((list) => {
  pendingApprovals = list;
  if (state.layer === 'done' && list.length) return;
  approvals.update(list);
});

function applySettings(settings) {
  const wasEnabled = state.settings.translation;
  state.settings = settings;
  document.documentElement.dataset.font = settings.font;
  settingsView.render(settings);
  home.renderSettings(settings, state.catalogue);
  islandElement.toggleAttribute('data-paused', !settings.translation);
  if (wasEnabled !== settings.translation && (state.layer === 'compact' || state.layer === 'panel')) face.setMood(restingMood());
  if (!settings.autoHide) {
    clearTimeout(tuckTimer);
    if (state.layer === 'tucked') show('compact');
  } else if (state.layer === 'compact' && !state.pointerInside) {
    scheduleTuck(TUCK_AFTER_LEAVE_MS);
  }
}

api.onSettings(applySettings);

Promise.all([api.getSettings(), api.getHistory(), api.getLanguages(), api.getAppInfo()]).then(([settings, items, catalogue, info]) => {
  document.getElementById('app-name').textContent = info.name;
  document.getElementById('app-version').textContent = `v${info.version}`;
  state.catalogue = catalogue;
  settingsView.setCatalogue(catalogue);
  applySettings(settings);
  home.renderHistory(items);
  setPage('home');
  show('compact');
  scheduleTuck(TUCK_AFTER_START_MS);
  assistantSettings.refresh();
  api.getNotes().then(({ items: notes, shortcut }) => {
    notesView.update(notes);
    notesView.setShortcut(shortcut);
  });
  api.getAssistantState().then(({ approvals: list, sessions, grants, questions: asked }) => {
    renderGrants(grants);
    pendingQuestions = asked ?? [];
    questions.update(pendingQuestions);
    sessionsView.update(sessions);
    renderAgentPill(sessions);
    pendingApprovals = list;
    approvals.update(list);
  });
});

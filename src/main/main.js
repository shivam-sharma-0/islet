const fs = require('node:fs');
const path = require('node:path');
const { app, clipboard, globalShortcut, ipcMain, Menu, net, screen, session, shell } = require('electron');
const { SettingsStore } = require('./settings-store');
const { HistoryStore } = require('./history-store');
const { NotesStore } = require('./notes-store');
const { HelperBridge } = require('./helper-bridge');
const { Translator } = require('./translator');
const { TranslationController } = require('./translation-controller');
const { createIslandWindow } = require('./island-window');
const { createBubble } = require('./bubble-window');
const languages = require('./languages');
const { AssistantHub } = require('./assistants/assistant-hub');
const { HookServer } = require('./assistants/hook-server');
const { HookInstaller } = require('./assistants/hook-installer');

const CURSOR_POLL_MS = 120;
const NOTES_SHORTCUT = 'CommandOrControl+Alt+N';
const WORKSPACE_APPS = new Set(['code', 'code - insiders', 'cursor', 'windsurf', 'windowsterminal', 'openconsole', 'powershell', 'pwsh', 'cmd', 'conhost', 'wezterm-gui', 'alacritty', 'idea64', 'pycharm64', 'webstorm64']);
const NOTES_SHORTCUT_LABEL = 'Ctrl+Alt+N';
const APP_ID = 'app.islet.desktop';
const LEGACY_DATA_FOLDER = 'Island';
const CARRIED_OVER = ['settings.json', 'history.json', 'Local State'];

function carryOverLegacyData() {
  const target = app.getPath('userData');
  const legacy = path.join(app.getPath('appData'), LEGACY_DATA_FOLDER);
  if (legacy === target || !fs.existsSync(path.join(legacy, 'settings.json')) || fs.existsSync(path.join(target, 'settings.json'))) return;
  fs.mkdirSync(target, { recursive: true });
  for (const name of CARRIED_OVER) {
    const from = path.join(legacy, name);
    if (fs.existsSync(from)) fs.copyFileSync(from, path.join(target, name));
  }
}

function createDebug() {
  const stamp = () => new Date().toISOString().slice(11, 23);
  const hideText = (arg) => (typeof arg === 'string' && /^["{]/.test(arg) ? `[${arg.length} chars hidden]` : arg);
  const line = (args) => `${stamp()} ${(app.isPackaged ? args.map(hideText) : args).join(' ')}`;
  if (process.env.ISLAND_DEBUG_LOG) return (...args) => fs.appendFileSync(process.env.ISLAND_DEBUG_LOG, `${line(args)}\n`);
  if (process.env.ISLAND_DEBUG) return (...args) => console.log(line(args));
  return () => {};
}

function lockDown() {
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  app.on('web-contents-created', (_event, contents) => {
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-navigate', (event) => event.preventDefault());
  });
}

const debug = createDebug();
const devOverride = (name) => (app.isPackaged ? undefined : process.env[name] || undefined);

function phrasesFile(store) {
  const target = languages.target(store.get('targetLanguage'));
  const folder = store.get('phrasesFolder') || path.join(app.getPath('documents'), 'Islet');
  return path.join(folder, `${target.name}-Phrases.md`);
}

function helperExecutable(name = 'IsletHelper.exe') {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'helper', name)
    : path.join(__dirname, '..', '..', 'helper', 'bin', name);
}

function startAssistants({ store, sendToIsland, debug: log, userIsAway }) {
  const hub = new AssistantHub({ repliesEnabled: () => store.get('replyFromIsland') === true, replyWait: () => store.get('replyWait'), userIsAway });
  const server = new HookServer({ directory: path.join(app.getPath('appData'), 'Islet'), channel: devOverride('ISLET_HOOK_CHANNEL') });
  const executable = helperExecutable('IsletHook.exe');
  const installers = {
    claude: new HookInstaller({ assistant: 'claude', executable, file: devOverride('ISLET_CLAUDE_SETTINGS') }),
    codex: new HookInstaller({ assistant: 'codex', executable, file: devOverride('ISLET_CODEX_HOOKS') }),
  };
  const installer = (name) => {
    if (!Object.hasOwn(installers, name)) throw new Error('Unknown assistant');
    return installers[name];
  };

  server.on('event', (event) => {
    log('assistant event', event.source, event.payload.hook_event_name);
    hub.onEvent(event);
  });
  server.on('approval', (approval) => {
    log('assistant approval', approval.source, String(approval.payload.tool_name));
    hub.onApproval(approval);
  });
  server.on('stop', (stop) => {
    log('assistant stop', stop.source);
    hub.onStop(stop);
  });
  server.on('question', (question) => {
    log('assistant question', question.source);
    hub.onQuestion(question);
  });
  server.on('failed', (error) => log('hook server failed', error.message));
  hub.on('approvals', (list) => sendToIsland('assistant:approvals', list));
  hub.on('sessions', (list) => sendToIsland('assistant:sessions', list));
  hub.on('finished', (notice) => sendToIsland('assistant:finished', notice));
  hub.on('grants', (grants) => sendToIsland('assistant:grants', grants));
  hub.on('questions', (list) => sendToIsland('assistant:questions', list));
  server.start();

  const statusView = () => Object.fromEntries(Object.entries(installers).map(([name, item]) => [name, item.status()]));
  ipcMain.handle('assistant:status', () => statusView());
  ipcMain.handle('assistant:install', (_event, name) => {
    installer(name).install();
    return statusView();
  });
  ipcMain.handle('assistant:uninstall', (_event, name) => {
    installer(name).uninstall();
    return statusView();
  });
  ipcMain.handle('assistant:state', () => ({ approvals: hub.approvalList(), sessions: hub.sessionList(), grants: hub.grants(), questions: hub.questionList() }));
  ipcMain.handle('assistant:answer', (_event, id, answers) => typeof id === 'string' && hub.answerQuestions(id, answers));
  ipcMain.on('assistant:hand-back', (_event, id) => typeof id === 'string' && hub.handBackQuestions((item) => item.id === id));
  ipcMain.handle('assistant:reply', (_event, sessionId, text) => typeof sessionId === 'string' && typeof text === 'string' && hub.reply(sessionId, text));
  ipcMain.on('assistant:hold', (_event, sessionId, mode) => typeof sessionId === 'string' && hub.hold(sessionId, mode === 'chat' ? 'chat' : 'peek'));
  ipcMain.on('assistant:release', (_event, sessionId) => typeof sessionId === 'string' && hub.release(sessionId));
  ipcMain.on('assistant:leave', (_event, sessionId) => typeof sessionId === 'string' && hub.leave(sessionId));
  for (const [name, item] of Object.entries(installers)) {
    try {
      item.refresh();
    } catch (error) {
      log(`${name} hooks refresh failed`, error.message);
    }
  }
  ipcMain.on('assistant:decide', (_event, decision) => {
    if (!decision || typeof decision.id !== 'string') return;
    hub.decide(decision.id, decision.behavior, typeof decision.message === 'string' ? decision.message : '', typeof decision.option === 'string' ? decision.option : undefined);
  });
  ipcMain.on('assistant:decide-all', (_event, behavior) => hub.decideAll(behavior));
  ipcMain.on('assistant:stop-reads', () => hub.stopReads());

  return {
    releaseHolds: () => hub.releaseAll(),
    stop: () => {
      hub.stop();
      server.stop();
    },
  };
}

function applyStartWithWindows(enabled) {
  if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: enabled });
}

function buildMenu(store, sendToIsland) {
  return Menu.buildFromTemplate([
    { label: 'Settings', click: () => sendToIsland('island:command', 'open-settings') },
    {
      label: store.get('translation') ? 'Pause translation' : 'Resume translation',
      click: () => store.set('translation', !store.get('translation')),
    },
    { type: 'separator' },
    { label: `Quit ${app.getName()}`, click: () => app.quit() },
  ]);
}

function createCursorWatcher(window, sendToIsland) {
  let timer = null;
  let last = '';

  const poll = () => {
    if (window.isDestroyed()) return stop();
    const cursor = screen.getCursorScreenPoint();
    const bounds = window.getBounds();
    const position = { x: cursor.x - bounds.x, y: cursor.y - bounds.y };
    const key = `${position.x},${position.y}`;
    if (key === last) return;
    last = key;
    sendToIsland('island:cursor', position);
  };

  function stop() {
    clearInterval(timer);
    timer = null;
  }

  return {
    track(on) {
      if (on && !timer) timer = setInterval(poll, CURSOR_POLL_MS);
      if (!on) stop();
    },
  };
}

function start() {
  lockDown();
  const store = new SettingsStore(app.getPath('userData'));
  const history = new HistoryStore({ directory: app.getPath('userData'), phrasesFile: () => phrasesFile(store) });
  const helper = new HelperBridge(helperExecutable());
  const islandWindow = createIslandWindow();
  const bubble = createBubble();
  const cursor = createCursorWatcher(islandWindow, (channel, payload) => sendToIsland(channel, payload));

  const sendToIsland = (channel, payload) => {
    if (!islandWindow.isDestroyed()) islandWindow.webContents.send(channel, payload);
  };

  const translator = new Translator({
    getApiKey: async () => {
      const started = Date.now();
      debug('api key: reading');
      const key = await store.apiKey();
      debug('api key:', key ? 'ok' : 'empty', `${Date.now() - started}ms`);
      return key;
    },
    log: debug,
    fetch: (url, options) => net.fetch(url, options),
  });
  const controller = new TranslationController({
    translator,
    history,
    settings: store,
    helper,
    notify: (command) => sendToIsland('island:command', command),
    log: debug,
    toDip: (rect) => screen.screenToDipRect(null, rect),
    publish: (update) => {
      debug('publish', update.kind, JSON.stringify(update));
      const showIn = store.get('showIn');
      const target = languages.target(store.get('targetLanguage'));
      const message = { ...update, target: { name: update.mode === 'polish' ? `Better ${target.name}` : target.name, short: target.short } };
      if (update.kind === 'clear' || showIn !== 'box') sendToIsland('translation:update', message);
      if (update.kind === 'clear' || showIn !== 'island') bubble.update(message, controller.bounds);
    },
  });

  helper.on('ready', () => debug('helper ready'));
  helper.on('field', (field) => {
    debug('field', field.app, JSON.stringify(field.text));
    controller.onField(field);
  });
  helper.on('none', (message) => {
    debug('none', message.reason, message.app ?? '');
    controller.onNone();
  });
  helper.on('replaced', (result) => {
    debug('replaced', result.ok, result.sent ? 'and sent' : '', result.reason ?? '', result.expected ?? '', result.actual ?? '');
    if (!result.ok) sendToIsland('island:command', 'replace-refused');
  });
  helper.on('hotkey', () => {
    debug('hotkey ctrl+enter');
    controller.onHotkey();
  });
  helper.on('unavailable', (file) => console.error(`Island helper not found at ${file}`));
  helper.setApps(store.get('apps'));
  helper.start();

  applyStartWithWindows(store.get('startWithWindows'));
  store.on('change', (settings, key) => {
    sendToIsland('settings:changed', settings);
    bubble.send('settings:changed', settings);
    if (key === 'startWithWindows') applyStartWithWindows(settings.startWithWindows);
    if (key === 'apps') helper.setApps(settings.apps);
    if (['translation', 'sourceLanguage', 'targetLanguage', 'showIn'].includes(key)) controller.reset();
    if (key === 'replaceOnCtrlEnter') controller.updateArm();
  });
  history.on('change', (items) => sendToIsland('history:changed', items));

  ipcMain.handle('settings:get', () => store.publicView());
  ipcMain.handle('settings:set', async (_event, key, value) => {
    await store.set(key, value);
    return store.publicView();
  });
  ipcMain.handle('languages:get', () => languages.catalogue());
  ipcMain.handle('app:info', () => ({ name: app.getName(), version: app.getVersion() }));
  ipcMain.handle('history:get', () => history.items);
  ipcMain.handle('phrases:open', async () => {
    const file = phrasesFile(store);
    if (!fs.existsSync(file)) return false;
    return (await shell.openPath(file)) === '';
  });

  ipcMain.on('island:interactive', (event, interactive) => {
    if (bubble.owns(event.sender)) bubble.setIgnoreMouse(!interactive);
    else islandWindow.setIgnoreMouseEvents(!interactive, { forward: true });
  });
  let islandFocusable = false;
  ipcMain.on('island:focusable', (_event, focusable) => {
    if (focusable === islandFocusable) return;
    islandFocusable = focusable;
    islandWindow.setFocusable(focusable);
    islandWindow.setSkipTaskbar(true);
    if (focusable) islandWindow.focus();
  });
  islandWindow.on('blur', () => islandFocusable && sendToIsland('island:command', 'blurred'));
  ipcMain.on('island:menu', () => buildMenu(store, sendToIsland).popup({ window: islandWindow }));
  ipcMain.on('translation:replace', (event, translation) => {
    debug('replace requested', JSON.stringify(String(translation)));
    controller.replace(translation);
    if (event.sender !== islandWindow.webContents) sendToIsland('island:command', 'replaced');
  });

  const notes = new NotesStore({ file: devOverride('ISLET_NOTES_FILE') || path.join(app.getPath('userData'), 'notes.json') });
  notes.on('change', (items) => sendToIsland('notes:changed', items));
  const notesShortcut = globalShortcut.register(NOTES_SHORTCUT, () => sendToIsland('island:command', 'open-notes'));
  debug('notes shortcut', notesShortcut ? 'ready' : 'taken by another app');
  ipcMain.handle('notes:get', () => ({ items: notes.items, shortcut: notesShortcut ? NOTES_SHORTCUT_LABEL : '' }));
  ipcMain.handle('notes:add', (_event, text) => notes.add(text));
  ipcMain.handle('notes:update', (_event, id, text) => (typeof id === 'string' ? notes.update(id, text) : notes.items));
  ipcMain.handle('notes:remove', (_event, id) => (typeof id === 'string' ? notes.remove(id) : notes.items));
  ipcMain.on('notes:copy', (_event, id) => {
    const note = notes.items.find((item) => item.id === id);
    if (note) clipboard.writeText(note.text);
  });

  app.on('second-instance', () => sendToIsland('island:command', 'open-home'));
  ipcMain.on('island:track-cursor', (_event, on) => cursor.track(Boolean(on)));
  let foregroundApp = '';
  const assistants = startAssistants({ store, sendToIsland, debug, userIsAway: () => !releaseApps.has(foregroundApp) });
  const releaseApps = devOverride('ISLET_RELEASE_APPS') ? new Set(devOverride('ISLET_RELEASE_APPS').toLowerCase().split(',')) : WORKSPACE_APPS;
  helper.on('typing', ({ app: typedIn }) => {
    if (typeof typedIn === 'string' && releaseApps.has(typedIn.toLowerCase())) assistants.releaseHolds();
  });
  const ownApp = path.parse(process.execPath).name.toLowerCase();
  helper.on('foreground', ({ app: front }) => {
    const name = typeof front === 'string' ? front.toLowerCase() : '';
    if (name === ownApp) return;
    foregroundApp = name;
    if (releaseApps.has(foregroundApp)) assistants.releaseHolds();
  });
  islandWindow.on('closed', () => app.quit());
  app.on('before-quit', () => {
    helper.stop();
    assistants.stop();
  });
  app.on('will-quit', () => globalShortcut.unregisterAll());
}

app.disableHardwareAcceleration();
app.setAppUserModelId(APP_ID);
if (!app.isPackaged && process.env.ISLET_USER_DATA) app.setPath('userData', process.env.ISLET_USER_DATA);
carryOverLegacyData();

if (app.requestSingleInstanceLock()) {
  app.whenReady().then(start);
} else {
  app.quit();
}

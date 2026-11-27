const path = require('node:path');
const { BrowserWindow, screen } = require('electron');

const WIDTH = 460;
const HEIGHT = 150;
const GAP = 4;
const HIDE_AFTER_MS = 250;
const CLOSE_AFTER_IDLE_MS = 120000;

function createBubble() {
  let window = null;
  let ready = null;
  let wanted = false;
  let hideTimer;
  let closeTimer;

  const alive = () => Boolean(window && !window.isDestroyed());

  function open() {
    if (alive()) return ready;
    window = new BrowserWindow({
      width: WIDTH,
      height: HEIGHT,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      hasShadow: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      focusable: false,
      alwaysOnTop: true,
      show: false,
      webPreferences: {
        preload: path.join(__dirname, '..', 'preload', 'bubble-preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: false,
      },
    });
    window.setAlwaysOnTop(true, 'screen-saver');
    window.setIgnoreMouseEvents(true, { forward: true });
    window.on('closed', () => {
      window = null;
      ready = null;
    });
    ready = new Promise((resolve) => window.webContents.once('did-finish-load', resolve));
    window.loadFile(path.join(__dirname, '..', 'renderer', 'bubble.html'));
    return ready;
  }

  function place(field) {
    const area = screen.getDisplayMatching(field).workArea;
    const x = Math.round(Math.min(Math.max(field.x, area.x), area.x + area.width - WIDTH));
    const below = field.y + field.height + GAP;
    const fitsBelow = below + HEIGHT <= area.y + area.height;
    const y = Math.round(fitsBelow ? below : field.y - GAP - HEIGHT);
    window.setBounds({ x, y, width: WIDTH, height: HEIGHT });
    return fitsBelow ? 'below' : 'above';
  }

  function scheduleClose() {
    clearTimeout(closeTimer);
    closeTimer = setTimeout(() => alive() && window.destroy(), CLOSE_AFTER_IDLE_MS);
  }

  return {
    owns(contents) {
      return alive() && window.webContents === contents;
    },
    send(channel, payload) {
      if (alive()) window.webContents.send(channel, payload);
    },
    setIgnoreMouse(ignore) {
      if (alive()) window.setIgnoreMouseEvents(ignore, { forward: true });
    },
    async update(update, field) {
      if (update.kind === 'clear') {
        wanted = false;
        if (!alive()) return;
        window.webContents.send('bubble:update', update);
        clearTimeout(hideTimer);
        hideTimer = setTimeout(() => {
          if (alive() && !wanted) window.hide();
          scheduleClose();
        }, HIDE_AFTER_MS);
        return;
      }
      if (!field) return;
      wanted = true;
      clearTimeout(hideTimer);
      clearTimeout(closeTimer);
      await open();
      if (!alive() || !wanted) return;
      const placement = place(field);
      window.webContents.send('bubble:update', { ...update, placement });
      if (!window.isVisible()) window.showInactive();
    },
  };
}

module.exports = { createBubble };

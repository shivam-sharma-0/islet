const path = require('node:path');
const { BrowserWindow, screen } = require('electron');

const WIDTH = 600;
const HEIGHT = 460;

function topCentre(width = WIDTH) {
  const { bounds } = screen.getPrimaryDisplay();
  return { x: Math.round(bounds.x + (bounds.width - width) / 2), y: bounds.y };
}

function placeAtTopCentre(window) {
  if (window.isDestroyed()) return;
  const { x, y } = topCentre(window.getBounds().width);
  window.setPosition(x, y);
}

function createIslandWindow() {
  const window = new BrowserWindow({
    ...topCentre(),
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
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  window.setAlwaysOnTop(true, 'screen-saver');
  window.setIgnoreMouseEvents(true, { forward: true });
  window.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  placeAtTopCentre(window);
  window.once('ready-to-show', () => window.showInactive());

  const keepAtTop = () => {
    if (window.isDestroyed()) return;
    window.setSize(WIDTH, HEIGHT);
    placeAtTopCentre(window);
  };
  screen.on('display-metrics-changed', keepAtTop);
  screen.on('display-added', keepAtTop);
  screen.on('display-removed', keepAtTop);

  return window;
}

module.exports = { createIslandWindow };

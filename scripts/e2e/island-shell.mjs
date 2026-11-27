import { _electron as electron } from 'playwright-core';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { windowWithPage } from './windows.mjs';
process.env.ISLET_HOOK_CHANNEL = 'e2e';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const executablePath = path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe');
const [shotScript, shotDir] = process.argv.slice(2);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const userData = mkdtempSync(path.join(os.tmpdir(), 'islet-shell-'));
writeFileSync(path.join(userData, 'settings.json'), JSON.stringify({ translation: true, replaceOnCtrlEnter: false, autoHide: true, savePhrases: true, startWithWindows: false }));
const env = { ...process.env, ISLET_USER_DATA: userData };
delete env.ELECTRON_RUN_AS_NODE;

let failed = false;
async function until(read, expected, timeout = 2500) {
  const matches = (value) => (typeof expected === 'function' ? expected(value) : JSON.stringify(value) === JSON.stringify(expected));
  const end = Date.now() + timeout;
  let value = await read();
  while (!matches(value) && Date.now() < end) {
    await wait(100);
    value = await read();
  }
  return value;
}
function check(label, actual, expected) {
  const ok = typeof expected === 'function' ? expected(actual) : JSON.stringify(actual) === JSON.stringify(expected);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${ok ? '' : `  got ${JSON.stringify(actual)}`}`);
  if (!ok) failed = true;
}

function screenshot(name) {
  if (!shotScript) return;
  const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', shotScript, path.join(shotDir, name), '700', '480'];
  execFileSync('powershell', args, { encoding: 'utf8', windowsHide: true });
}

const app = await electron.launch({ executablePath, args: [root], env });
const page = await windowWithPage(app, 'index.html');
await page.waitForSelector('#island');
await wait(700);

const layer = () => page.getAttribute('#island', 'data-layer');
const mood = () => page.getAttribute('#island', 'data-mood');
const box = () => page.$eval('#island', (el) => [Math.round(el.getBoundingClientRect().width), Math.round(el.getBoundingClientRect().height)]);
const settingsFile = path.join(await app.evaluate(({ app: electronApp }) => electronApp.getPath('userData')), 'settings.json');
const saved = () => JSON.parse(readFileSync(settingsFile, 'utf8'));
const send = (channel, payload) => app.evaluate(({ BrowserWindow }, [c, p]) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('index.html')).webContents.send(c, p), [channel, payload]);
const centre = await page.evaluate(() => window.innerWidth / 2);

const bounds = await app.evaluate(({ BrowserWindow, screen }) => ({ window: BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('index.html')).getBounds(), display: screen.getPrimaryDisplay().bounds }));
check('window centred at top', bounds, ({ window, display }) => window.y === display.y && Math.abs(window.x + window.width / 2 - (display.x + display.width / 2)) <= 1);

check('starts as compact bar', await layer(), 'compact');
check('compact shows the face', await page.$$eval('#layer-compact .eye', (eyes) => eyes.length), 2);
await page.mouse.move(10, 400);
screenshot('island-compact.png');

await wait(3600);
check('tucks away when idle', await layer(), 'tucked');
check('tucked handle is 64 x 6', await until(box, [64, 6]), [64, 6]);
screenshot('island-tucked.png');

await page.mouse.move(centre, 4);
await wait(600);
check('hovering the top edge brings it back', await layer(), 'compact');

await page.mouse.move(10, 400);
await wait(2000);
check('tucks again after the mouse leaves', await layer(), 'tucked');

await page.mouse.move(centre, 4);
await wait(500);
await page.click('#island');
await wait(900);
check('click opens the panel', await layer(), 'panel');
check('panel is 560 wide', (await box())[0], 560);
check('panel takes focus', await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('index.html')).isFocusable()), true);
check('home tab active', await page.$eval('.tab[data-page="home"]', (el) => el.classList.contains('active')), true);
const translationBefore = saved().translation;
check('translation state shown', await page.textContent('#translation-state'), translationBefore ? 'On' : 'Paused');
screenshot('island-home.png');

await page.click('.tab[data-page="translation"]');
await wait(300);
const historyItems = await page.evaluate(() => window.island.getHistory());
check('translation tab shows history or a hint', await page.textContent('#history'), (text) => (historyItems.length ? text.includes(historyItems[0].translation) : text.startsWith('Type ')));

const overflow = () => page.evaluate(() => {
  const island = document.getElementById('island').getBoundingClientRect();
  const page = document.querySelector('.page.active');
  return [...page.querySelectorAll('*')].filter((el) => {
    const box = el.getBoundingClientRect();
    return box.width > 0 && (box.right > island.right + 0.5 || box.left < island.left - 0.5);
  }).length;
});
check('home fits inside the panel', await (async () => { await page.click('.tab[data-page="home"]'); await wait(300); return overflow(); })(), 0);
screenshot('island-home.png');
await page.click('.tab[data-page="features"]');
await wait(400);
check('features fit inside the panel', await overflow(), 0);
screenshot('island-features.png');
await page.click('.tab[data-page="agents"]');
await wait(400);
check('sessions page fits inside the panel', await overflow(), 0);
await page.click('.tab[data-page="settings"]');
await wait(500);
check('settings fit inside the panel', await overflow(), 0);
check('settings tab opens', await page.$eval('#settings', (el) => el.classList.contains('active')), true);
screenshot('island-settings.png');
const ctrlEnterBefore = saved().replaceOnCtrlEnter;
await page.click('[data-setting="replaceOnCtrlEnter"]');
check('ctrl+enter switch saves', await until(() => saved().replaceOnCtrlEnter, !ctrlEnterBefore), !ctrlEnterBefore);
await page.click('[data-setting="replaceOnCtrlEnter"]');
check('ctrl+enter switch restores', await until(() => saved().replaceOnCtrlEnter, ctrlEnterBefore), ctrlEnterBefore);

await page.click('.tab[data-page="home"]');
await page.click('#toggle-translation');
await wait(400);
check('toggle saves', await until(() => saved().translation, !translationBefore), !translationBefore);
check('face follows the toggle', await until(mood, translationBefore ? 'sleep' : 'idle'), translationBefore ? 'sleep' : 'idle');
check('pills dim only when paused', await page.getAttribute('#island', 'data-paused'), translationBefore ? '' : null);
await page.click('#toggle-translation');
await wait(400);
check('toggle restores', await until(() => saved().translation, translationBefore), translationBefore);
check('face back to before', await until(mood, translationBefore ? 'idle' : 'sleep'), translationBefore ? 'idle' : 'sleep');

await page.keyboard.press('Escape');
await wait(600);
check('escape closes the panel', await layer(), 'compact');
await page.click('#island');
await wait(400);
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().endsWith('index.html')).emit('blur'));
check('clicking elsewhere closes the panel', await until(layer, 'compact'), 'compact');

await send('translation:update', { kind: 'listening', original: 'mai thoda' });
await wait(700);
check('typing Hinglish opens the live view', await layer(), 'live');
check('face reads while you type', await mood(), 'reading');
await send('translation:update', { kind: 'translation', translation: "I'll be a little late. There's a lot of traffic.", original: 'mai thoda late ho jaunga traffic bahut hai', target: { name: 'English', short: 'EN' } });
await wait(700);
check('live view shows the translation', await page.textContent('#translation-text'), "I'll be a little late. There's a lot of traffic.");
screenshot('island-live.png');

await page.click('#replace');
await wait(350);
check('replace shows done', await layer(), 'done');
check('face is happy', await mood(), 'happy');
screenshot('island-done.png');
await wait(1600);
check('back to compact after done', await layer(), 'compact');

await page.mouse.move(10, 400);
await page.evaluate(() => window.island.setSetting('autoHide', false));
await wait(2500);
check('stays out when hide-when-idle is off', await layer(), 'compact');
await page.evaluate(() => window.island.setSetting('autoHide', true));
await wait(2200);
check('tucks again when hide-when-idle is back on', await layer(), 'tucked');

const bubbleBridge = await app.evaluate(async ({ BrowserWindow }, base) => {
  const window = new BrowserWindow({ show: false, webPreferences: { preload: `${base}/src/preload/bubble-preload.js`, contextIsolation: true, sandbox: true, nodeIntegration: false } });
  const errors = [];
  window.webContents.on('console-message', (_event, level, message) => level >= 2 && errors.push(message));
  await window.loadFile(`${base}/src/renderer/bubble.html`);
  await new Promise((resolve) => setTimeout(resolve, 500));
  const keys = await window.webContents.executeJavaScript('Object.keys(window.island).sort()');
  window.destroy();
  return { keys, errors };
}, root.replace(/\\/g, '/'));
check('the bubble only gets the five calls it needs', bubbleBridge, { keys: ['getSettings', 'onBubble', 'onSettings', 'replace', 'setInteractive'], errors: [] });

await app.close();
process.exit(failed ? 1 : 0);

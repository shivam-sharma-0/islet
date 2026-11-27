import { _electron as electron, chromium } from 'playwright-core';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { windowWithPage } from './windows.mjs';
process.env.ISLET_HOOK_CHANNEL = 'e2e';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const BRAVE = 'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe';
const PAGE_TITLE = 'IslandTranslationTest';
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

let failed = false;
function check(label, actual, expected) {
  const ok = typeof expected === 'function' ? expected(actual) : JSON.stringify(actual) === JSON.stringify(expected);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${ok ? '' : `  got ${JSON.stringify(actual)}`}`);
  if (!ok) failed = true;
}

async function until(read, accept, timeout = 8000) {
  const end = Date.now() + timeout;
  let value = await read();
  while (!accept(value) && Date.now() < end) {
    await wait(150);
    value = await read();
  }
  return value;
}

function snapshot(file) {
  return existsSync(file) ? readFileSync(file) : null;
}

function restore(file, content) {
  if (content === null) rmSync(file, { force: true });
  else writeFileSync(file, content);
}

function focusBrowser() {
  const script = path.join(here, 'focus-window.ps1');
  return execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, 'brave', PAGE_TITLE], { encoding: 'utf8', windowsHide: true }).trim();
}

function pressKeys(keys, text = '') {
  const script = path.join(here, 'press-keys.ps1');
  try {
    return execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, PAGE_TITLE, keys, ...(text ? ['-Text', text] : [])], { encoding: 'utf8', windowsHide: true }).trim();
  } catch (error) {
    return String(error.stdout ?? error.message).trim();
  }
}

const browser = await chromium.launch({ executablePath: BRAVE, headless: false, args: ['--window-size=900,600', '--window-position=200,200'] });
const browserPage = await browser.newPage();
await browserPage.setContent(`<title>${PAGE_TITLE}</title><body style="padding:40px;font-family:sans-serif"><textarea id="box" style="width:520px;height:80px;font-size:16px"></textarea></body>`);
const box = () => browserPage.inputValue('#box');

const app = await electron.launch({ executablePath: path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe'), args: [root], env });
const island = await windowWithPage(app, 'index.html');
await island.waitForSelector('#island');
await wait(800);

const userData = await app.evaluate(({ app: electronApp }) => electronApp.getPath('userData'));
const documents = await app.evaluate(({ app: electronApp }) => electronApp.getPath('documents'));
const settingsFile = path.join(userData, 'settings.json');
const historyFile = path.join(userData, 'history.json');
const settingsBefore = JSON.parse(readFileSync(settingsFile, 'utf8'));
const phrasesFile = path.join(settingsBefore.phrasesFolder || path.join(documents, 'Islet'), 'English-Phrases.md');
const backups = { history: snapshot(historyFile), phrases: snapshot(phrasesFile) };

const setSetting = (key, value) => island.evaluate(([k, v]) => window.island.setSetting(k, v), [key, value]);
const layer = () => island.getAttribute('#island', 'data-layer');
const islandText = () => island.textContent('#translation-text');
const settled = (text) => Boolean(text) && !/listening/.test(text) && text.length > 3;
const fresh = async (page) => page.$eval('#translation-text', (el) => !el.classList.contains('stale') && !el.classList.contains('error') && el.textContent.length > 3);
async function freshText(page, accept) {
  await until(() => fresh(page), Boolean);
  return until(() => page.textContent('#translation-text'), accept);
}

async function typeInBrowser(text) {
  await browserPage.fill('#box', '');
  await browserPage.bringToFront();
  check('browser window is in front', focusBrowser(), 'focused');
  await browserPage.focus('#box');
  check(`real keys typed "${text.slice(0, 24)}…"`, pressKeys('text', text), 'typed');
}

try {
  await setSetting('sourceLanguage', 'hi');
  await setSetting('targetLanguage', 'en');
  await setSetting('translation', true);
  await setSetting('savePhrases', true);
  await setSetting('showIn', 'island');
  await setSetting('improveWriting', false);

  await typeInBrowser('mai thoda late ho jaunga traffic bahut hai');
  check('island opens the live view', await until(layer, (value) => value === 'live'), 'live');
  const first = await freshText(island, (text) => settled(text) && /traffic/i.test(text));
  check('island shows the translation', first, (text) => /late/i.test(text) && /traffic/i.test(text));
  check('chip shows the target language', await island.textContent('#target-short'), 'EN');

  await island.click('#replace');
  check('replace swaps the text in the browser', await until(box, (value) => value === first), first);
  check('island shows done', await until(layer, (value) => value === 'done' || value === 'compact'), (value) => value === 'done' || value === 'compact');
  const history = await island.evaluate(() => window.island.getHistory());
  check('replaced sentence saved to history', history[0]?.original, 'mai thoda late ho jaunga traffic bahut hai');

  await setSetting('showIn', 'box');
  await wait(300);
  await typeInBrowser('kya tum meeting me aa rahe ho');
  const bubblePage = await windowWithPage(app, 'bubble.html');
  const bubbleText = () => bubblePage.textContent('#translation-text');
  const second = await freshText(bubblePage, (text) => settled(text) && /meeting/i.test(text));
  check('bubble shows the translation under the box', second, (text) => /meeting/i.test(text));
  check('island stays out of the way in box mode', await layer(), (value) => value !== 'live');
  const bubbleVisible = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((w) => w.webContents.getURL().endsWith('bubble.html') && w.isVisible()));
  check('bubble window is visible', bubbleVisible, true);
  await bubblePage.click('#replace');
  check('bubble replace swaps the text', await until(box, (value) => value === second), second);

  await setSetting('showIn', 'island');
  await typeInBrowser('theek hai main dekh lunga');
  const third = await freshText(island, (text) => settled(text));
  check('third sentence translated', third, (text) => text.length > 3);
  await until(() => island.textContent('#original'), (text) => text === 'theek hai main dekh lunga');
  await browserPage.fill('#box', '');
  const saved = await until(() => island.evaluate(() => window.island.getHistory()), (items) => items[0]?.original === 'theek hai main dekh lunga');
  check('sending (clearing the box) saves the sentence', saved[0]?.original, 'theek hai main dekh lunga');
  check('phrase written to the practice file', existsSync(phrasesFile) && readFileSync(phrasesFile, 'utf8').includes('theek hai main dekh lunga'), true);

  await typeInBrowser('Please review the PR today');
  await wait(1500);
  check('plain English is left alone', await layer(), (value) => value !== 'live');

  const seen = [];
  let watching = true;
  const watcher = (async () => {
    while (watching) {
      seen.push(await layer());
      await wait(80);
    }
  })();
  await typeInBrowser('theek I will check it and batata hu');
  await wait(1500);
  watching = false;
  await watcher;
  const firstLive = seen.indexOf('live');
  check('island stays open while typing mixed Hinglish', firstLive >= 0 && seen.slice(firstLive).every((value) => value === 'live'), true);

  await setSetting('replaceOnCtrlEnter', true);
  await typeInBrowser('kal hum office me milte hai');
  const fourth = await freshText(island, (text) => settled(text));
  check('hint shows ctrl+enter', await island.textContent('#hint'), (text) => text.includes('Ctrl'));
  check('ctrl+enter pressed in the browser', pressKeys('ctrl-enter'), 'pressed ctrl-enter');
  check('ctrl+enter replaces and sends', await until(box, (value) => value === `${fourth}\n`), `${fourth}\n`);

  await typeInBrowser('acha theek hai');
  await freshText(island, (text) => settled(text));
  check('enter pressed in the browser', pressKeys('enter'), 'pressed enter');
  check('plain enter sends what you typed', await until(box, (value) => value === 'acha theek hai\n', 2500), 'acha theek hai\n');

  await typeInBrowser('mujhe abhi nikalna padega');
  check('ctrl+enter right away', pressKeys('ctrl-enter'), 'pressed ctrl-enter');
  const waited = await until(box, (value) => value.endsWith('\n') && !value.includes('nikalna'), 10000);
  check('ctrl+enter waits for the translation, then sends', waited, (value) => value.endsWith('\n') && !value.includes('nikalna') && value.trim().length > 3);

  await setSetting('replaceOnCtrlEnter', false);
  await setSetting('sourceLanguage', 'auto');
  await typeInBrowser('necesito un dia libre mañana');
  const spanish = await freshText(island, (text) => settled(text));
  check('auto-detect translates Spanish', spanish, (text) => /tomorrow|day off/i.test(text));
  await typeInBrowser('kal milte hai office me');
  const hinglish = await freshText(island, (text) => settled(text) && /office/i.test(text));
  check('auto-detect translates Hinglish', hinglish, (text) => /tomorrow|office/i.test(text));
  await typeInBrowser('Please send me the report today');
  await wait(1500);
  check('auto-detect leaves English alone', await layer(), (value) => value !== 'live');

  await setSetting('improveWriting', true);
  await typeInBrowser('I am going to office tomorrow and will send you report');
  const improved = await freshText(island, (text) => settled(text) && /office/i.test(text));
  check('improve mode offers better English', improved, (text) => /the office/i.test(text));
  check('it is labelled as better English', await island.textContent('#target-name'), 'Better English');
  await typeInBrowser('Please send me the report today.');
  await wait(2500);
  check('a sentence that is already fine shows nothing', await layer(), (value) => value !== 'live');
} finally {
  for (const [key, value] of Object.entries(settingsBefore)) {
    if (key !== 'apiKeyEncrypted') await setSetting(key, value).catch(() => {});
  }
  await setSetting('replaceOnCtrlEnter', settingsBefore.replaceOnCtrlEnter ?? settingsBefore.autoReplace ?? false).catch(() => {});
  restore(historyFile, backups.history);
  restore(phrasesFile, backups.phrases);
  await app.close();
  await browser.close();
}

process.exit(failed ? 1 : 0);

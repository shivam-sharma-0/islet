import { _electron as electron } from 'playwright-core';
import { execFileSync, spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { windowWithPage } from './windows.mjs';

process.env.ISLET_HOOK_CHANNEL = 'e2e';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const TITLE = 'islet-term-test';
const realData = path.join(process.env.APPDATA, 'Islet');
const sandbox = mkdtempSync(path.join(os.tmpdir(), 'islet-terminal-'));
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let failed = false;
function check(label, actual, expected) {
  const ok = typeof expected === 'function' ? expected(actual) : JSON.stringify(actual) === JSON.stringify(expected);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${ok ? '' : `  got ${JSON.stringify(actual).slice(0, 300)}`}`);
  if (!ok) failed = true;
}

async function until(read, accept, timeout = 20000) {
  const end = Date.now() + timeout;
  let value = await read();
  while (!accept(value) && Date.now() < end) {
    await wait(200);
    value = await read();
  }
  return value;
}

const powershell = (file, args = []) => {
  try {
    return execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(here, file), ...args], { encoding: 'utf8', windowsHide: true }).trim();
  } catch (error) {
    return String(error.stdout ?? error.message).trim();
  }
};
const focus = () => powershell('focus-window.ps1', ['WindowsTerminal', TITLE]);
const keys = (name, text) => powershell('press-keys.ps1', [TITLE, name, ...(text ? ['-Text', text] : [])]);
const terminalLine = () => (focus() === 'focused' ? powershell('terminal-line.ps1') : 'not-focused');

const { apiKeyEncrypted } = JSON.parse(readFileSync(path.join(realData, 'settings.json'), 'utf8'));
copyFileSync(path.join(realData, 'Local State'), path.join(sandbox, 'Local State'));
writeFileSync(path.join(sandbox, 'settings.json'), JSON.stringify({ apiKeyEncrypted, translation: true, sourceLanguage: 'auto', targetLanguage: 'en', showIn: 'island', replaceOnCtrlEnter: false, improveWriting: false, savePhrases: false, startWithWindows: false }));

const env = { ...process.env, ISLET_USER_DATA: sandbox, ISLET_CLAUDE_SETTINGS: path.join(sandbox, 'claude.json'), ISLET_CODEX_HOOKS: path.join(sandbox, 'hooks.json'), ISLET_NOTES_FILE: path.join(sandbox, 'notes.json') };
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({ executablePath: path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe'), args: [root], env });
const island = await windowWithPage(app, 'index.html');
await island.waitForSelector('#island');
await wait(1000);
const layer = () => island.getAttribute('#island', 'data-layer');

spawn('wt.exe', ['-w', 'new', 'new-tab', '--title', TITLE, '--suppressApplicationTitle', '-d', root, 'cmd', '/k', 'claude', '--model', 'haiku', '--setting-sources', 'project,local'], { windowsHide: false, detached: true });
try {
  await wait(12000);
  check('the test terminal is in front', focus(), 'focused');
  check('claude shows its prompt', terminalLine(), (line) => line.startsWith('❯'));
  check('real keys typed into the terminal', keys('text', 'kal hum office me milte hai '), 'typed');
  check('islet shows a translation for the terminal line', await until(layer, (value) => value === 'live'), 'live');
  const translation = await until(() => island.$eval('#translation-text', (el) => (el.classList.contains('stale') ? '' : el.textContent)), (text) => /office/i.test(text) && !/kal hum/i.test(text), 20000);
  check('the translation is in english', translation, (text) => /office/i.test(text) && /tomorrow/i.test(text));
  check('the original shows what you typed', await island.textContent('#original'), (text) => text.trim() === 'kal hum office me milte hai');

  await island.click('#replace');
  await wait(1500);
  const replaced = terminalLine();
  check('replace swaps the terminal line for the english', replaced, (line) => line.startsWith('❯') && /tomorrow/i.test(line) && !/milte/i.test(line));

  await island.evaluate(() => window.island.setSetting('replaceOnCtrlEnter', true));
  keys('ctrl-c');
  await wait(1200);
  check('the prompt is empty again', terminalLine(), (line) => !/tomorrow/i.test(line));
  check('real keys typed the next line', keys('text', 'mujhe ek short joke sunao '), 'typed');
  await until(() => island.$eval('#translation-text', (el) => (el.classList.contains('stale') ? '' : el.textContent)), (text) => /joke/i.test(text), 20000);
  check('ctrl+enter pressed in the terminal', keys('ctrl-enter'), 'pressed ctrl-enter');
  await wait(2500);
  const buffer = focus() === 'focused' ? powershell('terminal-line.ps1', ['-All']) : '';
  check('ctrl+enter sends the english to claude', buffer, (text) => /❯\s*(Tell|Can you tell)[^\n]*joke/i.test(text) && !/mujhe ek short joke/i.test(text));
} finally {
  for (let attempt = 0; attempt < 6 && focus() === 'focused'; attempt += 1) {
    const tail = powershell('terminal-line.ps1', ['-All']).split('\n').map((line) => line.trim()).filter(Boolean).at(-1) ?? '';
    if (/press Enter to restart/.test(tail)) keys('ctrl-d');
    else {
      keys('text', 'exit');
      keys('enter');
    }
    await wait(2500);
  }
  check('the test terminal is closed afterwards', focus(), 'missing');
  await app.close();
  await wait(500);
  rmSync(sandbox, { recursive: true, force: true });
}

process.exit(failed ? 1 : 0);

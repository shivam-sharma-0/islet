import { _electron as electron } from 'playwright-core';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { windowWithPage } from './windows.mjs';

process.env.ISLET_HOOK_CHANNEL = 'e2e';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const TITLE = 'islet-question-test';
const sandbox = mkdtempSync(path.join(os.tmpdir(), 'islet-questions-'));
const claudeSettings = path.join(sandbox, 'claude-settings.json');
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const ASK = 'Use the AskUserQuestion tool to ask me one question: Which colour do you like? with the options Red and Blue. Then reply with only the colour I picked.';

let failed = false;
function check(label, actual, expected) {
  const ok = typeof expected === 'function' ? expected(actual) : JSON.stringify(actual) === JSON.stringify(expected);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${ok ? '' : `  got ${JSON.stringify(actual).slice(0, 300)}`}`);
  if (!ok) failed = true;
}

async function until(read, accept, timeout = 60000) {
  const end = Date.now() + timeout;
  let value = await read();
  while (!accept(value) && Date.now() < end) {
    await wait(250);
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
const keys = (name, text) => {
  let result = '';
  for (let attempt = 0; attempt < 2; attempt += 1) {
    focus();
    result = powershell('press-keys.ps1', [TITLE, name, ...(text ? ['-Text', text] : [])]);
    if (!result.startsWith('wrong-window')) break;
  }
  return result;
};
const screen = () => (focus() === 'focused' ? powershell('terminal-line.ps1', ['-All']) : '');

const { HookInstaller } = createRequire(import.meta.url)(path.join(root, 'src', 'main', 'assistants', 'hook-installer.js'));
new HookInstaller({ assistant: 'claude', executable: path.join(root, 'helper', 'bin', 'IsletHook.exe'), file: claudeSettings }).install();
writeFileSync(path.join(sandbox, 'settings.json'), JSON.stringify({ translation: false, startWithWindows: false }));
const launcher = path.join(sandbox, 'claude.cmd');
writeFileSync(launcher, `@echo off\r\nset ISLET_HOOK_CHANNEL=e2e\r\nclaude --model haiku --setting-sources project,local --settings "${claudeSettings}"\r\n`);

const env = { ...process.env, ISLET_USER_DATA: sandbox, ISLET_CLAUDE_SETTINGS: claudeSettings, ISLET_CODEX_HOOKS: path.join(sandbox, 'hooks.json'), ISLET_NOTES_FILE: path.join(sandbox, 'notes.json'), ISLET_RELEASE_APPS: 'code' };
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({ executablePath: path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe'), args: [root], env });
const island = await windowWithPage(app, 'index.html');
await island.waitForSelector('#island');
await wait(1000);
const layer = () => island.getAttribute('#island', 'data-layer');

spawn('wt.exe', ['-w', 'new', 'new-tab', '--title', TITLE, '--suppressApplicationTitle', '-d', root, 'cmd', '/k', launcher], { windowsHide: false, detached: true });
try {
  await wait(12000);
  check('the test terminal is in front', focus(), 'focused');
  check('real keys typed the request', keys('text', ASK), 'typed');
  keys('enter');
  check('claude question shows on the island', await until(layer, (value) => value === 'question'), 'question');
  check('the card names claude', await island.textContent('#question-title'), 'Claude Code asks');
  check('it shows the question and its options', await island.textContent('#question-list'), (text) => text.includes('Which colour do you like?') && text.includes('Red') && text.includes('Blue'));
  check('send waits until you pick', await island.$eval('#question-send', (button) => button.disabled), true);
  await island.click('#question-list .option[data-label="Blue"]');
  check('picking an option enables send', await island.$eval('#question-send', (button) => button.disabled), false);
  await island.click('#question-send');
  const answered = await until(screen, (text) => /→\s*Blue/.test(text) && /●\s*Blue/.test(text), 40000);
  check('claude got the answer and the chat shows it', { arrow: /→\s*Blue/.test(answered), reply: /●\s*Blue/.test(answered), popup: /Enter to select|↑\/↓/.test(answered.split('Answered')[1] ?? '') }, { arrow: true, reply: true, popup: false });

  check('real keys typed a second request', keys('text', ASK.replace('Red and Blue', 'Green and Yellow')), 'typed');
  keys('enter');
  check('the second question shows on the island', await until(layer, (value) => value === 'question'), 'question');
  await island.click('#question-hand-back');
  const handedBack = await until(screen, (text) => /Green/.test(text.split('Green and Yellow').at(-1) ?? ''), 20000);
  check('answer in VS Code hands the question back to claude itself', { closed: (await until(layer, (value) => value !== 'question', 5000)) !== 'question', dialog: /Yellow/.test(handedBack.split('Green and Yellow').at(-1) ?? '') }, { closed: true, dialog: true });
} finally {
  const ours = execFileSync('powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match [regex]::Escape('${claudeSettings.replace(/'/g, "''")}') -and $_.Name -match 'claude' } | ForEach-Object { $_.ProcessId }`], { encoding: 'utf8', windowsHide: true }).split(/\s+/).filter(Boolean);
  for (const pid of ours) execFileSync('taskkill', ['/pid', pid, '/f'], { windowsHide: true, stdio: 'ignore' });
  await wait(1500);
  for (let attempt = 0; attempt < 5 && focus() === 'focused'; attempt += 1) {
    const tail = screen().split('\n').map((line) => line.trim()).filter(Boolean).at(-1) ?? '';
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

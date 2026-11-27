import { _electron as electron } from 'playwright-core';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { windowWithPage } from './windows.mjs';
process.env.ISLET_HOOK_CHANNEL = 'e2e';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const sandbox = mkdtempSync(path.join(os.tmpdir(), 'islet-notes-'));
const notesFile = path.join(sandbox, 'notes.json');
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
mkdirSync(path.join(sandbox, 'user-data'));
writeFileSync(path.join(sandbox, 'user-data', 'settings.json'), JSON.stringify({ translation: false, startWithWindows: false }));
const env = { ...process.env, ISLET_USER_DATA: path.join(sandbox, 'user-data'), ISLET_NOTES_FILE: notesFile, ISLET_CLAUDE_SETTINGS: path.join(sandbox, 'claude.json'), ISLET_CODEX_HOOKS: path.join(sandbox, 'hooks.json') };
delete env.ELECTRON_RUN_AS_NODE;

let failed = false;
function check(label, actual, expected) {
  const ok = typeof expected === 'function' ? expected(actual) : JSON.stringify(actual) === JSON.stringify(expected);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${ok ? '' : `  got ${JSON.stringify(actual).slice(0, 300)}`}`);
  if (!ok) failed = true;
}

async function until(read, accept, timeout = 4000) {
  const end = Date.now() + timeout;
  let value = await read();
  while (!accept(value) && Date.now() < end) {
    await wait(100);
    value = await read();
  }
  return value;
}

const saved = () => (existsSync(notesFile) ? JSON.parse(readFileSync(notesFile, 'utf8')).map((note) => note.text) : []);

async function launch() {
  const app = await electron.launch({ executablePath: path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe'), args: [root], env });
  const island = await windowWithPage(app, 'index.html');
  await island.waitForSelector('#island');
  await wait(800);
  return { app, island };
}

let { app, island } = await launch();
const layer = () => island.getAttribute('#island', 'data-layer');
const activeId = () => island.evaluate(() => document.activeElement?.id ?? '');
const shown = () => island.$$eval('#notes-list .note-text', (items) => items.map((item) => item.textContent));

try {
  await island.mouse.move(await island.evaluate(() => window.innerWidth / 2), 4);
  await until(layer, (value) => value === 'compact');
  await island.click('#notes-pill');
  check('notes pill opens the notes page', await until(() => island.evaluate(() => document.querySelector('.page.active')?.dataset.page), (page) => page === 'notes'), 'notes');
  check('note box takes the cursor', await until(activeId, (id) => id === 'note-input'), 'note-input');
  check('empty list says so', await island.textContent('#notes-list'), 'Your notes show up here.');

  await island.keyboard.type('Call the bank about the card');
  await island.keyboard.press('Enter');
  check('enter saves the note', await until(saved, (texts) => texts.length === 1), ['Call the bank about the card']);
  check('box clears after saving', await island.inputValue('#note-input'), '');

  await island.keyboard.type('Interview prep');
  await island.keyboard.press('Shift+Enter');
  await island.keyboard.type('revise Java streams');
  await island.keyboard.press('Enter');
  check('shift+enter keeps a new line', (await until(saved, (texts) => texts.length === 2))[0], 'Interview prep\nrevise Java streams');
  check('newest note shows first', await until(shown, (texts) => texts.length === 2), ['Interview prep\nrevise Java streams', 'Call the bank about the card']);
  check('notes page fits inside the panel', await island.evaluate(() => {
    const panel = document.getElementById('layer-panel').getBoundingClientRect();
    return [...document.querySelectorAll('.page.active *')].filter((element) => element.getBoundingClientRect().right > panel.right + 1 || element.getBoundingClientRect().bottom > panel.bottom + 1).length;
  }), 0);

  await island.click('#notes-list .note:nth-child(2) .note-text');
  check('clicking a note edits it', await until(() => island.$$eval('.note-edit', (items) => items.length), (count) => count === 1), 1);
  await island.fill('.note-edit', 'Call the bank before 5 pm');
  await island.keyboard.press('Enter');
  check('edited note is saved and moves up', await until(saved, (texts) => texts[0] === 'Call the bank before 5 pm'), ['Call the bank before 5 pm', 'Interview prep\nrevise Java streams']);

  await island.click('#notes-list .note:nth-child(1) .note-text');
  await island.fill('.note-edit', 'this should not be saved');
  await island.keyboard.press('Escape');
  check('escape cancels the edit', await until(shown, (texts) => texts[0] === 'Call the bank before 5 pm'), ['Call the bank before 5 pm', 'Interview prep\nrevise Java streams']);
  check('escape in the editor keeps the panel open', await layer(), 'panel');

  const clipboardBefore = await app.evaluate(({ clipboard }) => clipboard.readText());
  const clipboardWorks = await app.evaluate(({ clipboard }) => {
    clipboard.writeText('islet-clipboard-probe');
    return clipboard.readText() === 'islet-clipboard-probe';
  });
  if (clipboardWorks) {
    await island.click('#notes-list .note:nth-child(2) .link:not(.danger)');
    check('copy puts the note on the clipboard', await until(() => app.evaluate(({ clipboard }) => clipboard.readText()), (text) => text.includes('revise Java streams')), 'Interview prep\nrevise Java streams');
    await app.evaluate(({ clipboard }, text) => clipboard.writeText(text), clipboardBefore);
  } else {
    console.log('SKIP  copy check: Windows refuses clipboard access right now (screen locked)');
  }

  await island.click('#notes-list .note:nth-child(2) .link.danger');
  check('first delete click asks to confirm', await island.textContent('#notes-list .note:nth-child(2) .link.danger'), 'Delete?');
  check('nothing is deleted yet', saved().length, 2);
  await island.click('#notes-list .note:nth-child(2) .link.danger');
  check('second click deletes the note', await until(saved, (texts) => texts.length === 1), ['Call the bank before 5 pm']);

  await island.keyboard.press('Escape');
  await until(layer, (value) => value === 'compact');
  const ownsShortcut = await app.evaluate(({ globalShortcut }) => globalShortcut.isRegistered('CommandOrControl+Alt+N'));
  if (ownsShortcut) check('hint names the shortcut', await island.textContent('#note-hint'), (text) => text.includes('Ctrl+Alt+N from any app'));
  else check('hint leaves out a shortcut another app holds', await island.textContent('#note-hint'), (text) => !text.includes('Ctrl+Alt+N'));
  await island.mouse.move(10, 400);
  const pressed = ownsShortcut ? spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(here, 'press-keys.ps1'), '-Keys', 'ctrl-alt-n'], { windowsHide: true, encoding: 'utf8' }) : { status: 3, stdout: 'shortcut held by the installed Islet' };
  if (pressed.status === 3) {
    console.log(`SKIP  ctrl+alt+n checks: ${pressed.stdout.trim()}, so no keys were sent`);
    await island.evaluate(() => window.island.addNote('Typed straight after the shortcut'));
  } else {
    check('ctrl+alt+n opens notes from anywhere', await until(layer, (value) => value === 'panel'), 'panel');
    check('the island window really has focus', await until(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().endsWith('index.html')).isFocused()), Boolean), true);
    check('cursor is in the note box', await until(activeId, (id) => id === 'note-input'), 'note-input');
    await island.keyboard.type('Typed straight after the shortcut');
    await island.keyboard.press('Enter');
  }
  check('shortcut note is saved', await until(saved, (texts) => texts.length === 2), ['Typed straight after the shortcut', 'Call the bank before 5 pm']);

  await app.close();
  ({ app, island } = await launch());
  check('notes survive a restart', await island.$$eval('#notes-list .note-text', (items) => items.map((item) => item.textContent)), ['Typed straight after the shortcut', 'Call the bank before 5 pm']);
} finally {
  await app.close();
  rmSync(sandbox, { recursive: true, force: true });
}

process.exit(failed ? 1 : 0);

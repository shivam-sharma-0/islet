import { _electron as electron } from 'playwright-core';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startCodex } from './codex-client.mjs';
import { windowWithPage } from './windows.mjs';
process.env.ISLET_HOOK_CHANNEL = 'e2e';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const realHome = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
const sandbox = mkdtempSync(path.join(os.tmpdir(), 'islet-codex-'));
const codexHome = path.join(sandbox, 'home');
const workspace = path.join(sandbox, 'islet-codex-work');
const hooksFile = path.join(codexHome, 'hooks.json');
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let failed = false;
function check(label, actual, expected) {
  const ok = typeof expected === 'function' ? expected(actual) : JSON.stringify(actual) === JSON.stringify(expected);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${ok ? '' : `  got ${JSON.stringify(actual).slice(0, 300)}`}`);
  if (!ok) failed = true;
}

async function until(read, accept, timeout = 90000) {
  const end = Date.now() + timeout;
  let value = await read();
  while (!accept(value) && Date.now() < end) {
    await wait(250);
    value = await read();
  }
  return value;
}

function smallModel() {
  try {
    const cache = JSON.parse(readFileSync(path.join(realHome, 'models_cache.json'), 'utf8'));
    const listed = (cache.models ?? []).filter((model) => model.visibility === 'list').map((model) => model.slug);
    return listed.find((slug) => /luna|mini/i.test(slug)) ?? listed[0];
  } catch {
    return undefined;
  }
}

mkdirSync(codexHome);
mkdirSync(workspace);
copyFileSync(path.join(realHome, 'auth.json'), path.join(codexHome, 'auth.json'));
const model = smallModel();
writeFileSync(path.join(codexHome, 'config.toml'), `${model ? `model = "${model}"\n` : ''}model_reasoning_effort = "low"\n\n[windows]\nsandbox = "unelevated"\n`);

const env = { ...process.env, ISLET_CODEX_HOOKS: hooksFile, ISLET_CLAUDE_SETTINGS: path.join(sandbox, 'claude-settings.json') };
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({ executablePath: path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe'), args: [root], env });
const island = await windowWithPage(app, 'index.html');
await island.waitForSelector('#island');
await wait(800);
const layer = () => island.getAttribute('#island', 'data-layer');
const state = () => island.evaluate(() => window.island.getAssistantState());
const codexSession = (current) => current.sessions.find((session) => session.source === 'codex');
const repliesBefore = (await island.evaluate(() => window.island.getSettings())).replyFromIsland;
let codex;
let clientApprovals = 0;

async function newThread() {
  ({ thread: { id: threadId } } = await codex.request('thread/start', { cwd: workspace, approvalPolicy: 'on-request', sandbox: 'read-only' }));
}

async function turn(text) {
  const done = codex.waitFor((message) => message.method === 'turn/completed', 240000);
  await codex.request('turn/start', { threadId, input: [{ type: 'text', text, text_elements: [] }] });
  return done;
}

let threadId;
try {
  await island.mouse.move(await island.evaluate(() => window.innerWidth / 2), 4);
  await wait(400);
  await island.click('#island');
  await island.click('.tab[data-page="settings"]');
  await wait(400);
  check('codex row says not connected', await island.textContent('#codex-toggle'), 'Connect');
  await island.click('#codex-toggle');
  await until(() => island.textContent('#codex-toggle'), (text) => text === 'Disconnect', 5000);
  check('connected codex asks to trust the hooks', await island.textContent('#codex-status'), (text) => text.includes('/hooks'));
  const written = JSON.parse(readFileSync(hooksFile, 'utf8'));
  check('connect writes codex hooks', Object.keys(written.hooks ?? {}).sort(), ['PermissionRequest', 'PostToolUse', 'SessionEnd', 'SessionStart', 'Stop', 'UserPromptSubmit']);
  check('codex hook command passes the codex source', written.hooks.PermissionRequest[0].hooks[0].command, (command) => command.startsWith("& '") && command.endsWith("/helper/bin/IsletHook.exe' codex"));
  await island.keyboard.press('Escape');

  codex = startCodex({ codexHome });
  await codex.ready();
  const listed = await codex.request('hooks/list', { cwds: [workspace] });
  const ours = JSON.parse(JSON.stringify(listed)).data?.[0]?.hooks?.filter((hook) => String(hook.command).includes('IsletHook.exe')) ?? [];
  check('codex sees all six islet hooks', ours.length, 6);
  appendFileSync(path.join(codexHome, 'config.toml'), `\n${ours.map((hook) => `[hooks.state.${JSON.stringify(hook.key)}]\ntrusted_hash = ${JSON.stringify(hook.currentHash)}\n`).join('\n')}`);
  codex.stop();

  codex = startCodex({
    codexHome,
    onRequest(message) {
      if (/requestApproval/.test(message.method)) clientApprovals += 1;
      return { decision: 'decline' };
    },
  });
  await codex.ready();
  await newThread();

  const allowed = turn('Create a folder named islet-codex-allowed by running the shell command mkdir islet-codex-allowed. The sandbox is read-only, so request escalated permissions for it right away instead of trying it in the sandbox first. Then reply with the word DONE.');
  check('codex approval card appears', await until(layer, (value) => value === 'approval'), 'approval');
  check('card names codex', await island.textContent('#approval-title'), 'Codex needs approval');
  check('card shows the codex command', await island.textContent('#approval-command'), (text) => text.includes('mkdir islet-codex-allowed'));
  check('codex session is tracked', (codexSession(await state())?.project), 'islet-codex-work');
  check('codex pill shows in the compact island', await island.$eval('#codex-pill', (pill) => [pill.hidden, pill.dataset.status]), [false, 'attention']);
  await island.click('#approval-allow');
  check('codex finished notice appears', await until(layer, (value) => value === 'notice'), 'notice');
  check('notice names codex', await island.textContent('#notice-title'), 'Codex finished · islet-codex-work');
  await allowed;
  check('codex ran the command after allow', existsSync(path.join(workspace, 'islet-codex-allowed')), true);
  check('islet answered, not the client', clientApprovals, 0);

  await until(layer, (value) => value !== 'notice', 10000);
  await newThread();
  const denied = turn('Create a folder named islet-codex-denied by running the shell command mkdir islet-codex-denied. The sandbox is read-only, so request escalated permissions for it right away instead of trying it in the sandbox first. Then reply with the word DONE.');
  check('second codex card appears', await until(layer, (value) => value === 'approval'), 'approval');
  await island.click('#approval-note-toggle');
  await island.fill('#approval-note-input', 'Do not run anything. Reply with the single word DECLINED.');
  await island.click('#approval-note button[type="submit"]');
  let finished = false;
  denied.then(() => (finished = true));
  while (!finished) {
    if ((await layer()) === 'approval') await island.click('#approval-deny');
    await wait(250);
  }
  check('denied codex command did not run', existsSync(path.join(workspace, 'islet-codex-denied')), false);
  check('codex followed the note', codexSession(await state())?.turns.at(-1)?.reply, (reply) => /DECLINED/.test(reply ?? ''));

  await island.evaluate(() => window.island.setSetting('replyFromIsland', true));
  await until(layer, (value) => value !== 'notice', 10000);
  await newThread();
  const replied = turn('Reply with the single word APPLE.');
  const replyNotice = () => island.$eval('#layer-notice', (notice) => notice.classList.contains('active') && notice.classList.contains('can-reply'));
  check('codex notice offers a reply', await until(replyNotice, Boolean), true);
  await island.click('#island');
  check('codex chat shows the reply box', await until(() => island.isVisible('#chat-reply'), Boolean, 3000), true);
  await island.fill('#chat-reply-input', 'Now reply with the single word PINEAPPLE.');
  await island.click('#chat-reply-form button[type="submit"]');
  const answered = (current) => codexSession(current)?.turns.some((item) => item.prompt.includes('PINEAPPLE') && /PINEAPPLE/.test(item.reply));
  check('codex answered the island reply', answered(await until(state, answered)), true);
  await island.keyboard.press('Escape');
  await replied;

  await island.click('#island');
  await island.click('.tab[data-page="settings"]');
  await wait(300);
  await island.click('#codex-toggle');
  await until(() => island.textContent('#codex-toggle'), (text) => text === 'Connect', 5000);
  check('disconnect removes the codex hooks', JSON.parse(readFileSync(hooksFile, 'utf8')).hooks, undefined);
} finally {
  await island.evaluate((value) => window.island.setSetting('replyFromIsland', value), repliesBefore).catch(() => {});
  codex?.stop();
  await app.close();
  await wait(500);
  rmSync(sandbox, { recursive: true, force: true });
}

process.exit(failed ? 1 : 0);

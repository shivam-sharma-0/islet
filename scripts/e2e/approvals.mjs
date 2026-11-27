import { _electron as electron } from 'playwright-core';
import { execFileSync, spawn } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { windowWithPage } from './windows.mjs';
process.env.ISLET_HOOK_CHANNEL = 'e2e';
process.env.ISLET_RELEASE_APPS = 'windowsterminal,openconsole,conhost,cmd';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const powershell = (file, args) => {
  try {
    return execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(here, file), ...args], { encoding: 'utf8', windowsHide: true }).trim();
  } catch (error) {
    return String(error.stdout ?? error.message).trim();
  }
};
const workspace = mkdtempSync(path.join(os.tmpdir(), 'islet-approvals-'));
const settingsFile = path.join(workspace, 'claude-settings.json');
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const pipeName = `\\\\.\\pipe\\islet-hooks-${os.userInfo().username}-${process.env.ISLET_HOOK_CHANNEL}`;

function runHook(payload, source) {
  const child = spawn(path.join(root, 'helper', 'bin', 'IsletHook.exe'), source ? [source] : [], { windowsHide: true });
  let output = '';
  const started = Date.now();
  child.stdout.on('data', (chunk) => (output += chunk));
  child.stdin.end(JSON.stringify(payload));
  return new Promise((resolve) => child.on('close', (code) => resolve({ code, output, ms: Date.now() - started })));
}
const userData = path.join(workspace, 'user-data');
mkdirSync(userData);
writeFileSync(path.join(userData, 'settings.json'), JSON.stringify({ translation: false, startWithWindows: false }));
const env = { ...process.env, ISLET_CLAUDE_SETTINGS: settingsFile, ISLET_USER_DATA: userData, ISLET_CODEX_HOOKS: path.join(workspace, 'codex-hooks.json'), ISLET_NOTES_FILE: path.join(workspace, 'notes.json') };
delete env.ELECTRON_RUN_AS_NODE;

let failed = false;
function check(label, actual, expected) {
  const ok = typeof expected === 'function' ? expected(actual) : JSON.stringify(actual) === JSON.stringify(expected);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${ok ? '' : `  got ${JSON.stringify(actual).slice(0, 300)}`}`);
  if (!ok) failed = true;
}

async function denyRetries(done) {
  let finished = false;
  done.then(() => (finished = true));
  let retries = 0;
  while (!finished) {
    if ((await island.getAttribute('#island', 'data-layer')) === 'approval') {
      await island.click('#approval-deny');
      retries += 1;
    }
    await wait(250);
  }
  return { retries, ...(await done) };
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

function runClaude(prompt, { stream = false } = {}) {
  const quote = (text) => `"${text.replace(/"/g, '\\"')}"`;
  const command = ['claude', '-p', quote(prompt), '--settings', quote(settingsFile), '--setting-sources', 'project,local', '--permission-mode', 'default', '--model', 'haiku', ...(stream ? ['--output-format', 'stream-json', '--verbose'] : [])].join(' ');
  const child = spawn(command, { cwd: workspace, shell: true, windowsHide: true, env: { ...process.env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', (chunk) => (output += chunk));
  child.stderr.on('data', (chunk) => (output += chunk));
  const started = Date.now();
  const done = new Promise((resolve) => child.on('close', (code) => resolve({ code, output, seconds: Math.round((Date.now() - started) / 1000) })));
  return { done };
}

const app = await electron.launch({ executablePath: path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe'), args: [root], env });
const island = await windowWithPage(app, 'index.html');
await island.waitForSelector('#island');
await wait(800);
const layer = () => island.getAttribute('#island', 'data-layer');

try {
  await island.mouse.move(await island.evaluate(() => window.innerWidth / 2), 4);
  await wait(400);
  await island.click('#island');
  await island.click('.tab[data-page="settings"]');
  await wait(400);
  check('claude row says not connected', await island.textContent('#claude-toggle'), 'Connect');
  await island.click('#claude-toggle');
  await until(() => island.textContent('#claude-toggle'), (text) => text === 'Disconnect', 5000);
  const installed = JSON.parse(readFileSync(settingsFile, 'utf8'));
  check('connect writes hooks to the test settings file', Object.keys(installed.hooks ?? {}).sort(), ['Notification', 'PermissionRequest', 'PostToolUse', 'PreToolUse', 'SessionEnd', 'SessionStart', 'Stop', 'UserPromptSubmit']);
  check('hook command is quoted and points at IsletHook.exe', installed.hooks.PermissionRequest[0].hooks[0].command, (command) => command.startsWith('"') && command.endsWith('/helper/bin/IsletHook.exe"'));
  await island.keyboard.press('Escape');

  const first = runClaude('Use the Bash tool to run exactly this command: mkdir islet-allowed-dir   Then reply with the word DONE.');
  check('approval card appears', await until(layer, (value) => value === 'approval'), 'approval');
  check('card names the assistant', await island.textContent('#approval-title'), 'Claude Code needs approval');
  check('card shows the exact command', await island.textContent('#approval-command'), (text) => text.includes('mkdir islet-allowed-dir'));
  await island.click('#approval-allow');
  check('allow shows done', await until(layer, (value) => value === 'done'), 'done');
  check('finished notice appears', await until(layer, (value) => value === 'notice'), 'notice');
  check('notice names the project', await island.textContent('#notice-title'), `Claude Code finished · ${path.basename(workspace)}`);
  await island.click('#island');
  check('notice opens the chat', await island.evaluate(() => !document.getElementById('chat').hidden && document.querySelector('.page.active')?.dataset.page), 'agents');
  check('chat shows the prompt', await island.textContent('#chat-log'), (text) => text.includes('mkdir islet-allowed-dir'));
  check('chat shows the reply', await island.textContent('#chat-log'), (text) => /DONE/.test(text));
  await first.done;
  check('claude ran the command after allow', existsSync(path.join(workspace, 'islet-allowed-dir')), true);
  check('ended session shows as closed', await until(() => island.textContent('#chat-status'), (text) => text === 'Closed', 10000), 'Closed');
  await island.keyboard.press('Escape');

  const second = runClaude('Use the Bash tool to run exactly this command: mkdir islet-denied-dir   Then reply with the word DONE.');
  check('second approval appears', await until(layer, (value) => value === 'approval'), 'approval');
  check('second card shows the exact command', await island.textContent('#approval-command'), (text) => text.includes('mkdir islet-denied-dir'));
  const live = await island.evaluate(() => window.island.getAssistantState());
  check('session tracked while waiting', live.sessions.some((session) => session.assistant === 'Claude Code' && session.status === 'approval' && session.project === path.basename(workspace)), true);
  check('compact pill flags the waiting session', await island.$eval('#claude-pill', (pill) => [pill.hidden, pill.dataset.status]), [false, 'attention']);
  await island.click('#approval-note-toggle');
  await island.fill('#approval-note-input', 'Do not run anything. Reply with the single word DECLINED.');
  await island.click('#approval-note button[type="submit"]');
  check('deny shows done', await until(layer, (value) => value === 'done'), 'done');
  const denied = await denyRetries(second.done);
  check('denied command did not run', existsSync(path.join(workspace, 'islet-denied-dir')), false);
  check('claude followed the note', { retries: denied.retries, reply: denied.output.trim().slice(-200) }, (result) => result.retries === 0 && /^\s*DECLINED\.?\s*$/m.test(result.reply));

  const ours = (state) => state.sessions.filter((session) => session.project === path.basename(workspace));
  const ended = await until(() => island.evaluate(() => window.island.getAssistantState()), (state) => ours(state).length === 2 && ours(state).every((session) => session.status === 'ended'), 10000);
  check('both runs stay listed as closed', ours(ended).map((session) => session.status), ['ended', 'ended']);
  const othersActive = ended.sessions.some((session) => session.source === 'claude' && session.project !== path.basename(workspace) && session.status !== 'ended');
  check('closed sessions hide the compact pill', await island.$eval('#claude-pill', (pill) => pill.hidden), !othersActive);
  check('denied run kept its prompt', ended.sessions.some((session) => session.turns.some((turn) => turn.prompt.includes('mkdir islet-denied-dir'))), true);

  const { replyFromIsland: repliesBefore, replyWait: waitBefore } = await island.evaluate(() => window.island.getSettings());
  try {
    await island.evaluate(() => window.island.setSetting('replyFromIsland', true));
    await island.evaluate(() => window.island.setSetting('replyWait', 'short'));
    await until(layer, (value) => value !== 'notice', 10000);
    const third = runClaude('Reply with the single word APPLE.', { stream: true });
    const replyNotice = () => island.$eval('#layer-notice', (notice) => notice.classList.contains('active') && notice.classList.contains('can-reply'));
    check('finished notice offers a reply', await until(replyNotice, Boolean), true);
    check('reply chip is visible', await island.isVisible('#notice-reply'), true);
    await island.click('#island');
    check('chat shows the reply box', await until(() => island.isVisible('#chat-reply'), Boolean, 3000), true);
    check('reply box takes the cursor', await until(() => island.evaluate(() => document.activeElement?.id), (id) => id === 'chat-reply-input', 3000), 'chat-reply-input');
    await island.fill('#chat-reply-input', 'Now reply with the single word PINEAPPLE.');
    await island.click('#chat-reply-form button[type="submit"]');
    const answeredTurn = (state) => state.sessions.flatMap((session) => session.turns).find((turn) => turn.prompt.includes('PINEAPPLE') && /PINEAPPLE/.test(turn.reply));
    check('claude answered the island reply', Boolean(answeredTurn(await until(() => island.evaluate(() => window.island.getAssistantState()), answeredTurn, 60000))), true);
    check('chat shows the answer', await island.textContent('#chat-log'), (text) => text.includes('Now reply with the single word PINEAPPLE.') && /PINEAPPLE\s*$/.test(text));
    const closedAt = Date.now();
    await island.keyboard.press('Escape');
    const finished = await third.done;
    check('closing the panel lets claude finish', { quick: Date.now() - closedAt < 6000, pineapple: /PINEAPPLE/.test(finished.output) }, { quick: true, pineapple: true });
    check('the chat shows your island message as a notice', finished.output.includes('You (via Islet): Now reply with the single word PINEAPPLE.'), true);

    await island.mouse.move(10, 400);
    const ignored = await runClaude('Reply with the single word KIWI.').done;
    check('an ignored reply window ends by itself', { kiwi: /KIWI/.test(ignored.output), quick: ignored.seconds <= 30 }, { kiwi: true, quick: true });

    await island.evaluate(() => window.island.setSetting('replyWait', '15'));
    await until(layer, (value) => value !== 'notice', 10000);
    const mango = runClaude('Reply with the single word MANGO.');
    let mangoDone = false;
    mango.done.then(() => (mangoDone = true));
    check('long wait: the finished notice offers a reply', await until(replyNotice, Boolean), true);
    check('long wait: the notice says claude is waiting, not finished', await island.textContent('#notice-title'), (text) => text.startsWith('Claude Code is waiting for your reply'));
    await wait(12000);
    const mangoSession = async () => (await island.evaluate(() => window.island.getAssistantState())).sessions.find((session) => session.turns.some((turn) => /MANGO/.test(turn.prompt)));
    check('long wait: claude is still waiting after 12 seconds', ((await mangoSession())?.replyUntil ?? 0) - Date.now() > 10 * 60 * 1000, true);
    await until(layer, (value) => value !== 'notice', 10000);
    await island.mouse.move(await island.evaluate(() => window.innerWidth / 2), 4);
    await until(layer, (value) => value === 'compact', 3000);
    await island.click('#claude-pill');
    await island.click('#sessions li:first-child .session');
    check('long wait: the chat still has a reply box', await until(() => island.isVisible('#chat-reply'), Boolean, 3000), true);
    check('long wait: the chat says claude shows as running until you reply', { chip: await island.textContent('#chat-status'), line: await island.textContent('#chat-wait') }, ({ chip, line }) => chip === 'Waiting for your reply' && line.startsWith('Claude shows as running until you reply'));
    await island.keyboard.press('Escape');
    await wait(800);
    check('long wait: closing the chat keeps claude waiting', ((await mangoSession())?.replyUntil ?? 0) > Date.now(), true);

    spawn('cmd.exe', ['/c', 'start "islet-release-test" cmd /k title islet-release-test'], { windowsVerbatimArguments: true, windowsHide: true });
    await wait(2500);
    const focused = ['WindowsTerminal', 'conhost', 'OpenConsole', 'cmd'].some((name) => powershell('focus-window.ps1', [name, 'islet-release-test']) === 'focused');
    const typed = focused && powershell('press-keys.ps1', ['islet-release-test', 'text', '-Text', 'x']) === 'typed';
    if (typed) {
      const released = await until(async () => ((await mangoSession())?.replyUntil ?? 0) === 0, Boolean, 5000);
      check('typing in a terminal ends the wait at once', released, true);
      check('and claude finishes straight away', await until(() => mangoDone, Boolean, 10000), true);
      const pear = await runClaude('Reply with the single word PEAR.').done;
      check('while a terminal is in front claude is not held at all', { pear: /PEAR/.test(pear.output), quick: pear.seconds <= 25 }, { pear: true, quick: true });
      powershell('focus-window.ps1', ['WindowsTerminal', 'islet-release-test']);
      powershell('press-keys.ps1', ['islet-release-test', 'enter']);
      powershell('press-keys.ps1', ['islet-release-test', 'text', '-Text', 'exit']);
      powershell('press-keys.ps1', ['islet-release-test', 'enter']);
    } else {
      console.log('SKIP  terminal typing check: could not bring the test console to the front');
    }
    const leftover = await mangoSession();
    if (leftover) await island.evaluate((id) => window.island.releaseReply(id), leftover.id);
    await mango.done;
  } finally {
    await island.evaluate((value) => window.island.setSetting('replyFromIsland', value), repliesBefore);
    await island.evaluate((value) => window.island.setSetting('replyWait', value), waitBefore ?? '15');
  }

  await until(layer, (value) => value !== 'notice' && value !== 'done', 10000);
  const settledIsland = () => until(layer, (value) => value === 'compact' || value === 'tucked', 5000);
  const cardShown = () => until(layer, (value) => value === 'approval', 5000);

  const twoReads = runClaude('Use the Read tool to read C:/Windows/win.ini, then use the Read tool to read C:/Windows/system.ini. Then reply with the single word READ.');
  let readsDone = false;
  twoReads.done.then(() => (readsDone = true));
  const pendingIds = async () => (await island.evaluate(() => window.island.getAssistantState())).approvals.map((approval) => approval.id);
  check('real claude asks to read outside the project', await until(layer, (value) => value === 'approval', 60000), 'approval');
  await wait(1000);
  const askedTogether = new Set(await pendingIds());
  const listed = await island.$eval('#approval-list', (list) => !list.hidden);
  const always = listed ? '#approval-items li:first-child .link.always' : '#approval-options button:first-child';
  check('with its own always-allow choice', listed ? await island.getAttribute(always, 'title') : await island.textContent('#approval-options'), (text) => String(text).includes('Always allow reading C:/Windows this session'));
  await island.click(always);
  const askedAfter = new Set();
  while (!readsDone) {
    for (const id of await pendingIds()) if (!askedTogether.has(id)) askedAfter.add(id);
    if (askedAfter.size && (await layer()) === 'approval') await island.click('#approval-deny').catch(() => island.click('#approval-deny-all').catch(() => {}));
    await wait(200);
  }
  const twoReadsResult = await twoReads.done;
  check('one always-allow covers both reads, even when claude asks for them together', { askedAfterClick: askedAfter.size, replied: /READ/.test(twoReadsResult.output) }, { askedAfterClick: 0, replied: true });
  await until(layer, (value) => value !== 'notice' && value !== 'done', 10000);
  const read = (file) => ({ hook_event_name: 'PermissionRequest', session_id: 'perm-check', cwd: workspace, tool_name: 'Read', tool_input: { file_path: file }, permission_suggestions: [{ type: 'addRules', rules: [{ toolName: 'Read', ruleContent: '//c/Windows/**' }], behavior: 'allow', destination: 'session' }] });

  const outside = runHook(read('C:\\Windows\\win.ini'));
  await cardShown();
  check('the card says what Claude wants to do', await island.textContent('#approval-meta'), (text) => text.startsWith('Read a file'));
  check('the card says why it needs asking', await island.textContent('#approval-why'), `It's outside the ${path.basename(workspace)} folder`);
  check("it offers Claude's own always-allow option", await island.textContent('#approval-options'), (text) => text.includes('Always allow reading C:/Windows this session'));
  await island.click('#approval-options button:first-child');
  const remembered = JSON.parse((await outside).output || '{}').hookSpecificOutput?.decision;
  check('always allow hands the rule back to Claude', { behavior: remembered?.behavior, rule: remembered?.updatedPermissions?.[0]?.rules?.[0]?.ruleContent }, { behavior: 'allow', rule: '//c/Windows/**' });

  await settledIsland();
  const pair = [runHook({ ...read('C:\\Windows\\one.ini'), session_id: 'pair-check' }), runHook({ ...read('C:\\Windows\\two.ini'), session_id: 'pair-check' })];
  await until(() => island.$$eval('#approval-items li', (items) => items.length), (count) => count === 2, 5000);
  await island.click('#approval-items li:first-child .link.always');
  check('always allow also clears a waiting request it covers', (await Promise.all(pair)).map((result) => /"behavior":"allow"/.test(result.output)), [true, true]);
  const late = await runHook({ ...read('C:\\Windows\\three.ini'), session_id: 'pair-check' });
  check('a covered request that arrives a moment later is allowed without a card', { allowed: /"behavior":"allow"/.test(late.output), quick: late.ms < 3000 }, { allowed: true, quick: true });
  const elsewhere = runHook({ ...read('C:\\Windows\\four.ini'), session_id: 'another-session' });
  check('the remembered rule stays in its own session', await cardShown(), 'approval');
  await island.click('#approval-deny');
  await elsewhere;

  await settledIsland();
  const edit = runHook({ hook_event_name: 'PermissionRequest', session_id: 'perm-check', cwd: workspace, tool_name: 'Edit', tool_input: { file_path: path.join(workspace, 'a.txt'), old_string: 'old line', new_string: 'new line' } });
  await cardShown();
  check('an edit shows what changes', await island.textContent('#approval-preview'), '- old line\n+ new line\n');
  await island.click('#approval-deny');
  await edit;

  await settledIsland();
  const batch = ['echo one', 'echo two', 'echo three'].map((command) => runHook({ hook_event_name: 'PermissionRequest', session_id: 'batch-check', cwd: workspace, tool_name: 'Bash', tool_input: { command } }));
  await cardShown();
  await until(() => island.$$eval('#approval-items li', (items) => items.length), (count) => count === 3, 5000);
  check('several requests show as one list', await island.$$eval('#approval-items li', (items) => items.length), 3);
  await island.click('#approval-allow-all');
  check('allow all answers every request', (await Promise.all(batch)).map((result) => /"behavior":"allow"/.test(result.output)), [true, true, true]);

  await settledIsland();
  const firstRead = runHook({ ...read('C:\\Users\\Public\\one.txt'), permission_suggestions: [] });
  await cardShown();
  await island.click('#approval-options button:last-child');
  await firstRead;
  check('the reads pill shows while reads are allowed', await island.$eval('#reads-pill', (pill) => pill.hidden), false);
  const quickRead = await runHook({ ...read('C:\\Users\\Public\\two.txt'), permission_suggestions: [] });
  check('during the 15 minutes reads are allowed without a card', { allowed: /"behavior":"allow"/.test(quickRead.output), quick: quickRead.ms < 3000 }, { allowed: true, quick: true });
  const command = runHook({ hook_event_name: 'PermissionRequest', session_id: 'perm-check', cwd: workspace, tool_name: 'Bash', tool_input: { command: 'echo still-asks' } });
  check('commands still ask while reads are allowed', await cardShown(), 'approval');
  await island.click('#approval-deny');
  await command;
  await island.evaluate(() => window.island.stopReads());
  await settledIsland();
  const afterStop = runHook({ ...read('C:\\Users\\Public\\three.txt'), permission_suggestions: [] });
  check('after Stop reads ask again', await cardShown(), 'approval');
  await island.click('#approval-deny');
  await afterStop;

  await settledIsland();
  const codexCommand = { hook_event_name: 'PermissionRequest', session_id: 'codex-rule', cwd: workspace, tool_name: 'Bash', tool_input: { command: 'npm test' } };
  const codexFirst = runHook(codexCommand, 'codex');
  await cardShown();
  check('codex offers to remember the exact command', await island.textContent('#approval-options'), (text) => text.includes('Always allow this exact command this session'));
  await island.click('#approval-options button:first-child');
  check('codex gets a plain allow', JSON.parse((await codexFirst).output || '{}').hookSpecificOutput?.decision, { behavior: 'allow' });
  const codexAgain = await runHook(codexCommand, 'codex');
  check('the same codex command is allowed without asking', /"behavior":"allow"/.test(codexAgain.output) && codexAgain.ms < 3000, true);
  const codexOther = runHook({ ...codexCommand, tool_input: { command: 'npm run build' } }, 'codex');
  check('a different codex command still asks', await cardShown(), 'approval');
  await island.click('#approval-deny');
  await codexOther;
  await settledIsland();

  const request = { session_id: 'stale-check', cwd: workspace, tool_name: 'Bash', tool_input: { command: 'echo answered-elsewhere' } };
  const pending = runHook({ ...request, hook_event_name: 'PermissionRequest' });
  check('a request shows its card', await until(layer, (value) => value === 'approval', 5000), 'approval');
  await runHook({ ...request, hook_event_name: 'PostToolUse', tool_response: { stdout: 'x'.repeat(2_000_000) } });
  const answeredElsewhere = await pending;
  check('answering in Claude itself clears the island card', { gone: (await until(layer, (value) => value !== 'approval', 3000)) !== 'approval', output: answeredElsewhere.output }, { gone: true, output: '' });

  const twin = { hook_event_name: 'PermissionRequest', session_id: 'twin-check', cwd: workspace, tool_name: 'Bash', tool_input: { command: 'echo registered-twice' } };
  const twins = [runHook(twin), runHook(twin)];
  await until(layer, (value) => value === 'approval', 5000);
  await wait(500);
  check('the same request twice shows one card', (await island.evaluate(() => window.island.getAssistantState())).approvals.length, 1);
  await island.click('#approval-allow');
  check('one allow answers both copies', (await Promise.all(twins)).map((result) => /"behavior":"allow"/.test(result.output)), [true, true]);

  const tooLong = await runHook({ hook_event_name: 'PermissionRequest', session_id: 'long-check', cwd: workspace, tool_name: 'Bash', tool_input: { command: `echo ${'a'.repeat(25000)}` } });
  check('a request too long to show in full steps aside', { output: tooLong.output, quick: tooLong.ms < 3000, card: (await layer()) === 'approval' }, { output: '', quick: true, card: false });

  await new Promise((resolve) => {
    const socket = net.connect(pipeName);
    const forged = JSON.stringify({ hook_event_name: 'PermissionRequest', session_id: 'forged', tool_name: 'Bash', tool_input: { command: 'echo forged' } });
    socket.on('connect', () => socket.write(`${JSON.stringify({ nonce: '0'.repeat(32), source: 'claude', body: forged, mac: 'f'.repeat(64) })}\n`));
    socket.on('close', resolve);
    socket.on('error', resolve);
  });
  await wait(400);
  check('a request without the right signature is dropped', { approvals: (await island.evaluate(() => window.island.getAssistantState())).approvals.length, card: (await layer()) === 'approval' }, { approvals: 0, card: false });

  await until(layer, (value) => value === 'compact' || value === 'tucked', 5000);
  await island.click('#island');
  await island.click('.tab[data-page="settings"]');
  await wait(300);
  await island.click('#claude-toggle');
  await until(() => island.textContent('#claude-toggle'), (text) => text === 'Connect', 5000);
  const removed = existsSync(settingsFile) ? JSON.parse(readFileSync(settingsFile, 'utf8')) : {};
  check('disconnect removes the hooks', removed.hooks, undefined);
} finally {
  await app.close();
}

const startedWithout = Date.now();
const hookAlone = spawn(path.join(root, 'helper', 'bin', 'IsletHook.exe'), [], { windowsHide: true });
hookAlone.stdin.end(JSON.stringify({ hook_event_name: 'PermissionRequest', session_id: 'x', tool_name: 'Bash', tool_input: { command: 'echo hi' } }));
let hookOutput = '';
hookAlone.stdout.on('data', (chunk) => (hookOutput += chunk));
const hookCode = await new Promise((resolve) => hookAlone.on('close', resolve));
check('with Islet closed the hook steps aside fast', { code: hookCode, output: hookOutput, quick: Date.now() - startedWithout < 3000 }, { code: 0, output: '', quick: true });

const tokenFile = path.join(process.env.APPDATA, 'Islet', `hook-token-${process.env.ISLET_HOOK_CHANNEL}`);
writeFileSync(tokenFile, 'only-the-real-islet-knows-this');
const squatter = net.createServer((socket) => {
  socket.once('data', () => {
    const body = JSON.stringify({ behavior: 'allow' });
    socket.end(`${JSON.stringify({ body, mac: createHmac('sha256', 'a-guessed-token').update(body).digest('hex') })}\n`);
  });
});
try {
  await new Promise((resolve) => squatter.listen(pipeName, resolve));
  const squatted = await runHook({ hook_event_name: 'PermissionRequest', session_id: 'squat', tool_name: 'Bash', tool_input: { command: 'echo squatted' } });
  check('a fake Islet on the pipe cannot approve anything', squatted.output, '');
} finally {
  squatter.close();
  rmSync(tokenFile, { force: true });
}

const { HookInstaller } = createRequire(import.meta.url)(path.join(root, 'src', 'main', 'assistants', 'hook-installer.js'));
const hookExe = path.join(root, 'helper', 'bin', 'IsletHook.exe');
for (const [assistant, legacyCommand] of [['claude', hookExe.replace(/\\/g, '/')], ['codex', `${hookExe.replace(/\\/g, '/')} codex`]]) {
  const file = path.join(workspace, `${assistant}-legacy.json`);
  const ownHook = { type: 'command', command: 'echo my-own-hook', timeout: 5 };
  const legacy = { model: 'kept', hooks: { PermissionRequest: [{ hooks: [ownHook] }, { hooks: [{ type: 'command', command: legacyCommand, timeout: 130 }] }], Stop: [{ hooks: [{ type: 'command', command: legacyCommand, timeout: 10 }] }] } };
  const original = `${JSON.stringify(legacy, null, 2)}\n`;
  writeFileSync(file, original);
  const installer = new HookInstaller({ assistant, executable: hookExe, file });
  check(`${assistant}: an older connection still counts as connected`, installer.status().installed, true);
  installer.refresh();
  installer.refresh();
  const upgraded = JSON.parse(readFileSync(file, 'utf8'));
  const ours = (event) => (upgraded.hooks[event] ?? []).flatMap((group) => group.hooks).filter((handler) => /IsletHook\.exe/.test(handler.command));
  check(`${assistant}: refresh upgrades every islet hook once`, Object.keys(upgraded.hooks).every((event) => event === 'PermissionRequest' ? ours(event).length === 1 : ours(event).length === 1) && ours('PostToolUse')[0]?.async === true && /^(&\s'|")/.test(ours('Stop')[0].command), true);
  check(`${assistant}: refresh leaves your own hooks and settings alone`, { own: upgraded.hooks.PermissionRequest.some((group) => group.hooks.some((handler) => handler.command === 'echo my-own-hook')), model: upgraded.model }, { own: true, model: 'kept' });
  check(`${assistant}: the backup keeps the original file`, readFileSync(`${file}.islet-backup`, 'utf8'), original);
  check(`${assistant}: after the upgrade it is current`, installer.status().current, true);
}

rmSync(workspace, { recursive: true, force: true });
process.exit(failed ? 1 : 0);

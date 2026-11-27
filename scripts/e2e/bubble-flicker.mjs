import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const { TranslationController } = createRequire(import.meta.url)(path.join(root, 'src', 'main', 'translation-controller.js'));
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const KEY_MS = 90;

let failed = false;
function check(label, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${ok ? '' : `  got ${JSON.stringify(actual)}`}`);
  if (!ok) failed = true;
}

function field(options = {}) {
  const events = [];
  const polished = [];
  const values = { translation: true, sourceLanguage: 'auto', targetLanguage: 'en', replaceOnCtrlEnter: false, savePhrases: false, improveWriting: false, ...options };
  const controller = new TranslationController({
    translator: {
      translate: async (text) => `EN(${text})`,
      polish: async (text) => {
        polished.push(text);
        return text.replace('to office', 'to the office').replace('send you report', 'send you the report');
      },
      cached: () => null,
      cachedPolish: () => null,
    },
    history: { items: [], add() {} },
    settings: { get: (key) => values[key] },
    helper: { arm() {}, replace() {} },
    publish: (update) => events.push(update.mode === 'polish' && update.kind === 'translation' ? 'better' : update.kind),
    notify() {},
    toDip: (rect) => rect,
  });
  let text = '';
  const show = (keys = {}) => controller.onField({ key: 'box', text, bounds: { x: 0, y: 0, width: 100, height: 20 }, typed: false, erased: false, ...keys });
  return {
    events,
    polished,
    async type(more) {
      for (const char of more) {
        text += char;
        show({ typed: true });
        await wait(KEY_MS);
      }
    },
    async erase(count) {
      for (let i = 0; i < count; i += 1) {
        text = text.slice(0, -1);
        show({ erased: true });
        await wait(KEY_MS);
      }
    },
    async send() {
      text = '';
      show({ erased: true });
      await wait(50);
    },
    async appear(ghost, keys = {}) {
      text = ghost;
      show(keys);
      await wait(1500);
    },
    async typeOver(first) {
      text = first;
      show({ typed: true });
      await wait(KEY_MS);
    },
    shown: () => events.filter((kind) => kind === 'listening').length,
    cleared: () => events.filter((kind) => kind === 'clear').length,
    stop: () => controller.reset(),
  };
}

const yes = field();
await yes.type('yes');
await wait(1500);
check('typing "yes" never opens the bubble', yes.shown(), 0);
yes.stop();

const pausedMidWord = field();
await pausedMidWord.type('ye');
await wait(2000);
check('pausing on an unfinished "ye" does not open it', pausedMidWord.shown(), 0);
await pausedMidWord.type('s');
await wait(1500);
check('and finishing it as "yes" keeps it closed', pausedMidWord.events, []);
pausedMidWord.stop();

const finishedWord = field();
await finishedWord.type('ye ');
check('"ye" followed by a space does open it', finishedWord.shown(), 1);
finishedWord.stop();

const english = field();
await english.type('workflow is ready, send the mail to kind people who hold the pending items');
await wait(1500);
check('an English sentence full of Hinglish-looking prefixes never opens it', english.shown(), 0);
english.stop();

const hinglish = field();
await hinglish.type('ye bug fix karo aur workflow bhi check karna');
check('a Hinglish sentence opens the bubble once', hinglish.shown(), 1);
check('and it never closes while typing', hinglish.cleared(), 0);
await hinglish.erase(6);
await hinglish.type('karo please');
check('backspacing and retyping a word keeps it open', hinglish.cleared(), 0);
await wait(1500);
check('it is still open after a pause', hinglish.cleared(), 0);
await hinglish.send();
check('sending clears it straight away', hinglish.cleared(), 1);
await hinglish.type('thanks, looks good');
await wait(1500);
check('the next English message does not reopen it', hinglish.shown(), 1);
hinglish.stop();

const suggestion = field();
await suggestion.appear('haan ye mode banao, pehle yahi karo');
check("Claude's suggested reply (not typed) is not translated", suggestion.events, []);
await suggestion.typeOver('m');
await suggestion.type('ujhe ye kaam kal tak chahiye');
check('typing over the suggestion translates what you typed', suggestion.shown(), 1);
await suggestion.send();
await suggestion.appear('haan theek hai, aage badho');
check('a new suggestion after sending does not reopen it', suggestion.shown(), 1);
suggestion.stop();

const placeholder = field();
await placeholder.type('ye wala code check karo ');
await placeholder.erase(24);
await placeholder.appear('Queue another message…', { erased: true });
check('a placeholder that shows up after deleting everything is ignored', { shown: placeholder.shown(), cleared: placeholder.cleared() }, { shown: 1, cleared: 1 });
placeholder.stop();

const draft = field();
await draft.appear('kal ka plan bhi bata dena');
check('an old draft in a box you click into is not translated until you type', draft.shown(), 0);
await draft.type(' please');
check('it is translated once you add to it', draft.shown(), 1);
draft.stop();

const better = field({ improveWriting: true });
await better.type('I am going to office tomorrow and will send you report');
check('English is never shown as "listening" while you type', better.events, []);
await wait(1800);
check('after a pause it offers better English', better.events, ['better']);
check('it asked only once for the whole sentence', better.polished.length, 1);
better.stop();

const fine = field({ improveWriting: true });
await fine.type('Please remove the music and keep only the notes.');
await wait(1800);
check('a sentence that is already fine shows nothing', fine.events, []);
fine.stop();

const short = field({ improveWriting: true });
await short.type('ok thanks');
await wait(1800);
check('two-word replies are not sent for improving', { events: short.events, asked: short.polished.length }, { events: [], asked: 0 });
short.stop();

const off = field({ improveWriting: false });
await off.type('I am going to office tomorrow');
await wait(1800);
check('with the setting off English is left alone', { events: off.events, asked: off.polished.length }, { events: [], asked: 0 });
off.stop();

const paused = field();
await paused.type('theek hai');
await wait(1200);
check('a short Hinglish phrase still opens after a pause', paused.shown(), 1);
check('and asks for a translation', paused.events.includes('translation'), true);
paused.stop();

process.exit(failed ? 1 : 0);

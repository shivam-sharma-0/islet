const languages = require('./languages');

const PAUSE_AFTER_WORD_MS = 600;
const PAUSE_MID_WORD_MS = 900;
const POLISH_PAUSE_MS = 1200;
const MIN_POLISH_WORDS = 3;
const WHILE_TYPING_EVERY_MS = 2500;
const MIN_NEW_WORDS_WHILE_TYPING = 2;
const LEAVE_AFTER_MS = 1500;
const HIDE_AFTER_MS = 900;
const ERROR_RETRY_MS = 4000;

const normalize = (text) => (text ?? '').trim().split(/\s+/).join(' ');
const plain = (text) => normalize(text).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const wordCount = (text) => (normalize(text) ? normalize(text).split(' ').length : 0);
const endsWord = (text) => /[\s.,!?;:]$/.test(text);

function isDeletion(before, after) {
  if (after.length >= before.length) return false;
  let start = 0;
  while (start < after.length && before[start] === after[start]) start += 1;
  let end = 0;
  while (end < after.length - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end += 1;
  return start + end === after.length;
}

class TranslationController {
  constructor({ translator, history, settings, helper, publish, notify, toDip, log = () => {} }) {
    this.log = log;
    this.translator = translator;
    this.history = history;
    this.settings = settings;
    this.helper = helper;
    this.publish = publish;
    this.notify = notify;
    this.toDip = toDip;
    this.saved = new Set();
    this.visible = false;
    this.armed = false;
    this.reset();
  }

  pair() {
    return { from: this.settings.get('sourceLanguage'), to: this.settings.get('targetLanguage') };
  }

  target() {
    return this.settings.get('targetLanguage');
  }

  matches(text, settled = true) {
    const keep = this.visible && this.mode === 'translate';
    return languages.looksLike(this.settings.get('sourceLanguage'), text, { keep, exclude: this.target(), settled });
  }

  modeFor(text, settled = true) {
    if (!text || !text.trim()) return null;
    if (this.matches(text, settled)) return 'translate';
    const words = settled ? wordCount(text) : languages.finishedWords(text);
    if (this.settings.get('improveWriting') && words >= MIN_POLISH_WORDS && languages.writtenIn(this.target(), text)) return 'polish';
    return null;
  }

  reset() {
    clearTimeout(this.pauseTimer);
    clearTimeout(this.typingTimer);
    clearTimeout(this.leaveTimer);
    clearTimeout(this.hideTimer);
    this.typingTimer = null;
    this.hideTimer = null;
    this.fieldKey = null;
    this.currentText = null;
    this.ghost = false;
    this.mode = null;
    this.requestedText = null;
    this.lastSource = null;
    this.lastMode = null;
    this.translation = null;
    this.bounds = null;
    if (this.visible) this.publish({ kind: 'clear' });
    this.visible = false;
    this.updateArm();
  }

  updateArm() {
    const armed = Boolean(this.visible && this.settings.get('replaceOnCtrlEnter') && this.settings.get('translation'));
    if (armed === this.armed) return;
    this.armed = armed;
    this.helper.arm(armed);
  }

  onField(field) {
    clearTimeout(this.leaveTimer);
    if (!this.settings.get('translation')) return this.reset();
    if (field.key !== this.fieldKey) {
      this.reset();
      this.fieldKey = field.key;
    }

    this.terminal = Boolean(field.terminal);
    const bounds = this.toDip(field.bounds);
    const moved = JSON.stringify(bounds) !== JSON.stringify(this.bounds);
    this.bounds = bounds;
    const changed = field.text !== this.currentText;

    if (changed) {
      const wasGhost = this.ghost;
      this.ghost = Boolean(field.text.trim()) && !this.madeByUser(this.currentText ?? '', field);
      if (!field.text.trim() || (this.ghost && !wasGhost)) this.saveSent();
      this.currentText = field.text;
      if (this.visible && this.translation && normalize(field.text) !== normalize(this.requestedText)) {
        this.translation = null;
        this.publish({ kind: 'stale', original: this.currentText });
      }
    } else if (moved && this.visible) {
      this.publish({ kind: 'move' });
    }

    this.evaluate(changed);
  }

  madeByUser(previous, field) {
    if (field.typed === undefined || field.typed) return true;
    if (this.ghost || !previous) return false;
    return field.text.startsWith(previous) || (field.erased && isDeletion(previous, field.text));
  }

  evaluate(changed) {
    const text = this.ghost ? '' : (this.currentText ?? '');
    const mode = this.modeFor(text, false);
    if (!mode) {
      clearTimeout(this.pauseTimer);
      clearTimeout(this.typingTimer);
      this.typingTimer = null;
      if (this.visible && !text.trim()) this.hide();
      else if (this.visible) this.hideTimer ??= setTimeout(() => {
        this.hideTimer = null;
        if (!this.modeFor(this.ghost ? '' : this.currentText, false)) this.hide();
      }, HIDE_AFTER_MS);
      this.updateArm();
      return;
    }

    clearTimeout(this.hideTimer);
    this.hideTimer = null;
    this.mode = mode;
    this.lastSource = text.trim();
    this.lastMode = mode;
    if (mode === 'translate' && !this.visible) {
      this.visible = true;
      this.publish({ kind: 'listening', original: text, mode });
    }
    this.updateArm();
    if (changed) this.schedule();
  }

  hide() {
    clearTimeout(this.hideTimer);
    this.hideTimer = null;
    clearTimeout(this.pauseTimer);
    this.visible = false;
    this.translation = null;
    this.publish({ kind: 'clear' });
    this.updateArm();
  }

  onNone() {
    clearTimeout(this.leaveTimer);
    this.leaveTimer = setTimeout(() => this.reset(), LEAVE_AFTER_MS);
  }

  schedule() {
    if (normalize(this.currentText) === normalize(this.requestedText)) return;
    clearTimeout(this.pauseTimer);
    if (this.mode === 'polish') {
      clearTimeout(this.typingTimer);
      this.typingTimer = null;
      this.pauseTimer = setTimeout(() => this.request(), POLISH_PAUSE_MS);
      return;
    }
    this.pauseTimer = setTimeout(() => this.request(), endsWord(this.currentText) ? PAUSE_AFTER_WORD_MS : PAUSE_MID_WORD_MS);
    this.typingTimer ??= setTimeout(() => {
      this.typingTimer = null;
      if (wordCount(this.currentText) - wordCount(this.requestedText) >= MIN_NEW_WORDS_WHILE_TYPING) this.request();
    }, WHILE_TYPING_EVERY_MS);
  }

  ask(mode, text) {
    return mode === 'polish' ? this.translator.polish(text, this.target()) : this.translator.translate(text, this.pair());
  }

  async request() {
    const key = this.fieldKey;
    const text = this.currentText;
    if (this.ghost || !text || normalize(text) === normalize(this.requestedText)) return;
    const mode = this.modeFor(text);
    if (!mode) return;
    clearTimeout(this.pauseTimer);
    this.requestedText = text;

    try {
      const result = await this.ask(mode, text);
      this.log('controller: result', mode, `sameField=${key === this.fieldKey}`, `visible=${this.visible}`);
      if (key !== this.fieldKey || this.ghost) return;
      if (mode === 'polish') {
        this.offerPolish(text, result);
        return;
      }
      if (!this.visible) return;
      const stale = normalize(text) !== normalize(this.currentText);
      if (!stale) this.translation = result;
      this.publish({ kind: 'translation', translation: result, original: text, stale, mode });
    } catch (error) {
      if (key !== this.fieldKey) return;
      this.requestedText = null;
      if (mode === 'polish') return;
      this.publish({ kind: 'error', message: error.message, original: text, mode });
      this.pauseTimer = setTimeout(() => this.request(), ERROR_RETRY_MS);
    }
  }

  offerPolish(text, better) {
    if (normalize(text) !== normalize(this.currentText) || this.mode !== 'polish') return;
    if (plain(better) === plain(text)) {
      if (this.visible) this.hide();
      return;
    }
    this.translation = better;
    this.visible = true;
    this.publish({ kind: 'translation', translation: better, original: text, stale: false, mode: 'polish' });
    this.updateArm();
  }

  async onHotkey() {
    const key = this.fieldKey;
    const text = this.currentText;
    this.armed = false;
    const mode = this.ghost ? null : this.modeFor(text);
    if (!mode) {
      if (text?.trim() && !this.ghost) this.helper.replace(text, { send: true, key, erase: this.eraseCount() });
      this.updateArm();
      return;
    }

    let result = this.translation;
    if (!result) {
      this.publish({ kind: 'listening', original: text, mode });
      try {
        result = await this.ask(mode, text);
      } catch (error) {
        this.publish({ kind: 'error', message: error.message, original: text, mode });
        this.updateArm();
        return;
      }
    }
    if (key !== this.fieldKey) return;

    this.helper.replace(result, { send: true, key, erase: this.eraseCount() });
    this.notify('replaced');
    if (plain(result) !== plain(text)) this.remember(text.trim(), result);
  }

  async saveSent() {
    const sentence = this.lastSource;
    const mode = this.lastMode;
    this.lastSource = null;
    if (!sentence || this.saved.has(sentence)) return;
    if (mode === 'polish') {
      const better = this.translator.cachedPolish(sentence, this.target());
      if (better && plain(better) !== plain(sentence)) this.remember(sentence, better);
      return;
    }
    this.saved.add(sentence);
    try {
      const pair = this.pair();
      const translation = this.translator.cached(sentence, pair) ?? (await this.translator.translate(sentence, pair));
      this.remember(sentence, translation);
    } catch {
      this.saved.delete(sentence);
    }
  }

  replace(translation) {
    if (!this.fieldKey || typeof translation !== 'string') return;
    this.helper.replace(translation, { send: false, key: this.fieldKey, erase: this.eraseCount() });
    if (this.lastSource) this.remember(this.lastSource, translation);
  }

  eraseCount() {
    if (!this.terminal) return 0;
    const length = (this.currentText ?? '').length;
    return length + Math.ceil(length / 10) + 4;
  }

  remember(original, translation) {
    if (this.saved.has(original) && this.history.items[0]?.original === original) return;
    this.saved.add(original);
    this.history.add({ original, translation, ...this.pair() }, { savePhrase: this.settings.get('savePhrases') });
  }
}

module.exports = { TranslationController };

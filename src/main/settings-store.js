const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const { safeStorage } = require('electron');
const { SOURCE_CODES, TARGET_CODES } = require('./languages');

const DEFAULT_APPS = [
  'Code', 'brave', 'chrome', 'msedge', 'firefox', 'WhatsApp', 'WhatsApp.Root', 'ms-teams', 'Teams',
  'slack', 'Discord', 'Telegram', 'Notepad', 'OUTLOOK', 'olk', 'WINWORD', 'WindowsTerminal',
];
const DEFAULT_APPS_BEFORE_TERMINAL = DEFAULT_APPS.filter((name) => name !== 'WindowsTerminal');
const PREVIOUS_DEFAULT_APPS = ['Code', 'brave', 'chrome', 'msedge', 'firefox', 'WhatsApp', 'Teams', 'slack', 'Discord', 'Telegram', 'Notepad', 'OUTLOOK', 'WINWORD'];
const APP_NAME = /^[\w.-]{1,64}$/;
const MAX_APPS = 50;
const API_KEY = /^\S{10,200}$/;
const MAX_FOLDER = 260;

const DEFAULTS = {
  translation: true,
  sourceLanguage: 'hi',
  targetLanguage: 'en',
  showIn: 'island',
  replaceOnCtrlEnter: false,
  improveWriting: true,
  savePhrases: true,
  autoHide: true,
  font: 'nunito',
  startWithWindows: true,
  replyFromIsland: false,
  replyWait: '15',
  phrasesFolder: '',
  apps: DEFAULT_APPS,
};

const CHOICES = {
  showIn: ['island', 'box', 'both'],
  replyWait: ['short', '15', '30', '60'],
  font: ['nunito', 'inter', 'jakarta', 'manrope', 'system'],
  sourceLanguage: SOURCE_CODES,
  targetLanguage: TARGET_CODES,
};

const sameList = (a, b) => Array.isArray(a) && a.length === b.length && a.every((item, index) => item === b[index]);

class SettingsStore extends EventEmitter {
  constructor(directory) {
    super();
    this.directory = directory;
    this.file = path.join(directory, 'settings.json');
    this.values = { ...DEFAULTS, ...this.read() };
  }

  read() {
    let stored;
    try {
      stored = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } catch {
      return {};
    }
    if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return {};
    if ('autoReplace' in stored) {
      stored.replaceOnCtrlEnter ??= stored.autoReplace;
      delete stored.autoReplace;
    }
    if (sameList(stored.apps, PREVIOUS_DEFAULT_APPS) || sameList(stored.apps, DEFAULT_APPS_BEFORE_TERMINAL)) stored.apps = DEFAULT_APPS;
    const valid = {};
    for (const [key, value] of Object.entries(stored)) {
      if (key === 'apiKeyEncrypted' && typeof value === 'string') valid[key] = value;
      else if (this.isValid(key, value)) valid[key] = value;
    }
    return valid;
  }

  get(key) {
    return this.values[key];
  }

  async apiKey() {
    if (!this.values.apiKeyEncrypted) return '';
    try {
      const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(Buffer.from(this.values.apiKeyEncrypted, 'base64'));
      if (shouldReEncrypt) {
        this.values.apiKeyEncrypted = (await safeStorage.encryptStringAsync(result)).toString('base64');
        this.save();
      }
      return result;
    } catch {
      return '';
    }
  }

  async publicView() {
    const { apiKeyEncrypted, ...visible } = this.values;
    const key = await this.apiKey();
    return { ...visible, apiKeyHint: key ? `••••••••${key.slice(-4)}` : '' };
  }

  async set(key, value) {
    if (key === 'apiKey') {
      const trimmed = typeof value === 'string' ? value.trim() : '';
      if (!API_KEY.test(trimmed)) throw new Error('That does not look like an API key');
      this.values.apiKeyEncrypted = (await safeStorage.encryptStringAsync(trimmed)).toString('base64');
    } else {
      if (!this.isValid(key, value)) throw new Error(`Invalid value for ${key}`);
      this.values[key] = value;
    }
    this.save();
    this.emit('change', await this.publicView(), key);
  }

  save() {
    fs.mkdirSync(this.directory, { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(this.values, null, 2));
  }

  isValid(key, value) {
    if (!(key in DEFAULTS)) return false;
    if (key === 'apps') return Array.isArray(value) && value.length <= MAX_APPS && value.every((name) => typeof name === 'string' && APP_NAME.test(name));
    if (typeof value !== typeof DEFAULTS[key]) return false;
    if (key === 'phrasesFolder') return value === '' || (value.length <= MAX_FOLDER && path.isAbsolute(value) && !/[\0-\x1f]/.test(value));
    return !CHOICES[key] || CHOICES[key].includes(value);
  }
}

module.exports = { SettingsStore };

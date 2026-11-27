const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');

const LIMIT = 30;

const oneLine = (text) => text.trim().split(/\s+/).join(' ');

class HistoryStore extends EventEmitter {
  constructor({ directory, phrasesFile }) {
    super();
    this.file = path.join(directory, 'history.json');
    this.phrasesFile = phrasesFile;
    this.items = this.read();
  }

  read() {
    try {
      return JSON.parse(fs.readFileSync(this.file, 'utf8')).filter((item) => item.translation);
    } catch {
      return [];
    }
  }

  add({ original, translation, from, to }, { savePhrase }) {
    const entry = { original: oneLine(original), translation: oneLine(translation), from, to, at: new Date().toISOString() };
    this.items = [entry, ...this.items.filter((item) => item.original !== entry.original)].slice(0, LIMIT);
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(this.items, null, 2));
    if (savePhrase) this.appendPhrase(entry);
    this.emit('change', this.items);
  }

  appendPhrase({ original, translation }) {
    const file = this.phrasesFile();
    const exists = fs.existsSync(file);
    const heading = `## ${new Date().toLocaleDateString('en-CA')}`;
    let text = '';
    if (!exists) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      text += '# Phrases\n\nWhat you typed, and how to say it.\n';
    }
    if (!exists || !fs.readFileSync(file, 'utf8').includes(heading)) text += `\n${heading}\n\n`;
    text += `- ${original}\n  → **${translation}**\n`;
    fs.appendFileSync(file, text);
  }
}

module.exports = { HistoryStore };

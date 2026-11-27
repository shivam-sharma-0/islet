const { EventEmitter } = require('node:events');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const MAX_NOTES = 500;
const MAX_TEXT = 4000;

const clean = (text) => (typeof text === 'string' ? text.replace(/\r\n/g, '\n').trim().slice(0, MAX_TEXT) : '');

class NotesStore extends EventEmitter {
  constructor({ file }) {
    super();
    this.file = file;
    this.items = this.read();
  }

  read() {
    try {
      const items = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      return Array.isArray(items) ? items.filter((item) => item && typeof item.id === 'string' && typeof item.text === 'string') : [];
    } catch {
      return [];
    }
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const temporary = `${this.file}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(this.items, null, 2));
    fs.renameSync(temporary, this.file);
    this.emit('change', this.items);
    return this.items;
  }

  add(text) {
    const body = clean(text);
    if (!body) return this.items;
    const now = new Date().toISOString();
    this.items = [{ id: crypto.randomUUID(), text: body, createdAt: now, updatedAt: now }, ...this.items].slice(0, MAX_NOTES);
    return this.save();
  }

  update(id, text) {
    const body = clean(text);
    const note = this.items.find((item) => item.id === id);
    if (!note) return this.items;
    if (!body) return this.remove(id);
    if (note.text === body) return this.items;
    this.items = [{ ...note, text: body, updatedAt: new Date().toISOString() }, ...this.items.filter((item) => item.id !== id)];
    return this.save();
  }

  remove(id) {
    const before = this.items.length;
    this.items = this.items.filter((item) => item.id !== id);
    return this.items.length === before ? this.items : this.save();
  }
}

module.exports = { NotesStore, MAX_TEXT };

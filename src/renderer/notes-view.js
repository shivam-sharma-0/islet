import { ago } from './time.js';

const FOCUS_DELAY_MS = 120;
const CONFIRM_MS = 2500;
const COPIED_MS = 1200;
const INPUT_MAX_PX = 80;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(className, text, onClick) {
  const node = element('button', className, text);
  node.type = 'button';
  node.addEventListener('click', onClick);
  return node;
}

function grow(area) {
  area.style.height = 'auto';
  area.style.height = `${Math.min(area.scrollHeight + 2, INPUT_MAX_PX)}px`;
}

const submits = (event) => event.key === 'Enter' && !event.shiftKey && !event.isComposing;

export function createNotesView({ api, onResize }) {
  const input = document.getElementById('note-input');
  const hint = document.getElementById('note-hint');
  const list = document.getElementById('notes-list');
  const summary = document.getElementById('notes-summary');
  let items = [];
  let editing = null;
  let confirming = null;
  let confirmTimer;
  let shortcut = '';

  function paintHint() {
    hint.textContent = ['Enter saves', 'Shift+Enter for a new line', shortcut && `${shortcut} from any app`].filter(Boolean).join(' · ');
  }

  async function save(id, text) {
    editing = null;
    items = await api.updateNote(id, text);
    render();
  }

  function editor(note) {
    const area = element('textarea', 'note-edit');
    area.value = note.text;
    area.maxLength = input.maxLength;
    area.setAttribute('aria-label', 'Edit note');
    let done = false;
    const finish = (keep) => {
      if (done) return;
      done = true;
      if (keep) save(note.id, area.value);
      else {
        editing = null;
        render();
      }
    };
    area.addEventListener('keydown', (event) => {
      if (submits(event)) {
        event.preventDefault();
        finish(true);
      } else if (event.key === 'Escape') {
        event.stopPropagation();
        finish(false);
      }
    });
    area.addEventListener('input', () => grow(area));
    area.addEventListener('blur', () => finish(true));
    return area;
  }

  function row(note) {
    const item = element('li', 'note');
    item.dataset.id = note.id;
    if (editing === note.id) {
      item.append(editor(note));
      return item;
    }
    const text = element('p', 'note-text', note.text);
    text.title = 'Click to edit';
    text.addEventListener('click', () => {
      if (window.getSelection()?.toString()) return;
      editing = note.id;
      render();
    });
    const meta = element('div', 'note-meta');
    const copy = button('link', 'Copy', () => {
      api.copyNote(note.id);
      copy.textContent = 'Copied';
      setTimeout(() => (copy.textContent = 'Copy'), COPIED_MS);
    });
    const remove = button(`link danger${confirming === note.id ? ' confirm' : ''}`, confirming === note.id ? 'Delete?' : 'Delete', async () => {
      clearTimeout(confirmTimer);
      if (confirming !== note.id) {
        confirming = note.id;
        confirmTimer = setTimeout(() => {
          confirming = null;
          render();
        }, CONFIRM_MS);
        render();
        return;
      }
      confirming = null;
      items = await api.removeNote(note.id);
      render();
    });
    meta.append(element('span', 'when', ago(note.updatedAt)), copy, remove);
    item.append(text, meta);
    return item;
  }

  function render() {
    summary.textContent = items.length ? `${items.length} saved` : 'Only on this PC';
    list.replaceChildren(...(items.length ? items.map(row) : [element('li', 'note-empty', 'Your notes show up here.')]));
    const area = list.querySelector('.note-edit');
    if (area) {
      grow(area);
      area.focus();
      area.setSelectionRange(area.value.length, area.value.length);
    }
    onResize();
  }

  input.addEventListener('keydown', async (event) => {
    if (!submits(event)) return;
    event.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    grow(input);
    items = await api.addNote(text);
    render();
  });
  input.addEventListener('input', () => {
    grow(input);
    onResize();
  });

  paintHint();

  return {
    update(next) {
      items = Array.isArray(next) ? next : [];
      if (editing && !items.some((note) => note.id === editing)) editing = null;
      if (!editing) render();
    },
    setShortcut(label) {
      shortcut = label || '';
      paintHint();
    },
    focus() {
      setTimeout(() => input.focus(), FOCUS_DELAY_MS);
    },
  };
}

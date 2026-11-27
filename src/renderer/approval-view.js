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

function fillPreview(node, preview) {
  node.replaceChildren(
    ...preview.split('\n').map((line) => {
      const kind = line.startsWith('- ') ? 'removed' : line.startsWith('+ ') ? 'added' : '';
      const row = element('span', kind, `${line}\n`);
      return row;
    }),
  );
}

export function createApprovalView({ api, onOpen, onClose, onResize, onFocusChange, onDecided }) {
  const title = document.getElementById('approval-title');
  const meta = document.getElementById('approval-meta');
  const why = document.getElementById('approval-why');
  const command = document.getElementById('approval-command');
  const preview = document.getElementById('approval-preview');
  const options = document.getElementById('approval-options');
  const single = document.getElementById('approval-single');
  const list = document.getElementById('approval-list');
  const items = document.getElementById('approval-items');
  const noteForm = document.getElementById('approval-note');
  const noteInput = document.getElementById('approval-note-input');
  let pending = [];
  let current = null;
  let noteOpen = false;

  function setNote(open) {
    noteOpen = open;
    noteForm.hidden = !open;
    if (!open) noteInput.value = '';
    onFocusChange(open);
    if (open) noteInput.focus();
    onResize();
  }

  function decide(approval, behavior, message = '', option) {
    api.decideApproval(approval.id, behavior, message, option);
    if (noteOpen) setNote(false);
    onDecided(behavior);
  }

  function renderSingle() {
    title.textContent = `${current.assistant} needs approval`;
    meta.textContent = [current.action, current.project].filter(Boolean).join(' · ');
    why.textContent = current.reason;
    why.hidden = !current.reason;
    command.textContent = current.summary;
    preview.hidden = !current.preview;
    if (current.preview) fillPreview(preview, current.preview);
    const choices = (current.options ?? []).map((option) => button('link', option.label, () => decide(current, 'allow', '', option.id)));
    if (current.readOnly) choices.push(button('link', 'Allow all reads for 15 min', () => decide(current, 'allow', '', 'reads')));
    options.replaceChildren(...choices);
    options.hidden = choices.length === 0;
    noteInput.placeholder = `Tell ${current.assistant} what to do instead`;
  }

  function renderList() {
    const names = [...new Set(pending.map((approval) => approval.assistant))];
    title.textContent = names.length === 1 ? `${names[0]} needs approval` : 'Approvals needed';
    meta.textContent = `${pending.length} requests`;
    items.replaceChildren(
      ...pending.map((approval) => {
        const item = element('li', 'approval-item');
        const head = element('div', 'approval-item-head');
        head.append(element('strong', '', approval.action), element('span', '', [approval.reason, approval.project].filter(Boolean).join(' · ')));
        const actions = element('div', 'approval-buttons');
        const always = approval.options?.[0];
        if (always) {
          const link = button('link always', 'Always', () => api.decideApproval(approval.id, 'allow', '', always.id));
          link.title = always.label;
          actions.append(link);
        }
        actions.append(
          button('button quiet', 'Deny', () => api.decideApproval(approval.id, 'deny', '')),
          button('button allow', 'Allow', () => api.decideApproval(approval.id, 'allow', '')),
        );
        item.append(head, element('pre', 'approval-command', approval.summary), actions);
        return item;
      }),
    );
  }

  function render() {
    const next = pending[0] ?? null;
    const changed = next?.id !== current?.id || (pending.length > 1) !== !list.hidden;
    current = next;
    if (!current) {
      if (noteOpen) setNote(false);
      onClose();
      return;
    }
    const many = pending.length > 1;
    single.hidden = many;
    list.hidden = !many;
    if (many) {
      if (noteOpen) setNote(false);
      renderList();
    } else {
      renderSingle();
      if (changed && noteOpen) setNote(false);
    }
    onOpen(changed);
    onResize();
  }

  document.getElementById('approval-allow').addEventListener('click', () => current && decide(current, 'allow'));
  document.getElementById('approval-deny').addEventListener('click', () => current && decide(current, 'deny'));
  document.getElementById('approval-note-toggle').addEventListener('click', () => setNote(!noteOpen));
  document.getElementById('approval-allow-all').addEventListener('click', () => {
    api.decideAll('allow');
    onDecided('allow');
  });
  document.getElementById('approval-deny-all').addEventListener('click', () => {
    api.decideAll('deny');
    onDecided('deny');
  });
  noteForm.addEventListener('submit', (event) => {
    event.preventDefault();
    if (current) decide(current, 'deny', noteInput.value.trim());
  });

  return {
    update(next) {
      pending = Array.isArray(next) ? next : [];
      render();
    },
    get active() {
      return Boolean(current);
    },
    get wantsFocus() {
      return noteOpen;
    },
  };
}

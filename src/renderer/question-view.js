function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function createQuestionView({ api, onOpen, onClose, onResize, onFocusChange, onAnswered }) {
  const title = document.getElementById('question-title');
  const meta = document.getElementById('question-meta');
  const list = document.getElementById('question-list');
  const form = document.getElementById('question-form');
  const send = document.getElementById('question-send');
  const handBack = document.getElementById('question-hand-back');
  let pending = [];
  let current = null;
  let typing = false;
  const picks = new Map();

  function answerFor(question) {
    const pick = picks.get(question.question);
    if (!pick) return '';
    if (pick.other.trim()) return pick.other.trim();
    return [...pick.labels].join(', ');
  }

  function refresh() {
    send.disabled = !current || !current.questions.every((question) => answerFor(question));
    for (const button of list.querySelectorAll('.option')) {
      const pick = picks.get(button.dataset.question);
      button.setAttribute('aria-pressed', String(Boolean(pick?.labels.has(button.dataset.label) && !pick.other.trim())));
    }
  }

  function setTyping(on) {
    if (typing === on) return;
    typing = on;
    onFocusChange(on);
  }

  function block(question) {
    const pick = { labels: new Set(), other: '' };
    picks.set(question.question, pick);
    const wrap = element('fieldset', 'question');
    const legend = element('legend');
    if (question.header) legend.append(element('span', 'chip', question.header));
    legend.append(element('span', 'question-text', question.question));
    wrap.append(legend);
    const options = element('div', 'options');
    for (const option of question.options) {
      const button = element('button', 'option');
      button.type = 'button';
      button.dataset.question = question.question;
      button.dataset.label = option.label;
      button.append(element('strong', '', option.label));
      if (option.description) button.append(element('small', '', option.description));
      button.addEventListener('click', () => {
        pick.other = '';
        other.value = '';
        if (question.multiSelect) {
          if (pick.labels.has(option.label)) pick.labels.delete(option.label);
          else pick.labels.add(option.label);
        } else {
          pick.labels = new Set([option.label]);
        }
        refresh();
      });
      options.append(button);
    }
    const other = element('input', 'other');
    other.placeholder = 'Other… type your own answer';
    other.maxLength = 1000;
    other.setAttribute('aria-label', `Your own answer to: ${question.question}`);
    other.addEventListener('pointerdown', () => {
      setTyping(true);
      setTimeout(() => other.focus(), 60);
    });
    other.addEventListener('input', () => {
      pick.other = other.value;
      refresh();
    });
    options.append(other);
    wrap.append(options);
    return wrap;
  }

  function render() {
    const next = pending[0] ?? null;
    const changed = next?.id !== current?.id;
    current = next;
    if (!current) {
      setTyping(false);
      onClose();
      return;
    }
    if (changed) {
      picks.clear();
      setTyping(false);
      list.replaceChildren(...current.questions.map(block));
    }
    title.textContent = `${current.assistant} asks`;
    meta.textContent = [current.project, pending.length > 1 ? `+${pending.length - 1} more` : ''].filter(Boolean).join(' · ');
    refresh();
    onOpen(changed);
    onResize();
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!current || send.disabled) return;
    const answers = Object.fromEntries(current.questions.map((question) => [question.question, answerFor(question)]));
    if (await api.answerQuestions(current.id, answers)) {
      setTyping(false);
      onAnswered();
    }
  });

  handBack.addEventListener('click', () => {
    if (!current) return;
    api.handBackQuestions(current.id);
    setTyping(false);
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
      return typing;
    },
  };
}

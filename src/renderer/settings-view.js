export function createSettingsView({ root, api, onResize }) {
  const switches = [...root.querySelectorAll('.switch[data-setting]')];
  const segmented = root.querySelector('.segmented[data-setting]');
  const selects = [...root.querySelectorAll('select[data-setting]')];
  const keyHint = root.querySelector('#api-key-hint');
  const keyForm = root.querySelector('#api-key-form');
  const keyInput = root.querySelector('#api-key-input');
  let current = {};

  function update(key, value) {
    current = { ...current, [key]: value };
    paint();
    api.setSetting(key, value);
  }

  function paint() {
    for (const toggle of switches) toggle.setAttribute('aria-checked', String(Boolean(current[toggle.dataset.setting])));
    for (const option of segmented.querySelectorAll('button[data-value]')) {
      option.setAttribute('aria-pressed', String(option.dataset.value === current[segmented.dataset.setting]));
    }
    for (const select of selects) {
      if (current[select.dataset.setting]) select.value = current[select.dataset.setting];
    }
    keyHint.textContent = current.apiKeyHint || 'Not set';
  }

  function showKeyForm(visible) {
    keyForm.hidden = !visible;
    if (visible) keyInput.focus();
    else keyInput.value = '';
    onResize();
  }

  for (const toggle of switches) {
    toggle.addEventListener('click', () => update(toggle.dataset.setting, !current[toggle.dataset.setting]));
  }

  for (const select of selects) {
    select.addEventListener('change', () => update(select.dataset.setting, select.value));
  }

  segmented.addEventListener('click', (event) => {
    const option = event.target.closest('button[data-value]');
    if (option) update(segmented.dataset.setting, option.dataset.value);
  });

  root.querySelector('#api-key-change').addEventListener('click', () => showKeyForm(keyForm.hidden));

  keyForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const value = keyInput.value.trim();
    if (!value) return;
    await api.setSetting('apiKey', value);
    showKeyForm(false);
  });

  return {
    setCatalogue({ sources, targets }) {
      const fill = (select, languages) =>
        select.replaceChildren(...languages.map(({ code, name }) => Object.assign(document.createElement('option'), { value: code, textContent: name })));
      const lists = { sources, targets };
      for (const select of selects) if (select.dataset.catalogue) fill(select, lists[select.dataset.catalogue]);
      paint();
    },
    render(settings) {
      current = settings;
      paint();
    },
  };
}

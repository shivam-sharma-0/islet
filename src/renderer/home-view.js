const PHRASES_MISSING_MS = 1600;

export function createHomeView({ api }) {
  const state = document.getElementById('translation-state');
  const toggle = document.getElementById('toggle-translation');
  const lastTranslation = document.getElementById('last-translation');
  const lastOriginal = document.getElementById('last-original');
  const history = document.getElementById('history');
  const phrases = document.getElementById('open-phrases');
  const languagePair = document.getElementById('language-pair');
  let enabled = true;
  let names = { source: '', target: '' };
  let items = [];

  toggle.addEventListener('click', () => {
    enabled = !enabled;
    api.setSetting('translation', enabled);
  });

  phrases.addEventListener('click', async () => {
    if (await api.openPhrases()) return;
    phrases.textContent = 'No phrases yet';
    setTimeout(() => (phrases.textContent = 'My phrases'), PHRASES_MISSING_MS);
  });

  function emptyMessage() {
    const source = names.auto ? 'in any language' : names.source;
    return `Type ${source} in any app. The ${names.target} shows up here.`;
  }

  function paint() {
    const [latest] = items;
    lastTranslation.textContent = latest ? latest.translation : emptyMessage();
    lastTranslation.classList.toggle('empty', !latest);
    lastOriginal.textContent = latest ? latest.original : '';

    history.replaceChildren();
    if (!items.length) {
      const empty = document.createElement('li');
      empty.className = 'empty';
      empty.textContent = emptyMessage();
      history.append(empty);
      return;
    }
    for (const item of items) {
      const row = document.createElement('li');
      const translation = document.createElement('strong');
      const original = document.createElement('span');
      translation.textContent = item.translation;
      original.textContent = item.original;
      row.append(translation, original);
      history.append(row);
    }
  }

  return {
    renderSettings(settings, catalogue) {
      enabled = settings.translation;
      state.textContent = enabled ? 'On' : 'Paused';
      state.classList.toggle('off', !enabled);
      toggle.textContent = enabled ? 'Pause' : 'Resume';
      const find = (list, code) => list.find((language) => language.code === code)?.name ?? code;
      names = {
        auto: settings.sourceLanguage === 'auto',
        source: find(catalogue.sources, settings.sourceLanguage),
        target: find(catalogue.targets, settings.targetLanguage),
      };
      languagePair.textContent = `${names.source} → ${names.target}`;
      paint();
    },
    renderHistory(next) {
      items = next;
      paint();
    },
  };
}

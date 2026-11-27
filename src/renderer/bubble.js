const api = window.island;
const bubble = document.getElementById('bubble');
const phrase = document.getElementById('translation-text');
const targetShort = document.getElementById('target-short');
const targetName = document.getElementById('target-name');
const replace = document.getElementById('replace');
let current = null;
let interactive = false;

function setInteractive(next) {
  if (next === interactive) return;
  interactive = next;
  api.setInteractive(next);
}

document.addEventListener('mousemove', (event) => setInteractive(bubble.contains(document.elementFromPoint(event.clientX, event.clientY))));
document.addEventListener('mouseleave', () => setInteractive(false));

replace.addEventListener('click', () => {
  if (current) api.replace(current);
});

const applyFont = (settings) => (document.documentElement.dataset.font = settings.font);
api.getSettings().then(applyFont);
api.onSettings(applyFont);

api.onBubble((update) => {
  if (update.kind === 'clear') {
    bubble.classList.remove('show');
    current = null;
    setInteractive(false);
    return;
  }
  if (update.kind === 'move') return;
  if (update.placement) bubble.dataset.placement = update.placement;
  if (update.target) {
    targetShort.textContent = update.target.short;
    targetName.textContent = update.target.name;
  }

  if (update.kind === 'listening') {
    current = null;
    phrase.className = 'phrase';
    phrase.innerHTML = '<span class="listening"><i></i><i></i><i></i></span>';
  } else if (update.kind === 'translation') {
    current = update.stale ? null : update.translation;
    phrase.className = update.stale ? 'phrase stale' : 'phrase';
    phrase.textContent = update.translation;
  } else if (update.kind === 'stale') {
    current = null;
    phrase.classList.add('stale');
  } else if (update.kind === 'error') {
    current = null;
    phrase.className = 'phrase error';
    phrase.textContent = update.message;
  }
  replace.disabled = !current;
  bubble.classList.add('show');
});

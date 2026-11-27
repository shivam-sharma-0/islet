const BLINK_MIN_MS = 2200;
const BLINK_MAX_MS = 5500;

export function createFace(root) {
  let mood = 'idle';

  function setLook(x, y) {
    root.style.setProperty('--lx', `${x.toFixed(2)}px`);
    root.style.setProperty('--ly', `${y.toFixed(2)}px`);
  }

  function blink() {
    if (mood === 'idle' || mood === 'reading') {
      root.classList.add('blink');
      setTimeout(() => root.classList.remove('blink'), 200);
    }
    setTimeout(blink, BLINK_MIN_MS + Math.random() * (BLINK_MAX_MS - BLINK_MIN_MS));
  }

  setTimeout(blink, BLINK_MIN_MS);

  return {
    get mood() {
      return mood;
    },
    setMood(next) {
      mood = next;
      root.dataset.mood = next;
      if (next === 'reading') setLook(0, 1.6);
      if (next !== 'idle' && next !== 'reading') setLook(0, 0);
    },
    lookAt(dx, dy) {
      if (mood !== 'idle') return;
      const distance = Math.hypot(dx, dy) || 1;
      const reach = Math.min(1, distance / 300);
      setLook((dx / distance) * reach * 1.8, (dy / distance) * reach * 1.4);
    },
  };
}

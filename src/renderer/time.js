const DAY_MS = 24 * 60 * 60 * 1000;

export function ago(time) {
  const moment = typeof time === 'number' ? time : Date.parse(time);
  const seconds = Math.max(0, Math.round((Date.now() - moment) / 1000));
  if (seconds < 45) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round((Date.now() - moment) / DAY_MS);
  if (days < 7) return `${days}d ago`;
  return new Date(moment).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

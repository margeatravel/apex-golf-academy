/**
 * Background photo by time of day, always in Cancún time:
 *   mañana (5:00 to 11:59) -> aerial view of the course (default in index.css)
 *   tarde  (12:00 to 4:59) -> seaside sunset
 * Only sets <html data-daypart>; the photos live in index.css (.app-bg).
 */
export function getDaypart(now: Date = new Date()): 'manana' | 'tarde' {
  const hour = Number(
    new Intl.DateTimeFormat('en-US', { timeZone: 'America/Cancun', hour: 'numeric', hourCycle: 'h23' }).format(now),
  );
  return hour >= 5 && hour < 12 ? 'manana' : 'tarde';
}

export function startDayBackground(): void {
  const apply = () => {
    const part = getDaypart();
    if (document.documentElement.dataset.daypart !== part) document.documentElement.dataset.daypart = part;
  };
  apply();
  window.setInterval(apply, 60_000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) apply();
  });
}

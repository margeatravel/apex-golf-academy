import { isCadenceWeek } from '@/lib/recurringCadence';

interface RecurringSlotLike {
  weekday: number;
  interval_weeks?: number | null;
  interval_anchor?: string | null;
  starts_on?: string | null;
  paused_until?: string | null;
  ends_on?: string | null;
  pending_effective_date?: string | null;
  pending_weekday?: number | null;
  pending_interval_weeks?: number | null;
  pending_interval_anchor?: string | null;
}

/**
 * First day a student with a fixed schedule comes back after the first skipped
 * week in `skipped` (YYYY-MM-DD). Follows the same rules as the calendar:
 * cadence, start, pause, end and a scheduled move to another day.
 * Null when the schedule ends before they return.
 */
export function nextReturnDate(slot: RecurringSlotLike, skipped: string[]): string | null {
  if (skipped.length === 0) return null;
  const absent = new Set(skipped.map((d) => d.slice(0, 10)));
  const cut = (d?: string | null) => (d ? String(d).slice(0, 10) : null);
  const startsOn = cut(slot.starts_on);
  const pausedUntil = cut(slot.paused_until);
  const endsOn = cut(slot.ends_on);
  const moveOn = cut(slot.pending_effective_date);

  const [y, m, d] = [...absent].sort()[0].split('-').map(Number);
  const day = new Date(Date.UTC(y, m - 1, d));
  for (let i = 0; i < 370; i++) {
    day.setUTCDate(day.getUTCDate() + 1);
    const iso = day.toISOString().slice(0, 10);
    if (endsOn && iso >= endsOn) return null;
    if (startsOn && iso < startsOn) continue;
    if (pausedUntil && iso < pausedUntil) continue;
    const moved = !!moveOn && iso >= moveOn;
    const weekday = moved ? slot.pending_weekday ?? slot.weekday : slot.weekday;
    if (day.getUTCDay() !== weekday) continue;
    const every = moved ? slot.pending_interval_weeks ?? slot.interval_weeks : slot.interval_weeks;
    const anchor = moved ? slot.pending_interval_anchor ?? slot.interval_anchor : slot.interval_anchor;
    if (!isCadenceWeek(iso, anchor, every)) continue;
    if (!absent.has(iso)) return iso;
  }
  return null;
}

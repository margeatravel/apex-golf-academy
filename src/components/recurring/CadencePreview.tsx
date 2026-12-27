import { isTimeReleased, safeAfterPackageStates, type AfterPackageState } from '@/lib/afterPackage';
import { useEffect, useMemo, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { getCancunToday } from '@/lib/cancunDate';
import { firstWeekdayOnOrAfter, isCadenceWeek, mondayOf } from '@/lib/recurringCadence';

/**
 * Interleave preview for the fixed-schedule editor.
 *
 * Shows the next weeks of THIS slot next to every other active fixed schedule
 * of the same coach that sits on the same weekday and overlapping time, marks
 * the weeks where they collide, and suggests the start week (cadence anchor)
 * with the fewest collisions. Saving with collisions is allowed (option B):
 * the live calendar flags those dates in red and the coach decides who comes.
 */

interface Props {
  slotId: string;
  coachId: string | null;
  weekday: number;
  startTime: string; // HH:MM
  durationMinutes: number;
  lessonType: string;
  intervalWeeks: number;
  anchor: string | null; // Monday of the first cadence week (null = every week)
  onPickAnchor: (anchorMonday: string) => void;
}

interface OtherSlot {
  id: string;
  name: string;
  intervalWeeks: number;
  anchor: string | null;
  startsOn: string | null;
  pausedUntil: string | null;
  endsOn: string | null;
  after?: AfterPackageState;
}

const WEEKS_SHOWN = 8;
const WEEKS_SCORED = 26;
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1, d + days, 12);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${p(dt.getMonth() + 1)}-${p(dt.getDate())}`;
}
function shortDate(iso: string): string {
  const [, m, d] = iso.split('-').map(Number);
  return `${d} ${MESES[m - 1]}`;
}
function effMinutes(dur: number, type: string): number {
  return /^(campo|playing lesson|playing_lesson|field lesson|field_lesson)$/i.test((type || '').trim()) ? 120 : dur || 60;
}
function toMin(t: string): number {
  const [h, m] = String(t).slice(0, 5).split(':').map(Number);
  return h * 60 + (m || 0);
}
function otherOn(o: OtherSlot, iso: string): boolean {
  if (o.startsOn && iso < o.startsOn) return false;
  if (o.pausedUntil && iso < o.pausedUntil) return false;
  if (o.endsOn && iso >= o.endsOn) return false;
  if (isTimeReleased(o.after, iso)) return false;
  return isCadenceWeek(iso, o.anchor, o.intervalWeeks);
}

export function CadencePreview({
  slotId,
  coachId,
  weekday,
  startTime,
  durationMinutes,
  lessonType,
  intervalWeeks,
  anchor,
  onPickAnchor,
}: Props) {
  const [others, setOthers] = useState<OtherSlot[]>([]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      let q = supabase
        .from('recurring_lesson_slots')
        .select('id, student_id, start_time, duration_minutes, lesson_type, interval_weeks, interval_anchor, starts_on, paused_until, ends_on, coach_id')
        .eq('weekday', weekday)
        .eq('is_active', true)
        .neq('id', slotId);
      if (coachId) q = q.eq('coach_id', coachId);
      const { data } = await q;
      const myStart = toMin(startTime);
      const myEnd = myStart + effMinutes(durationMinutes, lessonType);
      const overlapping = (data ?? []).filter((r: any) => {
        const s = toMin(r.start_time);
        const e = s + effMinutes(r.duration_minutes ?? 60, r.lesson_type ?? 'Range');
        return s < myEnd && myStart < e;
      });
      const ids = Array.from(new Set(overlapping.map((r: any) => r.student_id).filter(Boolean)));
      let names: Record<string, string> = {};
      if (ids.length) {
        const { data: profs } = await supabase.from('profiles').select('id, full_name, email').in('id', ids);
        names = Object.fromEntries((profs ?? []).map((p: any) => [p.id, p.full_name || p.email || 'Alumno']));
      }
      const today = getCancunToday();
      const after = await safeAfterPackageStates({ coachId });
      const rows: OtherSlot[] = overlapping
        .map((r: any) => ({
          id: r.id,
          name: (names[r.student_id] || 'Alumno').trim(),
          intervalWeeks: Number(r.interval_weeks ?? 1),
          anchor: r.interval_anchor ?? null,
          startsOn: r.starts_on ? String(r.starts_on).slice(0, 10) : null,
          pausedUntil: r.paused_until ? String(r.paused_until).slice(0, 10) : null,
          endsOn: r.ends_on ? String(r.ends_on).slice(0, 10) : null,
          after: after.get(r.id),
        }))
        // Indefinitely paused / already ended schedules can't collide.
        .filter((o) => !(o.pausedUntil && o.pausedUntil >= '2099-01-01') && !(o.endsOn && o.endsOn <= today));
      if (!cancelled) setOthers(rows);
    })();
    return () => {
      cancelled = true;
    };
  }, [slotId, coachId, weekday, startTime, durationMinutes, lessonType]);

  const firstDate = useMemo(() => firstWeekdayOnOrAfter(getCancunToday(), weekday), [weekday]);
  const dates = useMemo(
    () => Array.from({ length: WEEKS_SHOWN }, (_, i) => addDays(firstDate, i * 7)),
    [firstDate],
  );

  const countCollisions = (a: string | null, weeks: number) => {
    let n = 0;
    const hits: string[] = [];
    for (let i = 0; i < weeks; i++) {
      const iso = addDays(firstDate, i * 7);
      if (!isCadenceWeek(iso, a, intervalWeeks)) continue;
      if (others.some((o) => otherOn(o, iso))) {
        n++;
        hits.push(iso);
      }
    }
    return { n, hits };
  };

  const current = countCollisions(anchor, WEEKS_SCORED);

  // Best start week among the possible phases of this cadence.
  const suggestion = useMemo(() => {
    if (intervalWeeks <= 1 || others.length === 0) return null;
    let best: { anchor: string; n: number; date: string } | null = null;
    for (let k = 0; k < intervalWeeks; k++) {
      const date = addDays(firstDate, k * 7);
      const a = mondayOf(date);
      const { n } = countCollisions(a, WEEKS_SCORED);
      if (!best || n < best.n) best = { anchor: a, n, date };
    }
    return best;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intervalWeeks, others, firstDate]);

  if (others.length === 0) return null;

  const showSuggestion = !!suggestion && suggestion.anchor !== anchor && suggestion.n < current.n;
  const cell = (on: boolean, clash: boolean, mine: boolean) => ({
    height: 22,
    borderRadius: 5,
    fontSize: 10,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontWeight: clash ? 700 : 500,
    background: clash
      ? 'rgba(239,68,68,0.25)'
      : on
      ? mine
        ? 'rgba(74,124,89,0.35)'
        : 'rgba(240,192,64,0.22)'
      : 'transparent',
    color: clash ? '#fecaca' : on ? (mine ? '#d1fae5' : '#F0C040') : 'transparent',
    border: on || clash ? 'none' : '1px dashed rgba(245,240,232,0.12)',
  });
  const cols = `minmax(70px,1fr) repeat(${WEEKS_SHOWN}, minmax(0,1fr))`;

  return (
    <div className="rounded-lg p-3 space-y-2" style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.1)' }}>
      <p className="text-xs font-semibold" style={{ color: '#F5F0E8' }}>Comparte este horario con</p>
      <div style={{ display: 'grid', gridTemplateColumns: cols, gap: 3, alignItems: 'center' }}>
        <span />
        {dates.map((d) => (
          <span key={d} className="text-center" style={{ fontSize: 9, color: 'rgba(245,240,232,0.55)' }}>{shortDate(d)}</span>
        ))}
        <span className="truncate" style={{ fontSize: 11, color: '#d1fae5' }}>Este alumno</span>
        {dates.map((d) => {
          const on = isCadenceWeek(d, anchor, intervalWeeks);
          const clash = on && others.some((o) => otherOn(o, d));
          return <span key={d} style={cell(on, clash, true)}>{clash ? '!' : on ? '✓' : ''}</span>;
        })}
        {others.map((o) => (
          <OtherRow key={o.id} o={o} dates={dates} cell={cell} mineOn={(d) => isCadenceWeek(d, anchor, intervalWeeks)} />
        ))}
      </div>
      {current.n > 0 ? (
        <p className="text-[11px] leading-snug" style={{ color: '#fca5a5' }}>
          {current.n} choque{current.n > 1 ? 's' : ''} en los próximos 6 meses
          {current.hits.length ? ` (${current.hits.slice(0, 3).map(shortDate).join(', ')}${current.hits.length > 3 ? '…' : ''})` : ''}.
          Puedes guardar igual: esas fechas saldrán en rojo en el calendario para que decidas quién viene.
        </p>
      ) : (
        <p className="text-[11px]" style={{ color: '#86efac' }}>Sin choques en los próximos 6 meses.</p>
      )}
      {showSuggestion && suggestion && (
        <button
          type="button"
          onClick={() => onPickAnchor(suggestion.anchor)}
          className="w-full text-left rounded-md px-3 py-2 text-xs font-semibold"
          style={{ background: 'rgba(74,124,89,0.25)', border: '1px solid rgba(74,124,89,0.6)', color: '#d1fae5' }}
        >
          Usar sugerencia: empezar el {shortDate(suggestion.date)} ·{' '}
          {suggestion.n === 0 ? 'sin choques' : `${suggestion.n} choque${suggestion.n > 1 ? 's' : ''} en 6 meses`}
        </button>
      )}
    </div>
  );
}

function OtherRow({
  o,
  dates,
  cell,
  mineOn,
}: {
  o: OtherSlot;
  dates: string[];
  cell: (on: boolean, clash: boolean, mine: boolean) => React.CSSProperties;
  mineOn: (d: string) => boolean;
}) {
  return (
    <>
      <span className="truncate" style={{ fontSize: 11, color: '#F0C040' }} title={o.name}>
        {o.name}
        {o.intervalWeeks > 1 ? ` · c/${o.intervalWeeks}` : ''}
      </span>
      {dates.map((d) => {
        const on = otherOn(o, d);
        const clash = on && mineOn(d);
        return <span key={d} style={cell(on, clash, false)}>{clash ? '!' : on ? '✓' : ''}</span>;
      })}
    </>
  );
}

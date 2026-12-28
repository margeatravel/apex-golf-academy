import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { DateField } from '@/components/ui/date-field';
import { useLanguage } from '@/contexts/LanguageContext';
import { getCancunToday } from '@/lib/cancunDate';
import { addDaysISO, formatShortDate } from '@/lib/pendingRecurringMove';
import {
  NO_RETURN_DATE,
  countLessonsBefore,
  fetchAfterPackageStates,
  pauseNow,
  resumeNow,
  saveAfterPackage,
  type AfterPackageChoice,
  type AfterPackageState,
} from '@/lib/afterPackage';

type Choice = 'none' | AfterPackageChoice;
interface Draft { choice: Choice; when: 'after' | 'now'; date: string; noDate: boolean }
const EMPTY: Draft = { choice: 'none', when: 'after', date: '', noDate: false };

const same = (a: Draft, b: Draft) =>
  a.choice === b.choice &&
  (a.choice !== 'pause' || (a.when === b.when && a.noDate === b.noDate && (a.noDate || a.date === b.date)));

/**
 * "Al terminar el paquete" block of the edit-recurring screen: undecided /
 * renews / doesn't renew / pause. The pause can start after the last class of
 * the package or right away (what "Pausar hasta" used to do).
 * Nothing is written until the screen's own "Save changes".
 */
export function useAfterPackageDraft(slotId: string | null | undefined, open: boolean) {
  const { language } = useLanguage();
  const en = language === 'en';
  const qc = useQueryClient();
  const today = getCancunToday();
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [row, setRow] = useState<any>(null);
  const [state, setState] = useState<AfterPackageState | null>(null);
  const [siblings, setSiblings] = useState(1);
  const [initial, setInitial] = useState<Draft>(EMPTY);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [toDelete, setToDelete] = useState<number | null>(null);

  useEffect(() => {
    if (!open || !slotId) { setReady(false); return; }
    let alive = true;
    setReady(false);
    setFailed(false);
    setToDelete(null);
    (async () => {
      try {
        const { data, error } = await supabase
          .from('recurring_lesson_slots')
          .select('id, student_id, package_id, no_package_intentional, paused_until')
          .eq('id', slotId)
          .maybeSingle();
        if (error) throw error;
        const r: any = data;
        const states = r?.package_id
          ? await fetchAfterPackageStates({ studentId: r.student_id })
          : new Map<string, AfterPackageState>();
        if (!alive) return;
        const st = states.get(slotId) ?? null;
        const paused = r?.paused_until ? String(r.paused_until).substring(0, 10) : null;
        let d: Draft = { ...EMPTY, when: st ? 'after' : 'now' };
        if (paused && paused > getCancunToday()) {
          const noDate = paused >= '2099-01-01';
          d = { choice: 'pause', when: 'now', date: noDate ? '' : paused, noDate };
        } else if (st?.choice) {
          d = { choice: st.choice, when: 'after', date: st.resume_on ?? '', noDate: st.choice === 'pause' && !st.resume_on };
        }
        setRow(r);
        setState(st);
        setSiblings(Array.from(states.values()).filter((s) => s.package_id === st?.package_id).length || 1);
        setInitial(d);
        setDraft(d);
        setReady(!!r);
      } catch (e) {
        console.error('[useAfterPackageDraft]', e);
        if (alive) setFailed(true);
      }
    })();
    return () => { alive = false; };
  }, [open, slotId]);

  const changed = ready && !same(initial, draft);
  const pausesNow = draft.choice === 'pause' && draft.when === 'now';
  const until = draft.noDate ? NO_RETURN_DATE : draft.date;
  const lastClass = state?.last_class ?? null;
  const minReturn = addDaysISO(!pausesNow && lastClass && lastClass > today ? lastClass : today, 1);

  // How many scheduled classes a pause that starts right away would delete.
  useEffect(() => {
    if (!changed || !pausesNow || !until || !slotId) { setToDelete(null); return; }
    let alive = true;
    countLessonsBefore(slotId, until)
      .then((n) => { if (alive) setToDelete(n); })
      .catch(() => { if (alive) setToDelete(null); });
    return () => { alive = false; };
  }, [changed, pausesNow, until, slotId]);

  const problem = useMemo(() => {
    if (!changed || draft.choice !== 'pause' || draft.noDate) return null;
    if (!draft.date) return en ? 'Pick the return date or mark that you don’t know it yet.' : 'Elige la fecha de regreso o marca que todavía no la sabes.';
    if (draft.date < minReturn) {
      return en
        ? `The return date must be ${formatShortDate(minReturn, 'en')} or later.`
        : `La fecha de regreso tiene que ser el ${formatShortDate(minReturn, 'es')} o después.`;
    }
    return null;
  }, [changed, draft, minReturn, en]);

  const save = async () => {
    if (!changed || !slotId || !row) return;
    const wasPaused = initial.choice === 'pause' && initial.when === 'now';
    if (pausesNow) {
      if (state?.choice) await saveAfterPackage(slotId, null, null);
      await pauseNow(slotId, row.student_id, until);
    } else {
      if (state) {
        await saveAfterPackage(
          slotId,
          draft.choice === 'none' ? null : draft.choice,
          draft.noDate ? null : draft.date || null,
        );
      }
      if (wasPaused) await resumeNow(slotId, row.student_id);
    }
    [
      'admin-all-lessons', 'upcoming-lessons', 'calendar-week', 'master-calendar-week',
      'master-calendar-month', 'recurring-after-package', 'revenue-projection-v2',
    ].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
  };

  const pill = (active: boolean) =>
    'min-h-9 rounded-md text-[11px] font-medium border transition-colors px-1 ' +
    (active
      ? 'bg-[#F0C040] text-[#1a1405] border-[#F0C040]'
      : 'bg-transparent text-ivory/70 border-ivory/20 hover:border-ivory/40');

  const hasPackage = !!state;
  const options: Array<[Choice, string]> = hasPackage
    ? [
        ['renews', en ? 'Renews' : 'Sí renueva'],
        ['ends', en ? 'Doesn’t renew' : 'No renueva'],
        ['pause', en ? 'Pause' : 'Pausa'],
      ]
    : [
        ['none', en ? 'Active' : 'Activo'],
        ['pause', en ? 'Pause' : 'Pausa'],
      ];

  const last = lastClass ? formatShortDate(lastClass, en ? 'en' : 'es') : null;
  const hint =
    draft.choice === 'ends'
      ? en ? `After ${last ?? 'the last class'} this student is no longer on the calendar and the time is empty.`
           : `Después de su última clase${last ? ` (${last})` : ''} ya no sale en el calendario y la hora queda vacía.`
      : draft.choice === 'renews'
      ? en ? 'The time stays reserved while you register the new package.'
           : 'Conserva su hora mientras registras el paquete nuevo.'
      : draft.choice === 'none' && hasPackage
      ? en ? 'The time stays reserved until you decide.' : 'Se le guarda su hora hasta que decidas.'
      : null;

  const node = failed ? (
    <p className="text-[11px] text-red-300" role="alert">
      {en ? 'Could not load the renewal options. Close and open this screen again.' : 'No se pudo cargar la opción de renovación. Cierra y vuelve a abrir esta pantalla.'}
    </p>
  ) : !ready ? null : (
    <div className="space-y-2 rounded-md border border-[#F0C040]/30 bg-[#F0C040]/5 p-3" role="group" aria-label={hasPackage ? (en ? 'When the package ends' : 'Al terminar el paquete') : (en ? 'Pause' : 'Pausa')}>
      <div className="flex items-baseline justify-between gap-2">
        <Label className="text-xs">{hasPackage ? (en ? 'When the package ends' : 'Al terminar el paquete') : (en ? 'Pause' : 'Pausa')}</Label>
        {last && hasPackage && (
          <span className="text-[11px] text-ivory/60">{en ? `Last class: ${last}` : `Última clase: ${last}`}</span>
        )}
      </div>
      <div className={`grid gap-2 ${hasPackage ? 'grid-cols-3' : 'grid-cols-2'}`}>
        {options.map(([v, label]) => (
          <button
            key={v}
            type="button"
            aria-pressed={draft.choice === v}
            onClick={() => setDraft((d) =>
              // Tapping the chosen one again leaves it undecided.
              hasPackage && d.choice === v
                ? { ...d, choice: 'none' }
                : v === 'pause' && initial.choice === 'pause' ? initial : { ...d, choice: v })}
            className={pill(draft.choice === v)}
          >
            {label}
          </button>
        ))}
      </div>

      {draft.choice === 'pause' && (
        <div className="space-y-2 pt-1">
          {hasPackage && (
            <div className="grid grid-cols-2 gap-2">
              {([['after', en ? 'After the package' : 'Al terminar el paquete'], ['now', en ? 'Right away' : 'Desde ya']] as const).map(([v, label]) => (
                <button key={v} type="button" aria-pressed={draft.when === v} onClick={() => setDraft((d) => ({ ...d, when: v }))} className={pill(draft.when === v)}>
                  {label}
                </button>
              ))}
            </div>
          )}
          {!draft.noDate && (
            <div className="space-y-1">
              <Label className="text-[11px] text-ivory/70">{en ? 'Returns on' : 'Regresa el'}</Label>
              <DateField value={draft.date || undefined} min={minReturn} onChange={(e) => setDraft((d) => ({ ...d, date: e.target.value }))} className="h-9 text-xs" />
            </div>
          )}
          <label className="flex items-center gap-2 text-xs text-ivory/80 cursor-pointer">
            <Checkbox checked={draft.noDate} onCheckedChange={(v) => setDraft((d) => ({ ...d, noDate: v === true }))} />
            {en ? 'I don’t know the date yet' : 'Todavía no sé la fecha'}
          </label>
          {pausesNow && toDelete !== null && (
            <p className="text-[11px] text-amber-300 leading-snug" role="status">
              {toDelete === 0
                ? en ? 'No scheduled classes will be deleted.' : 'No se borrará ninguna clase agendada.'
                : en
                ? `Saving deletes ${toDelete} scheduled class(es) before that date. They go back to the package.`
                : `Al guardar se ${toDelete === 1 ? 'borra 1 clase agendada' : `borran ${toDelete} clases agendadas`} antes de esa fecha. Se le regresan a su paquete.`}
            </p>
          )}
        </div>
      )}
      {hint && <p className="text-[11px] text-ivory/60 leading-snug">{hint}</p>}
      {siblings > 1 && !pausesNow && (
        <p className="text-[11px] text-ivory/60 leading-snug">
          {en ? `Applies to the ${siblings} weekly times that use this package.` : `Aplica a sus ${siblings} horarios con este paquete.`}
        </p>
      )}
      {problem && <p className="text-[11px] text-red-300" role="alert">{problem}</p>}
    </div>
  );

  return { node, changed, problem, save };
}

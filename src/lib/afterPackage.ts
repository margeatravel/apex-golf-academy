import { supabase } from '@/integrations/supabase/client';
import { getCancunToday } from '@/lib/cancunDate';

/**
 * "Al terminar el paquete": what happens with a student's weekly time once
 * the current package runs out. null = undecided (the time is kept).
 * The database computes the state (recurring_after_package_state) from the
 * lessons, so the free window follows the last class if that class moves.
 */
export type AfterPackageChoice = 'renews' | 'ends' | 'pause';

export interface AfterPackageState {
  slot_id: string;
  student_id: string | null;
  package_id: string | null;
  choice: AfterPackageChoice | null;
  resume_on: string | null;
  last_class: string | null;
  /** The student stops holding the time from this date… */
  free_from: string | null;
  /** …until this one (exclusive). null = open ended. */
  free_until: string | null;
  remaining: number;
  pending_lessons: number;
}

/** Ask "¿Renueva?" when this many classes or fewer are left. */
export const ASK_RENEWAL_AT = 2;
export const NO_RETURN_DATE = '2099-12-31';

export async function fetchAfterPackageStates(
  opts: { coachId?: string | null; studentId?: string | null } = {},
): Promise<Map<string, AfterPackageState>> {
  const { data, error } = await (supabase.rpc as any)('recurring_after_package_state', {
    _coach_id: opts.coachId ?? null,
    _student_id: opts.studentId ?? null,
  });
  if (error) throw error;
  return new Map(((data as AfterPackageState[]) || []).map((s) => [s.slot_id, s]));
}

/** Same, but never breaks the caller: without the state every time is kept. */
export async function safeAfterPackageStates(
  opts: { coachId?: string | null; studentId?: string | null } = {},
): Promise<Map<string, AfterPackageState>> {
  try {
    return await fetchAfterPackageStates(opts);
  } catch (e) {
    console.warn('After-package state failed:', e);
    return new Map();
  }
}

/** True when the student no longer holds the weekly time on that date. */
export function isTimeReleased(state: AfterPackageState | null | undefined, dateStr: string): boolean {
  if (!state?.free_from) return false;
  return dateStr >= state.free_from && (!state.free_until || dateStr < state.free_until);
}

/**
 * How the weekly time blocks another schedule that starts on `from`:
 * 'free' (never comes back), 'until' (comes back on that date) or 'busy'.
 */
export function releaseFrom(
  state: AfterPackageState | null | undefined,
  from: string,
): { kind: 'busy' } | { kind: 'free' } | { kind: 'until'; date: string } {
  if (!isTimeReleased(state, from)) return { kind: 'busy' };
  if (state!.choice === 'ends') return { kind: 'free' };
  return { kind: 'until', date: state!.free_until ?? NO_RETURN_DATE };
}

export function needsRenewalAnswer(state: AfterPackageState | null | undefined): boolean {
  return !!state && !state.choice && state.remaining <= ASK_RENEWAL_AT;
}

export async function saveAfterPackage(slotId: string, choice: AfterPackageChoice | null, resumeOn: string | null) {
  const { error } = await (supabase.rpc as any)('set_recurring_after_package', {
    _slot_id: slotId,
    _choice: choice,
    _resume_on: choice === 'pause' ? resumeOn : null,
  });
  if (error) throw error;
}

/** Only auto-generated, scheduled, non-skipped lessons of this slot in [today, until). */
const pauseRange = (q: any, slotId: string, until: string) =>
  q
    .eq('recurring_slot_id', slotId)
    .eq('auto_generated', true)
    .eq('status', 'scheduled')
    .eq('skipped', false)
    .gte('lesson_date', getCancunToday())
    .lt('lesson_date', until);

export async function countLessonsBefore(slotId: string, until: string): Promise<number> {
  const { count, error } = await pauseRange(
    supabase.from('lessons').select('id', { count: 'exact', head: true }), slotId, until,
  );
  if (error) throw error;
  return count ?? 0;
}

const regenerate = (studentId: string) =>
  supabase.functions.invoke('generate-recurring-lessons', { body: { student_id: studentId } });

/** Pause starting today: removes this slot's lessons before `until`. */
export async function pauseNow(slotId: string, studentId: string, until: string) {
  const { error } = await supabase
    .from('recurring_lesson_slots').update({ paused_until: until } as any).eq('id', slotId);
  if (error) throw error;
  const { error: delErr } = await pauseRange(supabase.from('lessons').delete(), slotId, until);
  if (delErr) throw delErr;
  await regenerate(studentId);
}

export async function resumeNow(slotId: string, studentId: string) {
  const { error } = await supabase
    .from('recurring_lesson_slots').update({ paused_until: null } as any).eq('id', slotId);
  if (error) throw error;
  await regenerate(studentId);
}

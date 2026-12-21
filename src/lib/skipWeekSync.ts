import { supabase } from '@/integrations/supabase/client';
import { getTodayInAppTimezone } from '@/lib/formatLessonDateTime';
import { getLessonSlotWeight } from '@/lib/lessonPackageUsage';

/**
 * Skip Week side effects that keep the recurring schedule and the package in
 * sync (same rules as generate-recurring-lessons):
 *
 *  - Skipping frees one package credit. The generator re-projects the schedule
 *    so the freed credit lands on a new week at the end (instead of waiting for
 *    the nightly cron).
 *  - Restoring takes one credit back. If the package is already full (the
 *    generator had already used the freed credit), the newest auto-generated,
 *    unprotected future occurrence of the same slot is removed so the package
 *    is not overbooked.
 */

/** Free capacity of a package with the generator's formula (skipped never count). */
async function packageFreeCapacity(packageId: string): Promise<number | null> {
  const { data: pkg } = await supabase
    .from('class_packages')
    .select('package_size, classes_used, classes_remaining')
    .eq('id', packageId)
    .maybeSingle();
  if (!pkg) return null;
  const { data: rows } = await supabase
    .from('lessons')
    .select('lesson_type, status, lesson_date, skipped')
    .eq('package_id', packageId);
  const today = getTodayInAppTimezone();
  let used = 0;
  for (const l of (rows || []) as any[]) {
    if (l.skipped) continue;
    if (l.status === 'completed' || l.status === 'no_show') used += getLessonSlotWeight(l);
    else if (l.status === 'scheduled' && String(l.lesson_date) >= today) used += getLessonSlotWeight(l);
  }
  const size = (pkg as any).package_size > 0
    ? (pkg as any).package_size
    : ((pkg as any).classes_used || 0) + ((pkg as any).classes_remaining || 0);
  return size - used;
}

/**
 * After a skipped week was restored: if its package is now over capacity,
 * remove the newest auto-generated, unprotected future occurrence of the same
 * slot (the week the generator had added to replace the skip).
 * Returns 'trimmed' | 'ok' | 'overbooked' (nothing safe to remove).
 */
export async function trimAfterRestore(restored: {
  id: string;
  package_id?: string | null;
  recurring_slot_id?: string | null;
  lesson_date: string;
}): Promise<'trimmed' | 'ok' | 'overbooked'> {
  if (!restored.package_id || !restored.recurring_slot_id) return 'ok';
  const free = await packageFreeCapacity(restored.package_id);
  if (free === null || free >= 0) return 'ok';

  const { data: cands } = await supabase
    .from('lessons')
    .select('id, lesson_date, coach_notes, student_notes, google_calendar_event_id, coach_google_event_id')
    .eq('recurring_slot_id', restored.recurring_slot_id)
    .eq('package_id', restored.package_id)
    .eq('auto_generated', true)
    .eq('status', 'scheduled')
    .eq('skipped', false)
    .gt('lesson_date', restored.lesson_date)
    .neq('id', restored.id)
    .order('lesson_date', { ascending: false })
    .limit(10);
  const list = (cands || []) as any[];
  if (list.length === 0) return 'overbooked';

  const { data: confs } = await supabase
    .from('lesson_confirmations' as any)
    .select('lesson_id')
    .in('lesson_id', list.map((c) => c.id));
  const confirmed = new Set(((confs || []) as any[]).map((c) => c.lesson_id));

  const victim = list.find(
    (c) =>
      !confirmed.has(c.id) &&
      !(c.coach_notes && String(c.coach_notes).trim()) &&
      !(c.student_notes && String(c.student_notes).trim()),
  );
  if (!victim) return 'overbooked';

  if (victim.google_calendar_event_id || victim.coach_google_event_id) {
    try {
      await supabase.functions.invoke('sync-google-calendar', {
        body: { action: 'delete', lessonId: victim.id },
      });
    } catch (e) {
      console.warn('[skipWeekSync] gcal delete failed (non-blocking):', e);
    }
  }
  const { error } = await supabase.from('lessons').delete().eq('id', victim.id);
  if (error) {
    console.warn('[skipWeekSync] trim delete failed:', error);
    return 'overbooked';
  }
  return 'trimmed';
}

/** Re-project the student's recurring schedule right away (non-blocking). */
export async function regenerateRecurring(studentId: string | null | undefined) {
  if (!studentId) return;
  try {
    const { error } = await supabase.functions.invoke('generate-recurring-lessons', {
      body: { student_id: studentId },
    });
    if (error) console.warn('[skipWeekSync] generate-recurring-lessons failed:', error);
  } catch (e) {
    console.warn('[skipWeekSync] generate-recurring-lessons failed:', e);
  }
}

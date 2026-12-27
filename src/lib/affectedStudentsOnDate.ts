import { safeAfterPackageStates, isTimeReleased } from '@/lib/afterPackage';
import { supabase } from '@/integrations/supabase/client';
import { isCadenceWeek } from '@/lib/recurringCadence';

export type AffectedStudent = {
  student_id: string;
  name: string;
  email: string;
  time: string; // "HH:MM"
  source: 'lesson' | 'recurring';
  reason?: 'paused' | 'skipped' | 'fixed';
  parent_emails?: string[];
};

/** Weekday (0=Sun) of a 'YYYY-MM-DD' date, evaluated in America/Cancun. */
export function weekdayOfDate(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1)).getUTCDay();
}

/** Long Spanish date in America/Cancun, e.g. "lunes 24 de agosto de 2026". */
export function formatSpanishDate(dateStr: string): string {
  return new Date(`${dateStr}T12:00:00-05:00`).toLocaleDateString('es-MX', {
    timeZone: 'America/Cancun',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

export function formatTime12(t: string): string {
  const [hh, mm] = (t || '').split(':');
  const h = parseInt(hh || '0', 10);
  const ampm = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${mm ?? '00'} ${ampm}`;
}

/**
 * Students impacted by blocking a full day for a coach:
 *  - a lesson that day with status <> 'cancelled'
 *  - an active recurring_lesson_slot falling on that weekday
 * Deduplicated by student id (lesson wins over recurring projection).
 */
export async function getAffectedStudentsOnDate(
  coachId: string,
  dateStr: string,
): Promise<AffectedStudent[]> {
  const weekday = weekdayOfDate(dateStr);

  // Live Calendar is the source of truth: only real lesson rows that day,
  // excluding skipped/cancelled occurrences (recurring students who skip
  // that week are not notified; one-off bookings are).
  void weekday;
  const { data: lessons } = await supabase
    .from('lessons')
    .select('id, student_id, lesson_time, status, skipped, package_id')
    .eq('coach_id', coachId)
    .eq('lesson_date', dateStr)
    .neq('status', 'cancelled');

  const byStudent = new Map<string, AffectedStudent>();
  const addAffected = (studentId: any, time: any) => {
    if (!studentId || byStudent.has(studentId)) return;
    byStudent.set(studentId, {
      student_id: studentId, name: '', email: '',
      time: String(time || '').slice(0, 5), source: 'lesson',
    });
  };
  const liveLessons = ((lessons ?? []) as any[]).filter((l) => !l.skipped);
  liveLessons.forEach((l) => addAffected(l.student_id, l.lesson_time));
  // Joint lessons: every attendee is affected, not only lessons.student_id.
  const lessonIds = liveLessons.map((l) => l.id).filter(Boolean);
  if (lessonIds.length) {
    const { data: atts } = await supabase.from('lesson_attendees')
      .select('lesson_id, student_id').in('lesson_id', lessonIds);
    const timeByLesson = new Map(liveLessons.map((l) => [l.id, l.lesson_time]));
    (atts ?? []).forEach((a: any) => addAffected(a.student_id, timeByLesson.get(a.lesson_id)));
  }
  // Shared packages: owner + every member attend the slot.
  const pkgIds = [...new Set(liveLessons.map((l) => l.package_id).filter(Boolean))];
  if (pkgIds.length) {
    const [{ data: pkgs }, { data: members }] = await Promise.all([
      supabase.from('class_packages').select('id, user_id').in('id', pkgIds),
      supabase.from('package_members').select('package_id, student_id').in('package_id', pkgIds),
    ]);
    const timeByPkg = new Map(liveLessons.filter((l) => l.package_id).map((l) => [l.package_id, l.lesson_time]));
    (pkgs ?? []).forEach((pk: any) => addAffected(pk.user_id, timeByPkg.get(pk.id)));
    (members ?? []).forEach((m: any) => addAffected(m.student_id, timeByPkg.get(m.package_id)));
  }

  const ids = Array.from(byStudent.keys());
  if (ids.length === 0) return [];

  const { data: profs } = await supabase
    .from('profiles')
    .select('id, full_name, email')
    .in('id', ids);
  (profs ?? []).forEach((p: any) => {
    const row = byStudent.get(p.id);
    if (row) {
      row.name = p.full_name || p.email || 'Alumno';
      row.email = p.email || '';
    }
  });

  const { data: links } = await supabase
    .from('family_links')
    .select('parent_user_id, child_user_id')
    .in('child_user_id', ids);
  const pids = [...new Set((links ?? []).map((l: any) => l.parent_user_id))];
  if (pids.length) {
    const { data: parents } = await supabase.from('profiles').select('id, email').in('id', pids);
    const em = new Map((parents ?? []).map((p: any) => [p.id, p.email]));
    (links ?? []).forEach((l: any) => {
      const e = em.get(l.parent_user_id);
      const row = byStudent.get(l.child_user_id);
      if (!row || !e || e.endsWith('@placeholder.sc')) return;
      row.parent_emails = [...new Set([...(row.parent_emails ?? []), e])];
    });
  }

  return Array.from(byStudent.values()).sort((a, b) => a.time.localeCompare(b.time));
}


async function enrichStudents(byStudent: Map<string, AffectedStudent>): Promise<AffectedStudent[]> {
  const ids = Array.from(byStudent.keys());
  if (ids.length === 0) return [];
  const { data: profs } = await supabase.from('profiles').select('id, full_name, email').in('id', ids);
  (profs ?? []).forEach((p: any) => {
    const row = byStudent.get(p.id);
    if (row) { row.name = p.full_name || p.email || 'Alumno'; row.email = p.email || ''; }
  });
  const { data: links } = await supabase.from('family_links').select('parent_user_id, child_user_id').in('child_user_id', ids);
  const pids = [...new Set((links ?? []).map((l: any) => l.parent_user_id))];
  if (pids.length) {
    const { data: parents } = await supabase.from('profiles').select('id, email').in('id', pids);
    const em = new Map((parents ?? []).map((p: any) => [p.id, p.email]));
    (links ?? []).forEach((l: any) => {
      const e = em.get(l.parent_user_id); const row = byStudent.get(l.child_user_id);
      if (!row || !e || e.endsWith('@placeholder.sc')) return;
      row.parent_emails = [...new Set([...(row.parent_emails ?? []), e])];
    });
  }
  return Array.from(byStudent.values()).sort((a, b) => a.time.localeCompare(b.time));
}

/**
 * ALL fixed-schedule students for that date: recurring slots (paused,
 * skipped week, live lesson, or no lesson generated), claimed priority
 * spots, shared-package members, joint-lesson attendees. Nobody is
 * excluded for having a live lesson — callers exclude only students
 * already emailed about that exact date (email_send_log), and the
 * confirm-block modal filters out the affected list for that send.
 * Cadence / starts_on / ends_on are honoured.
 */
export async function getFixedScheduleStudentsOnDate(
  coachId: string,
  dateStr: string,
): Promise<AffectedStudent[]> {
  const weekday = weekdayOfDate(dateStr);
  const day = (d: any) => (d ? String(d).substring(0, 10) : null);
  const byStudent = new Map<string, AffectedStudent>();
  const rank = (r?: string) => (r === 'paused' ? 0 : r === 'skipped' ? 1 : 2);
  const add = (studentId: any, time: any, reason: AffectedStudent['reason']) => {
    if (!studentId) return;
    const prev = byStudent.get(studentId);
    if (prev && rank(prev.reason) <= rank(reason)) return;
    byStudent.set(studentId, {
      student_id: studentId, name: '', email: '',
      time: String(time || '').slice(0, 5), source: 'recurring', reason,
    });
  };

  // Lessons that day (any status): skipped/cancelled/live all prove the
  // student had that weekday. Live-lesson students are NOT excluded here:
  // the caller excludes anyone already emailed about this exact date, so
  // a student whose affected-notice never went out still shows up.
  const { data: lessons } = await supabase
    .from('lessons')
    .select('id, student_id, lesson_time, status, skipped, recurring_slot_id, package_id')
    .eq('coach_id', coachId)
    .eq('lesson_date', dateStr);
  const lessonRows = (lessons ?? []) as any[];

  // 1) Coach-assigned recurring slots on that weekday (incl. a pending
  //    move that already took effect, legacy coach_id null, and slots
  //    paused even if is_active was flipped off).
  const { data: slots } = await supabase
    .from('recurring_lesson_slots')
    .select('id, student_id, weekday, start_time, starts_on, paused_until, ends_on, interval_weeks, interval_anchor, is_active, package_id, pending_weekday, pending_start_time, pending_effective_date')
    .or(`coach_id.eq.${coachId},coach_id.is.null`);
  const afterPackage = await safeAfterPackageStates({ coachId });
  const relevant = ((slots ?? []) as any[]).filter((r) => {
    if (!r.student_id) return false;
    if (isTimeReleased(afterPackage.get(r.id), dateStr)) return false;
    const pausedUntil = day(r.paused_until);
    if (!r.is_active && !(pausedUntil && dateStr < pausedUntil)) return false;
    const pendingEff = day(r.pending_effective_date);
    const pendingApplies = r.pending_weekday === weekday && pendingEff && dateStr >= pendingEff;
    if (r.weekday !== weekday && !pendingApplies) return false;
    const starts = day(r.starts_on); if (starts && dateStr < starts) return false;
    const ends = day(r.ends_on); if (ends && dateStr >= ends) return false;
    return isCadenceWeek(dateStr, r.interval_anchor, r.interval_weeks);
  });
  for (const r of relevant) {
    const mine = lessonRows.filter(
      (l) => l.recurring_slot_id === r.id || l.student_id === r.student_id,
    );
    const pausedUntil = day(r.paused_until);
    const reason: AffectedStudent['reason'] =
      pausedUntil && dateStr < pausedUntil ? 'paused'
      : mine.some((l) => l.skipped) ? 'skipped'
      : 'fixed';
    const pendingEff = day(r.pending_effective_date);
    const time = r.pending_weekday === weekday && pendingEff && dateStr >= pendingEff && r.pending_start_time
      ? r.pending_start_time : r.start_time;
    add(r.student_id, time, reason);
  }

  // 2) Claimed priority spots (fixed_schedule_slots) on that weekday —
  //    a claimed spot is a fixed schedule even without a recurring row.
  const { data: claimed } = await supabase
    .from('fixed_schedule_slots')
    .select('id, student_id, day_of_week, start_time, specific_date')
    .eq('day_of_week', weekday)
    .not('student_id', 'is', null)
    .or(`coach_id.eq.${coachId},coach_id.is.null`);
  ((claimed ?? []) as any[]).forEach((r) => {
    const spec = day(r.specific_date);
    if (spec && spec !== dateStr) return;
    add(r.student_id, r.start_time, 'fixed');
  });

  // 3) Shared packages on those slots/lessons: owner + every member.
  const pkgIds = [...new Set([
    ...relevant.map((r) => r.package_id),
    ...lessonRows.map((l) => l.package_id),
  ].filter(Boolean))];
  if (pkgIds.length) {
    const [{ data: pkgs }, { data: members }] = await Promise.all([
      supabase.from('class_packages').select('id, user_id').in('id', pkgIds),
      supabase.from('package_members').select('package_id, student_id').in('package_id', pkgIds),
    ]);
    const slotByPkg = new Map(relevant.filter((r) => r.package_id).map((r) => [r.package_id, r]));
    const lessonByPkg = new Map(lessonRows.filter((l) => l.package_id).map((l) => [l.package_id, l]));
    const timeFor = (pkgId: string) => slotByPkg.get(pkgId)?.start_time ?? lessonByPkg.get(pkgId)?.lesson_time;
    (pkgs ?? []).forEach((pk: any) => add(pk.user_id, timeFor(pk.id), 'fixed'));
    (members ?? []).forEach((m: any) => add(m.student_id, timeFor(m.package_id), 'fixed'));
  }

  // 4) Everyone with a lesson that day + joint-lesson attendees.
  lessonRows.forEach((l) => add(l.student_id, l.lesson_time, l.skipped ? 'skipped' : 'fixed'));
  const lessonIds = lessonRows.map((l) => l.id).filter(Boolean);
  if (lessonIds.length) {
    const { data: atts } = await supabase.from('lesson_attendees')
      .select('lesson_id, student_id').in('lesson_id', lessonIds);
    const timeByLesson = new Map(lessonRows.map((l) => [l.id, l.lesson_time]));
    (atts ?? []).forEach((a: any) => add(a.student_id, timeByLesson.get(a.lesson_id), 'fixed'));
  }

  return enrichStudents(byStudent);
}

import { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Check, X, Loader2 } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useLanguage } from '@/contexts/LanguageContext';
import { useDemoMode } from '@/contexts/DemoModeContext';
import { formatLessonTime, getTodayInAppTimezone } from '@/lib/formatLessonDateTime';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';

// In-app class confirmation pop-up (Santiago, 6 dic 2026): when a student
// opens the student portal and has their next class today or tomorrow, ask
// them to confirm it — same answers as the Sunday email flow
// (/confirmar/:token + confirm-attendance): "Sí, confirmo" writes a
// 'confirmed' row, "No puedo ir" writes 'declined' AND cancels the lesson
// so the slot frees up. The write goes through the authenticated
// confirm-lesson edge function (students cannot write
// lesson_confirmations directly — RLS is select-only for them).
//
// Dismissal (X / overlay / Escape) changes NOTHING and the pop-up must not
// reappear for that lesson: dismissal is stored per lesson id in
// localStorage. It never touches lesson_confirmations (that table keeps
// only answers).
// Student portal only: never rendered in demo mode or in coach "View as
// student" preview (the dashboard gates preview off).

const dismissedKey = (lessonId: string) => `mga-confirm-popup-dismissed:${lessonId}`;

function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return dt.toISOString().slice(0, 10);
}

function nowTimeInCancun(): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'America/Cancun',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(new Date());
  const h = parts.find((p) => p.type === 'hour')!.value;
  const m = parts.find((p) => p.type === 'minute')!.value;
  return `${h}:${m}`;
}

// "Martes 8 de diciembre" / "Tuesday, December 8" — same noon-local trick
// as formatLessonDate so the weekday never shifts with timezones.
function formatPopupDate(lessonDate: string, locale: string): string {
  const [y, m, d] = lessonDate.split('-').map(Number);
  const formatted = new Intl.DateTimeFormat(locale, {
    weekday: 'long', day: 'numeric', month: 'long',
  }).format(new Date(y, m - 1, d, 12, 0, 0));
  return formatted.charAt(0).toUpperCase() + formatted.slice(1);
}

interface PopupLesson {
  id: string;
  lesson_date: string;
  lesson_time: string | null;
  lesson_type: string | null;
  duration_minutes: number | null;
  coach_id: string | null;
  student_id: string | null;
}

export function ConfirmClassPopup({ studentId }: { studentId: string | null }) {
  const { t, language } = useLanguage();
  const { isDemoMode } = useDemoMode();
  const queryClient = useQueryClient();
  const locale = language === 'es' ? 'es-MX' : 'en-US';

  const [lesson, setLesson] = useState<PopupLesson | null>(null);
  const [coachFirstName, setCoachFirstName] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState<'confirmed' | 'declined' | null>(null);
  // Lessons already answered or dismissed this session never reopen.
  const [handledIds, setHandledIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!studentId || isDemoMode) return;
    let cancelled = false;

    const load = async () => {
      const today = getTodayInAppTimezone();
      const tomorrow = addDays(today, 1);
      const nowTime = nowTimeInCancun();

      // Own lessons + lessons where the student is an attendee (joint /
      // shared-package lessons), today or tomorrow, scheduled, not skipped.
      const [own, attRows] = await Promise.all([
        supabase
          .from('lessons')
          .select('id, lesson_date, lesson_time, lesson_type, duration_minutes, coach_id, student_id')
          .eq('student_id', studentId)
          .eq('status', 'scheduled')
          .eq('skipped', false)
          .gte('lesson_date', today)
          .lte('lesson_date', tomorrow)
          .order('lesson_date', { ascending: true })
          .order('lesson_time', { ascending: true }),
        supabase.from('lesson_attendees').select('lesson_id').eq('student_id', studentId),
      ]);
      if (cancelled) return;

      let candidates: PopupLesson[] = (own.data || []) as PopupLesson[];
      const attIds = (attRows.data || []).map((r: any) => r.lesson_id).filter(Boolean);
      const missingIds = attIds.filter((id: string) => !candidates.some((l) => l.id === id));
      if (missingIds.length > 0) {
        const { data: attLessons } = await supabase
          .from('lessons')
          .select('id, lesson_date, lesson_time, lesson_type, duration_minutes, coach_id, student_id')
          .in('id', missingIds)
          .eq('status', 'scheduled')
          .eq('skipped', false)
          .gte('lesson_date', today)
          .lte('lesson_date', tomorrow);
        if (cancelled) return;
        candidates = [...candidates, ...((attLessons || []) as PopupLesson[])];
      }

      candidates.sort((a, b) =>
        `${a.lesson_date}|${String(a.lesson_time || '00:00').slice(0, 5)}`.localeCompare(
          `${b.lesson_date}|${String(b.lesson_time || '00:00').slice(0, 5)}`,
        ),
      );

      // Next lesson that has not started yet.
      const next = candidates.find((l) => {
        if (l.lesson_date < today) return false;
        if (l.lesson_date === today && String(l.lesson_time || '00:00').slice(0, 5) <= nowTime) return false;
        return true;
      });
      if (!next) return;

      // Already answered (confirmed or declined) -> never show again.
      const { data: confirmation } = await supabase
        .from('lesson_confirmations' as any)
        .select('status')
        .eq('lesson_id', next.id)
        .eq('student_id', studentId)
        .maybeSingle();
      if (cancelled) return;
      if (confirmation) return;

      // Dismissed with the X earlier -> never show again for this lesson.
      try {
        if (window.localStorage.getItem(dismissedKey(next.id))) return;
      } catch {
        // Private mode: dismissal just won't persist; the pop-up still shows once.
      }

      // Coach first name for "· con Santiago" (omit if it cannot be read).
      let firstName: string | null = null;
      if (next.coach_id) {
        const { data: coach } = await supabase
          .from('profiles')
          .select('full_name')
          .eq('id', next.coach_id)
          .maybeSingle();
        firstName = coach?.full_name?.split(' ')[0] || null;
      }
      if (cancelled) return;
      setCoachFirstName(firstName);
      setLesson(next);
      setOpen(true);
    };

    load();
    return () => { cancelled = true; };
  }, [studentId, isDemoMode]);

  // Dismiss without changing anything (X, overlay click, Escape).
  const dismiss = () => {
    if (lesson) {
      try {
        window.localStorage.setItem(dismissedKey(lesson.id), '1');
      } catch {
        // Ignore storage failures.
      }
      setHandledIds((prev) => new Set(prev).add(lesson.id));
    }
    setOpen(false);
  };

  const answer = async (status: 'confirmed' | 'declined') => {
    if (!lesson || submitting) return;
    setSubmitting(status);
    try {
      const { data, error } = await supabase.functions.invoke('confirm-lesson', {
        body: { lesson_id: lesson.id, status },
      });
      if (error) throw error;
      if ((data as any)?.success === false) {
        throw new Error((data as any)?.error || 'Could not save');
      }
      setHandledIds((prev) => new Set(prev).add(lesson.id));
      setOpen(false);
      toast.success(
        status === 'confirmed'
          ? t('confirmClassPopup.confirmedToast')
          : t('confirmClassPopup.declinedToast'),
      );
      // Refresh the dashboard / calendar so the answer shows immediately.
      await queryClient.invalidateQueries({ refetchType: 'all' });
    } catch (e: any) {
      toast.error(e?.message || t('confirmClassPopup.errorToast'));
    } finally {
      setSubmitting(null);
    }
  };

  if (isDemoMode || !lesson || handledIds.has(lesson.id)) return null;

  const dateLabel = formatPopupDate(lesson.lesson_date, locale);
  const timeLabel = formatLessonTime({ lesson_time: lesson.lesson_time });
  const coachPart = coachFirstName
    ? ` · ${t('confirmClassPopup.withCoach').replace('{name}', coachFirstName)}`
    : '';
  const detailLine = `${dateLabel} · ${timeLabel} · ${lesson.lesson_type || ''}${coachPart}`;

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) dismiss();
        else setOpen(true);
      }}
    >
      <DialogContent className="max-w-sm">
        <DialogTitle className="text-[#F5F0E8] text-xl font-semibold pr-8">
          {t('confirmClassPopup.title')}
        </DialogTitle>

        <p className="text-[#F5F0E8]/75 text-[15px] leading-relaxed -mt-1">
          {detailLine}
        </p>

        <div className="grid gap-2.5 mt-1">
          <button
            type="button"
            disabled={submitting !== null}
            onClick={() => answer('confirmed')}
            className="h-12 rounded-xl font-bold text-[15px] flex items-center justify-center gap-2 transition-opacity disabled:opacity-60"
            style={{ background: '#F0C040', color: '#111111' }}
          >
            {submitting === 'confirmed' ? (
              <Loader2 className="h-5 w-5 animate-spin" />
            ) : (
              <Check className="h-5 w-5" />
            )}
            {t('confirmClassPopup.confirm')}
          </button>
          <button
            type="button"
            disabled={submitting !== null}
            onClick={() => answer('declined')}
            className="h-12 rounded-xl font-semibold text-[15px] flex items-center justify-center gap-2 transition-opacity disabled:opacity-60"
            style={{
              background: 'transparent',
              border: '1px solid rgba(255,255,255,0.18)',
              color: '#F5F0E8',
            }}
          >
            {submitting === 'declined' ? (
              <Loader2 className="h-5 w-5 animate-spin" />
            ) : (
              <X className="h-5 w-5" />
            )}
            {t('confirmClassPopup.decline')}
          </button>
        </div>

        <p className="text-center text-xs text-[#F5F0E8]/50 mt-1">
          {t('confirmClassPopup.dismissNote')}
        </p>
      </DialogContent>
    </Dialog>
  );
}

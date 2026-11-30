import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { Loader2, Check, X, CalendarCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import ApexBrand from '@/components/ApexBrand';
import { useLanguage } from '@/contexts/LanguageContext';
import { formatLessonDate, formatLessonTime } from '@/lib/formatLessonDateTime';

/**
 * Weekly attendance confirmation — locked public page (/confirmar/:token).
 * No login: the token from the Sunday email identifies the student. The
 * page shows ONLY the confirmation (no app menu, no navigation — the global
 * nav/FABs/banners hide on /confirmar routes). Each lesson of next week can
 * be confirmed ("Voy") or declined ("No voy"); the answer can change until
 * the lesson starts. A "No voy" cancels the lesson so the slot frees up.
 */

interface ConfirmLesson {
  id: string;
  lesson_date: string;
  lesson_time: string;
  lesson_type: string | null;
  duration_minutes: number | null;
  lesson_status: string;
  response: 'confirmed' | 'declined' | null;
  can_change: boolean;
  package_number: number | null;
  package_size: number | null;
  package_remaining_after: number | null;
}

interface LookupResult {
  valid: boolean;
  reason?: string;
  student_name?: string;
  week_start?: string;
  week_end?: string;
  already_responded?: boolean;
  lessons?: ConfirmLesson[];
}

export default function ConfirmAttendance() {
  const { token } = useParams<{ token: string }>();
  const { t, language } = useLanguage();
  const locale = language === 'es' ? 'es-MX' : 'en-US';

  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<LookupResult | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // lessonId -> 'confirmed' | 'declined'
  const [choices, setChoices] = useState<Record<string, 'confirmed' | 'declined'>>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    (async () => {
      try {
        const { data: res, error } = await supabase.functions.invoke('confirm-attendance', {
          body: { action: 'lookup', token },
        });
        if (cancelled) return;
        if (error) throw error;
        const result = res as LookupResult;
        setData(result);
        if (result?.valid && result.lessons) {
          const initial: Record<string, 'confirmed' | 'declined'> = {};
          for (const l of result.lessons) {
            if (l.response) initial[l.id] = l.response;
          }
          setChoices(initial);
        }
      } catch (e: any) {
        if (!cancelled) setLoadError(e?.message || t('misc.confirmLoadError'));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [token]);

  const handleSubmit = async () => {
    if (!token || !data?.lessons) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const responses = data.lessons
        .filter((l) => l.can_change && choices[l.id])
        .map((l) => ({ lesson_id: l.id, status: choices[l.id] }));
      if (responses.length === 0) {
        setSubmitError(t('misc.confirmNoLessons'));
        return;
      }
      const { data: res, error } = await supabase.functions.invoke('confirm-attendance', {
        body: { action: 'submit', token, responses },
      });
      if (error) throw error;
      if ((res as any)?.success === false) throw new Error((res as any)?.error || 'Could not save');
      setDone(true);
      // Refresh current state so reopening the link shows the new answers.
      setData((prev) => prev ? {
        ...prev,
        already_responded: true,
        lessons: prev.lessons?.map((l) => ({
          ...l,
          response: choices[l.id] ?? l.response,
          lesson_status: choices[l.id] === 'declined' ? 'cancelled' : choices[l.id] === 'confirmed' ? 'scheduled' : l.lesson_status,
        })),
      } : prev);
    } catch (e: any) {
      setSubmitError(e?.message || t('misc.confirmLoadError'));
    } finally {
      setSubmitting(false);
    }
  };

  const weekLabel = data?.week_start
    ? formatLessonDate({ lesson_date: data.week_start }, 'short', locale)
    : '';

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#0d1410]">
        <Loader2 className="h-8 w-8 animate-spin text-[#F0C040]" />
      </div>
    );
  }

  // Invalid / expired / load error — only a message, no app navigation.
  if (loadError || !data?.valid) {
    const reason = data?.reason;
    const message = reason === 'expired'
      ? t('misc.confirmExpired')
      : reason === 'not_found'
        ? t('misc.confirmInvalid')
        : loadError || t('misc.confirmInvalid');
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-[#0d1410] text-[#F5F0E8] px-6 text-center">
        <div className="mb-5"><ApexBrand size="sm" /></div>
        <CalendarCheck className="h-10 w-10 text-[#F0C040] mb-4" />
        <h1 className="text-2xl font-semibold mb-2">{t('misc.confirmTitle')}</h1>
        <p className="text-[#F5F0E8]/70 max-w-sm">{message}</p>
      </div>
    );
  }

  const lessons = data.lessons || [];
  const firstName = (data.student_name || 'Alumno').split(' ')[0];

  // Done screen — only the confirmation, nothing else.
  if (done) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-[#0d1410] text-[#F5F0E8] px-6 text-center">
        <div className="mb-5"><ApexBrand size="sm" /></div>
        <div className="h-16 w-16 rounded-full flex items-center justify-center mb-4" style={{ background: 'rgba(74,124,89,0.25)', border: '1px solid rgba(74,124,89,0.6)' }}>
          <Check className="h-8 w-8 text-[#7CC598]" />
        </div>
        <h1 className="text-2xl font-semibold mb-2">{t('misc.confirmDoneTitle')}</h1>
        <p className="text-[#F5F0E8]/70 max-w-sm leading-relaxed">{t('misc.confirmDoneBody')}</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#0d1410] text-[#F5F0E8]">
      <header className="px-4 py-4 border-b border-white/10 flex items-center justify-center">
        <ApexBrand size="sm" />
      </header>

      <main className="max-w-lg mx-auto px-4 py-6">
        <div className="text-center mb-6">
          <h1 className="text-2xl font-semibold">{t('misc.confirmTitle')}</h1>
          <p className="text-[#F5F0E8]/70 mt-1">
            {t('misc.confirmWeekOf').replace('{week}', weekLabel)}
          </p>
          <p className="text-[#F5F0E8]/85 mt-3 leading-relaxed">
            {language === 'es' ? `Hola ${firstName}.` : `Hi ${firstName}.`} {t('misc.confirmIntro')}
          </p>
        </div>

        {lessons.length === 0 ? (
          <p className="text-center text-[#F5F0E8]/70 py-8">{t('misc.confirmNoLessons')}</p>
        ) : (
          <div className="space-y-3">
            {lessons.map((l) => {
              const choice = choices[l.id];
              const locked = !l.can_change;
              const typeLabel = l.lesson_type === 'Range' ? 'Tiro de práctica' : (l.lesson_type || '—');
              const packageLine = l.package_number != null && l.package_size != null
                ? t('misc.confirmClassOf')
                    .replace('{n}', String(l.package_number))
                    .replace('{m}', String(l.package_size))
                    .replace('{x}', String(l.package_remaining_after ?? 0))
                : null;
              return (
                <div
                  key={l.id}
                  className="rounded-2xl p-4"
                  style={{ background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.10)' }}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-semibold text-[15px]">
                        {formatLessonDate({ lesson_date: l.lesson_date }, 'fullLong', locale)}
                      </div>
                      <div className="text-sm text-[#F5F0E8]/70 mt-0.5">
                        {formatLessonTime({ lesson_time: l.lesson_time })} · {typeLabel} · {l.duration_minutes || 60} min
                      </div>
                      {packageLine && (
                        <div className="text-xs mt-1 font-medium" style={{ color: '#F0C040' }}>
                          {packageLine}
                        </div>
                      )}
                      {l.lesson_status === 'cancelled' && (
                        <div className="text-xs mt-1 text-red-300">No vas — lugar liberado</div>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2 mt-3">
                    <button
                      type="button"
                      disabled={locked}
                      onClick={() => setChoices((prev) => ({ ...prev, [l.id]: 'confirmed' }))}
                      className="h-11 rounded-xl font-semibold text-sm flex items-center justify-center gap-1.5 transition-all disabled:opacity-50"
                      style={{
                        background: choice === 'confirmed' ? '#4a7c59' : 'rgba(74,124,89,0.15)',
                        border: choice === 'confirmed' ? '1px solid #4a7c59' : '1px solid rgba(74,124,89,0.45)',
                        color: '#F5F0E8',
                      }}
                    >
                      <Check className="h-4 w-4" /> {t('misc.confirmGoing')}
                    </button>
                    <button
                      type="button"
                      disabled={locked}
                      onClick={() => setChoices((prev) => ({ ...prev, [l.id]: 'declined' }))}
                      className="h-11 rounded-xl font-semibold text-sm flex items-center justify-center gap-1.5 transition-all disabled:opacity-50"
                      style={{
                        background: choice === 'declined' ? 'rgba(239,68,68,0.25)' : 'rgba(239,68,68,0.08)',
                        border: choice === 'declined' ? '1px solid rgba(239,68,68,0.7)' : '1px solid rgba(239,68,68,0.35)',
                        color: '#FCA5A5',
                      }}
                    >
                      <X className="h-4 w-4" /> {t('misc.confirmNotGoing')}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {lessons.length > 0 && (
          <>
            <Button
              onClick={handleSubmit}
              disabled={submitting || lessons.every((l) => !l.can_change)}
              className="w-full h-12 mt-5 text-base font-bold"
              style={{ background: '#EF9F27', color: '#0e2410' }}
            >
              {submitting
                ? <Loader2 className="h-5 w-5 animate-spin" />
                : data.already_responded
                  ? t('misc.confirmUpdate')
                  : t('misc.confirmSubmit')}
            </Button>
            {submitError && (
              <p className="text-center text-red-300 text-sm mt-3">{submitError}</p>
            )}
            <p className="text-center text-xs text-[#F5F0E8]/50 mt-4">
              {t('misc.confirmChangeNote')}
            </p>
          </>
        )}
      </main>
    </div>
  );
}

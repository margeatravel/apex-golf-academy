import { useState } from 'react';
import { Check, Loader2, Undo2 } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { useLanguage } from '@/contexts/LanguageContext';
import { getCancunToday } from '@/lib/cancunDate';
import { materializeRecurringLesson } from '@/lib/materializeRecurringLesson';
import type { SlotItem } from './calendarTypes';

interface Attendee {
  id: string;
  name: string;
  confirmed: boolean;
}

/**
 * Sunday that closes next week (weeks run Monday–Sunday, like the weekly
 * confirmation email). Students only confirm the week ahead, so later weeks
 * can't be confirmed yet.
 */
export function lastConfirmableDate(today: string): string {
  const [y, m, d] = today.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  const daysToSunday = (7 - date.getUTCDay()) % 7;
  date.setUTCDate(date.getUTCDate() + daysToSunday + 7);
  return date.toISOString().slice(0, 10);
}

/** Can this tile be confirmed by the coach? Fixed or one-time, still scheduled, today through next week. */
function isConfirmable(slot: SlotItem): boolean {
  const today = getCancunToday();
  return (
    (slot.kind === 'fixed' || slot.kind === 'one_time') &&
    (slot.status ?? 'scheduled') === 'scheduled' &&
    slot.date >= today &&
    slot.date <= lastConfirmableDate(today)
  );
}

/**
 * "Confirmar clase": the coach records that the student already confirmed
 * (WhatsApp, in person…). Writes the same lesson_confirmations row the
 * student's own confirmation does. One button per student in joint lessons.
 */
export function ConfirmLessonButtons({ slot, onDone }: { slot: SlotItem; onDone: () => void }) {
  const { role } = useAuth();
  const { language } = useLanguage();
  const es = language === 'es';
  const queryClient = useQueryClient();
  const [savingId, setSavingId] = useState<string | null>(null);

  const lessonId = slot.lesson_id ?? slot.raw?.lesson?.id ?? null;
  const recurringId = slot.recurring_slot_id ?? slot.raw?.recurring?.id ?? null;
  const enabled =
    (role === 'admin' || role === 'coach') && isConfirmable(slot) && !!(lessonId || recurringId);

  const queryKey = ['slot-confirmation', lessonId, recurringId, slot.date];
  const { data: attendees = [], isLoading, isError } = useQuery({
    queryKey,
    enabled,
    staleTime: 0,
    queryFn: async (): Promise<Attendee[]> => {
      let ids: string[] = [];
      const confirmed = new Set<string>();
      if (lessonId) {
        const [att, conf] = await Promise.all([
          supabase.from('lesson_attendees').select('student_id').eq('lesson_id', lessonId),
          supabase.from('lesson_confirmations' as any).select('student_id, status').eq('lesson_id', lessonId),
        ]);
        if (att.error) throw att.error;
        if (conf.error) throw conf.error;
        ids = (att.data || []).map((r: any) => r.student_id);
        (conf.data || []).forEach((r: any) => { if (r.status === 'confirmed') confirmed.add(r.student_id); });
      } else {
        // Future week of a fixed schedule: no lesson row yet, so read who comes from the schedule.
        const { data, error } = await supabase
          .from('recurring_lesson_slots')
          .select('*')
          .eq('id', recurringId!)
          .maybeSingle();
        if (error) throw error;
        ids = ((data as any)?.attendee_ids ?? []).filter(Boolean);
      }
      if (ids.length === 0 && slot.student_id) ids = [slot.student_id];
      ids = Array.from(new Set(ids));
      if (ids.length === 0) return [];
      const { data: profs, error: profError } = await supabase
        .from('profiles').select('id, full_name, email').in('id', ids);
      if (profError) throw profError;
      const names = new Map((profs || []).map((p: any) => [p.id, p.full_name || p.email]));
      return ids.map((id) => ({
        id,
        name: names.get(id) || (id === slot.student_id && slot.student_name) || (es ? 'Alumno' : 'Student'),
        confirmed: confirmed.has(id),
      }));
    },
  });

  if (!enabled) return null;

  if (isLoading) {
    return (
      <Button disabled className="justify-start gap-2 bg-[#4a7c59] text-[#F5F0E8]">
        <Loader2 className="h-4 w-4 animate-spin" /> {es ? 'Confirmar clase' : 'Confirm lesson'}
      </Button>
    );
  }
  if (isError) {
    return (
      <p className="text-[12px] text-red-200 px-1 leading-snug">
        {es ? 'No se pudo revisar si está confirmada. Cierra y vuelve a abrir.' : 'Could not check the confirmation. Close and reopen.'}
      </p>
    );
  }

  const toggle = async (a: Attendee) => {
    setSavingId(a.id);
    try {
      const id = lessonId ?? (await materializeRecurringLesson(recurringId!, slot.date));
      const { error } = await supabase.rpc('coach_set_lesson_confirmation' as any, {
        _lesson_id: id,
        _student_id: a.id,
        _confirmed: !a.confirmed,
      } as any);
      if (error) throw error;
      toast.success(
        a.confirmed
          ? es ? `Confirmación quitada: ${a.name}` : `Confirmation removed: ${a.name}`
          : es ? `Clase confirmada: ${a.name}` : `Lesson confirmed: ${a.name}`,
      );
      if (attendees.length === 1) {
        onDone();
      } else {
        queryClient.setQueryData<Attendee[]>(queryKey, (prev) =>
          prev?.map((p) => (p.id === a.id ? { ...p, confirmed: !a.confirmed } : p)),
        );
      }
    } catch (e: any) {
      toast.error(e?.message || (es ? 'No se pudo guardar la confirmación' : 'Could not save the confirmation'));
    } finally {
      setSavingId(null);
      queryClient.invalidateQueries({ queryKey: ['master-calendar-week'] });
    }
  };

  const joint = attendees.length > 1;
  return (
    <>
      {attendees.map((a) => {
        const label = a.confirmed
          ? es ? 'Quitar confirmación' : 'Remove confirmation'
          : es ? 'Confirmar clase' : 'Confirm lesson';
        const Icon = savingId === a.id ? Loader2 : a.confirmed ? Undo2 : Check;
        return (
          <Button
            key={a.id}
            onClick={() => toggle(a)}
            disabled={!!savingId}
            variant={a.confirmed ? 'outline' : 'default'}
            className={`justify-start gap-2 ${a.confirmed ? '' : 'bg-[#4a7c59] hover:bg-[#4a7c59]/80 text-[#F5F0E8] font-semibold'}`}
          >
            <Icon className={`h-4 w-4 ${savingId === a.id ? 'animate-spin' : ''}`} />{' '}
            <span className="truncate">{label}{joint ? ` · ${a.name}` : ''}</span>
          </Button>
        );
      })}
    </>
  );
}

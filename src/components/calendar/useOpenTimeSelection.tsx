import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ListChecks, Loader2, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { useLanguage } from '@/contexts/LanguageContext';
import { isDemoModeActive } from '@/contexts/DemoModeContext';
import { getCancunToday } from '@/lib/cancunDate';
import { SlotTile } from './SlotTile';
import type { SlotItem } from './calendarTypes';

const isRemovable = (s: SlotItem, today: string) => s.kind === 'open' && s.date >= today;

/**
 * Multi-select on the week calendar: pick open times and delete them together.
 * Only open tiles can be picked, never a student's lesson. Each one is removed
 * for its own date; fixed schedules and other weeks don't change, and the day
 * is not blocked.
 */
export function useOpenTimeSelection(byDate: Record<string, SlotItem[]>, weekKey: string) {
  const { user, effectiveCoachId } = useAuth();
  const { language } = useLanguage();
  const es = language === 'es';
  const queryClient = useQueryClient();
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);

  // Moving to another week never carries a hidden selection along.
  useEffect(() => { setPicked(new Set()); }, [weekKey]);

  const today = getCancunToday();
  const open = useMemo(
    () => Object.values(byDate).flat().filter((s) => isRemovable(s, today)),
    [byDate, today],
  );
  // Tiles that disappeared (booked meanwhile) drop out of the selection.
  const selected = open.filter((s) => picked.has(s.id));

  const stop = () => { setSelecting(false); setPicked(new Set()); setConfirming(false); };
  const toggleMany = (slots: SlotItem[]) => setPicked((prev) => {
    const next = new Set(prev);
    const all = slots.every((s) => next.has(s.id));
    slots.forEach((s) => (all ? next.delete(s.id) : next.add(s.id)));
    return next;
  });

  const remove = async () => {
    const coachId = effectiveCoachId ?? user?.id;
    if (!coachId || selected.length === 0) return;
    if (isDemoModeActive()) {
      toast.info(es ? 'En modo demo no se borran horarios' : 'Open times are not deleted in demo mode');
      return stop();
    }
    setSaving(true);
    try {
      const lessonIds = selected
        .filter((s) => s.open_gap_reason === 'skipped_week').map((s) => s.raw?.lesson?.id).filter(Boolean);
      const spotIds = selected.filter((s) => s.raw?.open?.specific_date).map((s) => s.raw.open.id);
      const { error } = await supabase.rpc('remove_open_times' as any, {
        _coach_id: coachId,
        _lesson_ids: lessonIds,
        _spot_ids: spotIds,
        _times: selected.map((s) => ({ date: s.date, time: s.start_time })),
      } as any);
      if (error) throw error;
      const n = selected.length;
      toast.success(es
        ? `${n} horario${n === 1 ? '' : 's'} libre${n === 1 ? '' : 's'} borrado${n === 1 ? '' : 's'}`
        : `${n} open time${n === 1 ? '' : 's'} deleted`);
      stop();
    } catch (e: any) {
      setConfirming(false);
      toast.error(String(e?.message).includes('OPEN_TIMES_CHANGED')
        ? (es ? 'Uno de los horarios acaba de cambiar. No se borró nada; revisa y vuelve a intentar.' : 'One of the times just changed. Nothing was deleted; check and try again.')
        : e?.message || (es ? 'No se pudieron borrar los horarios' : 'Could not delete the open times'));
    } finally {
      setSaving(false);
      for (const key of ['master-calendar-week', 'master-calendar-month', 'available-slots', 'admin-open-priority-spots']) {
        queryClient.invalidateQueries({ queryKey: [key] });
      }
    }
  };

  const outline = 'h-9 border-white/15 bg-white/5 hover:bg-white/10 text-[#F5F0E8]';

  const toggleButton = (
    <Button size="sm" variant="outline" className={outline} onClick={() => (selecting ? stop() : setSelecting(true))}>
      <ListChecks className="h-3.5 w-3.5 mr-1" />
      {selecting ? (es ? 'Cancelar' : 'Cancel') : (es ? 'Seleccionar' : 'Select')}
    </Button>
  );

  const n = selected.length;
  const bar = selecting ? (
    <div
      className="sticky top-2 z-20 mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-[#F0C040]/50 bg-[#0d1f18] p-3 shadow-lg"
      role="region"
      aria-label={es ? 'Selección de horarios libres' : 'Open time selection'}
    >
      <span className="flex-1 min-w-[180px] text-sm font-medium text-[#F5F0E8]" aria-live="polite">
        {open.length === 0
          ? (es ? 'No hay horarios libres esta semana' : 'No open times this week')
          : n === 0
          ? (es ? 'Toca los horarios libres que quieres borrar' : 'Tap the open times you want to delete')
          : (es ? `${n} seleccionado${n === 1 ? '' : 's'}` : `${n} selected`)}
      </span>
      {open.length > 0 && (
        <Button size="sm" variant="outline" className={outline} onClick={() => toggleMany(open)}>
          {n === open.length ? (es ? 'Quitar todos' : 'Clear all') : (es ? 'Toda la semana' : 'Whole week')}
        </Button>
      )}
      <Button
        size="sm"
        disabled={n === 0}
        onClick={() => setConfirming(true)}
        className="h-9 bg-red-700 hover:bg-red-600 text-white font-semibold"
      >
        <Trash2 className="h-3.5 w-3.5 mr-1" /> {es ? 'Borrar' : 'Delete'}{n > 0 ? ` ${n}` : ''}
      </Button>

      <AlertDialog open={confirming} onOpenChange={(v) => { if (!saving) setConfirming(v); }}>
        <AlertDialogContent style={{ background: 'rgba(0,0,0,0.92)', borderColor: 'rgba(255,255,255,0.15)' }}>
          <AlertDialogHeader>
            <AlertDialogTitle className="text-[#F5F0E8]">
              {es ? `¿Borrar ${n} horario${n === 1 ? '' : 's'} libre${n === 1 ? '' : 's'}?` : `Delete ${n} open time${n === 1 ? '' : 's'}?`}
            </AlertDialogTitle>
            <AlertDialogDescription className="text-[#F5F0E8]/75">
              {es
                ? 'Nadie podrá reservarlos en esas fechas. Las clases de tus alumnos, sus horarios fijos y las demás semanas no cambian, y el día no se bloquea.'
                : "Nobody will be able to book them on those dates. Lessons, fixed schedules and other weeks don't change, and the day is not blocked."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={saving}>{es ? 'Cancelar' : 'Cancel'}</AlertDialogCancel>
            <AlertDialogAction
              disabled={saving}
              onClick={(e) => { e.preventDefault(); remove(); }}
              className="bg-red-700 hover:bg-red-600 text-white"
            >
              {saving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              {es ? 'Borrar' : 'Delete'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  ) : null;

  /** "Todo el día" under each date while selecting. */
  const dayButton = (iso: string) => {
    const slots = (byDate[iso] || []).filter((s) => isRemovable(s, today));
    if (!selecting || slots.length === 0) return null;
    const all = slots.every((s) => picked.has(s.id));
    return (
      <button
        type="button"
        onClick={() => toggleMany(slots)}
        aria-pressed={all}
        className="mb-2 h-8 w-full rounded-lg border border-[#F0C040]/50 text-[11px] font-semibold text-[#F0C040] hover:bg-[#F0C040]/10"
      >
        {all ? (es ? 'Quitar día' : 'Clear day') : (es ? 'Todo el día' : 'Whole day')}
      </button>
    );
  };

  const renderSlot = (slot: SlotItem, onOpen: (s: SlotItem) => void) => {
    if (!selecting) return <SlotTile key={slot.id} slot={slot} onClick={onOpen} />;
    if (!isRemovable(slot, today)) {
      return <div key={slot.id} className="opacity-40 pointer-events-none" aria-hidden="true"><SlotTile slot={slot} /></div>;
    }
    const on = picked.has(slot.id);
    return (
      <div
        key={slot.id}
        className="rounded-md"
        style={on ? { background: 'rgba(240,192,64,0.30)', boxShadow: '0 0 0 2px #F0C040' } : undefined}
      >
        <SlotTile slot={slot} selected={on} onClick={() => toggleMany([slot])} />
      </div>
    );
  };

  return { selecting, toggleButton, bar, dayButton, renderSlot };
}

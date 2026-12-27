import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import {
  CalendarOff,
  CalendarPlus,
  UserPlus,
  Pencil,
  Trash2,
  Ban,
  Users,
  ExternalLink,
} from 'lucide-react';
import { ConfirmLessonButtons } from './ConfirmLessonButtons';
import { SlotItem, SLOT_STYLE, fmtTime12h, WEEKDAYS_FULL, isDerivedOpenGap } from './calendarTypes';
import { getCancunToday } from '@/lib/cancunDate';
import { supabase } from '@/integrations/supabase/client';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { trimAfterRestore } from '@/lib/skipWeekSync';

/** "Oswaldo Humberto Canto Hernández" → "Oswaldo Canto" (first name + first surname). */
function shortName(full?: string | null): string {
  const w = (full || '').trim().split(/\s+/).filter(Boolean);
  if (w.length >= 4) return `${w[0]} ${w[2]}`;
  if (w.length >= 2) return `${w[0]} ${w[1]}`;
  return w[0] || '';
}

interface BaseProps {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  /** Existing slot tapped, OR null when an empty cell was tapped. */
  slot: SlotItem | null;
  /** Date+time of the empty cell tap (used when slot is null). */
  emptyCell?: { date: string; suggestedTime?: string } | null;

  // Action handlers — provided by the parent so it can route to the right modal.
  onSkipWeek?: (slot: SlotItem) => void;
  onEditLesson?: (slot: SlotItem) => void;
  onEditRecurring?: (slot: SlotItem) => void;
  onEditOpenSpot?: (slot: SlotItem) => void;
  onAddOpenSpot?: (date: string) => void;
  /** Book a student directly on the tapped day. */
  onAssignLesson?: (date: string) => void;
  onAddBlock?: (date: string) => void;
  onAssignToStudent?: (slot: SlotItem) => void;
  onConvertOpenToOneTime?: (slot: SlotItem) => void;
  onDeleteRecurring?: (slot: SlotItem) => void;
  onDeleteOpenSpot?: (slot: SlotItem) => void;
  onDeleteLesson?: (slot: SlotItem) => void;
  /** Skipped-week gap: pick a new time/duration/location for this date only. */
  onEditDerivedGap?: (slot: SlotItem) => void;
}

function fmtNiceDate(iso: string) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1, d, 12, 0, 0);
  return `${WEEKDAYS_FULL[dt.getDay()]}, ${dt.toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
  })}`;
}

/**
 * Universal per-slot action sheet for the Master Calendar.
 *
 * The visible actions adapt to the slot kind so the coach always sees the
 * right verbs for what they tapped (recurring, one-off, open, blocked,
 * skipped) — and on an empty cell, the "Add open spot / Block this time"
 * fast-path.
 */
export function SlotActionSheet(props: BaseProps) {
  const queryClient = useQueryClient();
  // Skipped week left open → close it so nobody can book that time this week.
  // Only this week's skipped lesson changes; the student's fixed schedule stays.
  const closeSkippedWeek = async (lessonId: string) => {
    const { error } = await supabase
      .from('lessons')
      .update({ skip_keep_closed: true })
      .eq('id', lessonId)
      .eq('skipped', true);
    if (error) {
      toast.error('Could not close this time');
      return;
    }
    toast.success('Time closed for this week — nobody can book it');
    queryClient.invalidateQueries({ queryKey: ['master-calendar-week'] });
    queryClient.invalidateQueries({ queryKey: ['available-slots'] });
  };
  // Put the fixed-schedule student back in this week's time (undo the skip).
  // Same write + package trim as SkipWeekModal's restore path.
  const restoreSkippedWeek = async (lesson: any, recurringSlotId: string | null, who: string) => {
    const { error } = await supabase
      .from('lessons')
      .update({ skipped: false, skipped_at: null, skip_keep_closed: false })
      .eq('id', lesson.id)
      .eq('skipped', true);
    if (error) {
      toast.error('Could not assign this time');
      return;
    }
    await trimAfterRestore({
      id: lesson.id,
      package_id: lesson.package_id ?? null,
      recurring_slot_id: recurringSlotId,
      lesson_date: lesson.lesson_date,
    });
    toast.success(`${who || 'Student'} is back in this time this week`);
    queryClient.invalidateQueries({ queryKey: ['master-calendar-week'] });
    queryClient.invalidateQueries({ queryKey: ['available-slots'] });
  };
  const {
    open,
    onOpenChange,
    slot,
    emptyCell,
    onSkipWeek,
    onEditLesson,
    onEditRecurring,
    onEditOpenSpot,
    onAddOpenSpot,
    onAssignLesson,
    onAddBlock,
    onAssignToStudent,
    onConvertOpenToOneTime,
    onDeleteRecurring,
    onDeleteOpenSpot,
    onDeleteLesson,
    onEditDerivedGap,
  } = props;
  const navigate = useNavigate();
  // Removing a real open spot needs an explicit second step that says
  // exactly what disappears (every week vs one date) — never one tap.
  const [confirmRemoveOpen, setConfirmRemoveOpen] = useState(false);
  const [confirmDeleteGap, setConfirmDeleteGap] = useState(false);
  // Removing a student's whole fixed schedule (all weeks) also needs an
  // explicit second step naming the student and the weekly day/time, so it
  // can't be confused with "Delete this lesson only" / "Skip this week".
  const [confirmRemoveRecurring, setConfirmRemoveRecurring] = useState<SlotItem | null>(null);
  useEffect(() => {
    setConfirmRemoveOpen(false);
    setConfirmDeleteGap(false);
    setConfirmRemoveRecurring(null);
  }, [open, slot?.id, emptyCell?.date]);

  const close = () => onOpenChange(false);
  const wrap = (fn?: () => void) => () => {
    fn?.();
    close();
  };

  // Empty-cell mode
  if (!slot && emptyCell) {
    if (emptyCell.date < getCancunToday()) {
      return (
        <Dialog open={open} onOpenChange={onOpenChange}>
          <DialogContent className="max-w-sm">
            <DialogHeader>
              <DialogTitle className="text-[#F5F0E8] text-base">
                {fmtNiceDate(emptyCell.date)}
              </DialogTitle>
              <DialogDescription className="text-[#F5F0E8]/65 text-xs">
                This date already passed — nothing can be added here.
              </DialogDescription>
            </DialogHeader>
          </DialogContent>
        </Dialog>
      );
    }
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="text-[#F5F0E8] text-base">
              {fmtNiceDate(emptyCell.date)}
            </DialogTitle>
            <DialogDescription className="text-[#F5F0E8]/65 text-xs">
              No slot here yet — what would you like to add?
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2 mt-2">
            <Button
              onClick={wrap(() => onAddOpenSpot?.(emptyCell.date))}
              className="justify-start gap-2 bg-[#4a7c59] hover:bg-[#4a7c59]/80 text-[#F5F0E8]"
            >
              <CalendarPlus className="h-4 w-4" /> Horario libre
            </Button>
            {onAssignLesson && (
              <Button
                onClick={wrap(() => onAssignLesson(emptyCell.date))}
                className="justify-start gap-2 bg-[#F0C040] hover:bg-[#F0C040]/90 text-[#0d1f18] font-semibold"
              >
                <UserPlus className="h-4 w-4" /> Asignar a alumno
              </Button>
            )}
            <Button
              onClick={wrap(() => navigate('/admin/students'))}
              variant="outline"
              className="justify-start gap-2"
            >
              <UserPlus className="h-4 w-4" /> Add fixed schedule for a student
            </Button>
            <Button
              onClick={wrap(() => onAddBlock?.(emptyCell.date))}
              variant="outline"
              className="justify-start gap-2 border-red-500/40 text-red-300 hover:bg-red-500/10"
            >
              <Ban className="h-4 w-4" /> Block this time
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    );
  }

  if (!slot) return null;

  const isPast = slot.date < getCancunToday();
  // A derived gap (skipped week / off-cadence / package exhausted) is not a
  // real open spot: there is no open-spot row to edit or remove, and
  // "removing" it would delete the student's entire fixed schedule.
  const derivedGap = isDerivedOpenGap(slot);
  const gapExplanation =
    slot.open_gap_reason === 'skipped_week'
      ? `${shortName((slot.raw as any)?.skipped_student_name) || 'The student'} skipped this week. His fixed schedule is not affected.`
      : slot.open_gap_reason === 'off_cadence'
      ? 'This is an off week in a fixed schedule that does not run every week. You can book a one-time lesson here; the fixed schedule itself is not changed.'
      : slot.open_gap_reason === 'package_exhausted'
      ? "The package behind this fixed schedule has no lessons left for this date. You can book a one-time lesson here; the fixed schedule itself is not changed."
      : 'This time is free this week only. You can book a one-time lesson here; no fixed schedule is changed.';
  const style = SLOT_STYLE[slot.kind];
  const headline =
    slot.kind === 'open'
      ? 'Open spot'
      : slot.kind === 'blocked'
      ? slot.notes || 'Blocked time'
      : slot.student_name || 'Unassigned';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm w-[calc(100vw-2rem)] overflow-hidden">
        <DialogHeader className="min-w-0">
          <div className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className="inline-block rounded"
              style={{ width: 12, height: 12, background: style.bg, border: style.border }}
            />
            <DialogTitle className="text-[#F5F0E8] text-base flex-1 truncate">
              {headline}
            </DialogTitle>
          </div>
          <DialogDescription className="text-[#F5F0E8]/65 text-xs">
            {fmtNiceDate(slot.date)} · {fmtTime12h(slot.start_time)} · {slot.duration_minutes}m
            {slot.lesson_type ? ` · ${slot.lesson_type}` : ''}
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-1 gap-2 mt-2 min-w-0 [&_button]:w-full [&_button]:min-w-0 [&_button]:overflow-hidden [&_button_svg]:shrink-0 [&_p]:break-words">
          {confirmRemoveRecurring && (() => {
            const target = confirmRemoveRecurring;
            const who = target.student_name || 'este alumno';
            const weekday = WEEKDAYS_FULL[new Date(target.date + 'T12:00:00').getDay()];
            return (
              <>
                <p className="text-[12px] text-red-200 px-1 leading-snug">
                  <strong>¿Borrar el horario fijo de {who}?</strong> Se quita su horario de los{' '}
                  {weekday} a las {fmtTime12h(target.start_time)} en <strong>todas las semanas</strong> y se
                  borran todas sus clases futuras de ese horario.
                </p>
                <p className="text-[11px] text-[#F5F0E8]/65 px-1 leading-snug">
                  Si solo no viene esta semana, usa "Skip this week" o "Delete this lesson only".
                </p>
                <Button
                  onClick={wrap(() => onDeleteRecurring?.(target))}
                  variant="outline"
                  className="justify-start gap-2 border-red-500/60 bg-red-500/15 text-red-200 hover:bg-red-500/25"
                >
                  <Trash2 className="h-4 w-4" /> Sí, borrar todas las semanas
                </Button>
                <Button
                  onClick={() => setConfirmRemoveRecurring(null)}
                  variant="outline"
                  className="justify-start gap-2"
                >
                  No, regresar
                </Button>
              </>
            );
          })()}
          {!confirmRemoveRecurring && (<>
          {/* Coach already heard from the student: mark the lesson confirmed */}
          <ConfirmLessonButtons key={slot.id} slot={slot} onDone={close} />
          {/* FIXED (recurring) — assigned to a student */}
          {slot.kind === 'fixed' && (
            <>
              <Button
                onClick={wrap(() => onEditLesson?.(slot))}
                variant="outline"
                className="justify-start gap-2"
              >
                <Pencil className="h-4 w-4" /> Edit this lesson
              </Button>
              <Button
                onClick={wrap(() => onSkipWeek?.(slot))}
                className="justify-start gap-2 bg-[#F0C040] hover:bg-[#F0C040]/90 text-[#0d1f18] font-semibold"
              >
                <CalendarOff className="h-4 w-4" /> Skip this week
              </Button>
              {slot.student_id && (
                <Button
                  onClick={wrap(() => navigate(`/admin/student/${slot.student_id}`))}
                  variant="outline"
                  className="justify-start gap-2"
                >
                  <ExternalLink className="h-4 w-4" /> Open student profile
                </Button>
              )}
              {onDeleteLesson && (
                <Button
                  onClick={wrap(() => onDeleteLesson(slot))}
                  variant="outline"
                  className="justify-start gap-2 border-red-500/40 text-red-300 hover:bg-red-500/10"
                >
                  <Trash2 className="h-4 w-4" /> Delete this lesson only
                </Button>
              )}
              <Button
                onClick={() => setConfirmRemoveRecurring(slot)}
                variant="outline"
                className="justify-start gap-2 border-red-500/40 text-red-300 hover:bg-red-500/10"
              >
                <Trash2 className="h-4 w-4" /> Remove recurring slot (all weeks)
              </Button>
            </>
          )}

          {/* SKIPPED — restore + open as one-time */}
          {slot.kind === 'skipped' && (
            <>
              <Button
                onClick={wrap(() => onSkipWeek?.(slot))}
                variant="outline"
                className="justify-start gap-2"
              >
                <CalendarOff className="h-4 w-4" /> Restore this week
              </Button>
              <p className="text-[11px] text-[#F5F0E8]/60 px-1 leading-snug">
                {slot.raw?.lesson?.skip_keep_closed
                  ? 'This week is closed — no other student can book it.'
                  : 'This week is open in the booking calendar — any other student can grab it as a one-off.'}
              </p>
            </>
          )}

          {/* ONE-TIME lesson */}
          {slot.kind === 'one_time' && (
            <>
              <Button
                onClick={wrap(() => onEditLesson?.(slot))}
                variant="outline"
                className="justify-start gap-2"
              >
                <Pencil className="h-4 w-4" /> Edit lesson
              </Button>
              {slot.student_id && (
                <Button
                  onClick={wrap(() => navigate(`/admin/student/${slot.student_id}`))}
                  variant="outline"
                  className="justify-start gap-2"
                >
                  <ExternalLink className="h-4 w-4" /> Open student profile
                </Button>
              )}
              {slot.lesson_id && onDeleteLesson && (
                <Button
                  onClick={wrap(() => onDeleteLesson(slot))}
                  variant="outline"
                  className="justify-start gap-2 border-red-500/40 text-red-300 hover:bg-red-500/10"
                >
                  <Trash2 className="h-4 w-4" /> Delete lesson
                </Button>
              )}
            </>
          )}

          {/* OPEN SPOT */}
          {slot.kind === 'open' && isPast && (
            <p className="text-[11px] text-[#F5F0E8]/60 px-1 leading-snug">
              This date already passed — this spot can no longer be booked, edited or removed.
            </p>
          )}
          {slot.kind === 'open' && !isPast && derivedGap && (() => {
            const raw = slot.raw as any;
            const lesson = raw?.lesson;
            const isSkip = slot.open_gap_reason === 'skipped_week' && !!lesson?.id;
            const who = shortName(raw?.skipped_student_name);
            if (confirmDeleteGap && isSkip) {
              return (
                <>
                  <p className="text-[11px] text-red-200/90 px-1 leading-snug">
                    Delete this open time on {fmtNiceDate(slot.date)} at {fmtTime12h(slot.start_time)}? Nobody will be able to book it this week. {who || 'The student'}'s fixed schedule is not affected.
                  </p>
                  <Button
                    onClick={wrap(() => closeSkippedWeek(lesson.id))}
                    variant="outline"
                    className="justify-start gap-2 border-red-500/60 bg-red-500/15 text-red-200 hover:bg-red-500/25"
                  >
                    <Trash2 className="h-4 w-4" /> <span className="truncate">Yes, delete this spot</span>
                  </Button>
                  <Button onClick={() => setConfirmDeleteGap(false)} variant="outline" className="justify-start gap-2">
                    Keep it
                  </Button>
                </>
              );
            }
            return (
              <>
                <p className="text-[11px] text-[#F5F0E8]/60 px-1 leading-snug">{gapExplanation}</p>
                <Button
                  onClick={wrap(() => onConvertOpenToOneTime?.(slot))}
                  className="justify-start gap-2 bg-[#4a7c59] hover:bg-[#4a7c59]/80 text-[#F5F0E8]"
                >
                  <UserPlus className="h-4 w-4" /> <span className="truncate">Assign student</span>
                </Button>
                {isSkip && (
                  <Button
                    onClick={wrap(() => restoreSkippedWeek(lesson, raw?.recurring?.id ?? lesson.recurring_slot_id ?? null, who))}
                    variant="outline"
                    className="justify-start gap-2"
                  >
                    <CalendarPlus className="h-4 w-4" />{' '}
                    <span className="truncate">Assign {who || 'student'} · fixed schedule</span>
                  </Button>
                )}
                {isSkip && onEditDerivedGap && (
                  <Button
                    onClick={wrap(() => onEditDerivedGap(slot))}
                    variant="outline"
                    className="justify-start gap-2"
                  >
                    <Pencil className="h-4 w-4" /> <span className="truncate">Edit this spot</span>
                  </Button>
                )}
                {isSkip && (
                  <Button
                    onClick={() => setConfirmDeleteGap(true)}
                    variant="outline"
                    className="justify-start gap-2 border-red-500/40 text-red-300 hover:bg-red-500/10"
                  >
                    <Trash2 className="h-4 w-4" /> <span className="truncate">Delete this spot</span>
                  </Button>
                )}
              </>
            );
          })()}
          {slot.kind === 'open' && !isPast && !derivedGap && !confirmRemoveOpen && (
            <>
              <Button
                onClick={wrap(() => onConvertOpenToOneTime?.(slot))}
                className="justify-start gap-2 bg-[#4a7c59] hover:bg-[#4a7c59]/80 text-[#F5F0E8]"
              >
                <CalendarPlus className="h-4 w-4" /> Book a one-time lesson
              </Button>
              <Button
                onClick={wrap(() => onAssignToStudent?.(slot))}
                variant="outline"
                className="justify-start gap-2"
              >
                <Users className="h-4 w-4" /> Book a recurring schedule
              </Button>
              <Button
                onClick={wrap(() => onEditOpenSpot?.(slot))}
                variant="outline"
                className="justify-start gap-2"
              >
                <Pencil className="h-4 w-4" /> Edit open spot
              </Button>
              <Button
                onClick={() => setConfirmRemoveOpen(true)}
                variant="outline"
                className="justify-start gap-2 border-red-500/40 text-red-300 hover:bg-red-500/10"
              >
                <Trash2 className="h-4 w-4" /> Delete open time
              </Button>
            </>
          )}
          {slot.kind === 'open' && !isPast && !derivedGap && confirmRemoveOpen && (
            <>
              <p className="text-[11px] text-red-200/90 px-1 leading-snug">
                {slot.raw?.open?.specific_date
                  ? `Remove this one-time open spot on ${fmtNiceDate(slot.date)} at ${fmtTime12h(slot.start_time)}? Students will no longer be able to claim it.`
                  : `Remove this open spot every week (${WEEKDAYS_FULL[new Date(slot.date + 'T12:00:00').getDay()]}s at ${fmtTime12h(slot.start_time)})? It disappears from all future weeks, not just this one. Students will no longer be able to claim it.`}
              </p>
              <Button
                onClick={wrap(() => onDeleteOpenSpot?.(slot))}
                variant="outline"
                className="justify-start gap-2 border-red-500/60 bg-red-500/15 text-red-200 hover:bg-red-500/25"
              >
                <Trash2 className="h-4 w-4" /> Yes, remove open spot
              </Button>
              <Button
                onClick={() => setConfirmRemoveOpen(false)}
                variant="outline"
                className="justify-start gap-2"
              >
                Keep it
              </Button>
            </>
          )}

          {/* BLOCKED */}
          {slot.kind === 'blocked' && (
            <Button
              onClick={wrap(() => navigate('/admin/availability'))}
              variant="outline"
              className="justify-start gap-2"
            >
              <ExternalLink className="h-4 w-4" /> Manage on Availability page
            </Button>
          )}
          </>)}
        </div>
      </DialogContent>
    </Dialog>
  );
}
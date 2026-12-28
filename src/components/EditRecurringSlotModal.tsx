import { useEffect, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { supabase } from '@/integrations/supabase/client';
import { useToast } from '@/hooks/use-toast';
import { Loader2, Trash2 } from 'lucide-react';
import { SearchableStudentSelect } from '@/components/SearchableStudentSelect';
import { HourPicker } from '@/components/HourPicker';
import { fetchLinkablePackages, isLinkable, linkablePackageLabel, type LinkablePackage } from '@/lib/recurringSlotPackages';
import { Checkbox } from '@/components/ui/checkbox';
import { useAuth } from '@/contexts/AuthContext';
import { Input } from '@/components/ui/input';
import { DateField } from '@/components/ui/date-field';
import { getCancunToday } from '@/lib/cancunDate';
import {
  findRecurringMoveConflicts,
  findRecurringMoveConflictSlots,
  WEEKDAYS_SHORT_LABEL as WD_LABEL,
  fmtTime12h as fmt12,
  type RecurringConflictSlot,
  getPendingMove,
  cancelPendingMove,
  pendingMoveLabel,
  formatShortDate,
} from '@/lib/pendingRecurringMove';
import { StartsOnField } from '@/components/recurring/StartsOnField';
import { EndsOnField } from '@/components/recurring/EndsOnField';
import { useAfterPackageDraft } from '@/components/recurring/useAfterPackageDraft';
import { ReassignConflictDialog, type ReassignChoice } from '@/components/recurring/ReassignConflictDialog';
import { CadenceSelect } from '@/components/recurring/CadenceSelect';
import { CadencePreview } from '@/components/recurring/CadencePreview';
import { mondayOf, firstWeekdayOnOrAfter, coincidenceWeeks } from '@/lib/recurringCadence';
import { useLanguage } from '@/contexts/LanguageContext';
import { PayModeField, parsePerClassPrice } from '@/components/recurring/PayModeField';

interface Slot {
  id: string;
  student_id: string;
  weekday: number;
  start_time: string;
  duration_minutes: number;
  lesson_type: string;
  package_id: string | null;
  no_package_intentional?: boolean;
  /** Future start date (YYYY-MM-DD): the slot only generates lessons from it. */
  starts_on?: string | null;
  /** End date (YYYY-MM-DD): the slot generates nothing on or after it. Null = no end date. */
  ends_on?: string | null;
  coach_id?: string | null;
  pending_weekday?: number | null;
  pending_start_time?: string | null;
  pending_effective_date?: string | null;
  interval_weeks?: number | null;
  interval_anchor?: string | null;
  pending_interval_weeks?: number | null;
  pending_interval_anchor?: string | null;
  pending_duration_minutes?: number | null;
  pending_lesson_type?: string | null;
  /**
   * Which leg of a scheduled move this card represents:
   * 'current' = lessons BEFORE the effective date, 'pending' = lessons FROM it.
   */
  __segment?: 'current' | 'pending';
}

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  slot: Slot | null;
  onSaved?: () => void;
}

const WEEKDAYS = [
  { value: 0, label: 'Sun', full: 'Sunday' },
  { value: 1, label: 'Mon', full: 'Monday' },
  { value: 2, label: 'Tue', full: 'Tuesday' },
  { value: 3, label: 'Wed', full: 'Wednesday' },
  { value: 4, label: 'Thu', full: 'Thursday' },
  { value: 5, label: 'Fri', full: 'Friday' },
  { value: 6, label: 'Sat', full: 'Saturday' },
];

const WEEKDAYS_ES = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

function normalizeTime(t: string) {
  // "HH:MM" or "HH:MM:SS" → "HH:MM"
  return t.length >= 5 ? t.substring(0, 5) : t;
}

export function EditRecurringSlotModal({ open, onOpenChange, slot, onSaved }: Props) {
  const { toast } = useToast();
  const { user } = useAuth();
  const { language } = useLanguage();
  const en = language === 'en';
  const [studentId, setStudentId] = useState('');
  const [weekday, setWeekday] = useState('2');
  const [startTime, setStartTime] = useState('09:00');
  const [duration, setDuration] = useState('60');
  const [lessonType, setLessonType] = useState('Range');
  const [intervalWeeks, setIntervalWeeks] = useState(1);
  // Start week picked from the interleave preview ("Usar sugerencia").
  const [anchorOverride, setAnchorOverride] = useState<string | null>(null);
  const [packageId, setPackageId] = useState<string>('');
  const [packages, setPackages] = useState<LinkablePackage[]>([]);
  const [loadingPackages, setLoadingPackages] = useState(false);
  const [saving, setSaving] = useState(false);
  // Single-conflict reassignment (swap / move / remove the other student's slot).
  const [reassignConflict, setReassignConflict] = useState<RecurringConflictSlot | null>(null);
  const [reassignOpen, setReassignOpen] = useState(false);
  // Pays class by class: no package, and the lessons are charged one by one.
  const [perClass, setPerClass] = useState(false);
  const [initialPerClass, setInitialPerClass] = useState(false);
  const [price, setPrice] = useState('');
  const [initialPrice, setInitialPrice] = useState('');
  const [payLoaded, setPayLoaded] = useState(false);
  const [packagesFailed, setPackagesFailed] = useState(false);
  const [packageTouched, setPackageTouched] = useState(false);
  const [keepOldTimeOpen, setKeepOldTimeOpen] = useState(true);
  const [deleteLessons, setDeleteLessons] = useState(true);
  const [confirmConvertOpen, setConfirmConvertOpen] = useState(false);
  const [converting, setConverting] = useState(false);
  const [sharedMembersByPkg, setSharedMembersByPkg] = useState<Record<string, string[]>>({});
  // now = change today · keep = keep lessons before the date
  const [applyMode, setApplyMode] = useState<'now' | 'keep'>('now');
  const [effectiveDate, setEffectiveDate] = useState('');
  // Draft of the slot's own start date, editable via the "Edit start date" row.
  const [startsOnDraft, setStartsOnDraft] = useState('');
  const [showStartsOnEditor, setShowStartsOnEditor] = useState(false);
  // Draft of the slot's own end date, editable via the "Edit end date" row.
  // '' = no end date (lessons run until the package lasts).
  const [endsOnDraft, setEndsOnDraft] = useState('');
  const [showEndsOnEditor, setShowEndsOnEditor] = useState(false);
  const [cancellingPending, setCancellingPending] = useState(false);
  const afterPackage = useAfterPackageDraft(slot?.id, open);

  // A slot with a scheduled move is edited one leg at a time.
  const pendingMove = slot ? getPendingMove(slot) : null;
  const isPendingSegment = !!pendingMove && slot?.__segment === 'pending';
  const isCurrentSegment = !!pendingMove && slot?.__segment === 'current';
  const segmentEdit = isPendingSegment || isCurrentSegment;

  // Hydrate fields when slot changes / modal opens
  useEffect(() => {
    if (open && slot) {
      const move = getPendingMove(slot);
      const usePending = !!move && slot.__segment === 'pending';
      setStudentId(slot.student_id);
      setWeekday(String(usePending ? move!.weekday : slot.weekday));
      setStartTime(usePending ? move!.startTime : normalizeTime(slot.start_time));
      const sp = slot as any;
      const usePendingFields = isPendingSegment && sp.pending_duration_minutes != null;
      setDuration(String((usePendingFields ? sp.pending_duration_minutes : slot.duration_minutes) ?? 60));
      setLessonType((isPendingSegment && sp.pending_lesson_type) || slot.lesson_type || 'Range');
      setPackageId(
        (isPendingSegment && sp.pending_lesson_type ? sp.pending_package_id : slot.package_id) ?? '',
      );
      setIntervalWeeks(
        Number((isPendingSegment && sp.pending_interval_weeks) || sp.interval_weeks || 1),
      );
      setAnchorOverride(null);
      setPackageTouched(false);
      setDeleteLessons(true);
      setKeepOldTimeOpen(true);
      setApplyMode('now');
      const tomorrow = new Date(Date.now() - 5 * 3600 * 1000 + 24 * 3600 * 1000)
        .toISOString()
        .substring(0, 10);
      setEffectiveDate(getPendingMove(slot)?.effectiveDate ?? tomorrow);
      const slotStartsOn = slot.starts_on ? String(slot.starts_on).substring(0, 10) : null;
      setStartsOnDraft(slotStartsOn && slotStartsOn > getCancunToday() ? slotStartsOn : '');
      setShowStartsOnEditor(false);
      const slotEndsOn = slot.ends_on ? String(slot.ends_on).substring(0, 10) : null;
      setEndsOnDraft(slotEndsOn ?? '');
      setShowEndsOnEditor(false);
    }
  }, [open, slot]);

  // How the student pays is read from the row itself: the calendars open this
  // screen with a slot object that doesn't carry these fields.
  useEffect(() => {
    if (!open || !slot?.id) return;
    let alive = true;
    setPayLoaded(false);
    (async () => {
      const { data, error } = await supabase
        .from('recurring_lesson_slots')
        .select('package_id, no_package_intentional, per_class_price, pending_lesson_type, pending_package_id, pending_no_package_intentional')
        .eq('id', slot.id)
        .maybeSingle();
      if (!alive || error || !data) return;
      const pending = isPendingSegment && !!data.pending_lesson_type;
      const pays = pending
        ? !data.pending_package_id && !!data.pending_no_package_intentional
        : !data.package_id && !!data.no_package_intentional;
      const amount = data.per_class_price != null ? String(data.per_class_price) : '';
      setPerClass(pays);
      setInitialPerClass(pays);
      setPrice(amount);
      setInitialPrice(amount);
      setPayLoaded(true);
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, slot]);

  // Fetch packages for the (possibly newly chosen) student
  useEffect(() => {
    if (!open || !studentId) {
      setPackages([]);
      return;
    }
    let cancelled = false;
    (async () => {
      setLoadingPackages(true);
      // Unified source of truth: only is_active packages whose computePackageCounts
      // remaining (total − completed) is > 0, plus the currently linked one.
      let list: LinkablePackage[] = [];
      setPackagesFailed(false);
      try {
        list = await fetchLinkablePackages(studentId, {
          includePackageId: slot && studentId === slot.student_id ? slot.package_id : null,
        });
      } catch (e) {
        console.warn('[EditRecurringSlotModal] Failed to load packages:', e);
        if (!cancelled) setPackagesFailed(true);
      }
      if (cancelled) return;
      setPackages(list);
      {
        const stillValid =
          slot && slot.package_id && list.some((p) => p.id === slot.package_id) && studentId === slot.student_id;
        if (stillValid) {
          setPackageId(slot!.package_id as string);
        } else if (list.length === 1) {
          setPackageId(list[0].id);
        } else {
          setPackageId('');
        }
      }
      setLoadingPackages(false);

      // Fetch member names for "Shared with: …" hint
      const ids = list.map((p: any) => p.id);
      if (ids.length > 0) {
        const { data: memberRows } = await supabase
          .from('package_members')
          .select('package_id, student_id')
          .in('package_id', ids);
        const memberIds = Array.from(new Set((memberRows || []).map((m: any) => m.student_id).filter(Boolean)));
        const ownerIds = list.map((p: any) => (p as any).user_id).filter(Boolean);
        const allIds = Array.from(new Set([...memberIds, ...ownerIds]));
        const { data: profs } = allIds.length
          ? await supabase.from('profiles').select('id, full_name, email').in('id', allIds)
          : { data: [] as any[] };
        const nameById = new Map<string, string>();
        (profs || []).forEach((p: any) => nameById.set(p.id, p.full_name || p.email || 'Student'));
        const map: Record<string, string[]> = {};
        list.forEach((p: any) => {
          const memberStudentIds = (memberRows || [])
            .filter((m: any) => m.package_id === p.id)
            .map((m: any) => m.student_id);
          const all = Array.from(new Set([(p as any).user_id, ...memberStudentIds])).filter(Boolean);
          const others = all.filter((id: string) => id !== studentId);
          if (others.length > 0) map[p.id] = others.map((id: string) => nameById.get(id) || 'Student');
        });
        if (!cancelled) setSharedMembersByPkg(map);
      } else if (!cancelled) {
        setSharedMembersByPkg({});
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, studentId]);

  // Only is_active packages with remaining > 0 are selectable. The currently
  // linked package is fetched (includePackageId) so we can display it, but it
  // never becomes a selectable option once it runs out of lessons.
  const selectablePackages = packages.filter(isLinkable);

  // Did the weekly day/time move? (recurring times are fixed slots)
  const baseWeekday = isPendingSegment ? pendingMove!.weekday : slot?.weekday;
  const baseStartTime = isPendingSegment
    ? pendingMove!.startTime
    : slot
    ? normalizeTime(slot.start_time)
    : '';
  const timeChanged =
    !!slot && (parseInt(weekday, 10) !== baseWeekday || startTime !== baseStartTime);
  // Any schedule field changed (day, time, duration, lesson type or package).
  const slotAny = slot as any;
  const baseDur = (isPendingSegment && slotAny?.pending_duration_minutes) || (slotAny?.duration_minutes ?? 60);
  const baseType = (isPendingSegment && slotAny?.pending_lesson_type) || (slotAny?.lesson_type ?? 'Range');
  const basePackage: string | null =
    (isPendingSegment && slotAny?.pending_lesson_type ? slotAny?.pending_package_id : slotAny?.package_id) ?? null;
  const priceChanged = perClass && parsePerClassPrice(price) !== parsePerClassPrice(initialPrice);
  const scheduleChanged =
    timeChanged ||
    (!!slot &&
      (parseInt(duration, 10) !== (slotAny.duration_minutes ?? 60) ||
        lessonType !== (slotAny.lesson_type ?? 'Range') ||
        (perClass ? null : packageId || null) !== (slotAny.package_id ?? null) ||
        (payLoaded && perClass !== initialPerClass) ||
        intervalWeeks !== Number(slotAny.interval_weeks ?? 1) ||
        (!!anchorOverride && anchorOverride !== (slotAny.interval_anchor ?? null))));

  // "From when?" only shows after the coach changes something himself (a
  // package picked automatically on open doesn't count).
  const showApplyFrom =
    !segmentEdit &&
    !!slot &&
    studentId === slot.student_id &&
    (timeChanged ||
      parseInt(duration, 10) !== baseDur ||
      lessonType !== baseType ||
      intervalWeeks !== Number(slotAny.interval_weeks ?? 1) ||
      !!anchorOverride ||
      (payLoaded && perClass !== initialPerClass) ||
      (packageTouched && !perClass && (packageId || null) !== basePackage));
  const applyFrom = showApplyFrom ? applyMode : 'now';

  // Cadence anchor the save would write (mirrors handleSave), for the preview.
  const previewBaseIW = Number(
    (isPendingSegment ? slotAny?.pending_interval_weeks ?? slotAny?.interval_weeks : slotAny?.interval_weeks) ?? 1,
  );
  const previewBaseIA =
    (isPendingSegment ? slotAny?.pending_interval_anchor ?? slotAny?.interval_anchor : slotAny?.interval_anchor) ?? null;
  const previewAnchor: string | null =
    intervalWeeks <= 1
      ? null
      : anchorOverride ??
        (parseInt(weekday, 10) === baseWeekday && intervalWeeks === previewBaseIW
          ? previewBaseIA
          : applyFrom !== 'now' && effectiveDate
          ? mondayOf(effectiveDate)
          : mondayOf(firstWeekdayOnOrAfter(getCancunToday(), parseInt(weekday, 10))));

  // Earliest end date: the start date in effect (edited start, else the
  // slot's future start, else today).
  const slotStartsOnForMin = slot?.starts_on ? String(slot.starts_on).substring(0, 10) : null;
  const endsOnMin =
    startsOnDraft ||
    (slotStartsOnForMin && slotStartsOnForMin > getCancunToday() ? slotStartsOnForMin : getCancunToday());

  const handleSave = async (reassign?: { conflict: RecurringConflictSlot; choice: ReassignChoice }) => {
    if (!slot) return;
    if (!studentId) {
      toast({ title: en ? 'Pick a student' : 'Elige un alumno', variant: 'destructive' });
      return;
    }
    if (!payLoaded || loadingPackages || packagesFailed) {
      toast({
        title: packagesFailed
          ? en ? 'Could not load the packages. Close and open this screen again.' : 'No se pudieron cargar los paquetes. Cierra y vuelve a abrir esta pantalla.'
          : en ? 'Still loading, try again in a second.' : 'Todavía está cargando, intenta en un segundo.',
        variant: 'destructive',
      });
      return;
    }
    if (perClass && price.trim() && parsePerClassPrice(price) === null) {
      toast({ title: en ? 'The price is not valid' : 'El precio no es válido', variant: 'destructive' });
      return;
    }
    // A renewal decision belongs to the current student only.
    const saveDecision = afterPackage.changed && studentId === slot.student_id && !(perClass && !initialPerClass);
    if (saveDecision && afterPackage.problem) {
      toast({ title: afterPackage.problem, variant: 'destructive' });
      return;
    }
    const initialStartsOn = slot.starts_on ? String(slot.starts_on).substring(0, 10) : '';
    const onlyDecision =
      saveDecision &&
      !timeChanged &&
      parseInt(duration, 10) === (slotAny.duration_minutes ?? 60) &&
      lessonType === (slotAny.lesson_type ?? 'Range') &&
      intervalWeeks === Number(slotAny.interval_weeks ?? 1) &&
      !anchorOverride &&
      perClass === initialPerClass &&
      !priceChanged &&
      (perClass || !packageId || packageId === slot.package_id) &&
      applyFrom === 'now' &&
      (!startsOnDraft || startsOnDraft === initialStartsOn) &&
      (endsOnDraft || '') === (slot.ends_on ? String(slot.ends_on).substring(0, 10) : '');
    if (onlyDecision) {
      // Nothing else changed: leave the schedule and its lessons alone.
      setSaving(true);
      try {
        await afterPackage.save();
        toast({ title: language === 'en' ? 'Saved' : 'Guardado' });
        onSaved?.();
        onOpenChange(false);
      } catch (e: any) {
        toast({ title: 'Error', description: e?.message, variant: 'destructive' });
      } finally {
        setSaving(false);
      }
      return;
    }
    // No package at all is fine (the time is kept, no lessons are scheduled),
    // but with packages available the coach has to say which one.
    if (!perClass && !packageId && selectablePackages.length > 0) {
      toast({ title: en ? 'Pick a package' : 'Elige un paquete', variant: 'destructive' });
      return;
    }
    // Editing one leg of a scheduled move never re-asks how to apply it:
    // the 'pending' card always writes the future leg, 'current' the present one.
    const scheduled =
      isPendingSegment || (!segmentEdit && scheduleChanged && applyFrom !== 'now');
    const wipeBefore = false;
    // Only the "Starting from" date changed (future): it becomes the slot's
    // start date (starts_on). Keep/Delete don't apply; no pending segment.
    // When the slot already has a future starts_on and the "Edit start date"
    // draft changed, applyMode is irrelevant: it's a pure start-date edit.
    const slotStartsOn = slot.starts_on ? String(slot.starts_on).substring(0, 10) : null;
    const startsOnDraftChanged =
      !!slotStartsOn && startsOnDraft.length > 0 && startsOnDraft !== slotStartsOn;
    const startsOnOnly =
      !segmentEdit &&
      !scheduleChanged &&
      studentId === slot.student_id &&
      (startsOnDraftChanged
        ? startsOnDraft > getCancunToday()
        : applyFrom !== 'now' && !!effectiveDate && effectiveDate > getCancunToday());
    // The date actually written/used on the startsOnOnly route.
    const activeStartsOn = startsOnDraftChanged ? startsOnDraft : effectiveDate;
    // Same idea for the end date: only the "Ends on" date changed → it
    // becomes the slot's end date (ends_on). '' clears it (no end date).
    // ends_on is only ever written when it actually changed, so callers
    // that pass a slot without ends_on (e.g. "Move existing slot") never
    // wipe an existing end date by saving untouched.
    const slotEndsOn = slot.ends_on ? String(slot.ends_on).substring(0, 10) : null;
    const endsOnChanged = (slotEndsOn ?? '') !== (endsOnDraft || '');
    const endsOnOnly =
      !segmentEdit &&
      !scheduleChanged &&
      studentId === slot.student_id &&
      endsOnChanged &&
      !startsOnDraftChanged;
    const useDatesPatch = startsOnOnly || endsOnOnly;
    if (scheduled) {
      if (!effectiveDate) {
        toast({ title: 'Pick a start date', variant: 'destructive' });
        return;
      }
      if (effectiveDate <= getCancunToday()) {
        toast({
          title: en ? 'The date must be after today' : 'La fecha tiene que ser después de hoy',
          description: en ? 'To change it starting today, pick “From today”.' : 'Para cambiarlo desde hoy, elige “Desde hoy”.',
          variant: 'destructive',
        });
        return;
      }
    }
    if (endsOnChanged && endsOnDraft) {
      // End date must not be before the start date in effect after this save.
      const effectiveStart = startsOnDraftChanged
        ? startsOnDraft
        : slotStartsOn && slotStartsOn > getCancunToday()
          ? slotStartsOn
          : getCancunToday();
      if (endsOnDraft < effectiveStart) {
        toast({
          title: 'End date must be on or after the start date',
          variant: 'destructive',
        });
        return;
      }
    }
    if (scheduled && endsOnDraft && endsOnDraft <= effectiveDate) {
      // The schedule would end before the change starts: it would never apply.
      const end = formatShortDate(endsOnDraft, en ? 'en' : 'es');
      const from = formatShortDate(effectiveDate, en ? 'en' : 'es');
      setShowEndsOnEditor(true);
      toast({
        title: en ? `This schedule ends on ${end}` : `Este horario termina el ${end}`,
        description: en
          ? `The change starts on ${from}, so it would never apply. Remove or move the end date.`
          : `El cambio empieza el ${from}, así que nunca se aplicaría. Quita la fecha final o ponla después.`,
        variant: 'destructive',
      });
      return;
    }
    setSaving(true);
    try {
      const newTime = startTime.length === 5 ? `${startTime}:00` : startTime;
      const newWeekday = parseInt(weekday, 10);
      const newDuration = parseInt(duration, 10);
      const studentChanged = studentId !== slot.student_id;
      // Cadence anchor: only re-anchor when the weekday or the cadence
      // itself changed. Rewriting it on every save (e.g. editing the
      // package during an off week of an every-2-weeks slot) flips the
      // phase and collides with the interleaved partner slot.
      const baseIntervalWeeks = Number(
        (isPendingSegment ? slot.pending_interval_weeks ?? slot.interval_weeks : slot.interval_weeks) ?? 1,
      );
      const baseIntervalAnchor =
        (isPendingSegment ? slot.pending_interval_anchor ?? slot.interval_anchor : slot.interval_anchor) ?? null;
      const weekdayChanged = newWeekday !== baseWeekday;
      const cadenceChanged = intervalWeeks !== baseIntervalWeeks;
      const intervalAnchor =
        anchorOverride && intervalWeeks > 1
          ? anchorOverride
          : !weekdayChanged && !cadenceChanged
          ? baseIntervalAnchor
          : scheduled
          ? mondayOf(effectiveDate)
          : mondayOf(firstWeekdayOnOrAfter(getCancunToday(), newWeekday));
      // Changes that can create a NEW overlap even without moving day/time:
      // a longer effective duration (60→120, or switching to a Playing
      // Lesson) and a more frequent cadence (every-2 → weekly lands on the
      // interleaved partner's weeks).
      const effectiveDuration = (dur: number, type: string) =>
        /^(campo|playing lesson|playing_lesson|field lesson|field_lesson)$/i.test(type.trim())
          ? 120
          : dur;
      const baseDuration = Number(
        (isPendingSegment && slot.pending_duration_minutes != null
          ? slot.pending_duration_minutes
          : slot.duration_minutes) ?? 60,
      );
      const baseLessonType =
        (isPendingSegment && slot.pending_lesson_type) || slot.lesson_type || 'Range';
      const durationExtended =
        effectiveDuration(newDuration, lessonType) > effectiveDuration(baseDuration, baseLessonType);
      const cadenceMoreFrequent = intervalWeeks < baseIntervalWeeks;

      // Conflict guard: another student already sitting on the target
      // day/time (Playing Lessons span two hours).
      if (
        timeChanged ||
        durationExtended ||
        cadenceMoreFrequent ||
        !!anchorOverride ||
        (scheduled && !segmentEdit)
      ) {
        const clashSlots = (
          await findRecurringMoveConflictSlots({
            slotId: slot.id,
            weekday: newWeekday,
            startTime,
            durationMinutes: newDuration,
            lessonType,
            coachId: slot.coach_id ?? user?.id ?? null,
            effectiveDate: scheduled ? effectiveDate : getCancunToday(),
            intervalWeeks,
            intervalAnchor,
          })
        ).filter((c) => c.slotId !== reassign?.conflict.slotId);
        // Interleaved cadences that only coincide some weeks (e.g. every 2
        // vs every 3): allowed. Those dates show "Choque" in red on the live
        // calendar and the coach decides who comes that week.
        const partialOnly =
          clashSlots.length > 0 &&
          clashSlots.every((c: any) => coincidenceWeeks(intervalWeeks, c.intervalWeeks ?? 1) > 1);
        if (partialOnly && !reassign) {
          const names = clashSlots.map((c) => c.studentName).join(', ');
          const ok = window.confirm(
            `Este horario choca algunas semanas con ${names}. Esas fechas saldrán en rojo en el calendario para que decidas quién viene. ¿Guardar de todas formas?`,
          );
          if (!ok) {
            setSaving(false);
            return;
          }
          clashSlots.length = 0;
        }
        if (clashSlots.length === 1 && !reassign) {
          // Exactly one student in the way: offer to reassign them instead of failing.
          setReassignConflict(clashSlots[0]);
          setReassignOpen(true);
          setSaving(false);
          return;
        }
        if (clashSlots.length > 0) {
          const clashes = clashSlots.map((c) => `${c.studentName} · ${WD_LABEL[c.weekday]} ${fmt12(c.startTime)}`);
          toast({
            title: 'Time already taken',
            description: `Another recurring spot overlaps: ${clashes.join(', ')}.`,
            variant: 'destructive',
          });
          setSaving(false);
          return;
        }
      }

      // Step 1 of a reassignment: update the OTHER slot first (same apply mode).
      let otherPrev: Record<string, any> | null = null;
      let otherLabel = '';
      const otherEffective = scheduled ? effectiveDate : getCancunToday();
      if (reassign) {
        const { conflict, choice } = reassign;
        const { data: prevRow, error: prevErr } = await supabase
          .from('recurring_lesson_slots')
          .select('*')
          .eq('id', conflict.slotId)
          .single();
        if (prevErr || !prevRow) throw prevErr ?? new Error('Conflicting slot not found');
        const pr: any = prevRow;
        otherPrev = {
          weekday: pr.weekday, start_time: pr.start_time, is_active: pr.is_active,
          pending_weekday: pr.pending_weekday, pending_start_time: pr.pending_start_time,
          pending_effective_date: pr.pending_effective_date, pending_wipe: pr.pending_wipe,
          pending_duration_minutes: pr.pending_duration_minutes, pending_lesson_type: pr.pending_lesson_type,
          pending_package_id: pr.pending_package_id, pending_no_package_intentional: pr.pending_no_package_intentional,
          pending_interval_weeks: pr.pending_interval_weeks, pending_interval_anchor: pr.pending_interval_anchor,
          interval_anchor: pr.interval_anchor, ends_on: pr.ends_on, updated_at: pr.updated_at,
        };
        let otherPatch: Record<string, any>;
        if (choice.kind === 'remove') {
          // Change on a later date: they keep their time until that day (ends_on
          // is exclusive; the nightly job retires the slot once it arrives).
          const currentEnd = pr.ends_on ? String(pr.ends_on).substring(0, 10) : null;
          otherPatch = scheduled
            ? {
                ends_on: currentEnd && currentEnd < effectiveDate ? currentEnd : effectiveDate,
                updated_at: new Date().toISOString(),
              }
            : { is_active: false, updated_at: new Date().toISOString() };
          otherLabel = scheduled
            ? `sin horario fijo desde el ${formatShortDate(effectiveDate, 'es')}`
            : 'sin horario fijo';
        } else {
          const tWd = choice.kind === 'swap' ? slot.weekday : choice.weekday;
          const tHM = choice.kind === 'swap' ? String(slot.start_time).substring(0, 5) : choice.startTime;
          const tTime = `${tHM}:00`;
          otherLabel = `${WD_LABEL[tWd]} ${fmt12(tHM)}`;
          // The other slot only re-anchors if its weekday actually changes;
          // a same-weekday time swap keeps its cadence phase.
          const otherAnchor =
            tWd === pr.weekday
              ? pr.interval_anchor ?? null
              : mondayOf(
                  scheduled
                    ? effectiveDate
                    : firstWeekdayOnOrAfter(getCancunToday(), tWd),
                );
          otherPatch = scheduled
            ? {
                pending_weekday: tWd,
                pending_start_time: tTime,
                pending_effective_date: effectiveDate,
                pending_wipe: wipeBefore,
                pending_duration_minutes: pr.duration_minutes,
                pending_lesson_type: pr.lesson_type,
                pending_package_id: pr.package_id,
                pending_no_package_intentional: pr.no_package_intentional,
                pending_interval_weeks: pr.interval_weeks,
                pending_interval_anchor: otherAnchor,
                updated_at: new Date().toISOString(),
              }
            : {
                weekday: tWd,
                start_time: tTime,
                interval_anchor: otherAnchor,
                updated_at: new Date().toISOString(),
              };
        }
        const { error: oErr } = await supabase
          .from('recurring_lesson_slots')
          .update(otherPatch)
          .eq('id', conflict.slotId);
        if (oErr) throw oErr;
      }

      const basePatch: Record<string, any> = {
        student_id: studentId,
        duration_minutes: newDuration,
        lesson_type: lessonType,
        package_id: perClass ? null : packageId || null,
        no_package_intentional: perClass,
        // The price is the slot's own: it applies to every class not given yet.
        ...(perClass ? { per_class_price: parsePerClassPrice(price) } : {}),
        updated_at: new Date().toISOString(),
        ...(endsOnChanged ? { ends_on: endsOnDraft || null } : {}),
      };
      const patch = isCurrentSegment
        ? {
            // Only the leg BEFORE the effective date moves; the scheduled change stays.
            ...basePatch,
            weekday: newWeekday,
            start_time: newTime,
          }
        : scheduled
        ? {
            // Base leg keeps its original day/time/duration/type/package until
            // the effective date; the new values live on the pending leg.
            student_id: studentId,
            updated_at: basePatch.updated_at,
            ...(perClass ? { per_class_price: parsePerClassPrice(price) } : {}),
            ...(endsOnChanged ? { ends_on: endsOnDraft || null } : {}),
            pending_weekday: newWeekday,
            pending_start_time: newTime,
            pending_effective_date: effectiveDate,
            pending_wipe: wipeBefore,
            pending_duration_minutes: newDuration,
            pending_lesson_type: lessonType,
            pending_package_id: basePatch.package_id,
            pending_no_package_intentional: basePatch.no_package_intentional,
            pending_interval_weeks: intervalWeeks,
            pending_interval_anchor: intervalAnchor,
          }
        : {
            ...basePatch,
            weekday: newWeekday,
            start_time: newTime,
            pending_weekday: null,
            pending_start_time: null,
            pending_effective_date: null,
            pending_wipe: false,
            pending_duration_minutes: null,
            pending_lesson_type: null,
            pending_package_id: null,
            pending_no_package_intentional: null,
            interval_weeks: intervalWeeks,
            interval_anchor: intervalAnchor,
            pending_interval_weeks: null,
            pending_interval_anchor: null,
          };

      const { error } = await supabase
        .from('recurring_lesson_slots')
        .update(
          useDatesPatch
            ? {
                ...(startsOnOnly ? { starts_on: activeStartsOn } : {}),
                ...(endsOnChanged ? { ends_on: endsOnDraft || null } : {}),
                ...(perClass ? { per_class_price: parsePerClassPrice(price) } : {}),
                updated_at: new Date().toISOString(),
              }
            : patch,
        )
        .eq('id', slot.id);
      if (error) {
        // Step 2 failed: revert the other slot to its previous values.
        if (reassign && otherPrev) {
          await supabase.from('recurring_lesson_slots').update(otherPrev).eq('id', reassign.conflict.slotId);
        }
        throw error;
      }

      // Option "remove": only the other slot's auto-generated, still-scheduled
      // lessons from the effective date on are deleted. The slot row stays.
      if (reassign?.choice.kind === 'remove') {
        await supabase
          .from('lessons')
          .delete()
          .eq('recurring_slot_id', reassign.conflict.slotId)
          .eq('auto_generated', true)
          .eq('status', 'scheduled')
          .gte('lesson_date', otherEffective);
      }

      // Recurring times are fixed slots: if the spot moved, keep the previous
      // day/time on the calendar as an open spot other students can claim.
      if (timeChanged && !scheduled && !segmentEdit && keepOldTimeOpen && user?.id) {
        const oldStart =
          String(slot.start_time).length === 5 ? `${slot.start_time}:00` : String(slot.start_time);
        const { data: existingOpen } = await supabase
          .from('fixed_schedule_slots')
          .select('id')
          .eq('day_of_week', slot.weekday)
          .eq('start_time', oldStart)
          .is('student_id', null)
          .limit(1);
        if (!existingOpen || existingOpen.length === 0) {
          const { error: openErr } = await supabase.from('fixed_schedule_slots').insert({
            day_of_week: slot.weekday,
            start_time: oldStart,
            duration_minutes: slot.duration_minutes ?? 60,
            lesson_type: slot.lesson_type ?? lessonType,
            is_available: true,
            student_id: null,
            created_by: user.id,
            coach_id: user.id,
            notes: 'Kept open after recurring spot moved',
          });
          if (openErr) console.warn('[EditRecurringSlotModal] Failed to keep old time open:', openErr);
        }
      }

      // If the spot moved onto a day/time that already had an OPEN slot, that open
      // slot is now taken by this student: remove it so the time isn't double-booked.
      if (timeChanged && !scheduled && !segmentEdit) {
        const { error: dropErr } = await supabase
          .from('fixed_schedule_slots')
          .delete()
          .eq('day_of_week', newWeekday)
          .eq('start_time', newTime)
          .is('student_id', null);
        if (dropErr) console.warn('[EditRecurringSlotModal] Failed to consume open spot:', dropErr);
      }

      if (startsOnOnly) {
        // Only auto-generated, still-scheduled lessons of THIS slot before the
        // new start date go away; completed/no_show/cancelled/manual stay.
        // Moving the start EARLIER (or to the same date) deletes nothing.
        const oldStart = slot.starts_on ? String(slot.starts_on).substring(0, 10) : null;
        if (!oldStart || activeStartsOn > oldStart) {
          await supabase
            .from('lessons')
            .delete()
            .eq('recurring_slot_id', slot.id)
            .eq('auto_generated', true)
            .eq('status', 'scheduled')
            .lt('lesson_date', activeStartsOn);
        }
      }

      // A new price alone doesn't touch the calendar.
      const onlyPrice =
        priceChanged && !scheduleChanged && !scheduled && !studentChanged && !useDatesPatch && !endsOnChanged;
      if (!onlyPrice) {
        // Wipe future auto-generated, still-scheduled lessons from this slot, then regenerate.
        // Completed / no_show / cancelled lessons are never touched.
        const todayStr = getCancunToday();
        await supabase
          .from('lessons')
          .delete()
          .eq('recurring_slot_id', slot.id)
          .eq('auto_generated', true)
          .eq('status', 'scheduled')
          .eq('skipped', false)
          .gte('lesson_date', todayStr);
        // Weeks the coach skipped stay skipped, unless the student or the day
        // changed: then those weeks belong to the old schedule.
        if (studentChanged || weekdayChanged) {
          await supabase
            .from('lessons')
            .delete()
            .eq('recurring_slot_id', slot.id)
            .eq('auto_generated', true)
            .eq('status', 'scheduled')
            .eq('skipped', true)
            .gte('lesson_date', scheduled ? effectiveDate : todayStr);
        }

        const { error: fnErr } = await supabase.functions.invoke('generate-recurring-lessons', {
          body: { student_id: studentId },
        });
        if (fnErr) console.warn('generate-recurring-lessons failed:', fnErr);

        // If student changed, also regenerate for the original student so any cleanup propagates
        if (studentChanged) {
          await supabase.functions.invoke('generate-recurring-lessons', {
            body: { student_id: slot.student_id },
          });
        }
      }

      if (saveDecision) await afterPackage.save();

      if (reassign) {
        // Regenerate for both students (edited one only if not already done above).
        if (onlyPrice) {
          await supabase.functions.invoke('generate-recurring-lessons', { body: { student_id: studentId } });
        }
        if (reassign.conflict.studentId) {
          await supabase.functions.invoke('generate-recurring-lessons', {
            body: { student_id: reassign.conflict.studentId },
          });
        }
        toast({ title: `Horario actualizado. ${reassign.conflict.studentName} → ${otherLabel}.` });
        setReassignOpen(false);
        setReassignConflict(null);
        onSaved?.();
        onOpenChange(false);
        return;
      }

      toast({
        title: isCurrentSegment
          ? en ? 'Current schedule updated' : 'Horario actual guardado'
          : scheduled
          ? en ? 'Scheduled change saved' : 'Cambio programado'
          : en ? 'Saved' : 'Guardado',
        description: scheduled
          ? en ? `New schedule starts on ${effectiveDate}.` : `El horario nuevo empieza el ${formatShortDate(effectiveDate, 'es')}.`
          : undefined,
      });
      onSaved?.();
      onOpenChange(false);
    } catch (e: any) {
      toast({ title: 'Error', description: e?.message ?? 'Failed to update spot', variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  /** Removes the whole weekly schedule (same options as the card's trash icon). */
  const handleDeleteSchedule = async () => {
    if (!slot) return;
    if (!user?.id) {
      toast({ title: en ? 'Sign in required' : 'Inicia sesión de nuevo', variant: 'destructive' });
      return;
    }
    setConverting(true);
    try {
      if (keepOldTimeOpen) {
        // The saved day/time, not whatever is being edited on screen.
        const { data: saved, error: savedErr } = await supabase
          .from('recurring_lesson_slots')
          .select('weekday, start_time, duration_minutes, lesson_type, coach_id')
          .eq('id', slot.id)
          .single();
        if (savedErr) throw savedErr;
        const start = String(saved.start_time);
        const coachId = saved.coach_id ?? user.id;
        const { data: existing, error: findErr } = await supabase
          .from('fixed_schedule_slots')
          .select('id')
          .eq('day_of_week', saved.weekday)
          .eq('start_time', start)
          .eq('coach_id', coachId)
          .is('student_id', null)
          .limit(1);
        if (findErr) throw findErr;
        if (!existing || existing.length === 0) {
          const { error: insertErr } = await supabase.from('fixed_schedule_slots').insert({
            day_of_week: saved.weekday,
            start_time: start,
            duration_minutes: saved.duration_minutes ?? 60,
            lesson_type: saved.lesson_type ?? 'Range',
            is_available: true,
            student_id: null,
            created_by: user.id,
            coach_id: coachId,
            notes: 'Released from recurring schedule',
          });
          if (insertErr) throw insertErr;
        }
      }
      if (deleteLessons) {
        const { error: lessonsErr } = await supabase
          .from('lessons')
          .delete()
          .eq('recurring_slot_id', slot.id)
          .eq('auto_generated', true)
          .eq('status', 'scheduled')
          .gte('lesson_date', getCancunToday());
        if (lessonsErr) throw lessonsErr;
      }
      const { error: delErr } = await supabase.from('recurring_lesson_slots').delete().eq('id', slot.id);
      if (delErr) throw delErr;

      toast({
        title: en ? 'Schedule deleted' : 'Horario eliminado',
        description: keepOldTimeOpen ? (en ? 'The time is now an open spot.' : 'La hora quedó libre para otros alumnos.') : undefined,
      });
      setConfirmConvertOpen(false);
      onSaved?.();
      onOpenChange(false);
    } catch (e: any) {
      toast({ title: 'Error', description: e?.message, variant: 'destructive' });
    } finally {
      setConverting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{en ? 'Edit weekly schedule' : 'Editar horario fijo'}</DialogTitle>
        </DialogHeader>

        <div className="space-y-4 py-2">
          <div className="space-y-2">
            <Label className="text-xs">{en ? 'Student' : 'Alumno'}</Label>
            <SearchableStudentSelect value={studentId} onValueChange={setStudentId} variant="dark" />
          </div>

          <div className="space-y-2">
            <Label className="text-xs">{en ? 'Day' : 'Día'}</Label>
            <div className="grid grid-cols-7 gap-1.5">
              {WEEKDAYS.map((d) => {
                const active = String(d.value) === weekday;
                return (
                  <button
                    key={d.value}
                    type="button"
                    onClick={() => setWeekday(String(d.value))}
                    className={
                      'h-10 rounded-md text-xs font-medium border transition-colors ' +
                      (active
                        ? 'bg-[#F0C040] text-[#1a1405] border-[#F0C040]'
                        : 'bg-transparent text-ivory/70 border-ivory/20 hover:border-ivory/40')
                    }
                    aria-pressed={active}
                  >
                    {en ? d.label : WEEKDAYS_ES[d.value]}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-2">
              <Label className="text-xs">{en ? 'Time' : 'Hora'}</Label>
              <HourPicker value={startTime} onChange={(v) => setStartTime(v)} className="w-full" />
            </div>
            <div className="space-y-2">
              <Label className="text-xs">{en ? 'Duration (min)' : 'Duración (min)'}</Label>
              <Select value={duration} onValueChange={setDuration}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="30">30</SelectItem>
                  <SelectItem value="45">45</SelectItem>
                  <SelectItem value="60">60</SelectItem>
                  <SelectItem value="90">90</SelectItem>
                  <SelectItem value="120">120</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          {!isCurrentSegment && (
            <CadenceSelect
              value={intervalWeeks}
              onChange={(v) => {
                setIntervalWeeks(v);
                setAnchorOverride(null);
              }}
            />
          )}
          {!isCurrentSegment && slot && (
            <CadencePreview
              slotId={slot.id}
              coachId={slot.coach_id ?? user?.id ?? null}
              weekday={parseInt(weekday, 10)}
              startTime={startTime}
              durationMinutes={parseInt(duration, 10) || 60}
              lessonType={lessonType}
              intervalWeeks={intervalWeeks}
              anchor={previewAnchor}
              onPickAnchor={setAnchorOverride}
            />
          )}

          <div className="space-y-2">
            <Label className="text-xs">{en ? 'Lesson type' : 'Tipo de clase'}</Label>
            <Select value={lessonType} onValueChange={setLessonType}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="Range">Range</SelectItem>
                <SelectItem value="Playing Lesson">Playing Lesson</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <PayModeField
            mode={perClass ? 'per_class' : 'package'}
            onModeChange={(v) => setPerClass(v === 'per_class')}
            price={price}
            onPriceChange={setPrice}
          >
            <Select
              value={packageId}
              onValueChange={(v) => { setPackageId(v); setPackageTouched(true); }}
              disabled={!studentId || loadingPackages || selectablePackages.length === 0}
            >
              <SelectTrigger aria-label={en ? 'Package' : 'Paquete'}>
                <SelectValue placeholder={
                  loadingPackages
                    ? en ? 'Loading packages…' : 'Cargando paquetes…'
                    : selectablePackages.length === 0
                    ? en ? 'No package with classes left' : 'Sin paquete con clases disponibles'
                    : en ? 'Pick a package' : 'Elige un paquete'
                } />
              </SelectTrigger>
              <SelectContent>
                {selectablePackages.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {linkablePackageLabel(p)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {packageId && sharedMembersByPkg[packageId]?.length > 0 && (
              <p className="text-[11px] text-[#F0C040]/90 leading-snug">
                {en ? 'Shared with' : 'Compartido con'}: <span className="font-medium">{sharedMembersByPkg[packageId].join(', ')}</span>
              </p>
            )}
            {studentId && !loadingPackages && !packagesFailed && !packageId && selectablePackages.length === 0 && (
              <p className="text-[11px] text-ivory/60 leading-snug">
                {en
                  ? 'The time is kept, but no classes are scheduled until they have a package.'
                  : 'Se le guarda su hora, pero no se le agendan clases hasta que tenga un paquete.'}
              </p>
            )}
          </PayModeField>

          {showApplyFrom && (
            <div className="space-y-2 rounded-md border border-ivory/15 bg-white/5 p-3">
              <Label className="text-xs">{en ? 'When does the change start?' : '¿Desde cuándo aplica el cambio?'}</Label>
              <div className="grid grid-cols-2 gap-2">
                {(['now', 'keep'] as const).map((v) => (
                  <button
                    key={v}
                    type="button"
                    aria-pressed={applyMode === v}
                    onClick={() => setApplyMode(v)}
                    className={
                      'min-h-9 rounded-md text-xs font-medium border transition-colors px-1 ' +
                      (applyMode === v
                        ? 'bg-[#F0C040] text-[#1a1405] border-[#F0C040]'
                        : 'bg-transparent text-ivory/70 border-ivory/20 hover:border-ivory/40')
                    }
                  >
                    {v === 'now' ? (en ? 'From today' : 'Desde hoy') : en ? 'From another date' : 'Desde otra fecha'}
                  </button>
                ))}
              </div>
              {applyMode === 'keep' && (
                <div className="space-y-1">
                  <DateField
                    value={effectiveDate}
                    min={getCancunToday()}
                    onChange={(e) => setEffectiveDate(e.target.value)}
                    className="h-9 text-xs"
                  />
                  <p className="text-[11px] text-ivory/60 leading-snug">
                    {en ? 'Classes before that date stay as they are.' : 'Las clases antes de esa fecha se quedan como están.'}
                  </p>
                </div>
              )}
              {applyMode === 'now' && timeChanged && slot && (
                <label className="flex items-start gap-2 text-xs text-ivory/80 cursor-pointer pt-1">
                  <Checkbox
                    checked={keepOldTimeOpen}
                    onCheckedChange={(v) => setKeepOldTimeOpen(v === true)}
                    className="mt-0.5"
                  />
                  <span>
                    {en
                      ? `Leave the previous time (${WD_LABEL[slot.weekday]} ${fmt12(normalizeTime(slot.start_time))}) open for other students`
                      : `Dejar libre su hora anterior (${WEEKDAYS_ES[slot.weekday].toLowerCase()} ${fmt12(normalizeTime(slot.start_time))}) para otros alumnos`}
                  </span>
                </label>
              )}
            </div>
          )}

          {segmentEdit && pendingMove && (
            <div className="space-y-2 rounded-md border border-[#F0C040]/30 bg-[#F0C040]/5 px-3 py-2">
              <p className="text-[11px] text-[#F0C040] leading-snug">
                {isCurrentSegment
                  ? `You're editing the schedule used until ${pendingMove.effectiveDate}. Lessons from that date on keep the new time.`
                  : `You're editing the schedule used from ${pendingMove.effectiveDate} on. Earlier lessons keep the current time.`}
              </p>
              {isPendingSegment && (
                <div className="space-y-1">
                  <Label className="text-[11px]">Applies from</Label>
                  <DateField
                    value={effectiveDate}
                    min={getCancunToday()}
                    onChange={(e) => setEffectiveDate(e.target.value)}
                    className="h-9 text-xs"
                  />
                </div>
              )}
            </div>
          )}

          {!segmentEdit && slot && getPendingMove(slot) && (
            <div className="rounded-md border border-[#F0C040]/40 bg-[#F0C040]/10 px-3 py-2 flex items-start justify-between gap-2">
              <p className="text-[11px] text-[#F0C040] leading-snug">
                {pendingMoveLabel(getPendingMove(slot)!)}
              </p>
              <Button
                size="sm"
                variant="outline"
                className="h-6 px-2 text-[11px] flex-shrink-0"
                disabled={cancellingPending}
                onClick={async () => {
                  setCancellingPending(true);
                  try {
                    await cancelPendingMove(slot.id);
                    await supabase.functions.invoke('generate-recurring-lessons', {
                      body: { student_id: slot.student_id },
                    });
                    toast({ title: 'Scheduled change cancelled' });
                    onSaved?.();
                    onOpenChange(false);
                  } catch (e: any) {
                    toast({ title: 'Error', description: e?.message, variant: 'destructive' });
                  } finally {
                    setCancellingPending(false);
                  }
                }}
              >
                {cancellingPending && <Loader2 className="h-3 w-3 animate-spin mr-1" />}
                Cancel
              </Button>
            </div>
          )}

          {/* Existing future start date: show it and let the coach edit just that date. */}
          {!segmentEdit &&
            slot &&
            slot.starts_on &&
            String(slot.starts_on).substring(0, 10) > getCancunToday() &&
            !showStartsOnEditor && (
              <div className="flex items-center justify-between gap-2 rounded-md border border-[#F0C040]/30 bg-[#F0C040]/5 px-3 py-2">
                <p className="text-[11px] text-[#F0C040] leading-snug">
                  {en ? 'Starts' : 'Empieza'}: {formatShortDate(String(slot.starts_on).substring(0, 10), en ? 'en' : 'es')}
                </p>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-6 px-2 text-[11px] flex-shrink-0"
                  onClick={() => setShowStartsOnEditor(true)}
                >
                  {en ? 'Edit start date' : 'Cambiar inicio'}
                </Button>
              </div>
            )}
          {showStartsOnEditor && !segmentEdit && (
            <StartsOnField value={startsOnDraft} onChange={setStartsOnDraft} labelClassName="text-xs" />
          )}

          {studentId === slot?.student_id && !(perClass && !initialPerClass) && afterPackage.node}

          {/* Existing future end date: show it and let the coach edit just that date. */}
          {!segmentEdit &&
            slot &&
            slot.ends_on &&
            String(slot.ends_on).substring(0, 10) > getCancunToday() &&
            !showEndsOnEditor && (
              <div className="flex items-center justify-between gap-2 rounded-md border border-[#F0C040]/30 bg-[#F0C040]/5 px-3 py-2">
                <p className="text-[11px] text-[#F0C040] leading-snug">
                  {en ? 'End date' : 'Fecha final'}: {formatShortDate(String(slot.ends_on).substring(0, 10), en ? 'en' : 'es')}
                </p>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-6 px-2 text-[11px] flex-shrink-0"
                  onClick={() => setShowEndsOnEditor(true)}
                >
                  {en ? 'Edit end date' : 'Cambiar fecha final'}
                </Button>
              </div>
            )}
          {!segmentEdit &&
            slot &&
            (!slot.ends_on || String(slot.ends_on).substring(0, 10) <= getCancunToday()) &&
            !showEndsOnEditor && (
              <div className="flex items-center justify-between gap-2 rounded-md border border-ivory/15 bg-white/5 px-3 py-2">
                <p className="text-[11px] text-ivory/70 leading-snug">
                  {en ? 'No end date' : 'Sin fecha final'}
                </p>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-6 px-2 text-[11px] flex-shrink-0"
                  onClick={() => setShowEndsOnEditor(true)}
                >
                  {en ? 'Add end date' : 'Agregar fecha final'}
                </Button>
              </div>
            )}
          {showEndsOnEditor && !segmentEdit && (
            <EndsOnField value={endsOnDraft} onChange={setEndsOnDraft} min={endsOnMin} labelClassName="text-xs" />
          )}

          <button
            type="button"
            onClick={() => { setKeepOldTimeOpen(true); setConfirmConvertOpen(true); }}
            disabled={saving || converting}
            className="inline-flex min-h-9 items-center gap-1.5 text-xs text-red-300 underline underline-offset-2 hover:text-red-200 disabled:opacity-50"
          >
            <Trash2 className="h-3.5 w-3.5" />
            {en ? 'Delete schedule' : 'Eliminar horario'}
          </button>
        </div>

        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving} className="border-white/10 bg-white/5 text-[#F5F0E8] hover:bg-white/10 hover:text-[#F5F0E8] rounded-full">{en ? 'Cancel' : 'Cancelar'}</Button>
          <Button onClick={() => handleSave()} disabled={saving} className="bg-[#F0C040] hover:bg-[#F0C040]/90 text-[#1a1405] rounded-full font-semibold">
            {saving && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
            {en ? 'Save' : 'Guardar'}
          </Button>
        </DialogFooter>

        <AlertDialog open={confirmConvertOpen} onOpenChange={setConfirmConvertOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{en ? 'Delete this weekly schedule?' : '¿Eliminar este horario fijo?'}</AlertDialogTitle>
              <AlertDialogDescription>
                {en ? 'The student stops having this weekly time. Past classes always stay.' : 'El alumno deja de tener esta hora cada semana. Las clases pasadas siempre se quedan.'}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <label className="flex items-start gap-2 text-sm cursor-pointer">
              <Checkbox checked={keepOldTimeOpen} onCheckedChange={(v) => setKeepOldTimeOpen(v === true)} className="mt-0.5" />
              <span>{en ? 'Leave the time open for other students' : 'Dejar la hora libre para otros alumnos'}</span>
            </label>
            <label className="flex items-start gap-2 text-sm cursor-pointer">
              <Checkbox checked={deleteLessons} onCheckedChange={(v) => setDeleteLessons(v === true)} className="mt-0.5" />
              <span>{en ? 'Also delete their scheduled classes' : 'Borrar también sus clases agendadas'}</span>
            </label>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={converting}>{en ? 'Cancel' : 'Cancelar'}</AlertDialogCancel>
              <AlertDialogAction
                onClick={(e) => {
                  e.preventDefault();
                  handleDeleteSchedule();
                }}
                disabled={converting}
                className="bg-red-600 hover:bg-red-700 text-white"
              >
                {converting && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
                {en ? 'Delete schedule' : 'Eliminar horario'}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        {slot && (
          <ReassignConflictDialog
            open={reassignOpen}
            onOpenChange={(o) => {
              setReassignOpen(o);
              if (!o) setReassignConflict(null);
            }}
            conflict={reassignConflict}
            editedSlotId={slot.id}
            originalWeekday={slot.weekday}
            originalStartTime={String(slot.start_time)}
            newWeekday={parseInt(weekday, 10)}
            newStartTime={startTime}
            newDurationMinutes={parseInt(duration, 10)}
            newLessonType={lessonType}
            coachId={slot.coach_id ?? user?.id ?? null}
            effectiveDate={
              isPendingSegment || (!segmentEdit && scheduleChanged && applyFrom !== 'now')
                ? effectiveDate
                : getCancunToday()
            }
            busy={saving}
            onConfirm={(choice) => reassignConflict && handleSave({ conflict: reassignConflict, choice })}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

import { useState, useEffect } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Checkbox } from '@/components/ui/checkbox';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/hooks/use-toast';
import { Loader2 } from 'lucide-react';
import { fetchLinkablePackages, isLinkable, linkablePackageLabel, type LinkablePackage } from '@/lib/recurringSlotPackages';
import { SearchableStudentSelect } from '@/components/SearchableStudentSelect';
import { HourPicker } from '@/components/HourPicker';
import { StartsOnField, startsOnShortLabel } from '@/components/recurring/StartsOnField';
import { EndsOnField } from '@/components/recurring/EndsOnField';
import { getCancunToday } from '@/lib/cancunDate';
import { fetchPackageMemberOptions, firstNameOf, type PackageMemberOption } from '@/lib/sharedPackageMembers';
import { findRecurringSpotConflicts, formatShortDate, addDaysISO, fmtTime12h, type FutureSpotConflict, type HardSpotConflict } from '@/lib/pendingRecurringMove';
import { CadenceSelect } from '@/components/recurring/CadenceSelect';
import { mondayOf, firstWeekdayOnOrAfter, coincidenceWeeks } from '@/lib/recurringCadence';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  /** If provided, the student picker is hidden and this id is used. */
  studentId?: string;
  packages?: Array<{ id: string; package_name?: string | null; package_size: number; classes_remaining: number; is_active: boolean }>;
  onSlotAdded?: () => void;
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

export function AddRecurringSlotModal({ open, onOpenChange, studentId, packages = [], onSlotAdded }: Props) {
  const { toast } = useToast();
  const { user } = useAuth();
  const [pickedStudentId, setPickedStudentId] = useState<string>('');
  const [selectedDays, setSelectedDays] = useState<number[]>([2]); // Tue default
  const [startTime, setStartTime] = useState('09:00');
  const [duration, setDuration] = useState('60');
  const [lessonType, setLessonType] = useState('Range');
  const [packageId, setPackageId] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const [generateNow, setGenerateNow] = useState(true);
  const [fetchedPackages, setFetchedPackages] = useState<LinkablePackage[]>([]);
  const [loadingPackages, setLoadingPackages] = useState(false);
  const [noPackageOverride, setNoPackageOverride] = useState(false);
  // Joint spots: who takes this schedule? Null = default (just the student).
  const [attendeeIds, setAttendeeIds] = useState<string[] | null>(null);
  const [attendeeOptions, setAttendeeOptions] = useState<PackageMemberOption[]>([]);
  // Same "Starting from" behaviour as the open-spot flow: today = as before,
  // a future date means lessons only start from that date.
  const [startsOn, setStartsOn] = useState(getCancunToday());
  // Optional "Ends on": '' = no end date (lessons run until the package
  // lasts). A picked date is an additional cap — nothing is generated on or
  // after it — so whichever comes first wins.
  const [endsOn, setEndsOn] = useState('');
  // Frecuencia (every 1–4 weeks). For n > 1 the phase is picked
  // automatically: the first week from the start date that does not collide,
  // so a spot can interleave with another student's every-N-weeks spot.
  const [intervalWeeks, setIntervalWeeks] = useState(1);
  // Paused-slot overlaps waiting for confirmation: the new spot is created
  // as TEMPORARY and ends on the day the paused slot resumes.
  const [confirmFuture, setConfirmFuture] = useState<{ weekday: number; future: FutureSpotConflict[] }[] | null>(null);
  const [pendingEndsOn, setPendingEndsOn] = useState<Map<number, string | null> | null>(null);
  // Interleaved spot waiting for confirmation: no phase is fully free, but
  // every blocker is itself periodic, so the two cadences only collide
  // every lcm(n1, n2) weeks and the generator skips those weeks for the
  // new spot. Carries the paused-slot checks too, so a confirm here can
  // chain into the paused-slot dialog.
  const [confirmInterleave, setConfirmInterleave] = useState<{
    entries: { weekday: number; firstDate: string; anchor: string; blockers: HardSpotConflict[] }[];
    futureChecks: { weekday: number; future: FutureSpotConflict[] }[];
  } | null>(null);

  // Reset on open
  useEffect(() => {
    if (open) {
      if (!studentId) setPickedStudentId('');
      setSelectedDays([2]);
      setPackageId('');
      setNoPackageOverride(false);
      setStartsOn(getCancunToday());
      setEndsOn('');
      setIntervalWeeks(1);
      setAttendeeIds(null);
      setAttendeeOptions([]);
    }
  }, [open, studentId]);

  // Members of the chosen package for the "¿Quién toma este horario?"
  // picker — only shown when the package is shared by several students.
  useEffect(() => {
    if (!packageId || noPackageOverride) {
      setAttendeeOptions([]);
      setAttendeeIds(null);
      return;
    }
    let cancelled = false;
    fetchPackageMemberOptions(packageId).then((opts) => {
      if (!cancelled) setAttendeeOptions(opts);
    });
    return () => { cancelled = true; };
  }, [packageId, noPackageOverride]);

  const effectiveStudentId = studentId || pickedStudentId;

  // Always fetch packages directly for the selected student so the dropdown works
  // regardless of what the parent passed in.
  useEffect(() => {
    if (!open) return;
    if (!effectiveStudentId) {
      setFetchedPackages([]);
      setPackageId('');
      return;
    }
    let cancelled = false;
    (async () => {
      setLoadingPackages(true);
      try {
        // Unified source: only is_active packages with remaining > 0 (computePackageCounts).
        const list = await fetchLinkablePackages(effectiveStudentId);
        if (cancelled) return;
        setFetchedPackages(list as any);
        setPackageId(list.length === 1 ? list[0].id : '');
      } catch (e) {
        if (!cancelled) {
          console.warn('[AddRecurringSlotModal] Failed to load packages:', e);
          setFetchedPackages([]);
        }
      }
      if (!cancelled) setLoadingPackages(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [open, effectiveStudentId]);


  const toggleDay = (day: number) => {
    setSelectedDays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day].sort()
    );
  };

  // Chosen phase per weekday (first lesson date + cadence anchor), kept across
  // the paused-slot confirmation step.
  const [pendingPhases, setPendingPhases] = useState<Map<number, { firstDate: string; anchor: string }> | null>(null);

  const handleSave = async (
    confirmedEndsOn?: Map<number, string | null> | null,
    confirmedPhases?: Map<number, { firstDate: string; anchor: string }> | null,
  ) => {
    if (!user?.id) {
      toast({ title: 'Sign in required', variant: 'destructive' });
      return;
    }
    if (!effectiveStudentId) {
      toast({ title: 'Pick a student first', variant: 'destructive' });
      return;
    }
    if (selectedDays.length === 0) {
      toast({ title: 'Pick at least one day', variant: 'destructive' });
      return;
    }
    if (!packageId && !noPackageOverride) {
      toast({
        title: 'Package required',
        description: 'Every recurring spot must be linked to a package with lessons remaining so lessons auto-deduct.',
        variant: 'destructive',
      });
      return;
    }
    if (endsOn && endsOn < startsOn) {
      toast({
        title: 'End date must be on or after the start date',
        variant: 'destructive',
      });
      return;
    }
    const today = getCancunToday();
    const future = !!startsOn && startsOn > today;
    setSaving(true);
    try {
      const normalizedTime = startTime.length === 5 ? `${startTime}:00` : startTime;

      // Paused-aware conflict rule, valid from the start date (Playing
      // Lessons span 2 slots). A paused slot does NOT block: the new spot
      // is created as temporary and ends when the pause lifts.
      let endsOnMap: Map<number, string | null>;
      let phases: Map<number, { firstDate: string; anchor: string }>;
      if (confirmedEndsOn && confirmedPhases) {
        endsOnMap = confirmedEndsOn;
        phases = confirmedPhases;
      } else {
        endsOnMap = new Map();
        phases = new Map();
        const futureChecks: { weekday: number; future: FutureSpotConflict[] }[] = [];
        const interleaveEntries: { weekday: number; firstDate: string; anchor: string; blockers: HardSpotConflict[] }[] = [];
        const baseDate = future ? startsOn : today;
        for (const weekday of selectedDays) {
          // Weekly: one phase. Every N weeks: try each of the N phases from
          // the start date and keep the first one with no hard conflict.
          const firstCandidate = firstWeekdayOnOrAfter(baseDate, weekday);
          let res: Awaited<ReturnType<typeof findRecurringSpotConflicts>> | null = null;
          let chosen: { firstDate: string; anchor: string } | null = null;
          let firstRes: typeof res = null;
          for (let k = 0; k < Math.max(1, intervalWeeks); k++) {
            const firstDate = addDaysISO(firstCandidate, 7 * k);
            const anchor = mondayOf(firstDate);
            const r = await findRecurringSpotConflicts({
              weekday,
              startTime: normalizedTime,
              durationMinutes: parseInt(duration, 10),
              lessonType,
              coachId: user.id,
              effectiveDate: baseDate,
              intervalWeeks,
              intervalAnchor: anchor,
            });
            if (!firstRes) firstRes = r;
            if (r.hard.length === 0) {
              res = r;
              chosen = { firstDate, anchor };
              break;
            }
          }
          if (!res || !chosen) res = firstRes!;
          if (!chosen) {
            // No fully-free phase. Interleave is possible when the new spot
            // AND every blocker are periodic (every 2+ weeks): the cadences
            // only collide every lcm(n1, n2) weeks, and the generator skips
            // those weeks for the new spot instead of double-booking. A
            // weekly spot (new or blocking) collides every week, so the
            // new spot would never get a class — that stays a hard block.
            const blockers = firstRes?.hardSlots ?? [];
            const canInterleave =
              intervalWeeks > 1 &&
              blockers.length > 0 &&
              blockers.every((b) => (b.intervalWeeks ?? 1) > 1);
            if (!canInterleave) {
              toast({
                title: 'Horario ocupado',
                description: `Ya hay un alumno en ${res.hard[0]}.`,
                variant: 'destructive',
              });
              setSaving(false);
              return;
            }
            // Earliest phase: the interleave starts from the chosen start
            // date and the generator skips the collision weeks.
            const phase0 = { firstDate: firstCandidate, anchor: mondayOf(firstCandidate) };
            chosen = phase0;
            interleaveEntries.push({ weekday, firstDate: phase0.firstDate, anchor: phase0.anchor, blockers });
          }
          phases.set(weekday, chosen);
          // User-picked end date caps the spot: a paused slot resuming on
          // or after it never collides with this spot, so it needs no
          // temporary end and no confirmation.
          const relevantFuture = endsOn
            ? res.future.filter((f) => f.resumesOn < endsOn)
            : res.future;
          endsOnMap.set(weekday, relevantFuture[0]?.resumesOn ?? null);
          if (relevantFuture.length > 0) futureChecks.push({ weekday, future: relevantFuture });
        }
        if (interleaveEntries.length > 0) {
          setPendingEndsOn(endsOnMap);
          setPendingPhases(phases);
          setConfirmInterleave({ entries: interleaveEntries, futureChecks });
          setSaving(false);
          return;
        }
        if (futureChecks.length > 0) {
          setPendingEndsOn(endsOnMap);
          setPendingPhases(phases);
          setConfirmFuture(futureChecks);
          setSaving(false);
          return;
        }
      }

      // A stage that ends before its first lesson would generate nothing.
      if (endsOn) {
        const deadWeekday = selectedDays.find((weekday) => {
          const first = phases.get(weekday)?.firstDate;
          const autoEnd = endsOnMap.get(weekday) ?? null;
          const finalEnd = autoEnd ? (endsOn < autoEnd ? endsOn : autoEnd) : endsOn;
          return !!first && first >= finalEnd;
        });
        if (deadWeekday !== undefined) {
          toast({
            title: 'End date is before the first lesson',
            description: 'Pick a later end date — no lessons would fall inside this stage.',
            variant: 'destructive',
          });
          setSaving(false);
          return;
        }
      }

      // Predetermined attendees for the spot: null = just the slot's student.
      const slotAttendeeIds =
        attendeeIds && !(attendeeIds.length === 1 && attendeeIds[0] === effectiveStudentId)
          ? attendeeIds
          : null;

      const rows = selectedDays.map((weekday) => {
        const ph = phases.get(weekday);
        // Interleaved phase starts after the chosen start date: record it as
        // starts_on so the spot shows "Empieza el …" from the right week.
        const shifted = !!ph && ph.firstDate > firstWeekdayOnOrAfter(future ? startsOn : today, weekday);
        // Effective end: the user-picked date wins; the automatic temporary
        // end (paused slot resuming) only applies when "Ends on" is empty.
        // When both exist, the earlier one wins so the two never collide
        // (the resume date is always < the picked date here — later resumes
        // were filtered out above).
        const autoEnd = endsOnMap.get(weekday) ?? null;
        const finalEndsOn =
          endsOn && autoEnd ? (endsOn < autoEnd ? endsOn : autoEnd) : endsOn || autoEnd;
        return {
        student_id: effectiveStudentId,
        weekday,
        start_time: normalizedTime,
        duration_minutes: parseInt(duration, 10),
        lesson_type: lessonType,
        package_id: noPackageOverride ? null : packageId,
        attendee_ids: slotAttendeeIds,
        is_active: true,
        coach_id: user.id,
        starts_on: shifted ? ph!.firstDate : future ? startsOn : null,
        ends_on: finalEndsOn,
        interval_weeks: intervalWeeks,
        interval_anchor: ph?.anchor ?? null,
        };
      });
      const { error } = await supabase.from('recurring_lesson_slots').insert(rows);
      if (error) throw error;

      let weeksGenerated: number | null = null;
      if (generateNow) {
        const { data: genData, error: fnErr } = await supabase.functions.invoke('generate-recurring-lessons', {
          body: { student_id: effectiveStudentId },
        });
        if (fnErr) {
          console.warn('generate-recurring-lessons failed:', fnErr);
        } else if (genData && typeof (genData as any).inserted === 'number') {
          weeksGenerated = (genData as any).inserted as number;
        }
      }

      // Send a single admin email per recurring slot created (replaces per-lesson emails).
      try {
        // Lookup student profile for the email payload
        const { data: prof } = await supabase
          .from('profiles')
          .select('full_name, email')
          .eq('id', effectiveStudentId)
          .maybeSingle();
        const studentName = prof?.full_name || prof?.email || 'Unknown student';
        const studentEmail = prof?.email || undefined;
        // Joint spot: name every attendee in the admin email.
        const emailStudentName =
          attendeeIds && attendeeIds.length > 1
            ? attendeeIds
              .map((id) => firstNameOf(attendeeOptions.find((o) => o.id === id)?.fullName ?? ''))
              .filter(Boolean)
              .join(' y ') || studentName
            : studentName;

        // One notification per selected weekday, since each is a distinct schedule.
        const totalSlots = selectedDays.length;
        const perSlotWeeks =
          weeksGenerated != null && totalSlots > 0
            ? Math.round(weeksGenerated / totalSlots)
            : null;

        await Promise.all(
          selectedDays.map((weekday) => {
            const dayLabel = WEEKDAYS.find((d) => d.value === weekday)?.full || '';
            return supabase.functions.invoke('notify-admin', {
              body: {
                eventType: 'recurring_schedule_created',
                studentName: emailStudentName,
                studentEmail,
                dayOfWeek: dayLabel,
                spotTime: startTime.length === 5 ? `${startTime}:00` : startTime,
                lessonTime: startTime.length === 5 ? `${startTime}:00` : startTime,
                durationMinutes: parseInt(duration, 10),
                lessonType,
                weeksGenerated: perSlotWeeks,
              },
            });
          }),
        );
      } catch (e) {
        console.warn('notify-admin (recurring_schedule_created) failed:', e);
      }

      const firstDates = rows
        .map((r) => phases.get(r.weekday)?.firstDate)
        .filter(Boolean) as string[];
      toast({
        title: selectedDays.length > 1 ? `${selectedDays.length} recurring spots added` : 'Recurring spot added',
        description:
          intervalWeeks > 1 && firstDates.length > 0
            ? `Cada ${intervalWeeks} semanas · primera clase ${firstDates.map((d) => formatShortDate(d, 'es')).join(', ')}.`
            : 'Future lessons will be auto-created.',
      });
      onSlotAdded?.();
      onOpenChange(false);
    } catch (e: any) {
      toast({ title: 'Error', description: e?.message ?? 'Failed to save spot', variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  // Unified remaining-based list (computePackageCounts). Parent-provided packages
  // are ignored on purpose so every screen reports the same number.
  const activePackages = (fetchedPackages as unknown as LinkablePackage[]).filter(isLinkable);
  const startsOnFuture = startsOn > getCancunToday();

  return (
    <>
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Add weekly recurring spot</DialogTitle>
        </DialogHeader>

        <div className="space-y-4 py-2">
          {!studentId && (
            <div className="space-y-2">
              <Label className="text-xs">Student *</Label>
              <SearchableStudentSelect value={pickedStudentId} onValueChange={setPickedStudentId} variant="dark" />
            </div>
          )}

          <div className="space-y-2">
            <Label className="text-xs">Days of week *</Label>
            <div className="grid grid-cols-7 gap-1.5">
              {WEEKDAYS.map((d) => {
                const active = selectedDays.includes(d.value);
                return (
                  <button
                    key={d.value}
                    type="button"
                    onClick={() => toggleDay(d.value)}
                    className={
                      'h-10 rounded-md text-xs font-medium border transition-colors ' +
                      (active
                        ? 'bg-[#F0C040] text-[#1a1405] border-[#F0C040]'
                        : 'bg-transparent text-ivory/70 border-ivory/20 hover:border-ivory/40')
                    }
                    aria-pressed={active}
                    title={d.full}
                  >
                    {d.label}
                  </button>
                );
              })}
            </div>
            <p className="text-[11px] text-muted-foreground">
              {selectedDays.length === 0
                ? 'Pick one or more days'
                : `${selectedDays.length} day${selectedDays.length > 1 ? 's' : ''} selected — one spot per day will be created`}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-2">
              <Label className="text-xs">Start time</Label>
              <HourPicker
                value={startTime}
                onChange={(v) => setStartTime(v)}
                className="w-full"
              />
            </div>
            <div className="space-y-2">
              <Label className="text-xs">Duration (min)</Label>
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

          <div className="space-y-2">
            <Label className="text-xs">Lesson type</Label>
            <Select value={lessonType} onValueChange={setLessonType}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="Range">Range</SelectItem>
                <SelectItem value="Playing Lesson">Playing Lesson</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label className="text-xs">
              Auto-deduct from package <span className="text-red-400">*</span>
              {effectiveStudentId && !loadingPackages && (
                <span className="text-ivory/40 ml-1">· {activePackages.length} available</span>
              )}
            </Label>
            <Select value={packageId} onValueChange={setPackageId} disabled={!effectiveStudentId || loadingPackages || activePackages.length === 0 || noPackageOverride}>
              <SelectTrigger>
                <SelectValue placeholder={
                  noPackageOverride
                    ? 'No package — pay later'
                    : !effectiveStudentId
                    ? 'Pick a student first'
                      : loadingPackages
                        ? 'Loading packages…'
                        : activePackages.length === 0
                          ? 'No packages with lessons remaining — create one first'
                          : 'Select a package'
                } />
              </SelectTrigger>
              <SelectContent>
                {activePackages.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {linkablePackageLabel(p)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {effectiveStudentId && !loadingPackages && activePackages.length === 0 && !noPackageOverride && (
              <p className="text-[11px] text-red-400">
                This student has no package with lessons remaining. Add one in their profile before creating a recurring spot.
              </p>
            )}

            {attendeeOptions.length > 1 && (
              <div className="space-y-2 pt-1">
                <Label className="text-xs">¿Quién toma este horario?</Label>
                <div className="space-y-1.5">
                  {attendeeOptions.map((m) => {
                    const isOwner = m.id === effectiveStudentId;
                    const selected = (attendeeIds ?? [effectiveStudentId]).includes(m.id);
                    return (
                      <label key={m.id} className="flex items-center gap-2 text-sm text-ivory/85 cursor-pointer">
                        <Checkbox
                          checked={selected}
                          disabled={isOwner}
                          onCheckedChange={(v) => {
                            const next = new Set(attendeeIds ?? [effectiveStudentId]);
                            if (v === true) next.add(m.id);
                            else next.delete(m.id);
                            setAttendeeIds(Array.from(next));
                          }}
                        />
                        <span>{firstNameOf(m.fullName)}</span>
                      </label>
                    );
                  })}
                </div>
                <p className="text-[11px] text-ivory/40">Si van juntos, la hora cuesta 1 crédito del paquete.</p>
              </div>
            )}

            <label className="flex items-start gap-2 text-xs text-ivory/80 cursor-pointer pt-1">
              <Checkbox
                checked={noPackageOverride}
                onCheckedChange={(v) => {
                  const next = v === true;
                  setNoPackageOverride(next);
                  if (next) setPackageId('');
                }}
                className="mt-0.5"
              />
              <span>
                Override — no package yet (student will pay later).{' '}
                <span className="text-amber-300/90">Lessons will not auto-deduct until you link a package.</span>
              </span>
            </label>
          </div>

          <CadenceSelect value={intervalWeeks} onChange={setIntervalWeeks} />
          {intervalWeeks > 1 && (
            <p className="text-[11px] text-ivory/50 -mt-2">
              Si la semana de inicio está ocupada por otro alumno cada {intervalWeeks} semanas, se intercala automáticamente en la siguiente semana libre. Si no hay semana libre, puedes intercalarlo con el otro alumno: en las semanas que coinciden, la clase es del otro alumno.
            </p>
          )}

          <div className="grid grid-cols-2 gap-3">
            <StartsOnField value={startsOn} onChange={setStartsOn} labelClassName="text-xs" />
            <EndsOnField value={endsOn} onChange={setEndsOn} min={startsOn} labelClassName="text-xs" />
          </div>

          <label className="flex items-center gap-2 text-xs text-ivory/70 cursor-pointer">
            <Checkbox
              checked={generateNow}
              onCheckedChange={(v) => setGenerateNow(v === true)}
            />
            {packageId && !noPackageOverride
              ? `${startsOnFuture ? `Generate lessons from ${startsOnShortLabel(startsOn)}` : 'Generate lessons now'} (up to ${activePackages.find((p) => p.id === packageId)?.remaining ?? '?'} remaining in package)`
              : startsOnFuture
                ? `Generate the next 8 weeks of lessons from ${startsOnShortLabel(startsOn)}`
                : 'Generate next 8 weeks of lessons immediately'}
          </label>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving} className="border-white/10 bg-white/5 text-[#F5F0E8] hover:bg-white/10 hover:text-[#F5F0E8] rounded-full">Cancel</Button>
          <Button onClick={() => handleSave()} disabled={saving} className="bg-[#F0C040] hover:bg-[#F0C040]/90 text-[#1a1405] rounded-full font-semibold">
            {saving && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
            Save {selectedDays.length > 1 ? `${selectedDays.length} spots` : 'spot'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <AlertDialog open={!!confirmFuture} onOpenChange={(o) => { if (!o) { setConfirmFuture(null); setPendingEndsOn(null); setPendingPhases(null); } }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Horario pausado — agendar temporal</AlertDialogTitle>
          <AlertDialogDescription>
            {(confirmFuture ?? []).flatMap((c) => c.future).map((f) => (
              <span key={f.slotId} className="mb-2 block">
                {f.studentName} tiene este horario pausado y vuelve el {formatShortDate(f.resumesOn, 'es')} ({f.label}).
                Puedes agendarlo mientras tanto: el horario terminará solo el {formatShortDate(addDaysISO(f.resumesOn, -1), 'es')}, cuando vuelva {f.studentName}.
              </span>
            ))}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancelar</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              const endsOn = pendingEndsOn;
              const ph = pendingPhases;
              setConfirmFuture(null);
              setPendingEndsOn(null);
              setPendingPhases(null);
              handleSave(endsOn, ph);
            }}
          >
            Agendar temporal
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
    <AlertDialog open={!!confirmInterleave} onOpenChange={(o) => { if (!o) { setConfirmInterleave(null); setPendingEndsOn(null); setPendingPhases(null); } }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Intercalar horarios</AlertDialogTitle>
          <AlertDialogDescription>
            {(confirmInterleave?.entries ?? []).flatMap((e) =>
              e.blockers.map((b) => (
                <span key={`${e.weekday}-${b.studentId ?? b.studentName}`} className="mb-2 block">
                  {b.studentName} tiene este horario cada {b.intervalWeeks} semanas
                  ({WEEKDAYS.find((d) => d.value === b.weekday)?.full} {fmtTime12h(b.startTime)}).
                  Si lo agendas cada {intervalWeeks} semanas, coinciden 1 de cada{' '}
                  {coincidenceWeeks(intervalWeeks, b.intervalWeeks)} semanas: esas semanas la clase es de{' '}
                  {b.studentName} y este alumno no tiene clase (no se descuenta de su paquete).
                </span>
              )),
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancelar</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              const c = confirmInterleave;
              const endsOn = pendingEndsOn;
              const ph = pendingPhases;
              setConfirmInterleave(null);
              if (c && c.futureChecks.length > 0) {
                // Paused slot also in the way: confirm the temporary end next.
                setConfirmFuture(c.futureChecks);
              } else {
                handleSave(endsOn, ph);
              }
            }}
          >
            Agendar intercalado
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
    </>
  );
}

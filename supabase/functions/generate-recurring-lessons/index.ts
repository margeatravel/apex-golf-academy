// Generates recurring lessons based strictly on each student's package capacity.
// - Slots WITHOUT a package_id only generate when the caller explicitly opts in
//   via { include_no_package: true } (the manual "Generate now" buttons). They
//   then generate occurrences for NO_PACKAGE_WEEKS_AHEAD weeks ahead.
// - Slots WITH a package_id generate exactly `classes_remaining` future occurrences
//   (minus already-scheduled future lessons for that package), one per week.
// - Slots that pay class by class (no_package_intentional) generate the next
//   PER_CLASS_WEEKS_AHEAD weeks without touching any package.
// Idempotent + non-destructive: existing occurrences are KEPT in place (same
// row id, confirmations, notes and Google event survive regeneration); only
// missing occurrences are inserted, and only unprotected auto-generated
// lessons that no longer match the schedule (moved/paused/ended/blocked or
// duplicates) are pruned. Coach availability blocks are respected and every
// insert carries the slot's coach_id explicitly (NULL would fall back to the
// default coach via trigger).
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

// Safety cap so a misconfigured package can never spin forever.
const HARD_MAX_WEEKS = 104;
// How many weeks ahead to generate lessons for recurring slots WITHOUT a package
// when the caller opts in (manual "Generate now"). Long horizon so the spot
// stays populated until the admin cancels the recurring slot.
const NO_PACKAGE_WEEKS_AHEAD = 104;
// Students who pay class by class (no package, no_package_intentional) always have
// their next weeks on the calendar; the nightly run keeps extending them.
const PER_CLASS_WEEKS_AHEAD = 12;
const paysPerClass = (s: any): boolean =>
  s.no_package_intentional === true && !s.package_id;
// Legacy rows with coach_id NULL belong to the default coach (set_coach_id_default).
const DEFAULT_COACH_ID = "13480fb4-e4d2-423c-b035-c65846b061fc";
// Campo / Playing Lesson consume 2 package credits (computePackageCounts).
const weightOf = (t?: string | null) =>
  ["Campo", "Playing Lesson", "Field Lesson"].includes(t || "") ? 2 : 1;

/** Paginated select (PostgREST caps at 1000 rows) for a query builder factory. */
async function fetchAll(makeQuery: () => any): Promise<any[]> {
  const rows: any[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await makeQuery().range(from, from + 999);
    if (error) throw error;
    rows.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return rows;
}

function pad(n: number) {
  return n.toString().padStart(2, "0");
}

function fmtDate(d: Date) {
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

function mondayOf(dateStr: string) {
  const [y, m, d] = dateStr.substring(0, 10).split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() - ((dt.getUTCDay() + 6) % 7));
  return fmtDate(dt);
}

function isCadenceWeek(dateStr: string, anchor: string | null | undefined, n: number | null | undefined) {
  if (!n || n <= 1 || !anchor) return true;
  const a = Date.parse(`${mondayOf(String(anchor))}T00:00:00Z`);
  const b = Date.parse(`${mondayOf(dateStr)}T00:00:00Z`);
  const weeks = Math.round((b - a) / (7 * 86400000));
  return weeks >= 0 && weeks % n === 0;
}

/** "08:00" → minutes since midnight. */
function timeToMinutes(t: string): number {
  const [hh, mm] = String(t).substring(0, 5).split(":").map((n) => parseInt(n, 10));
  return (hh || 0) * 60 + (mm || 0);
}

/** Playing Lessons span 2 hours, like the client's getSlotDurationMinutes. */
function effectiveDurationMinutes(durationMinutes: number | null | undefined, lessonType: string | null | undefined): number {
  if (lessonType === "Playing Lesson") return 120;
  const d = Number(durationMinutes);
  return Number.isFinite(d) && d > 0 ? d : 60;
}

/** Half-open interval overlap: [s1, e1) vs [s2, e2). */
function intervalsOverlap(s1: number, e1: number, s2: number, e2: number): boolean {
  return s1 < e2 && s2 < e1;
}

function firstOccurrenceOnOrAfter(base: Date, weekday: number) {
  const d = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate()));
  const diff = (weekday - d.getUTCDay() + 7) % 7;
  d.setUTCDate(d.getUTCDate() + diff);
  return d;
}

// Who takes a lesson generated from this slot: the slot's predetermined
// attendees (attendee_ids), or just the slot's student when none are set.
// One lesson row = 1 package credit no matter how many attend together.
function slotAttendeeIds(slot: any): string[] {
  const ids = Array.isArray(slot?.attendee_ids)
    ? slot.attendee_ids.filter((x: any) => typeof x === "string")
    : [];
  const unique = Array.from(new Set(ids)) as string[];
  return unique.length > 0 ? unique : [slot.student_id];
}

async function insertLessonAttendees(supabase: any, lessonId: string, attendeeIds: string[]) {
  if (!lessonId || attendeeIds.length === 0) return;
  const { error } = await supabase
    .from("lesson_attendees")
    .upsert(attendeeIds.map((id) => ({ lesson_id: lessonId, student_id: id })),
      { onConflict: "lesson_id,student_id", ignoreDuplicates: true });
  if (error) console.error("[generate-recurring-lessons] lesson_attendees insert failed:", error);
}

// Keep an already-generated lesson's attendees in sync with its slot: when
// the coach changes who a spot is for, the next generation run updates the
// future lessons instead of leaving them with the old attendees.
async function syncLessonAttendees(supabase: any, lessonId: string, attendeeIds: string[]) {
  if (!lessonId) return;
  const { data: rows } = await supabase
    .from("lesson_attendees")
    .select("student_id")
    .eq("lesson_id", lessonId);
  const current = new Set<string>((rows ?? []).map((r: any) => r.student_id as string));
  const wanted = new Set(attendeeIds);
  const toAdd = attendeeIds.filter((id) => !current.has(id));
  const toRemove = Array.from(current).filter((id) => !wanted.has(id));
  if (toAdd.length > 0) {
    const { error } = await supabase
      .from("lesson_attendees")
      .upsert(toAdd.map((id) => ({ lesson_id: lessonId, student_id: id })),
        { onConflict: "lesson_id,student_id", ignoreDuplicates: true });
    if (error) console.error("[generate-recurring-lessons] lesson_attendees sync insert failed:", error);
  }
  if (toRemove.length > 0) {
    const { error } = await supabase
      .from("lesson_attendees")
      .delete()
      .eq("lesson_id", lessonId)
      .in("student_id", toRemove);
    if (error) console.error("[generate-recurring-lessons] lesson_attendees sync delete failed:", error);
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
    );

    // Authorization: accept (a) the service role key (manual/admin calls),
    // (b) the internal cron token stored in public.internal_cron_tokens
    // (pg_cron), or (c) a signed-in admin/coach user JWT — the admin UI
    // (AssignSpotModal) calls this function with the coach's session token,
    // so staff JWTs must be accepted here. Without this check, anyone on
    // the internet could trigger lesson generation.
    // NOTE: this function runs with verify_jwt = false (see config.toml) so
    // the pg_cron bearer token (not a JWT) reaches this code.
    // Same pattern as send-daily-lesson-reminders/index.ts.
    const authHeader = req.headers.get("Authorization") || "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    let authorized = authHeader === `Bearer ${serviceKey}`;
    if (!authorized && authHeader.startsWith("Bearer ")) {
      const presented = authHeader.slice(7).trim();
      if (presented) {
        const { data: tokenRow } = await supabase
          .from("internal_cron_tokens")
          .select("token")
          .eq("name", "generate_recurring_lessons")
          .maybeSingle();
        if (tokenRow?.token && tokenRow.token === presented) authorized = true;
      }
    }
    // (c) Staff user JWT: validate the session and require an admin/coach role.
    if (!authorized && authHeader.startsWith("Bearer ")) {
      const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
      const userClient = createClient(
        Deno.env.get("SUPABASE_URL") ?? "",
        anonKey,
        { global: { headers: { Authorization: authHeader } } },
      );
      const { data: userData } = await userClient.auth.getUser();
      if (userData?.user) {
        const { data: roleRow } = await supabase
          .from("user_roles")
          .select("role")
          .eq("user_id", userData.user.id)
          .in("role", ["admin", "coach"])
          .maybeSingle();
        if (roleRow) authorized = true;
      }
    }
    if (!authorized) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { "Content-Type": "application/json", ...corsHeaders },
      });
    }

    let studentId: string | null = null;
    let includeNoPackage = false;
    let materializeSlotId: string | null = null;
    let materializeDate: string | null = null;
    try {
      if (req.method === "POST") {
        const body = await req.json().catch(() => ({}));
        if (body && typeof body.student_id === "string") {
          studentId = body.student_id;
        }
        if (body && body.include_no_package === true) {
          includeNoPackage = true;
        }
        if (body && typeof body.materialize_slot_id === "string") {
          materializeSlotId = body.materialize_slot_id;
        }
        if (body && typeof body.materialize_date === "string") {
          materializeDate = body.materialize_date;
        }
      }
    } catch (_e) {
      // ignore
    }

    // ── Single-occurrence materialization ────────────────────────────────
    // Turns ONE projected recurring occurrence into a concrete `lessons` row,
    // using exactly the same field set, idempotency checks and package-budget
    // rules as the bulk generator below. Used by Today's Schedule / calendar
    // actions when the coach acts on a projection that has no row yet.
    if (materializeSlotId && materializeDate) {
      const { data: slot, error: slotErr } = await supabase
        .from("recurring_lesson_slots")
        .select("*")
        .eq("id", materializeSlotId)
        .maybeSingle();
      if (slotErr) throw slotErr;
      if (!slot) {
        return new Response(
          JSON.stringify({ ok: false, error: "Recurring slot not found" }),
          { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 404 },
        );
      }

      if (!isCadenceWeek(materializeDate, slot.interval_anchor, slot.interval_weeks)) {
        return new Response(
          JSON.stringify({ ok: false, error: "Not a cadence week" }),
          { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 400 },
        );
      }

      // Coach that owns the materialized lesson: slot's coach, else the
      // student's assigned coach, else default. Never NULL (trigger stamps
      // the default coach, silently reassigning another coach's lesson).
      let slotCoachId: string = slot.coach_id ?? "";
      if (!slotCoachId) {
        const { data: prof } = await supabase
          .from("profiles").select("assigned_coach_id").eq("id", slot.student_id).maybeSingle();
        slotCoachId = (prof?.assigned_coach_id as string | null) ?? DEFAULT_COACH_ID;
      }

      const timeStr =
        typeof slot.start_time === "string"
          ? slot.start_time.length >= 8
            ? slot.start_time.substring(0, 8)
            : `${slot.start_time}:00`
          : "00:00:00";

      // Idempotency — identical checks to the bulk path.
      const { data: sameDayForSlot, error: sameDayErr } = await supabase
        .from("lessons")
        .select("id")
        .eq("recurring_slot_id", slot.id)
        .eq("lesson_date", materializeDate)
        .limit(1);
      if (sameDayErr) throw sameDayErr;
      if (sameDayForSlot && sameDayForSlot.length > 0) {
        return new Response(
          JSON.stringify({ ok: true, lesson_id: sameDayForSlot[0].id, created: false }),
          { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 200 },
        );
      }
      const { data: existing, error: existsErr } = await supabase
        .from("lessons")
        .select("id")
        .eq("student_id", slot.student_id)
        .eq("lesson_date", materializeDate)
        .eq("lesson_time", timeStr)
        .limit(1);
      if (existsErr) throw existsErr;
      if (existing && existing.length > 0) {
        return new Response(
          JSON.stringify({ ok: true, lesson_id: existing[0].id, created: false }),
          { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 200 },
        );
      }

      // Package budget — same criterion as the bulk generator: a package that
      // is inactive, draft or without remaining capacity does not get consumed;
      // the lesson is then created without a package link.
      let pkgId: string | null = slot.package_id ?? null;
      if (pkgId) {
        const { data: pkg } = await supabase
          .from("class_packages")
          .select("package_size, classes_remaining, classes_used, is_active, is_paused, is_archived, ar_status")
          .eq("id", pkgId)
          .maybeSingle();
        // A PAUSED package never receives new lessons.
        let usable =
          !!pkg && pkg.is_active === true && pkg.is_paused !== true && pkg.is_archived !== true &&
          pkg.ar_status !== "draft";
        if (usable) {
          const linked = await fetchAll(() => supabase
            .from("lessons")
            .select("lesson_type, status, lesson_date, skipped")
            .eq("package_id", pkgId));
          // Capacity is the package SIZE (mirror of computePackageCounts);
          // the persisted classes_remaining can lag behind and must not decide.
          // Weighted: Campo/Playing Lesson = 2 credits.
          const totalCapacity = (pkg!.package_size ?? 0) > 0
            ? (pkg!.package_size ?? 0)
            : (pkg!.classes_remaining ?? 0) + (pkg!.classes_used ?? 0);
          const todayM = fmtDate(new Date(Date.now() - 5 * 60 * 60 * 1000));
          let used = 0;
          for (const l of linked) {
            if (l.skipped) continue;
            if (l.status === "completed" || l.status === "no_show") used += weightOf(l.lesson_type);
            else if (l.status === "scheduled" && String(l.lesson_date) >= todayM) used += weightOf(l.lesson_type);
          }
          usable = totalCapacity - used >= weightOf(slot.lesson_type);
        }
        if (!usable) pkgId = null;
      }

      // Interleave guard: another lesson (any student, same coach) already
      // occupies this time — don't materialize on top of it. The bulk
      // generator below applies the same rule, so a projected occurrence
      // on a collision week stays a projection of the slot that owns it.
      {
        const matStart = timeToMinutes(timeStr);
        const matEnd = matStart + effectiveDurationMinutes(slot.duration_minutes, slot.lesson_type);
        // Coach availability blocks (vacations etc.) apply to materializing too.
        const { data: dayBlocks, error: blockErr } = await supabase
          .from("coach_availability_blocks")
          .select("start_time, end_time, coach_id")
          .eq("block_date", materializeDate);
        if (blockErr) throw blockErr;
        const blockedHit = (dayBlocks ?? []).some((b: any) => {
          if ((b.coach_id ?? DEFAULT_COACH_ID) !== slotCoachId) return false;
          if (!b.start_time && !b.end_time) return true;
          return b.start_time && b.end_time &&
            intervalsOverlap(matStart, matEnd, timeToMinutes(b.start_time), timeToMinutes(b.end_time));
        });
        if (blockedHit) {
          return new Response(
            JSON.stringify({ ok: false, error: "Fecha bloqueada" }),
            { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 409 },
          );
        }
        const { data: clash, error: clashErr } = await supabase
          .from("lessons")
          .select("lesson_time, duration_minutes, lesson_type, coach_id")
          .eq("lesson_date", materializeDate)
          .not("status", "in", "(cancelled,no_show)")
          .eq("skipped", false);
        if (clashErr) throw clashErr;
        const clashHit = (clash ?? []).some((l: any) => {
          if ((l.coach_id ?? DEFAULT_COACH_ID) !== slotCoachId) return false;
          const s = timeToMinutes(String(l.lesson_time));
          const e = s + effectiveDurationMinutes(l.duration_minutes, l.lesson_type);
          return intervalsOverlap(matStart, matEnd, s, e);
        });
        if (clashHit) {
          return new Response(
            JSON.stringify({ ok: false, error: "Horario ocupado" }),
            { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 409 },
          );
        }
      }

      const { data: insertedRow, error: insErr } = await supabase
        .from("lessons")
        .insert({
          student_id: slot.student_id,
          coach_id: slotCoachId,
          lesson_date: materializeDate,
          lesson_time: timeStr,
          duration_minutes: slot.duration_minutes ?? 60,
          lesson_type: slot.lesson_type ?? "Range",
          status: "scheduled",
          package_id: pkgId,
          recurring_slot_id: slot.id,
          auto_generated: true,
          currency: "MXN",
        })
        .select("id")
        .single();
      if (insErr) throw insErr;
      await insertLessonAttendees(supabase, insertedRow.id, slotAttendeeIds(slot));

      return new Response(
        JSON.stringify({ ok: true, lesson_id: insertedRow.id, created: true }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 200 },
      );
    }


    // Fetch active slots
    let q = supabase.from("recurring_lesson_slots").select("*").eq("is_active", true);
    if (studentId) q = q.eq("student_id", studentId);
    const { data: slots, error: slotsErr } = await q;
    if (slotsErr) throw slotsErr;

    // "Today" in America/Cancun (UTC-5, no DST) — same wall-clock basis used by
    // lesson_date and by scheduled-move effective dates.
    const today = new Date(Date.now() - 5 * 60 * 60 * 1000);
    today.setUTCHours(0, 0, 0, 0);
    const todayStr = fmtDate(today);

    // ── Scheduled moves ────────────────────────────────────────────────────
    // A slot can carry a pending day/time that takes effect on a given date.
    // Once that date has arrived, the pending schedule becomes the base one.
    let promotedMoves = 0;
    for (const s of (slots ?? []) as any[]) {
      const eff = s.pending_effective_date
        ? String(s.pending_effective_date).substring(0, 10)
        : null;
      if (!eff || s.pending_weekday === null || s.pending_weekday === undefined || !s.pending_start_time) {
        continue;
      }
      if (eff > todayStr) continue;
      const newTime = String(s.pending_start_time).length >= 8
        ? String(s.pending_start_time).substring(0, 8)
        : `${String(s.pending_start_time)}:00`;
      const { error: promoteErr } = await supabase
        .from("recurring_lesson_slots")
        .update({
          weekday: s.pending_weekday,
          start_time: newTime,
          pending_weekday: null,
          pending_start_time: null,
          pending_effective_date: null,
          pending_wipe: false,
          ...(s.pending_lesson_type
            ? {
                duration_minutes: s.pending_duration_minutes ?? s.duration_minutes,
                lesson_type: s.pending_lesson_type,
                package_id: s.pending_package_id ?? null,
                no_package_intentional: s.pending_no_package_intentional === true,
              }
            : {}),
          ...(s.pending_interval_weeks != null
            ? { interval_weeks: s.pending_interval_weeks, interval_anchor: s.pending_interval_anchor ?? null }
            : {}),
          pending_interval_weeks: null,
          pending_interval_anchor: null,
          pending_duration_minutes: null,
          pending_lesson_type: null,
          pending_package_id: null,
          pending_no_package_intentional: null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", s.id);
      if (promoteErr) {
        console.error("[generate-recurring-lessons] promote error:", promoteErr);
        continue;
      }
      s.weekday = s.pending_weekday;
      s.start_time = newTime;
      s.pending_weekday = null;
      s.pending_start_time = null;
      s.pending_effective_date = null;
      s.pending_wipe = false;
      if (s.pending_lesson_type) {
        s.duration_minutes = s.pending_duration_minutes ?? s.duration_minutes;
        s.lesson_type = s.pending_lesson_type;
        s.package_id = s.pending_package_id ?? null;
        s.no_package_intentional = s.pending_no_package_intentional === true;
      }
      s.pending_lesson_type = null;
      if (s.pending_interval_weeks != null) {
        s.interval_weeks = s.pending_interval_weeks;
        s.interval_anchor = s.pending_interval_anchor ?? null;
      }
      s.pending_interval_weeks = null;
      s.pending_interval_anchor = null;
      promotedMoves++;
    }

    let inserted = 0;
    let skipped = 0;
    let capped = 0;
    let pruned = 0;
    let kept = 0;
    let blockedCount = 0;
    let keptProtected = 0;
    let noPackageGenerated = 0;
    const exhaustedPackages = new Set<string>();

    // The package linked to a recurring slot is an explicit administrative
    // decision. Generation may stop when that package has no capacity, but it
    // must never repoint or clear recurring_lesson_slots.package_id.

    // ── Step 1: Preload existing occurrences (NO destructive reset) ──
    // The old reset deleted every future auto-generated lesson and recreated
    // it with a new id, losing confirmations (cascade), Google event ids and
    // notes, and leaving the calendar empty if the run died halfway. Now:
    // existing occurrences are kept in place, only missing ones are inserted
    // (Step 2), and only unprotected auto-generated lessons that no longer
    // match the schedule are pruned at the end (Step 3).
    const slotsToProcess = (slots ?? []).filter(
      (s: any) =>
        paysPerClass(s) ||
        (s.no_package_intentional !== true && (s.package_id || includeNoPackage)),
    );
    // Resolve each slot's coach once: slot coach → student's assigned coach
    // → default. Inserts must carry it explicitly.
    const coachBySlot = new Map<string, string>();
    {
      const needAssigned = (slotsToProcess as any[]).filter((s: any) => !s.coach_id);
      const assignedByStudent = new Map<string, string>();
      if (needAssigned.length > 0) {
        const ids = Array.from(new Set(needAssigned.map((s: any) => s.student_id)));
        const { data: profs } = await supabase
          .from("profiles").select("id, assigned_coach_id").in("id", ids);
        for (const pr of profs ?? []) {
          if (pr.assigned_coach_id) assignedByStudent.set(pr.id, pr.assigned_coach_id);
        }
      }
      for (const s of slotsToProcess as any[]) {
        coachBySlot.set(s.id, s.coach_id ?? assignedByStudent.get(s.student_id) ?? DEFAULT_COACH_ID);
      }
    }
    const processSlotIds = slotsToProcess.map((s: any) => s.id).filter(Boolean);
    const existingOccurrences: any[] = processSlotIds.length > 0
      ? await fetchAll(() => supabase
          .from("lessons")
          .select("id, recurring_slot_id, student_id, coach_id, lesson_date, lesson_time, duration_minutes, lesson_type, status, skipped, auto_generated, package_id, coach_notes, student_notes, google_calendar_event_id, coach_google_event_id")
          .in("recurring_slot_id", processSlotIds)
          .gte("lesson_date", todayStr)
          .order("lesson_date", { ascending: true }))
      : [];
    // Occurrence lookup by slot + Mon–Sun week (an occurrence moved within
    // its week still counts as that week's occurrence).
    const occBySlotWeek = new Map<string, any[]>();
    for (const l of existingOccurrences) {
      const key = `${l.recurring_slot_id}|${mondayOf(String(l.lesson_date))}`;
      const arr = occBySlotWeek.get(key) ?? [];
      arr.push(l);
      occBySlotWeek.set(key, arr);
    }
    // Protected lessons are never pruned: confirmed/declined by the student,
    // carrying notes, or synced to Google Calendar.
    const confirmedLessonIds = new Set<string>();
    // `${lesson_id}|${student_id}` for students who answered "No voy" to that
    // lesson. In a joint lesson the decliner was removed from
    // lesson_attendees (confirm-attendance); the attendee sync below must
    // never put them back from the slot's attendee list.
    const declinedKeys = new Set<string>();
    {
      const ids = existingOccurrences.map((l: any) => l.id);
      for (let i = 0; i < ids.length; i += 200) {
        const { data: confs, error: confErr } = await supabase
          .from("lesson_confirmations")
          .select("lesson_id, student_id, status")
          .in("lesson_id", ids.slice(i, i + 200));
        if (confErr) throw confErr;
        for (const c of confs ?? []) {
          confirmedLessonIds.add(c.lesson_id);
          if (c.status === "declined") declinedKeys.add(`${c.lesson_id}|${c.student_id}`);
        }
      }
    }
    const attendeesFor = (lessonId: string, slot: any): string[] =>
      slotAttendeeIds(slot).filter((id) => !declinedKeys.has(`${lessonId}|${id}`));
    const isProtected = (l: any): boolean =>
      confirmedLessonIds.has(l.id) ||
      !!(l.coach_notes && String(l.coach_notes).trim()) ||
      !!(l.student_notes && String(l.student_notes).trim()) ||
      !!l.google_calendar_event_id || !!l.coach_google_event_id;
    const desiredLessonIds = new Set<string>();

    // ── Step 2: Generate new lessons, processing candidates in date order ──
    // Expand each slot week-by-week. Slots without a package generate nothing.
    // For slots with a package, we generate exactly `classes_remaining`
    // future occurrences (across all slots sharing that package, near-term first).
    type Candidate = {
      slot: any;
      dateStr: string;
      timeStr: string;
      duration: number;
      lessonType: string;
      packageId: string | null;
      noPkgIntentional: boolean;
    };
    const normTime = (t: unknown) =>
      typeof t === "string"
        ? (t.length >= 8 ? t.substring(0, 8) : `${t}:00`)
        : "00:00:00";

    const candidates: Candidate[] = [];
    for (const slot of slotsToProcess) {
      // No-package slots only run when opted-in; package slots use the hard cap.
      const weeksToGenerate = slot.package_id ? HARD_MAX_WEEKS : NO_PACKAGE_WEEKS_AHEAD;

      const pendingEff = slot.pending_effective_date
        ? String(slot.pending_effective_date).substring(0, 10)
        : null;
      const hasPending =
        !!pendingEff &&
        slot.pending_weekday !== null &&
        slot.pending_weekday !== undefined &&
        !!slot.pending_start_time;

      // Streams: the current schedule owns dates BEFORE the effective date,
      // the pending schedule owns dates FROM the effective date onwards.
      // pending_wipe = the admin chose to clear scheduled lessons: nothing is
      // generated before the effective date, only the new schedule from it on.
      const wipeBefore = hasPending && slot.pending_wipe === true;
      type StreamFields = { duration: number; lessonType: string; packageId: string | null; noPkgIntentional: boolean };
      const baseFields: StreamFields = {
        duration: slot.duration_minutes ?? 60,
        lessonType: slot.lesson_type ?? "Range",
        packageId: slot.package_id ?? null,
        noPkgIntentional: slot.no_package_intentional === true,
      };
      // New leg carries its own duration/type/package when they were scheduled.
      const pendingFields: StreamFields = slot.pending_lesson_type
        ? {
            duration: slot.pending_duration_minutes ?? baseFields.duration,
            lessonType: slot.pending_lesson_type,
            packageId: slot.pending_package_id ?? null,
            noPkgIntentional: slot.pending_no_package_intentional === true,
          }
        : baseFields;
      const streams: Array<{ weekday: number; timeStr: string; from: string | null; until: string | null; n: number; anchor: string | null } & StreamFields> = [];
      if (!wipeBefore) {
        streams.push({
          weekday: slot.weekday,
          timeStr: normTime(slot.start_time),
          from: null,
          until: hasPending ? pendingEff : null,
          n: slot.interval_weeks ?? 1,
          anchor: slot.interval_anchor ?? null,
          ...baseFields,
        });
      }
      if (hasPending) {
        streams.push({
          weekday: Number(slot.pending_weekday),
          timeStr: normTime(slot.pending_start_time),
          from: pendingEff,
          until: null,
          n: slot.pending_interval_weeks ?? slot.interval_weeks ?? 1,
          anchor: slot.pending_interval_anchor ?? slot.interval_anchor ?? null,
          ...pendingFields,
        });
      }

      // Optional first date for the whole slot ("Starting from"): nothing is
      // generated before it, on either stream.
      const startsOn = slot.starts_on
        ? String(slot.starts_on).substring(0, 10)
        : null;
      // "Pause until": nothing is generated before paused_until (exclusive end).
      const pausedUntil = slot.paused_until
        ? String(slot.paused_until).substring(0, 10)
        : null;
      // "Ends on": temporary spots generate nothing on or after ends_on.
      const endsOn = slot.ends_on
        ? String(slot.ends_on).substring(0, 10)
        : null;

      for (const stream of streams) {
        let cursor = firstOccurrenceOnOrAfter(today, stream.weekday);
        const streamWeeks = stream.noPkgIntentional && !stream.packageId
          ? PER_CLASS_WEEKS_AHEAD
          : weeksToGenerate;
        for (let w = 0; w < streamWeeks; w++) {
          const dateStr = fmtDate(cursor);
          const beforeStart = (startsOn !== null && dateStr < startsOn) ||
            (pausedUntil !== null && dateStr < pausedUntil);
          const beforeWindow = beforeStart ||
            (stream.from !== null && dateStr < stream.from);
          const afterWindow = (stream.until !== null && dateStr >= stream.until) ||
            (endsOn !== null && dateStr >= endsOn);
          if (!beforeWindow && !afterWindow && isCadenceWeek(dateStr, stream.anchor, stream.n)) {
            candidates.push({
              slot,
              dateStr,
              timeStr: stream.timeStr,
              duration: stream.duration,
              lessonType: stream.lessonType,
              packageId: stream.packageId,
              noPkgIntentional: stream.noPkgIntentional,
            });
          }
          cursor = new Date(cursor);
          cursor.setUTCDate(cursor.getUTCDate() + 7);
        }
      }
    }
    candidates.sort((a, b) =>
      (a.dateStr + a.timeStr).localeCompare(b.dateStr + b.timeStr) ||
      // Same date+time: the older slot keeps the week, so interleaved
      // cadences resolve deterministically (no coin flip on regeneration).
      String(a.slot.created_at ?? '').localeCompare(String(b.slot.created_at ?? '')) ||
      String(a.slot.id).localeCompare(String(b.slot.id)),
    );

    // ── Interleave guard: one coach can't teach two students at the same
    // time. Two recurring slots at the same weekday/time with different
    // cadences (e.g. every 2 vs every 3 weeks) only collide every lcm
    // weeks — on those weeks the older slot keeps the class and the newer
    // one simply has no lesson (no package deduction). Preload every
    // non-cancelled lesson for the coaches in this run (manual lessons and
    // lessons from slots this run didn't regenerate included) so the check
    // below sees them; lessons inserted by this run are added as we go.
    const occupiedByCoach = new Map<string, { dateStr: string; startMin: number; endMin: number }[]>();
    const maxCandidateDate = candidates.length > 0 ? candidates[candidates.length - 1].dateStr : todayStr;
    {
      const coachIds = Array.from(new Set(Array.from(coachBySlot.values())));
      if (coachIds.length > 0 && maxCandidateDate >= todayStr) {
        const occLessons = await fetchAll(() => supabase
          .from("lessons")
          .select("lesson_date, lesson_time, duration_minutes, lesson_type, coach_id")
          .in("coach_id", coachIds)
          .gte("lesson_date", todayStr)
          .lte("lesson_date", maxCandidateDate)
          .not("status", "in", "(cancelled,no_show)")
          .eq("skipped", false));
        for (const l of occLessons as any[]) {
          const d = String(l.lesson_date).substring(0, 10);
          const sMin = timeToMinutes(String(l.lesson_time));
          const arr = occupiedByCoach.get(String(l.coach_id)) ?? [];
          arr.push({ dateStr: d, startMin: sMin, endMin: sMin + effectiveDurationMinutes(l.duration_minutes, l.lesson_type) });
          occupiedByCoach.set(String(l.coach_id), arr);
        }
      }
    }
    const isOccupied = (coachId: string | null | undefined, dateStr: string, startMin: number, endMin: number): boolean => {
      if (!coachId) return false;
      const arr = occupiedByCoach.get(coachId) ?? [];
      return arr.some((o) => o.dateStr === dateStr && intervalsOverlap(startMin, endMin, o.startMin, o.endMin));
    };
    const markOccupied = (coachId: string | null | undefined, dateStr: string, startMin: number, endMin: number): void => {
      if (!coachId) return;
      const arr = occupiedByCoach.get(coachId) ?? [];
      arr.push({ dateStr, startMin, endMin });
      occupiedByCoach.set(coachId, arr);
    };

    // ── Coach availability blocks (vacations / blocked dates) ──
    // Previously never consulted: lessons were generated on 25 Dec, 1/8/9/10
    // Jan etc. Full-day block = both times NULL; partial = overlap window.
    // coach_id NULL = default coach (legacy rows).
    const blocksByCoachDate = new Map<string, Array<[number, number] | null>>();
    if (maxCandidateDate >= todayStr) {
      const blockRows = await fetchAll(() => supabase
        .from("coach_availability_blocks")
        .select("block_date, start_time, end_time, coach_id")
        .gte("block_date", todayStr)
        .lte("block_date", maxCandidateDate));
      for (const b of blockRows as any[]) {
        const key = `${b.coach_id ?? DEFAULT_COACH_ID}|${String(b.block_date).substring(0, 10)}`;
        const arr = blocksByCoachDate.get(key) ?? [];
        arr.push(!b.start_time && !b.end_time
          ? null
          : [timeToMinutes(String(b.start_time)), timeToMinutes(String(b.end_time))]);
        blocksByCoachDate.set(key, arr);
      }
    }
    const isBlocked = (coachId: string, dateStr: string, startMin: number, endMin: number): boolean => {
      const arr = blocksByCoachDate.get(`${coachId}|${dateStr}`) ?? [];
      return arr.some((r) => r === null || intervalsOverlap(startMin, endMin, r[0], r[1]));
    };

    // Student's own lessons in range (dedupe: same student+date+time).
    const studentDateTime = new Set<string>();
    {
      const studentIds = Array.from(new Set((slotsToProcess as any[]).map((s: any) => s.student_id).filter(Boolean)));
      if (studentIds.length > 0 && maxCandidateDate >= todayStr) {
        const rows = await fetchAll(() => supabase
          .from("lessons")
          .select("student_id, lesson_date, lesson_time")
          .in("student_id", studentIds)
          .gte("lesson_date", todayStr)
          .lte("lesson_date", maxCandidateDate));
        for (const l of rows as any[]) {
          studentDateTime.add(`${l.student_id}|${String(l.lesson_date).substring(0, 10)}|${String(l.lesson_time).substring(0, 5)}`);
        }
      }
    }

    // Per-package remaining cap, lazily loaded.
    const packageCap = new Map<string, number>(); // remaining slots we can still create
    const packageDead = new Set<string>(); // inactive / zero-remaining packages

    async function loadCap(pkgId: string): Promise<number | null> {
      if (packageDead.has(pkgId)) return 0;
      if (packageCap.has(pkgId)) return packageCap.get(pkgId)!;
      const { data: pkg, error: pkgErr } = await supabase
        .from("class_packages")
        .select("package_size, classes_remaining, classes_used, is_active, is_paused, is_archived, ar_status")
        .eq("id", pkgId)
        .maybeSingle();
      if (pkgErr) throw pkgErr;
      if (!pkg || !pkg.is_active || pkg.is_paused === true || pkg.is_archived === true || pkg.ar_status === 'draft') {
        packageDead.add(pkgId);
        return 0;
      }
      // Weighted usage (Campo/Playing = 2), same criterion as
      // computePackageCounts: completed/no_show + future scheduled.
      // Existing kept occurrences already count here, so the cap below is
      // exactly the budget for NEW inserts in this run.
      const linked = await fetchAll(() => supabase
        .from("lessons")
        .select("lesson_type, status, lesson_date, skipped")
        .eq("package_id", pkgId));
      let used = 0;
      for (const l of linked as any[]) {
        if (l.skipped) continue;
        if (l.status === "completed" || l.status === "no_show") used += weightOf(l.lesson_type);
        else if (l.status === "scheduled" && String(l.lesson_date) >= todayStr) used += weightOf(l.lesson_type);
      }
      // Capacity = package SIZE; the stale classes_remaining column is not
      // the gate (it made older packages with free classes look exhausted).
      const totalCapacity = (pkg.package_size ?? 0) > 0
        ? (pkg.package_size ?? 0)
        : (pkg.classes_remaining ?? 0) + (pkg.classes_used ?? 0);
      const cap = Math.max(totalCapacity - used, 0);
      packageCap.set(pkgId, cap);
      return cap;
    }

    // Per-student FIFO queue of active packages (oldest created_at first).
    // Used to roll a candidate over to the next package when its current
    // package is exhausted, so multiple active packages get consumed in order.
    const studentPackageQueue = new Map<string, string[]>();
    async function getStudentQueue(studentId: string): Promise<string[]> {
      if (studentPackageQueue.has(studentId)) {
        return studentPackageQueue.get(studentId)!;
      }
      const { data: memberships } = await supabase
        .from("package_members").select("package_id").eq("student_id", studentId);
      const memberIds = (memberships ?? []).map((m: any) => m.package_id);
      let pq = supabase
        .from("class_packages")
        .select("id")
        .eq("is_active", true)
        .eq("is_paused", false)
        .eq("is_archived", false)
        .neq("ar_status", "draft")
        .order("created_at", { ascending: true });
      pq = memberIds.length
        ? pq.or(`user_id.eq.${studentId},id.in.(${memberIds.join(",")})`)
        : pq.eq("user_id", studentId);
      const { data: pkgs, error: qErr } = await pq;
      if (qErr) {
        console.error("[generate-recurring-lessons] queue error:", qErr);
        studentPackageQueue.set(studentId, []);
        return [];
      }
      const ids = (pkgs ?? []).map((p: any) => p.id);
      studentPackageQueue.set(studentId, ids);
      return ids;
    }

    async function nextAvailablePackage(
      studentId: string,
      currentPkgId: string | null,
      neededWeight = 1,
    ): Promise<string | null> {
      const queue = await getStudentQueue(studentId);
      // Ensure current pkg is in the queue (it may be the slot's linked pkg
      // even if it wasn't returned by the active query above due to races).
      const ordered = currentPkgId && !queue.includes(currentPkgId)
        ? [currentPkgId, ...queue]
        : queue;
      // Strict FIFO: the OLDEST active, non-paused package with free capacity
      // always wins — never the package the slot happens to point at today.
      // This is what caused new lessons to pile onto the newest package while
      // an older one still had classes ("Agendadas de más").
      for (const id of ordered) {
        const cap = await loadCap(id);
        if (cap !== null && cap >= neededWeight) return id;
        if (cap !== null && cap < neededWeight) exhaustedPackages.add(id);
      }
      return null;
    }

    for (const c of candidates) {
      const { slot, dateStr, timeStr } = c;
      const coachId = coachBySlot.get(slot.id) ?? DEFAULT_COACH_ID;
      const candStart = timeToMinutes(timeStr);
      const candEnd = candStart + effectiveDurationMinutes(c.duration, c.lessonType);

      // 1) Existing occurrence for this slot that week → keep it in place
      //    (id, confirmations, notes, Google event all survive). A
      //    cancelled/skipped occurrence is an explicit exception: never
      //    resurrect it. An unprotected occurrence that now falls on a
      //    blocked date is left for the prune step; a protected one stays.
      const weekOcc = occBySlotWeek.get(`${slot.id}|${mondayOf(dateStr)}`) ?? [];
      if (weekOcc.length > 0) {
        const primary = weekOcc.find((l: any) => l.status === "scheduled" && !l.skipped) ?? weekOcc[0];
        if (primary.status === "scheduled" && !primary.skipped) {
          if (isBlocked(coachId, dateStr, candStart, candEnd) && !isProtected(primary)) {
            blockedCount++;
            continue; // not desired → pruned in Step 3
          }
          desiredLessonIds.add(primary.id);
          const wantedAttendees = attendeesFor(primary.id, slot);
          if (wantedAttendees.length > 0) {
            await syncLessonAttendees(supabase, primary.id, wantedAttendees);
          }
          kept++;
        } else {
          desiredLessonIds.add(primary.id);
          skipped++;
        }
        continue;
      }

      // 2) Student already has a lesson that date+time (manual or other slot).
      if (studentDateTime.has(`${slot.student_id}|${dateStr}|${timeStr.substring(0, 5)}`)) {
        skipped++;
        continue;
      }

      // 3) Coach availability block (vacation / blocked date): no lesson,
      //    no package consumption.
      if (isBlocked(coachId, dateStr, candStart, candEnd)) {
        blockedCount++;
        continue;
      }

      let pkgId: string | null = c.packageId;

      // For package-linked slots, enforce remaining capacity — rolling
      // over to the next FIFO active package for this student when the
      // current one is exhausted. This lets multiple active packages be
      // consumed in created_at order.
      if (pkgId && slot.student_id) {
        const cap = await loadCap(pkgId);
        if (cap === null || cap < weightOf(c.lessonType)) {
          if (cap !== null && cap < weightOf(c.lessonType)) exhaustedPackages.add(pkgId);
          const next = await nextAvailablePackage(slot.student_id, pkgId, weightOf(c.lessonType));
          if (!next) {
            capped++;
            continue;
          }
          pkgId = next;
        }
      }

      // Slots with no package (and NOT the intentional "will pay later"
      // override) also consume package capacity: only create the lesson while
      // a counting package still has free classes.
      if (!pkgId && slot.student_id && c.noPkgIntentional !== true) {
        const next = await nextAvailablePackage(slot.student_id, null, weightOf(c.lessonType));
        if (!next) {
          capped++;
          continue;
        }
        pkgId = next;
      }

      // Interleave guard: another lesson (any student, same coach) already
      // occupies this time — the older slot keeps the week, this candidate
      // is skipped without consuming package capacity.
      if (isOccupied(coachId, dateStr, candStart, candEnd)) {
        skipped++;
        continue;
      }

      // Last-moment dedupe re-check: a concurrent run may have inserted this
      // occurrence after our preload. (A hard guarantee needs a DB unique
      // index on (recurring_slot_id, lesson_date) / advisory lock — pending
      // migration; this narrows the race to the insert itself.)
      const { data: raceCheck, error: raceErr } = await supabase
        .from("lessons")
        .select("id")
        .eq("recurring_slot_id", slot.id)
        .eq("lesson_date", dateStr)
        .limit(1);
      if (raceErr) throw raceErr;
      if (raceCheck && raceCheck.length > 0) {
        desiredLessonIds.add(raceCheck[0].id);
        kept++;
        continue;
      }

      const { data: insertedRow, error: insErr } = await supabase.from("lessons").insert({
        student_id: slot.student_id,
        coach_id: coachId,
        lesson_date: dateStr,
        lesson_time: timeStr,
        duration_minutes: c.duration,
        lesson_type: c.lessonType,
        status: "scheduled",
        package_id: pkgId,
        recurring_slot_id: slot.id,
        auto_generated: true,
        currency: "MXN",
      }).select("id").single();
      if (insErr) {
        // Unique-violation from a concurrent run = already generated.
        if ((insErr as any).code === "23505") { kept++; continue; }
        console.error("[generate-recurring-lessons] insert error:", insErr);
        continue;
      }
      desiredLessonIds.add(insertedRow.id);
      studentDateTime.add(`${slot.student_id}|${dateStr}|${timeStr.substring(0, 5)}`);
      await insertLessonAttendees(supabase, insertedRow.id, slotAttendeeIds(slot));
      markOccupied(coachId, dateStr, candStart, candEnd);
      inserted++;
      if (pkgId) {
        const cur = packageCap.get(pkgId) ?? 0;
        packageCap.set(pkgId, cur - weightOf(c.lessonType));
      } else {
        noPackageGenerated++;
      }
    }

    // ── Step 3: Prune only what no longer matches ──
    // Auto-generated, scheduled, non-skipped future lessons of processed
    // slots that are not a desired occurrence (schedule moved/paused/ended,
    // blocked date, duplicate) are deleted — UNLESS protected (confirmed,
    // notes, Google-synced), which are kept and reported. Manual lessons and
    // cancelled/skipped exceptions are never touched.
    {
      const toPrune: string[] = [];
      for (const l of existingOccurrences as any[]) {
        if (desiredLessonIds.has(l.id)) continue;
        if (l.status !== "scheduled" || l.skipped || l.auto_generated !== true) continue;
        if (isProtected(l)) { keptProtected++; continue; }
        toPrune.push(l.id);
      }
      for (let i = 0; i < toPrune.length; i += 200) {
        const chunk = toPrune.slice(i, i + 200);
        const { error: delErr } = await supabase.from("lessons").delete().in("id", chunk);
        if (delErr) {
          console.error("[generate-recurring-lessons] prune error:", delErr);
        } else {
          pruned += chunk.length;
        }
      }
    }

    return new Response(
      JSON.stringify({
        ok: true,
        slots_processed: slots?.length ?? 0,
        inserted,
        kept,
        skipped,
        capped,
        blocked: blockedCount,
        pruned,
        kept_protected: keptProtected,
        no_package_generated: noPackageGenerated,
        slots_repointed: 0,
        promoted_moves: promotedMoves,
        exhausted_packages: Array.from(exhaustedPackages),
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 200 },
    );
  } catch (e: any) {
    console.error("[generate-recurring-lessons] error:", e);
    return new Response(
      JSON.stringify({ ok: false, error: e?.message ?? String(e) }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 500 },
    );
  }
});

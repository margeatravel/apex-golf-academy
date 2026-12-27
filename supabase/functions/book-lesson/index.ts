import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;

function timeToMinutes(t: string): number {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + (m || 0);
}

/** Effective occupied minutes: Campo/Playing/Field = 120, else duration or 60. */
function effDur(r: any): number {
  if (["Campo", "Playing Lesson", "Field Lesson"].includes(String(r?.lesson_type ?? ""))) return 120;
  const d = Number(r?.duration_minutes);
  return Number.isFinite(d) && d > 0 ? d : 60;
}
function mondayOf(dateStr: string): string {
  const [y, m, d] = dateStr.substring(0, 10).split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() - ((dt.getUTCDay() + 6) % 7));
  return dt.toISOString().slice(0, 10);
}
function isCadenceWeek(dateStr: string, anchor: string | null | undefined, n: number | null | undefined): boolean {
  if (!n || n <= 1 || !anchor) return true;
  const a = Date.parse(`${mondayOf(String(anchor))}T00:00:00Z`);
  const b = Date.parse(`${mondayOf(dateStr)}T00:00:00Z`);
  const weeks = Math.round((b - a) / (7 * 86400000));
  return weeks >= 0 && weeks % n === 0;
}

function cancunWeekday(dateStr: string): number {
  const d = new Date(`${dateStr}T12:00:00-05:00`);
  const wd = new Intl.DateTimeFormat("en-US", { timeZone: "America/Cancun", weekday: "short" }).format(d);
  const map: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return map[wd] ?? 0;
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    if (req.method !== "POST") {
      return new Response(JSON.stringify({ error: "Method not allowed" }), {
        status: 405,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Authenticate user via JWT
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return new Response(JSON.stringify({ error: "Missing authorization" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const userClient = createClient(SUPABASE_URL, ANON_KEY, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: userData, error: userErr } = await userClient.auth.getUser();
    if (userErr || !userData.user) {
      return new Response(JSON.stringify({ error: "Invalid session" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const studentId = userData.user.id;

    const body = await req.json().catch(() => ({}));
    const { lessonDate, lessonTime, lessonType, notes, paymentMethod, packageId, attendeeIds: requestedAttendeeIds } = body || {};

    if (!lessonDate || !lessonTime || !lessonType) {
      return new Response(JSON.stringify({ error: "lessonDate, lessonTime, lessonType are required" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(lessonDate) || !/^\d{2}:\d{2}(:\d{2})?$/.test(lessonTime)) {
      return new Response(JSON.stringify({ error: "Invalid date/time format" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const admin = createClient(SUPABASE_URL, SERVICE_KEY);

    // Load profile + settings
    const [profileRes, settingsRes] = await Promise.all([
      admin.from("profiles").select("id, email, full_name, plan_tier, manual_plan_override, override_expires_at").eq("id", studentId).maybeSingle(),
      admin.from("booking_settings").select("*").eq("id", "default").maybeSingle(),
    ]);
    const profile = profileRes.data;
    const settings = settingsRes.data;
    if (!profile) {
      return new Response(JSON.stringify({ error: "Profile not found" }), {
        status: 404,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const duration = settings?.default_lesson_duration_minutes ?? 60;
    const buffer = settings?.buffer_minutes ?? 0;
    const minNoticeHours = settings?.min_notice_hours ?? 12;
    const maxAdvanceDays = settings?.max_advance_days ?? 60;
    const allowUnpaid = settings?.allow_unpaid_booking ?? false;

    // Only Apex members get free lesson coverage by their membership.
    // Scratch / Pro / Free must consume a package or pay
    // (card, cash, or transfer).
    const isApexMember = (() => {
      const overrideValid = !profile.override_expires_at || new Date(profile.override_expires_at) > new Date();
      if (overrideValid && profile.manual_plan_override === "apex") return true;
      if (profile.plan_tier === "apex") return true;
      return false;
    })();

    // Always look up an active package (FIFO — oldest first) so paid credits
    // are consumed before falling back to membership coverage. This applies
    // regardless of subscriber status: a student who paid for a 10-pack
    // expects those credits to be used.
    // Packages the student OWNS *or* is a shared member of both count: a
    // shared package's balance can be spent by any of its members.
    // When the student explicitly picks card / cash, no package is consumed.
    const explicitlyPaying = paymentMethod === "card" || paymentMethod === "cash_transfer";
    let activePackageId: string | null = null;
    if (!explicitlyPaying) {
      const { data: memberships } = await admin
        .from("package_members")
        .select("package_id")
        .eq("student_id", studentId);
      const memberIds = (memberships ?? []).map((m: any) => m.package_id);
      let q = admin
        .from("class_packages")
        .select("id")
        .eq("is_active", true)
        .gt("classes_remaining", 0);
      q = memberIds.length
        ? q.or(`user_id.eq.${studentId},id.in.(${memberIds.join(",")})`)
        : q.eq("user_id", studentId);
      // A specific package chosen by the student wins, but it must still be
      // one they own or share, active and with remaining credits.
      if (packageId) q = q.eq("id", packageId);
      const { data: pkg } = await q
        .order("created_at", { ascending: true })
        .limit(1)
        .maybeSingle();
      activePackageId = pkg?.id ?? null;
      if (packageId && !activePackageId) {
        return new Response(
          JSON.stringify({ error: "invalid_package", message: "That package is not available." }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }
    }

    // Joint lessons: who attends. The booker always attends; extra attendees
    // must belong to the package paying for the lesson (owner or member).
    // Without a package (card/cash/membership) only the booker attends.
    // One lesson row = 1 credit no matter how many attend together.
    let attendeeIds: string[] = [studentId];
    if (Array.isArray(requestedAttendeeIds) && requestedAttendeeIds.length > 0 && activePackageId) {
      const wanted = Array.from(
        new Set(requestedAttendeeIds.filter((x: any) => typeof x === "string")),
      ) as string[];
      const [{ data: pkgOwner }, { data: pkgMembers }] = await Promise.all([
        admin.from("class_packages").select("user_id").eq("id", activePackageId).maybeSingle(),
        admin.from("package_members").select("student_id").eq("package_id", activePackageId),
      ]);
      const allowed = new Set<string>([studentId, (pkgOwner as any)?.user_id].filter(Boolean));
      (pkgMembers ?? []).forEach((m: any) => allowed.add(m.student_id));
      const invalid = wanted.filter((id) => !allowed.has(id));
      if (invalid.length > 0) {
        return new Response(
          JSON.stringify({ error: "invalid_attendee", message: "An attendee does not belong to this package." }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }
      attendeeIds = Array.from(new Set([studentId, ...wanted]));
    }

    // Determine payment pathway
    const isCard = paymentMethod === "card";
    const isCashTransfer = paymentMethod === "cash_transfer";
    // If not Apex, no credits, and no explicit payment method — student must choose one
    if (!isApexMember && !activePackageId && !allowUnpaid && !isCashTransfer && !isCard) {
      return new Response(
        JSON.stringify({ error: "no_credits", message: "Please select a payment method." }),
        { status: 402, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }
    const isUnpaidBooking = isCashTransfer || isCard;

    // Decide what actually pays for this lesson:
    //  - card / cash_transfer  -> pending external payment
    //  - active package        -> deduct one credit (preferred over membership)
    //  - active subscription   -> covered by membership
    const paidWith: "package" | "membership" | "card" | "cash_transfer" =
      isCard ? "card"
      : isCashTransfer ? "cash_transfer"
      : activePackageId ? "package"
      : "membership"; // only reachable for Apex members per gate above

    // Time-window checks
    const slotUtc = new Date(`${lessonDate}T${lessonTime.length === 5 ? lessonTime + ":00" : lessonTime}-05:00`);
    const nowUtc = new Date();
    const earliest = new Date(nowUtc.getTime() + minNoticeHours * 3600 * 1000);
    const latest = new Date(nowUtc.getTime() + maxAdvanceDays * 86400 * 1000);
    if (slotUtc < earliest) {
      return new Response(JSON.stringify({ error: "too_soon", message: `Bookings require at least ${minNoticeHours}h notice.` }), {
        status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    if (slotUtc > latest) {
      return new Response(JSON.stringify({ error: "too_far", message: `Cannot book more than ${maxAdvanceDays} days ahead.` }), {
        status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Validate slot against fixed_schedule_slots — using the SAME logic as
    // get-available-slots. A (date, time) is bookable iff ANY recurring slot
    // on that weekday at that time is either (a) an unclaimed open spot, or
    // (b) a claimed spot whose owner has a skipped lesson this exact week.
    const wd = cancunWeekday(lessonDate);
    const requestedTime = lessonTime.length > 5 ? lessonTime.slice(0, 5) : lessonTime;
    const slotStartMin = timeToMinutes(lessonTime);
    const { data: fixedSlots = [] } = await admin
      .from("fixed_schedule_slots")
      .select("day_of_week, start_time, duration_minutes, lesson_type, student_id, is_available, coach_id, specific_date")
      .eq("day_of_week", wd);

    // Coach scoping: student's assigned coach (profiles.assigned_coach_id),
    // else the default coach used by set_coach_id_default.
    const DEFAULT_COACH_ID = "13480fb4-e4d2-423c-b035-c65846b061fc";
    const { data: coachProf } = await admin
      .from("profiles").select("assigned_coach_id").eq("id", studentId).maybeSingle();
    const targetCoachId = (coachProf?.assigned_coach_id as string | null) ?? DEFAULT_COACH_ID;

    const matchingSlots = (fixedSlots || []).filter((r: any) => {
      const t = ((r.start_time as string) || "").slice(0, 5);
      if (t !== requestedTime) return false;
      if ((r.coach_id ?? DEFAULT_COACH_ID) !== targetCoachId) return false;
      if (r.specific_date != null && String(r.specific_date).slice(0, 10) !== lessonDate) return false;
      return true;
    });

    // Weekly open spots the coach removed on this single date don't count.
    const { data: closedRows, error: closedErr } = await admin
      .from("closed_open_times")
      .select("start_time")
      .eq("coach_id", targetCoachId)
      .eq("closed_date", lessonDate);
    if (closedErr) throw closedErr;
    const closedThisDate = (closedRows || []).some(
      (c: any) => String(c.start_time).slice(0, 5) === requestedTime,
    );

    // Prefer an unclaimed open spot if one exists for this weekday/time.
    const openSpot = matchingSlots.find(
      (r: any) => r.student_id == null && r.is_available === true &&
        !(closedThisDate && r.specific_date == null),
    );

    let allowed = !!openSpot;
    let allowedViaSkip = false;
    const freedSkipStarts = new Set<number>();
    if (!allowed) {
      // Allow if any lesson on this exact date+time is marked as skipped
      // (and not kept closed) — this is the coach's manual "open this week"
      // adjustment and may exist independently of fixed_schedule_slots.
      // NOTE: do NOT exclude cancelled rows here — the admin "cancel this
      // week" flow marks the lesson cancelled AND skipped (open), which is
      // exactly a freed week; excluding it made cancelled weeks unbookable
      // (409 "unavailable") even though the calendar shows them as open.
      const { data: weekLessons = [] } = await admin
        .from("lessons")
        .select("id, lesson_time, duration_minutes, lesson_type, skipped, skip_keep_closed, status, coach_id")
        .eq("lesson_date", lessonDate)
        .eq("skipped", true);
      for (const l of weekLessons || []) {
        if (l.skip_keep_closed) continue;
        if ((l.coach_id ?? DEFAULT_COACH_ID) !== targetCoachId) continue;
        const ls = timeToMinutes(String(l.lesson_time || "0:00"));
        // The freed window must cover the requested start (a skipped 9–11
        // Campo frees a 10:00 booking, not only a 9:00 one).
        if (slotStartMin >= ls && slotStartMin < ls + effDur(l)) {
          allowed = true;
          allowedViaSkip = true;
          freedSkipStarts.add(ls);
        }
      }
    }

    if (!allowed) {
      return new Response(JSON.stringify({ error: "unavailable", message: "That time is not an open spot for your coach on this date." }), {
        status: 409, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const refSlot = openSpot ?? matchingSlots[0];
    const bookingDuration = Math.max(
      effDur({ duration_minutes: (refSlot as any)?.duration_minutes ?? duration, lesson_type: lessonType }),
      duration,
    );
    const slotEndMin = slotStartMin + bookingDuration;

    // Check date blocks
    const { data: blocks = [] } = await admin
      .from("coach_availability_blocks")
      .select("start_time, end_time, coach_id")
      .eq("block_date", lessonDate);
    for (const b of blocks || []) {
      if (((b as any).coach_id ?? DEFAULT_COACH_ID) !== targetCoachId) continue;
      if (!b.start_time && !b.end_time) {
        return new Response(JSON.stringify({ error: "blocked", message: "That date is blocked." }), {
          status: 409, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      if (b.start_time && b.end_time) {
        const bs = timeToMinutes(b.start_time as string);
        const be = timeToMinutes(b.end_time as string);
        if (slotStartMin < be && slotEndMin > bs) {
          return new Response(JSON.stringify({ error: "blocked", message: "That time is blocked." }), {
            status: 409, headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }
      }
    }

    // Conflict by DURATION OVERLAP, not exact start time (a 9–11 Campo
    // lesson blocks a 10:00 booking). Sources, all scoped to this coach:
    // concrete lessons, projected recurring slots (cadence/pause/start/end/
    // pending-move aware, unless that week was freed by a skip), and other
    // claimed fixed spots overlapping the window.
    const overlaps = (sMin: number, eMin: number) => slotStartMin < eMin && sMin < slotEndMin;
    const { data: sameDayLessons = [] } = await admin
      .from("lessons")
      .select("id, lesson_time, duration_minutes, lesson_type, status, skipped, coach_id, recurring_slot_id")
      .eq("lesson_date", lessonDate)
      .not("status", "in", "(cancelled,no_show)")
      .eq("skipped", false);
    const lessonConflict = (sameDayLessons || []).some((l: any) => {
      if ((l.coach_id ?? DEFAULT_COACH_ID) !== targetCoachId) return false;
      const ls = timeToMinutes(String(l.lesson_time || "0:00"));
      return overlaps(ls, ls + effDur(l));
    });

    let recurringConflict = false;
    if (!lessonConflict) {
      const [{ data: recurringSlots = [] }, { data: freedRows = [] }, { data: releasedRows }] = await Promise.all([
        admin.from("recurring_lesson_slots")
          .select("id, weekday, start_time, duration_minutes, lesson_type, coach_id, starts_on, ends_on, paused_until, interval_weeks, interval_anchor, pending_effective_date, pending_weekday, pending_start_time, pending_duration_minutes, pending_lesson_type, pending_interval_weeks, pending_interval_anchor")
          .eq("is_active", true),
        admin.from("lessons")
          .select("recurring_slot_id")
          .eq("lesson_date", lessonDate)
          .eq("skipped", true)
          .eq("skip_keep_closed", false)
          .not("recurring_slot_id", "is", null),
        // Not renewing / paused after the package: they no longer hold the time.
        admin.rpc("recurring_after_package_state", { _coach_id: targetCoachId }),
      ]);
      const releasedIds = new Set((releasedRows || [])
        .filter((r: any) => r.free_from && lessonDate >= String(r.free_from) &&
          (!r.free_until || lessonDate < String(r.free_until)))
        .map((r: any) => r.slot_id));
      const freedSlotIds = new Set((freedRows || []).map((r: any) => r.recurring_slot_id));
      const slotsWithLesson = new Set(
        (sameDayLessons || []).map((l: any) => l.recurring_slot_id).filter(Boolean),
      );
      recurringConflict = (recurringSlots || []).some((r: any) => {
        if ((r.coach_id ?? DEFAULT_COACH_ID) !== targetCoachId) return false;
        if (freedSlotIds.has(r.id) || slotsWithLesson.has(r.id) || releasedIds.has(r.id)) return false;
        // Configuration in effect on lessonDate (pending move once effective).
        const eff = r.pending_effective_date &&
          String(r.pending_effective_date).slice(0, 10) <= lessonDate;
        const cfg = eff ? {
          weekday: r.pending_weekday ?? r.weekday,
          start_time: r.pending_start_time ?? r.start_time,
          duration_minutes: r.pending_duration_minutes ?? r.duration_minutes,
          lesson_type: r.pending_lesson_type ?? r.lesson_type,
          interval_weeks: r.pending_interval_weeks ?? r.interval_weeks,
          interval_anchor: r.pending_interval_anchor ?? r.interval_anchor,
        } : r;
        if (cfg.weekday !== wd) return false;
        if (r.starts_on && String(r.starts_on).slice(0, 10) > lessonDate) return false;
        if (r.ends_on && lessonDate >= String(r.ends_on).slice(0, 10)) return false;
        if (r.paused_until && lessonDate < String(r.paused_until).slice(0, 10)) return false;
        if (!isCadenceWeek(lessonDate, cfg.interval_anchor, cfg.interval_weeks)) return false;
        const rs = timeToMinutes(String(cfg.start_time));
        return overlaps(rs, rs + effDur(cfg));
      });
    }

    // Other claimed fixed spots overlapping the window. The one freed by a
    // skip this week (booking inside its freed window) is exempt; any other
    // claimed spot overlapping by duration is a conflict.
    const fixedConflict = !lessonConflict && !recurringConflict &&
      (fixedSlots || []).some((r: any) => {
        if (r.student_id == null || r.student_id === studentId) return false;
        if ((r.coach_id ?? DEFAULT_COACH_ID) !== targetCoachId) return false;
        if (r.specific_date != null && String(r.specific_date).slice(0, 10) !== lessonDate) return false;
        if (r.day_of_week !== wd) return false;
        const fs = timeToMinutes(String(r.start_time));
        if (!overlaps(fs, fs + effDur(r))) return false;
        if (allowedViaSkip && freedSkipStarts.has(fs)) return false;
        return true;
      });

    if (lessonConflict || recurringConflict || fixedConflict) {
      return new Response(JSON.stringify({ error: "taken", message: "That time was just booked. Please pick another." }), {
        status: 409, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Insert lesson
    const { data: inserted, error: insertErr } = await admin
      .from("lessons")
      .insert({
        student_id: studentId,
        coach_id: (openSpot as any)?.coach_id ?? targetCoachId,
        lesson_date: lessonDate,
        lesson_time: lessonTime,
        duration_minutes: bookingDuration,
        lesson_type: lessonType,
        status: "scheduled",
        package_id: isUnpaidBooking ? null : activePackageId,
        invitee_name: profile.full_name,
        invitee_email: profile.email,
        student_notes: notes ?? null,
        currency: "MXN",
        coach_notes: isCard
          ? "Payment: Pending – card (Stripe)"
          : isCashTransfer
            ? "Payment: Pending – cash/transfer"
            : null,
      })
      .select("id")
      .single();

    if (insertErr) {
      console.error("insert lesson failed", insertErr);
      return new Response(JSON.stringify({ error: "insert_failed", message: insertErr.message }), {
        status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // One lesson row = 1 credit: record every attendee of this lesson.
    const { error: attErr } = await admin.from("lesson_attendees").insert(
      attendeeIds.map((id) => ({ lesson_id: inserted.id, student_id: id })),
    );
    if (attErr) console.error("insert lesson_attendees failed", attErr);

    // NOTE: Reserved (future) lessons must NOT consume the package.
    // Package counters are only decremented when a lesson is marked completed
    // (handled by the process_lesson_completion_for_lesson DB trigger).
    // Here we only compute an informational `lessonsRemaining` for the
    // confirmation email, based solely on already-completed lessons.
    let lessonsRemaining: number | null = null;
    if (activePackageId && !isUnpaidBooking) {
      const { data: pkgRow } = await admin
        .from("class_packages")
        .select("package_size")
        .eq("id", activePackageId)
        .maybeSingle();

      const { data: completedLessons } = await admin
        .from("lessons")
        .select("lesson_type")
        .eq("package_id", activePackageId)
        .eq("status", "completed");

      const DOUBLE_TYPES = ["Campo", "Playing Lesson", "Field Lesson"];
      const completedUsed = (completedLessons ?? []).reduce(
        (sum: number, l: any) =>
          sum + (DOUBLE_TYPES.includes(l.lesson_type) ? 2 : 1),
        0,
      );
      const pkgSize = pkgRow?.package_size ?? 0;
      lessonsRemaining = Math.max(0, pkgSize - completedUsed);
    }

    // Fire-and-forget student confirmation email
    try {
      await fetch(`${SUPABASE_URL}/functions/v1/send-notification-email`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${ANON_KEY}`,
        },
        body: JSON.stringify({
          to: profile.email,
          studentName: profile.full_name ?? profile.email,
          notificationType: "lesson_booked",
          lessonDate,
          lessonTime,
          lessonType,
          lessonsRemaining,
          lessonDurationMinutes: duration,
        }),
      });
    } catch (e) {
      console.warn("student confirmation email failed", e);
    }

    // Fire-and-forget Google Calendar sync to coach's calendar
    try {
      await fetch(`${SUPABASE_URL}/functions/v1/sync-google-calendar`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${ANON_KEY}`,
        },
        body: JSON.stringify({ action: "create", lessonId: inserted.id }),
      });
    } catch (e) {
      console.warn("google calendar sync failed", e);
    }

    return new Response(
      JSON.stringify({
        ok: true,
        lessonId: inserted.id,
        lessonsRemaining,
        packageId: paidWith === "package" ? activePackageId : null,
        isSubscriber: isApexMember,
        paidWith,
        needsStripeCheckout: isCard,
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (err: any) {
    console.error("book-lesson error", err);
    return new Response(JSON.stringify({ error: String(err?.message ?? err) }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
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

const PAID_TIERS = ["scratch", "pro", "apex"];
// Legacy rows with coach_id NULL belong to the default coach (same convention
// as set_coach_id_default / book-lesson / get-available-slots).
const DEFAULT_COACH_ID = "13480fb4-e4d2-423c-b035-c65846b061fc";
// Weeks of concrete lessons created at claim time (mirrors the old DB trigger).
const CLAIM_WEEKS = 8;

function todayInCancun(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Cancun", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date());
}
function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
function weekdayOf(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}
function toMin(t: unknown): number {
  const [h, m = "0"] = String(t ?? "0:0").split(":");
  return parseInt(h, 10) * 60 + parseInt(m, 10);
}
function effDur(r: any): number {
  if (/^(campo|playing lesson|field lesson)$/i.test(String(r?.lesson_type ?? "").trim())) return 120;
  const d = Number(r?.duration_minutes);
  return Number.isFinite(d) && d > 0 ? d : 60;
}
const weightOf = (t?: string | null) =>
  ["Campo", "Playing Lesson", "Field Lesson"].includes(t || "") ? 2 : 1;

/**
 * Student claims a recurring (fixed) weekly spot.
 *
 * Server-side guarantees:
 *  - Only Scratch / Pro / Apex students may claim (plan resolved with the
 *    single source of truth `public.get_effective_plan`).
 *  - The claim is atomic: the UPDATE is conditioned on the slot still being
 *    unclaimed, so two students racing for the same spot cannot both win.
 *  - The recurring slot + first lessons are created HERE, with the service
 *    role. The old path relied on the handle_fixed_schedule_claim trigger,
 *    which only fires when auth.uid() = the student — under service_role
 *    auth.uid() is NULL, so no recurring slot or lessons were ever created
 *    and the spot stayed claimable / outside the schedule limit.
 *  - Package credits are NOT deducted at booking time (only on completion,
 *    per process_lesson_completion); lessons just link to the FIFO package.
 */
serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });

  try {
    if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ error: "Missing authorization" }, 401);

    const userClient = createClient(SUPABASE_URL, ANON_KEY, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: userData, error: userErr } = await userClient.auth.getUser();
    if (userErr || !userData.user) return json({ error: "Invalid session" }, 401);
    const studentId = userData.user.id;

    const { slotId } = (await req.json().catch(() => ({}))) as { slotId?: string };
    if (!slotId) return json({ error: "slotId is required" }, 400);

    const admin = createClient(SUPABASE_URL, SERVICE_KEY);

    // ── Plan gate (server side, never trust the UI) ──
    const { data: planRow, error: planErr } = await admin.rpc("get_effective_plan", {
      _user_id: studentId,
    });
    if (planErr) console.error("get_effective_plan failed", planErr);
    const plan = String(planRow ?? "free");
    if (!PAID_TIERS.includes(plan)) {
      return json(
        {
          error: "plan_required",
          message: "A Scratch, Pro or Apex Level membership is required for a fixed weekly spot.",
          plan,
        },
        403,
      );
    }

    // ── Load the spot first: a specific_date spot is a ONE-OFF lesson (no
    // recurring slot, does not consume the recurring-schedule limit), and a
    // spot already claimed by this student is an idempotent retry/repair
    // (e.g. an earlier claim that died before creating lessons). ──
    const { data: spot, error: spotErr } = await admin
      .from("fixed_schedule_slots")
      .select("id, day_of_week, start_time, duration_minutes, lesson_type, coach_id, student_id, is_available, specific_date, notes")
      .eq("id", slotId)
      .maybeSingle();
    if (spotErr) return json({ error: "claim_failed", message: spotErr.message }, 500);
    if (!spot) return json({ error: "not_found", message: "That spot no longer exists." }, 404);
    const alreadyMine = spot.student_id === studentId;
    if (spot.student_id && !alreadyMine) {
      return json({ error: "taken", message: "That spot was just taken. Please pick another." }, 409);
    }
    const specificDate = spot.specific_date ? String(spot.specific_date).slice(0, 10) : null;
    if (specificDate && specificDate < todayInCancun()) {
      return json({ error: "past_date", message: "That date has already passed." }, 400);
    }
    // Coach that will own the recurring slot / lessons: the spot's coach,
    // else the student's assigned coach, else the default coach. Never leave
    // it NULL — the set_coach_id_default trigger would stamp Santiago.
    let coachId: string = spot.coach_id ?? "";
    if (!coachId) {
      const { data: prof } = await admin
        .from("profiles").select("assigned_coach_id").eq("id", studentId).maybeSingle();
      coachId = (prof?.assigned_coach_id as string | null) ?? DEFAULT_COACH_ID;
    }

    // ── Server-side recurring schedule limit (Santiago, 27 Nov 2026) ──
    // The UI used to be the only brake: a student could claim a second spot
    // by calling this function directly. Max distinct weekly schedules:
    // Scratch 1, Pro 2, Apex 2. A claimed fixed spot and a coach-assigned
    // recurring slot at the same weekday+time count as ONE schedule.
    const maxSlots = plan === "scratch" ? 1 : 2;
    if (!specificDate && !alreadyMine) {
      const [fixedMine, recurringMine] = await Promise.all([
        admin
          .from("fixed_schedule_slots")
          .select("day_of_week, start_time, specific_date")
          .eq("student_id", studentId)
          .eq("is_available", false),
        admin
          .from("recurring_lesson_slots")
          .select("weekday, start_time")
          .eq("student_id", studentId)
          .eq("is_active", true),
      ]);
      const keys = new Set<string>();
      for (const r of fixedMine.data ?? []) {
        if (r.specific_date) continue; // one-off, not a recurring schedule
        keys.add(`${r.day_of_week}|${String(r.start_time).slice(0, 5)}`);
      }
      for (const r of recurringMine.data ?? []) {
        keys.add(`${r.weekday}|${String(r.start_time).slice(0, 5)}`);
      }
      if (keys.size >= maxSlots) {
        return json(
          {
            error: "slot_limit",
            message:
              plan === "scratch"
                ? "Scratch members can hold one recurring schedule per week. Ask your coach to move it instead."
                : "You already hold the maximum of two recurring schedules per week. Ask your coach to move one instead.",
            plan,
          },
          409,
        );
      }
    }

    // ── Conflict priority (Santiago, 27 Nov 2026) ──
    // If a Scratch/Pro/Apex student has a pending change request for this
    // slot, a lower-plan student may not claim it out from under them — the
    // coach reviews the queue first. (The plan gate above already keeps
    // free/member/family students out of direct claims; this guard covers
    // override / SC students who can claim through the DB trigger path.)
    // Wrapped in try/catch: the table only exists once migration
    // 20261127130000 is applied; until then the guard is skipped.
    try {
      const { data: pendingForSlot } = await admin
        .from("recurring_slot_change_requests")
        .select("plan_at_request")
        .eq("target_slot_id", slotId)
        .eq("status", "pending");
      const hasPriorityRequest = (pendingForSlot ?? []).some((r: any) =>
        ["scratch", "pro", "apex"].includes(String(r.plan_at_request ?? "").toLowerCase()),
      );
      if (hasPriorityRequest && !["scratch", "pro", "apex"].includes(plan)) {
        return json(
          {
            error: "reserved_for_review",
            message:
              "This time is under review for a Scratch/Pro student. Your coach will confirm the schedule.",
            plan,
          },
          409,
        );
      }
    } catch (e) {
      console.warn("priority guard skipped (change-requests table missing?)", e);
    }

    // ── Minute-range conflict guard: an open spot that overlaps another
    // student's recurring slot or claimed spot cannot be claimed. ──
    // One-off (specific_date) spots skip the weekly guard: they exist exactly
    // for a freed week, where the owner's recurring slot still projects onto
    // that weekday. Concrete lesson/block overlap is checked at creation.
    if (!alreadyMine && !specificDate) {
      {
        const s0 = toMin(spot.start_time);
        const e0 = s0 + effDur(spot);
        let rq = admin
          .from("recurring_lesson_slots")
          .select("student_id, start_time, duration_minutes, lesson_type")
          .eq("weekday", spot.day_of_week)
          .eq("is_active", true);
        let fq = admin
          .from("fixed_schedule_slots")
          .select("id, student_id, start_time, duration_minutes, lesson_type")
          .eq("day_of_week", spot.day_of_week)
          .not("student_id", "is", null)
          .neq("id", spot.id);
        rq = rq.eq("coach_id", coachId);
        fq = fq.eq("coach_id", coachId);
        const [{ data: rec }, { data: fix }] = await Promise.all([rq, fq]);
        const clash = [...(rec ?? []), ...(fix ?? [])]
          .filter((r: any) => r.student_id !== studentId)
          .find((r: any) => {
          const s = toMin(r.start_time);
          return s < e0 && s0 < s + effDur(r);
        });
        if (clash) {
          return json(
            { error: "conflict", message: "This spot overlaps another lesson and can't be claimed." },
            409,
          );
        }
      }
    }

    // ── Atomic claim ──
    // is_available/claimed_at are set here because the DB trigger that used
    // to set them does not fire for service_role (auth.uid() is NULL).
    let claimed: any = alreadyMine ? spot : null;
    if (!alreadyMine) {
      const { data, error: claimErr } = await admin
        .from("fixed_schedule_slots")
        .update({ student_id: studentId, is_available: false, claimed_at: new Date().toISOString() })
        .eq("id", slotId)
        .eq("is_available", true)
        .is("student_id", null)
        .select("id, day_of_week, start_time, duration_minutes, lesson_type, specific_date")
        .maybeSingle();
      if (claimErr) {
        console.error("claim failed", claimErr);
        return json({ error: "claim_failed", message: claimErr.message }, 500);
      }
      if (!data) {
        return json(
          { error: "taken", message: "That spot was just taken. Please pick another." },
          409,
        );
      }
      claimed = data;
    }

    // Everything below must succeed or the spot is released again (only when
    // this request claimed it), so a half-claim never strands the student
    // with a spot but no schedule, nor blocks the spot for everyone else.
    const createdLessonIds: string[] = [];
    let createdRecurringId: string | null = null;
    const rollback = async () => {
      try {
        if (createdLessonIds.length) {
          await admin.from("lessons").delete().in("id", createdLessonIds);
        }
        if (createdRecurringId) {
          await admin.from("recurring_lesson_slots").delete().eq("id", createdRecurringId);
        }
        if (!alreadyMine) {
          await admin
            .from("fixed_schedule_slots")
            .update({ student_id: null, is_available: true, claimed_at: null })
            .eq("id", slotId)
            .eq("student_id", studentId);
        }
      } catch (e) {
        console.error("claim rollback failed", e);
      }
    };

    try {
      const startMin = toMin(spot.start_time);
      const endMin = startMin + effDur(spot);
      const timeStr = String(spot.start_time).length >= 8
        ? String(spot.start_time).slice(0, 8)
        : `${String(spot.start_time).slice(0, 5)}:00`;

      // Concrete-date availability: coach blocks + overlapping lessons of
      // this coach (duration-aware, not exact start time). Skipped/cancelled
      // occurrences occupy nothing.
      const dateIsFree = async (dateStr: string): Promise<boolean> => {
        const [{ data: blocks }, { data: dayLessons }] = await Promise.all([
          admin.from("coach_availability_blocks")
            .select("start_time, end_time, coach_id")
            .eq("block_date", dateStr),
          admin.from("lessons")
            .select("lesson_time, duration_minutes, lesson_type, coach_id")
            .eq("lesson_date", dateStr)
            .eq("skipped", false)
            .not("status", "in", "(cancelled,no_show)"),
        ]);
        for (const b of blocks ?? []) {
          if ((b.coach_id ?? DEFAULT_COACH_ID) !== coachId) continue;
          if (!b.start_time && !b.end_time) return false;
          if (b.start_time && b.end_time &&
              startMin < toMin(b.end_time) && toMin(b.start_time) < endMin) return false;
        }
        for (const l of dayLessons ?? []) {
          if ((l.coach_id ?? DEFAULT_COACH_ID) !== coachId) continue;
          const ls = toMin(l.lesson_time);
          if (startMin < ls + effDur(l) && ls < endMin) return false;
        }
        return true;
      };

      // FIFO package to link (own or shared), oldest with budget left.
      // Budget = size − weighted(completed/no_show + future scheduled),
      // the computePackageCounts criterion; classes_remaining is stale.
      const pickPackage = async (): Promise<{ id: string; budget: number } | null> => {
        const { data: memberships } = await admin
          .from("package_members").select("package_id").eq("student_id", studentId);
        const memberIds = (memberships ?? []).map((m: any) => m.package_id);
        let q = admin.from("class_packages")
          .select("id, package_size, classes_used, classes_remaining")
          .eq("is_active", true).eq("is_paused", false).eq("is_archived", false)
          .neq("ar_status", "draft")
          .order("created_at", { ascending: true });
        q = memberIds.length
          ? q.or(`user_id.eq.${studentId},id.in.(${memberIds.join(",")})`)
          : q.eq("user_id", studentId);
        const { data: pkgs } = await q;
        const today = todayInCancun();
        for (const pkg of pkgs ?? []) {
          const { data: linked } = await admin.from("lessons")
            .select("lesson_type, status, lesson_date, skipped")
            .eq("package_id", pkg.id);
          let used = 0;
          for (const l of linked ?? []) {
            if (l.skipped) continue;
            if (l.status === "completed" || l.status === "no_show") used += weightOf(l.lesson_type);
            else if (l.status === "scheduled" && String(l.lesson_date) >= today) used += weightOf(l.lesson_type);
          }
          const size = Number(pkg.package_size) > 0
            ? Number(pkg.package_size)
            : Number(pkg.classes_used ?? 0) + Number(pkg.classes_remaining ?? 0);
          if (size - used > 0) return { id: pkg.id, budget: size - used };
        }
        return null;
      };

      const insertLesson = async (dateStr: string, recurringSlotId: string | null, packageId: string | null) => {
        const { data: row, error } = await admin.from("lessons").insert({
          student_id: studentId,
          coach_id: coachId,
          lesson_date: dateStr,
          lesson_time: timeStr,
          duration_minutes: spot.duration_minutes ?? 60,
          lesson_type: spot.lesson_type ?? "Range",
          status: "scheduled",
          package_id: packageId,
          recurring_slot_id: recurringSlotId,
          auto_generated: recurringSlotId !== null,
          currency: "MXN",
        }).select("id").single();
        if (error) throw error;
        createdLessonIds.push(row.id);
        await admin.from("lesson_attendees")
          .upsert([{ lesson_id: row.id, student_id: studentId }],
            { onConflict: "lesson_id,student_id", ignoreDuplicates: true });
        return row.id as string;
      };

      let recurringSlotId: string | null = null;

      if (specificDate) {
        // One-off: a single lesson on that date, no recurring slot.
        const { data: existing } = await admin.from("lessons")
          .select("id").eq("student_id", studentId)
          .eq("lesson_date", specificDate).eq("lesson_time", timeStr).limit(1);
        if (!existing?.length) {
          if (!(await dateIsFree(specificDate))) {
            await rollback();
            return json({ error: "conflict", message: "That time is no longer available." }, 409);
          }
          const pkg = await pickPackage();
          await insertLesson(specificDate, null, pkg?.id ?? null);
        }
      } else {
        // Reuse an existing active recurring slot for the same schedule
        // (coach-assigned or a previous claim) instead of duplicating it.
        const { data: existingSlots } = await admin.from("recurring_lesson_slots")
          .select("id, package_id, coach_id")
          .eq("student_id", studentId)
          .eq("weekday", spot.day_of_week)
          .eq("start_time", timeStr)
          .eq("is_active", true);
        const existingSlot = (existingSlots ?? []).find(
          (r: any) => (r.coach_id ?? DEFAULT_COACH_ID) === coachId,
        ) ?? null;

        const pkg = await pickPackage();
        let budget = pkg?.budget ?? Number.POSITIVE_INFINITY;

        if (existingSlot) {
          recurringSlotId = existingSlot.id;
        } else {
          const today = todayInCancun();
          const firstDate = addDays(today, (spot.day_of_week - weekdayOf(today) + 7) % 7);
          const { data: rec, error: recErr } = await admin.from("recurring_lesson_slots").insert({
            student_id: studentId,
            coach_id: coachId,
            weekday: spot.day_of_week,
            start_time: timeStr,
            duration_minutes: spot.duration_minutes ?? 60,
            lesson_type: spot.lesson_type ?? "Range",
            is_active: true,
            interval_weeks: 1,
            interval_anchor: firstDate,
            starts_on: firstDate,
            package_id: pkg?.id ?? null,
            // Without a package the generator only runs on manual opt-in;
            // that is intentional here, not "pay later forever".
            no_package_intentional: false,
            notes: spot.notes ?? "From Fixed Schedule claim",
          }).select("id").single();
          if (recErr) throw recErr;
          recurringSlotId = rec.id;
          createdRecurringId = rec.id;
        }

        // First CLAIM_WEEKS occurrences, skipping blocked/occupied weeks and
        // weeks that already have an occurrence for this slot (idempotent).
        const today = todayInCancun();
        let cursor = addDays(today, (spot.day_of_week - weekdayOf(today) + 7) % 7);
        for (let w = 0; w < CLAIM_WEEKS; w++, cursor = addDays(cursor, 7)) {
          if (budget < weightOf(spot.lesson_type)) break;
          const { data: occ } = await admin.from("lessons")
            .select("id").eq("recurring_slot_id", recurringSlotId)
            .eq("lesson_date", cursor).limit(1);
          if (occ?.length) continue;
          const { data: mine } = await admin.from("lessons")
            .select("id").eq("student_id", studentId)
            .eq("lesson_date", cursor).eq("lesson_time", timeStr).limit(1);
          if (mine?.length) continue;
          if (!(await dateIsFree(cursor))) continue;
          await insertLesson(cursor, recurringSlotId, pkg?.id ?? null);
          budget -= weightOf(spot.lesson_type);
        }
      }

      // Post-claim limit recount: two concurrent claims can both pass the
      // pre-check; the loser rolls itself back. (A hard guarantee still
      // needs a DB constraint — see deployment notes.)
      if (!specificDate && !alreadyMine) {
        const [fixedMine, recurringMine] = await Promise.all([
          admin.from("fixed_schedule_slots").select("day_of_week, start_time, specific_date")
            .eq("student_id", studentId).eq("is_available", false),
          admin.from("recurring_lesson_slots").select("weekday, start_time")
            .eq("student_id", studentId).eq("is_active", true),
        ]);
        const keys = new Set<string>();
        for (const r of fixedMine.data ?? []) {
          if (r.specific_date) continue;
          keys.add(`${r.day_of_week}|${String(r.start_time).slice(0, 5)}`);
        }
        for (const r of recurringMine.data ?? []) {
          keys.add(`${r.weekday}|${String(r.start_time).slice(0, 5)}`);
        }
        if (keys.size > maxSlots) {
          await rollback();
          return json(
            { error: "slot_limit", message: "You already hold the maximum recurring schedules per week.", plan },
            409,
          );
        }
      }

      // Admin notification (the trigger used to do this; best-effort).
      if (!alreadyMine) {
        try {
          const { data: profile } = await admin.from("profiles")
            .select("full_name, email").eq("id", studentId).maybeSingle();
          const { data: admins } = await admin.from("user_roles")
            .select("user_id").eq("role", "admin");
          if (admins?.length) {
            await admin.from("notifications").insert(admins.map((a: any) => ({
              user_id: a.user_id,
              type: "fixed_schedule_claim",
              title: "Fixed Schedule spot claimed",
              message: `${profile?.full_name || profile?.email || "A student"} claimed the ${specificDate ?? "weekly"} ${timeStr.slice(0, 5)} spot.`,
              link: "/admin/fixed-schedule",
              metadata: { slot_id: slotId, recurring_slot_id: recurringSlotId, student_id: studentId },
            })));
          }
          await fetch(`${SUPABASE_URL}/functions/v1/notify-admin`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${ANON_KEY}` },
            body: JSON.stringify({
              eventType: "recurring_schedule_created",
              studentName: profile?.full_name,
              studentEmail: profile?.email,
              lessonTime: timeStr.slice(0, 5),
              durationMinutes: spot.duration_minutes,
              lessonType: spot.lesson_type,
              weeksGenerated: createdLessonIds.length,
            }),
          });
        } catch (e) {
          console.warn("claim notify failed", e);
        }
      }

      return json({
        ok: true,
        slot: claimed,
        recurring_slot_id: recurringSlotId,
        lessons_created: createdLessonIds.length,
        specific_date: specificDate,
      });
    } catch (e: any) {
      console.error("claim creation failed, rolling back", e);
      await rollback();
      return json({ error: "claim_failed", message: e?.message ?? String(e) }, 500);
    }
  } catch (err: any) {
    console.error("claim-recurring-slot error", err);
    return json({ error: String(err?.message ?? err) }, 500);
  }
});

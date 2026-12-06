// Authenticated in-app class confirmation (Santiago, 6 dic 2026).
// Same mechanism as the Sunday email flow (confirm-attendance + /confirmar):
//   POST { lesson_id, status: "confirmed" | "declined" }  (Authorization: Bearer <student JWT>)
//   -> upserts lesson_confirmations (lesson_id, student_id, status, responded_at)
//      on (lesson_id, student_id); "declined" cancels the lesson so the slot
//      frees up; confirming a lesson declined earlier re-activates it only if
//      the time is still free. Answers can change until the lesson starts.
//
// Differences from confirm-attendance (kept minimal on purpose):
//   - No weekly token: the caller's JWT identifies the student (verify_jwt
//     stays true, the default — no config.toml entry needed).
//   - Single lesson per call (the pop-up shows one class at a time).
//   - No weekly_confirmation_tokens update (that belongs to the email flow).
// On a NEW confirm (first answer, or changed mind after declining) it
// notifies the admin once via notify-admin (event lesson_confirmed); declines
// never notify (they still appear in the Sunday summary). The email is
// best-effort and never breaks the confirm. Students cannot write
// lesson_confirmations directly (RLS is select-only for them), so the write
// must go through this function with the service role.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function todayInCancun(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Cancun",
    year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === "year")!.value;
  const m = parts.find((p) => p.type === "month")!.value;
  const d = parts.find((p) => p.type === "day")!.value;
  return `${y}-${m}-${d}`;
}

function nowTimeInCancun(): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "America/Cancun",
    hour: "2-digit", minute: "2-digit", hour12: false,
  }).formatToParts(new Date());
  const h = parts.find((p) => p.type === "hour")!.value;
  const m = parts.find((p) => p.type === "minute")!.value;
  return `${h}:${m}`;
}

// Best-effort admin email when a student confirms (Santiago, 6 dic 2026).
// Never breaks the confirm: failures are logged and swallowed.
async function notifyLessonConfirmed(args: {
  studentName?: string;
  studentEmail?: string;
  lessonDate?: string;
  lessonTime?: string;
  lessonType?: string;
}) {
  try {
    const url = Deno.env.get("SUPABASE_URL");
    const anon = Deno.env.get("SUPABASE_ANON_KEY");
    if (!url || !anon) return;
    await fetch(`${url}/functions/v1/notify-admin`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${anon}` },
      body: JSON.stringify({ eventType: "lesson_confirmed", ...args }),
    });
  } catch (e) {
    console.warn("confirm-lesson: notify-admin failed", e);
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return json({ success: false, error: "Missing authorization" }, 401);
    }
    const token = authHeader.replace("Bearer ", "");
    const userClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } },
    );
    const { data: claimsData, error: claimsErr } = await userClient.auth.getClaims(token);
    if (claimsErr || !claimsData?.claims?.sub) {
      return json({ success: false, error: "Invalid token" }, 401);
    }
    const studentId = claimsData.claims.sub as string;

    const body = await req.json().catch(() => ({}));
    const lessonId = String(body?.lesson_id || "");
    const status = body?.status === "declined" ? "declined" : body?.status === "confirmed" ? "confirmed" : null;
    if (!lessonId || !status) {
      return json({ success: false, error: "lesson_id and status (confirmed|declined) required" }, 400);
    }

    const service = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    const { data: lesson } = await service
      .from("lessons")
      .select("id, student_id, lesson_date, lesson_time, lesson_type, status, coach_id")
      .eq("id", lessonId)
      .maybeSingle();
    if (!lesson) return json({ success: false, error: "Lesson not found" }, 404);

    // Ownership: the lesson's student, or one of its attendees (joint /
    // shared-package lessons) — same rule as confirm-attendance.
    let allowed = lesson.student_id === studentId;
    if (!allowed) {
      const { data: att } = await service
        .from("lesson_attendees")
        .select("id")
        .eq("lesson_id", lessonId)
        .eq("student_id", studentId)
        .maybeSingle();
      allowed = !!att;
    }
    if (!allowed) return json({ success: false, error: "Not your lesson" }, 403);

    // Answers can change until the lesson starts (same rule as the email flow).
    const today = todayInCancun();
    const nowTime = nowTimeInCancun();
    const startPassed =
      String(lesson.lesson_date) < today ||
      (String(lesson.lesson_date) === today &&
        String(lesson.lesson_time || "00:00").slice(0, 5) <= nowTime);
    if (startPassed) {
      return json({ success: false, error: "Lesson already started" }, 400);
    }

    // Previous answer (dedup): only notify the admin when the stored status
    // CHANGES to confirmed — first answer, or changed their mind after
    // declining. Re-submitting the same "confirmed" answer sends nothing.
    const { data: prevRow } = await service
      .from("lesson_confirmations")
      .select("status")
      .eq("lesson_id", lessonId)
      .eq("student_id", studentId)
      .maybeSingle();
    const prevStatus = prevRow?.status ?? null;

    const { error: upErr } = await service
      .from("lesson_confirmations")
      .upsert(
        { lesson_id: lessonId, student_id: studentId, status, responded_at: new Date().toISOString() },
        { onConflict: "lesson_id,student_id" },
      );
    if (upErr) throw upErr;

    if (status === "declined") {
      // Free the slot: cancel the lesson (credit returns implicitly —
      // package usage only counts completed/no_show lessons).
      await service
        .from("lessons")
        .update({ status: "cancelled" })
        .eq("id", lessonId)
        .eq("status", "scheduled");
    } else if (lesson.status === "cancelled") {
      // Changing their mind: re-activate only if the time is still free.
      const { data: clash } = await service
        .from("lessons")
        .select("id")
        .eq("coach_id", lesson.coach_id || "")
        .eq("lesson_date", lesson.lesson_date)
        .eq("lesson_time", `${String(lesson.lesson_time || "").slice(0, 5)}:00`)
        .eq("status", "scheduled")
        .neq("id", lessonId)
        .limit(1);
      if (clash && clash.length > 0) {
        return json({ success: false, error: "That time was already taken by another student" }, 409);
      }
      await service
        .from("lessons")
        .update({ status: "scheduled" })
        .eq("id", lessonId)
        .eq("status", "cancelled");
    }

    // Admin email on a NEW confirm only (Santiago, 6 dic 2026). Declines do
    // not notify; they still appear in the Sunday summary. (Placed here,
    // after the re-activation logic: a clash error above returns early, so
    // it never notifies either.)
    if (status === "confirmed" && prevStatus !== "confirmed") {
      const { data: profile } = await service
        .from("profiles")
        .select("full_name, email")
        .eq("id", studentId)
        .maybeSingle();
      await notifyLessonConfirmed({
        studentName: profile?.full_name || undefined,
        studentEmail: profile?.email || undefined,
        lessonDate: lesson.lesson_date,
        lessonTime: lesson.lesson_time,
        lessonType: lesson.lesson_type,
      });
    }

    return json({ success: true });
  } catch (err: any) {
    console.error("confirm-lesson error:", err);
    return json({ success: false, error: err?.message || String(err) }, 500);
  }
});

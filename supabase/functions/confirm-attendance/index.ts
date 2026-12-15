// Public confirmation page backend for the weekly attendance email.
// No login: the weekly token identifies the student. Two actions in one
// function (verify_jwt = false, service role, only safe fields leave):
//   POST { action: "lookup", token }  -> student + next week's lessons with
//     their current response and package position ("Clase N de M").
//   POST { action: "submit", token, responses: [{ lesson_id, status }] }
//     -> writes lesson_confirmations (changeable until the lesson starts).
//     "declined" frees the slot: a sole attendee's occurrence is marked
//     cancelled+skipped (so the generator does not resurrect it); in a joint
//     lesson only the declining student is removed, the lesson stays for the
//     others. Re-confirming re-activates / re-joins only if still possible.
//
// The front end calls this through supabase.functions.invoke. In Demo Mode
// the call is answered locally with {} (no stub) — demo shows the link as
// invalid, which is fine: demo never sends real emails.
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
  const y = parts.find(p => p.type === "year")!.value;
  const m = parts.find(p => p.type === "month")!.value;
  const d = parts.find(p => p.type === "day")!.value;
  return `${y}-${m}-${d}`;
}

function nowTimeInCancun(): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "America/Cancun",
    hour: "2-digit", minute: "2-digit", hour12: false,
  }).formatToParts(new Date());
  const h = parts.find(p => p.type === "hour")!.value;
  const m = parts.find(p => p.type === "minute")!.value;
  return `${h}:${m}`;
}

function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return dt.toISOString().slice(0, 10);
}

const weightOf = (t?: string | null) =>
  ["Campo", "Playing Lesson", "Field Lesson"].includes(t || "") ? 2 : 1;

const sortKey = (l: any) =>
  `${l.lesson_date}|${String(l.lesson_time || "00:00").slice(0, 5)}|${l.id}`;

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
    console.warn("confirm-attendance: notify-admin failed", e);
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const body = await req.json().catch(() => ({}));
    const action = String(body?.action || "lookup");
    const token = String(body?.token || "").trim();
    if (!token) return json({ valid: false, reason: "missing_token" }, 400);

    const service = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    const { data: tokenRow } = await service
      .from("weekly_confirmation_tokens")
      .select("id, token, student_id, week_start, expires_at, used_at")
      .eq("token", token)
      .maybeSingle();
    if (!tokenRow) return json({ valid: false, reason: "not_found" });
    if (new Date(tokenRow.expires_at) < new Date()) {
      return json({ valid: false, reason: "expired" });
    }

    const studentId = tokenRow.student_id as string;
    const weekStart = String(tokenRow.week_start).slice(0, 10);
    const weekEnd = addDays(weekStart, 6);

    // The student's lessons for this week: scheduled, or cancelled by a
    // previous "No voy" (so they can change their mind). Lessons cancelled
    // by the coach are not listed.
    const { data: confirmations } = await service
      .from("lesson_confirmations")
      .select("lesson_id, status")
      .eq("student_id", studentId);
    const responseByLesson = new Map<string, string>(
      (confirmations || []).map((c: any) => [c.lesson_id, c.status]),
    );

    const { data: lessons } = await service
      .from("lessons")
      .select("id, student_id, package_id, lesson_date, lesson_time, lesson_type, duration_minutes, status, skipped, coach_id, recurring_slot_id")
      .gte("lesson_date", weekStart)
      .lte("lesson_date", weekEnd)
      .in("status", ["scheduled", "cancelled"])
      .order("lesson_date", { ascending: true })
      .order("lesson_time", { ascending: true });

    // Keep only this student's lessons (primary or attendee), and only
    // cancelled ones they declined themselves.
    const myLessons: any[] = [];
    const attendeesByLesson = new Map<string, string[]>();
    if (lessons && lessons.length > 0) {
      const ids = lessons.map((l: any) => l.id);
      const { data: attendeeRows } = await service
        .from("lesson_attendees")
        .select("lesson_id, student_id")
        .in("lesson_id", ids);
      for (const r of attendeeRows || []) {
        const arr = attendeesByLesson.get(r.lesson_id) || [];
        if (!arr.includes(r.student_id)) arr.push(r.student_id);
        attendeesByLesson.set(r.lesson_id, arr);
      }
      for (const l of lessons) {
        const attendees = attendeesByLesson.get(l.id) || (l.student_id ? [l.student_id] : []);
        const myResponse = responseByLesson.get(l.id);
        // Include lessons I declined even if I was removed from the attendee
        // list (joint lesson) or the occurrence was cancelled+skipped, so I
        // can change my mind. Everything else skipped/cancelled is not mine
        // to see (coach skip / coach cancellation).
        if (!attendees.includes(studentId) && myResponse !== "declined") continue;
        if ((l.status === "cancelled" || l.skipped) && myResponse !== "declined") continue;
        myLessons.push(l);
      }
    }

    // Package position per lesson ("Clase N de M · te quedan X").
    const pkgIds = Array.from(new Set(myLessons.map((l: any) => l.package_id).filter(Boolean)));
    const pkgById = new Map<string, any>();
    const linkedByPkg = new Map<string, any[]>();
    if (pkgIds.length > 0) {
      const [{ data: pkgs }, { data: linked }] = await Promise.all([
        service.from("class_packages").select("id, package_size, classes_used, classes_remaining").in("id", pkgIds),
        service.from("lessons").select("id, package_id, status, lesson_type, lesson_date, lesson_time").in("package_id", pkgIds),
      ]);
      for (const p of pkgs || []) pkgById.set(p.id, p);
      for (const l of linked || []) {
        const arr = linkedByPkg.get(l.package_id) || [];
        arr.push(l);
        linkedByPkg.set(l.package_id, arr);
      }
    }
    const packageInfoFor = (lesson: any) => {
      if (!lesson.package_id) return { package_number: null, package_size: null, package_remaining_after: null };
      const pkg = pkgById.get(lesson.package_id);
      if (!pkg) return { package_number: null, package_size: null, package_remaining_after: null };
      const linked = linkedByPkg.get(lesson.package_id) || [];
      const used = linked.reduce(
        (sum: number, l: any) =>
          l.status === "completed" || l.status === "no_show" ? sum + weightOf(l.lesson_type) : sum,
        0,
      );
      const rawSize = Number(pkg.package_size || 0);
      const size = rawSize > 0
        ? rawSize
        : Number(pkg.classes_used || 0) + Number(pkg.classes_remaining || 0);
      if (size <= 0) return { package_number: null, package_size: null, package_remaining_after: null };
      const scheduled = linked
        .filter((l: any) => l.status === "scheduled")
        .sort((a: any, b: any) => sortKey(a).localeCompare(sortKey(b)));
      let before = 0;
      for (const s of scheduled) {
        if (s.id === lesson.id) break;
        before += weightOf(s.lesson_type);
      }
      return {
        package_number: Math.min(used + before + 1, size),
        package_size: size,
        package_remaining_after: Math.max(0, size - used - before - weightOf(lesson.lesson_type)),
      };
    };

    const { data: profile } = await service
      .from("profiles")
      .select("full_name, email")
      .eq("id", studentId)
      .maybeSingle();

    const today = todayInCancun();
    const nowTime = nowTimeInCancun();
    const lessonViews = myLessons.map((l: any) => {
      const startPassed =
        l.lesson_date < today ||
        (l.lesson_date === today && String(l.lesson_time || "00:00").slice(0, 5) <= nowTime);
      return {
        id: l.id,
        lesson_date: l.lesson_date,
        lesson_time: String(l.lesson_time || "").slice(0, 5),
        lesson_type: l.lesson_type,
        duration_minutes: l.duration_minutes,
        lesson_status: l.status,
        response: responseByLesson.get(l.id) ?? null,
        can_change: !startPassed,
        ...packageInfoFor(l),
      };
    });

    if (action === "lookup") {
      return json({
        valid: true,
        student_name: profile?.full_name || profile?.email?.split("@")[0] || "Alumno",
        week_start: weekStart,
        week_end: weekEnd,
        already_responded: !!tokenRow.used_at,
        lessons: lessonViews,
      });
    }

    if (action === "submit") {
      const responses = Array.isArray(body?.responses) ? body.responses : [];
      if (responses.length === 0) return json({ success: false, error: "No responses" }, 400);

      const byId = new Map<string, any>(lessonViews.map((l: any) => [l.id, l]));
      const updated: string[] = [];
      const errors: Array<{ lesson_id: string; error: string }> = [];
      const notifiedConfirmed = new Set<string>();

      for (const r of responses) {
        const lessonId = String(r?.lesson_id || "");
        const status = r?.status === "declined" ? "declined" : r?.status === "confirmed" ? "confirmed" : null;
        const view = byId.get(lessonId);
        if (!status || !view) {
          errors.push({ lesson_id: lessonId, error: "Lesson not in this week" });
          continue;
        }
        if (!view.can_change) {
          errors.push({ lesson_id: lessonId, error: "Lesson already started" });
          continue;
        }
        try {
          const { error: upErr } = await service
            .from("lesson_confirmations")
            .upsert(
              { lesson_id: lessonId, student_id: studentId, status, responded_at: new Date().toISOString() },
              { onConflict: "lesson_id,student_id" },
            );
          if (upErr) throw upErr;

          const lessonRow = myLessons.find((l: any) => l.id === lessonId);
          const attendees = attendeesByLesson.get(lessonId) ||
            (lessonRow?.student_id ? [lessonRow.student_id] : []);
          const others = attendees.filter((id: string) => id !== studentId);

          if (status === "declined") {
            if (others.length > 0 && lessonRow?.status === "scheduled" && !lessonRow?.skipped) {
              // Joint lesson: only I leave. The lesson (and its package
              // credit) stays for the other attendee(s) — cancelling the
              // row would cancel the class for everyone.
              await service.from("lesson_attendees")
                .delete().eq("lesson_id", lessonId).eq("student_id", studentId);
              if (lessonRow.student_id === studentId) {
                // Keep lessons.student_id pointing at someone who attends.
                await service.from("lessons")
                  .update({ student_id: others[0] }).eq("id", lessonId);
              }
            } else {
              // Sole attendee: free the time. cancelled+skipped is the
              // occurrence exception the generator respects — a plain
              // status='cancelled' (or a delete) let the next generation
              // resurrect the class, and skipped=false kept it blocking
              // the calendar / open-spot logic.
              const { error: declErr } = await service
                .from("lessons")
                .update({
                  status: "cancelled",
                  skipped: true,
                  skipped_at: new Date().toISOString(),
                  skip_keep_closed: false,
                })
                .eq("id", lessonId)
                .eq("status", "scheduled");
              if (declErr) throw declErr;
            }
          } else if (lessonRow?.status === "scheduled" && !lessonRow?.skipped) {
            // Confirming a joint lesson I had left: re-join as attendee.
            if (!attendees.includes(studentId)) {
              await service.from("lesson_attendees")
                .upsert([{ lesson_id: lessonId, student_id: studentId }],
                  { onConflict: "lesson_id,student_id", ignoreDuplicates: true });
            }
          } else if (view.lesson_status === "cancelled") {
            // Changing their mind on a sole-attendee decline: re-activate
            // only if no other lesson of this coach overlaps the window
            // (duration-aware, not exact start time).
            const startMin = (() => {
              const [h, m] = String(view.lesson_time).split(":").map(Number);
              return h * 60 + (m || 0);
            })();
            const dur = (r: any) =>
              ["Campo", "Playing Lesson", "Field Lesson"].includes(r?.lesson_type || "")
                ? 120
                : Number(r?.duration_minutes) > 0 ? Number(r.duration_minutes) : 60;
            const endMin = startMin + dur(lessonRow);
            const { data: dayLessons } = await service
              .from("lessons")
              .select("id, lesson_time, duration_minutes, lesson_type, coach_id")
              .eq("lesson_date", view.lesson_date)
              .eq("status", "scheduled")
              .eq("skipped", false)
              .neq("id", lessonId);
            const coachId = lessonRow?.coach_id ?? null;
            const clash = (dayLessons || []).some((l: any) => {
              if (coachId && l.coach_id && l.coach_id !== coachId) return false;
              const [h, m] = String(l.lesson_time || "0:0").split(":").map(Number);
              const ls = h * 60 + (m || 0);
              return startMin < ls + dur(l) && ls < endMin;
            });
            if (clash) {
              errors.push({ lesson_id: lessonId, error: "That time was already taken by another student" });
              // Undo the confirmation write so the stored answer stays
              // "declined" and matches the still-cancelled lesson.
              await service.from("lesson_confirmations")
                .update({ status: "declined", responded_at: new Date().toISOString() })
                .eq("lesson_id", lessonId).eq("student_id", studentId);
              continue;
            }
            const { error: reactErr } = await service
              .from("lessons")
              .update({ status: "scheduled", skipped: false, skipped_at: null, skip_keep_closed: false })
              .eq("id", lessonId)
              .eq("status", "cancelled");
            if (reactErr) throw reactErr;
            await service.from("lesson_attendees")
              .upsert([{ lesson_id: lessonId, student_id: studentId }],
                { onConflict: "lesson_id,student_id", ignoreDuplicates: true });
          }
          // Notify the admin only when the stored status CHANGES to
          // confirmed (first answer, or changed their mind after declining).
          // Re-submitting the same "confirmed" answer sends nothing.
          // (Placed here, after the re-activation logic: a clash error above
          // skips the update, so it never notifies either.)
          if (status === "confirmed" && view.response !== "confirmed" && !notifiedConfirmed.has(lessonId)) {
            notifiedConfirmed.add(lessonId);
            await notifyLessonConfirmed({
              studentName: profile?.full_name || undefined,
              studentEmail: profile?.email || undefined,
              lessonDate: view.lesson_date,
              lessonTime: view.lesson_time,
              lessonType: view.lesson_type,
            });
          }
          updated.push(lessonId);
        } catch (e: any) {
          errors.push({ lesson_id: lessonId, error: e?.message || String(e) });
        }
      }

      if (updated.length > 0 && !tokenRow.used_at) {
        await service
          .from("weekly_confirmation_tokens")
          .update({ used_at: new Date().toISOString() })
          .eq("id", tokenRow.id);
      }

      return json({ success: true, updated, errors });
    }

    return json({ success: false, error: "Unknown action" }, 400);
  } catch (err: any) {
    console.error("confirm-attendance error:", err);
    return json({ valid: false, error: err?.message || String(err) }, 500);
  }
});

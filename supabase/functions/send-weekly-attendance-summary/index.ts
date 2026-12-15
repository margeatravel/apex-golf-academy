// Sunday 21:00 Cancun: one summary email to the coach with next week's
// attendance responses — who confirmed, who partially confirmed, who said
// they won't come, and who did not answer. Triggered by pg_cron (see
// supabase/migrations/20261130134500_weekly_attendance_confirmation.sql).
// The email goes through notify-admin (eventType weekly_attendance_summary),
// which also drops an in-app notification for admins. Idempotent: if the
// summary for this week was already logged, it does not send twice.
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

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

function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return dt.toISOString().slice(0, 10);
}

function fmtShort(iso: string, timeStr: string): string {
  // lesson_time is Cancun wall-clock time: render directly, never convert.
  const [y, m, dd] = iso.slice(0, 10).split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1, dd, 12));
  const day = new Intl.DateTimeFormat("es-MX", { timeZone: "UTC", weekday: "short", day: "numeric" }).format(d);
  const [hh, mm] = (timeStr || "12:00").slice(0, 5).split(":").map(Number);
  const ampm = hh >= 12 ? "PM" : "AM";
  const h12 = hh % 12 === 0 ? 12 : hh % 12;
  return `${day} ${h12}:${String(mm).padStart(2, "0")} ${ampm}`;
}

serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

  // Authorization: accept the service role key (manual/admin calls) or the
  // internal cron token stored in public.internal_cron_tokens (pg_cron).
  const authHeader = req.headers.get("Authorization") || "";
  let authorized = authHeader === `Bearer ${serviceKey}`;
  if (!authorized && authHeader.startsWith("Bearer ")) {
    const presented = authHeader.slice(7).trim();
    if (presented) {
      const authClient = createClient(supabaseUrl, serviceKey);
      const { data: tokenRow } = await authClient
        .from("internal_cron_tokens")
        .select("token")
        .eq("name", "weekly_attendance_summary")
        .maybeSingle();
      if (tokenRow?.token && tokenRow.token === presented) authorized = true;
    }
  }
  if (!authorized) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401, headers: { "Content-Type": "application/json", ...corsHeaders },
    });
  }

  const admin = createClient(supabaseUrl, serviceKey);
  const today = todayInCancun();

  // The week the Sunday 09:00 email covered: next Monday -> Sunday.
  const dow = new Date(`${today}T12:00:00-05:00`).getDay(); // 0=Sun..6=Sat
  const daysUntilMonday = ((8 - dow) % 7) || 7;
  const weekStart = addDays(today, daysUntilMonday);
  const weekEnd = addDays(weekStart, 6);

  try {
    // Idempotency: one summary per week.
    const { data: alreadySent } = await admin
      .from("email_send_log")
      .select("id")
      .eq("template_name", "weekly_attendance_summary")
      .eq("metadata->>week_start", weekStart)
      .limit(1);
    if (alreadySent && alreadySent.length > 0) {
      return new Response(JSON.stringify({ success: true, skipped: "already_sent", week_start: weekStart }), {
        status: 200, headers: { "Content-Type": "application/json", ...corsHeaders },
      });
    }

    const { data: lessons, error: lessonsErr } = await admin
      .from("lessons")
      .select("id, student_id, lesson_date, lesson_time, lesson_type, status, skipped")
      .gte("lesson_date", weekStart)
      .lte("lesson_date", weekEnd)
      .eq("skipped", false)
      .in("status", ["scheduled", "cancelled"]);
    if (lessonsErr) throw lessonsErr;

    const lessonIds = (lessons || []).map((l: any) => l.id);
    const { data: attendeeRows } = lessonIds.length > 0
      ? await admin.from("lesson_attendees").select("lesson_id, student_id").in("lesson_id", lessonIds)
      : { data: [] as any[] };
    const { data: confirmationRows } = lessonIds.length > 0
      ? await admin.from("lesson_confirmations").select("lesson_id, student_id, status").in("lesson_id", lessonIds)
      : { data: [] as any[] };

    const responseByKey = new Map<string, string>(
      (confirmationRows || []).map((c: any) => [`${c.lesson_id}|${c.student_id}`, c.status]),
    );

    // Per student: their lessons this week + response per lesson.
    const byStudent = new Map<string, any[]>();
    for (const l of lessons || []) {
      const attendees = (attendeeRows || [])
        .filter((r: any) => r.lesson_id === l.id)
        .map((r: any) => r.student_id);
      const list = attendees.length > 0 ? attendees : (l.student_id ? [l.student_id] : []);
      for (const sid of list) {
        // Cancelled lessons only count if this student declined them.
        if (l.status === "cancelled" && responseByKey.get(`${l.id}|${sid}`) !== "declined") continue;
        const arr = byStudent.get(sid) || [];
        arr.push({ ...l, response: responseByKey.get(`${l.id}|${sid}`) ?? null });
        byStudent.set(sid, arr);
      }
    }

    const studentIds = Array.from(byStudent.keys());
    const { data: profiles } = studentIds.length > 0
      ? await admin.from("profiles").select("id, full_name, email").in("id", studentIds)
      : { data: [] as any[] };
    const nameById = new Map<string, string>(
      (profiles || []).map((p: any) => [p.id, p.full_name || p.email || "Alumno"]),
    );

    const confirmed: string[] = [];
    const partial: string[] = [];
    const declined: string[] = [];
    const noResponse: string[] = [];

    for (const sid of studentIds) {
      const list = (byStudent.get(sid) || []).sort(
        (a: any, b: any) => `${a.lesson_date}|${a.lesson_time}`.localeCompare(`${b.lesson_date}|${b.lesson_time}`),
      );
      const label = `${nameById.get(sid) || "Alumno"} — ${list.map((l: any) =>
        `${fmtShort(l.lesson_date, l.lesson_time)} ${l.lesson_type || ""} ${l.response === "confirmed" ? "✓" : l.response === "declined" ? "✗" : "?"}`.trim(),
      ).join(" · ")}`;
      const nConfirmed = list.filter((l: any) => l.response === "confirmed").length;
      const nDeclined = list.filter((l: any) => l.response === "declined").length;
      if (nConfirmed === list.length && list.length > 0) confirmed.push(label);
      else if (nDeclined === list.length && list.length > 0) declined.push(label);
      else if (nConfirmed > 0 || nDeclined > 0) partial.push(label);
      else noResponse.push(label);
    }

    const weekLabel = `semana del ${weekStart} al ${weekEnd}`;

    const { data: notified, error: notifyErr } = await admin.functions.invoke("notify-admin", {
      body: {
        eventType: "weekly_attendance_summary",
        weekLabel,
        summaryConfirmed: confirmed,
        summaryPartial: partial,
        summaryDeclined: declined,
        summaryNoResponse: noResponse,
      },
    });
    if (notifyErr) throw notifyErr;
    if ((notified as any)?.success === false) {
      throw new Error((notified as any)?.error || "notify-admin failed");
    }

    try {
      await admin.from("email_send_log").insert({
        message_id: crypto.randomUUID(),
        template_name: "weekly_attendance_summary",
        recipient_email: "admin@margeagolfacademy.com",
        status: "sent",
        metadata: { week_start: weekStart, confirmed: confirmed.length, partial: partial.length, declined: declined.length, no_response: noResponse.length },
      });
    } catch (_) { /* non-blocking */ }

    return new Response(JSON.stringify({
      success: true,
      week_start: weekStart,
      week_end: weekEnd,
      confirmed: confirmed.length,
      partial: partial.length,
      declined: declined.length,
      no_response: noResponse.length,
    }), {
      status: 200, headers: { "Content-Type": "application/json", ...corsHeaders },
    });
  } catch (err: any) {
    console.error("send-weekly-attendance-summary error:", err);
    return new Response(JSON.stringify({ success: false, error: err?.message || String(err) }), {
      status: 500, headers: { "Content-Type": "application/json", ...corsHeaders },
    });
  }
});

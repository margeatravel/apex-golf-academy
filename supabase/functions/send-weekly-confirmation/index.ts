// Sunday 09:00 Cancun: email every student who has lessons next week so
// they can confirm their attendance from the locked public page
// (/confirmar/<token>). One email per student, listing their lessons with
// "Clase N de M · te quedan X" per package. Triggered by pg_cron
// (see supabase/migrations/20261130134500_weekly_attendance_confirmation.sql).
//
// Before sending, it invokes generate-recurring-lessons (bulk, best effort)
// so next week's lessons exist even if generation lagged. Lessons are only
// emailed when they exist as rows — the sender never invents a lesson.
//
// Recipients per student: the student's own email (placeholder @placeholder.sc
// addresses are skipped — managed children without a real email) + their
// parents (family_links + managed_by). The token belongs to the student, so
// the page shows exactly that student's lessons.
//
// TEST MODE: POST { "test": true, "student_id": "<uuid>", "test_email": "..." }
// sends ONE email to test_email only, for that student only, with subject
// prefix "[PRUEBA] ". It creates/reuses the student's weekly token (so the
// /confirmar link works) but never marks email_sent_at and never logs
// template "weekly_confirmation", so Sunday's real send still goes out
// normally for that student. The test is logged as "weekly_confirmation_test".
//
// MANUAL SEND: POST { "week_start": "2026-11-30" } (must be a Monday) emails
// that week instead of next week — e.g. sending the current week mid-week on
// Santiago's request. Same auth (internal cron token or service role). Test
// mode accepts week_start too.
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.2";
import { getStudentEmailSettings, shouldSend, bccList, t, formatLessonType, formatLessonDate } from "../_shared/student-email-settings.ts";

const RESEND_API_URL = "https://api.resend.com/emails";
const APP_URL = "https://margeagolfacademy.com";
const FROM = "Margea Golf Academy <admin@margeagolfacademy.com>";
const REPLY_TO = "admin@margeagolfacademy.com";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const escapeHtml = (s: string) =>
  String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

interface BrandedEmailOpts {
  preheader?: string;
  icon: string;
  title: string;
  subtitle?: string;
  greeting?: string;
  intro?: string;
  detailsHtml?: string;
  bodyHtml?: string;
  ctaText?: string;
  ctaHref?: string;
  closingHtml?: string;
}

function brandedEmail(opts: BrandedEmailOpts): string {
  const {
    preheader = "", icon, title, subtitle = "", greeting = "", intro = "",
    detailsHtml = "", bodyHtml = "", ctaText, ctaHref, closingHtml = "",
  } = opts;

  const cta = ctaText && ctaHref
    ? `
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:28px 0;">
      <tr><td align="center">
        <a href="${ctaHref}" style="display:inline-block;background:#EF9F27;color:#0e2410;padding:14px 32px;text-decoration:none;border-radius:8px;font-weight:700;font-size:15px;letter-spacing:.2px;font-family:Arial,Helvetica,sans-serif;">
          ${escapeHtml(ctaText)} →
        </a>
      </td></tr>
    </table>`
    : "";

  const detailsCard = detailsHtml
    ? `<div style="background:rgba(255,255,255,0.07);border:1px solid rgba(239,159,39,0.18);border-radius:12px;padding:22px 22px;margin:22px 0;">${detailsHtml}</div>`
    : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width,initial-scale=1.0" />
<title>Margea Golf Academy</title>
</head>
<body style="margin:0;padding:0;background-color:#0e2410;font-family:Arial,Helvetica,sans-serif;color:#f5f0e8;">
${preheader ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:#0e2410;">${escapeHtml(preheader)}</div>` : ""}
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#0e2410;padding:32px 16px;">
  <tr><td align="center">
    <table role="presentation" width="600" cellspacing="0" cellpadding="0" style="max-width:600px;width:100%;background-color:#1a2e1c;border-radius:16px;overflow:hidden;box-shadow:0 8px 32px rgba(0,0,0,0.4);">
      <tr><td style="background:linear-gradient(135deg,#1a3a1c 0%,#0d2410 100%);padding:34px 32px;text-align:center;border-bottom:1px solid rgba(239,159,39,0.25);">
        <p style="margin:0;color:#EF9F27;font-size:11px;font-weight:700;letter-spacing:2px;text-transform:uppercase;">Margea Golf Academy</p>
        <h1 style="margin:6px 0 0;color:#ffffff;font-size:24px;font-weight:700;letter-spacing:-.3px;">⛳ Elevate Your Game</h1>
      </td></tr>
      <tr><td style="padding:36px 32px 28px;">
        <div style="text-align:center;margin-bottom:22px;">
          <div style="font-size:44px;line-height:1;margin-bottom:8px;">${icon}</div>
          <h2 style="margin:0;color:#EF9F27;font-size:22px;font-weight:700;letter-spacing:-.2px;">${escapeHtml(title)}</h2>
          ${subtitle ? `<p style="margin:6px 0 0;color:rgba(245,240,232,0.65);font-size:14px;">${escapeHtml(subtitle)}</p>` : ""}
        </div>
        ${greeting ? `<p style="margin:0 0 14px;color:#f5f0e8;font-size:15px;line-height:1.6;">${escapeHtml(greeting)}</p>` : ""}
        ${intro ? `<p style="margin:0 0 18px;color:#f5f0e8;font-size:15px;line-height:1.7;">${intro}</p>` : ""}
        ${detailsCard}
        ${bodyHtml}
        ${cta}
        ${closingHtml ? `<p style="margin:18px 0 0;color:rgba(245,240,232,0.85);font-size:14px;line-height:1.7;">${closingHtml}</p>` : ""}
      </td></tr>
      <tr><td style="background:#0d2410;padding:22px 32px;text-align:center;border-top:1px solid rgba(239,159,39,0.18);">
        <p style="margin:0;color:rgba(245,240,232,0.55);font-size:12px;line-height:1.6;">
          Margea Golf Academy · <a href="mailto:admin@margeagolfacademy.com" style="color:#EF9F27;text-decoration:none;">admin@margeagolfacademy.com</a>
        </p>
        <p style="margin:6px 0 0;color:rgba(245,240,232,0.35);font-size:11px;">© ${new Date().getFullYear()} Margea Golf Academy</p>
      </td></tr>
    </table>
  </td></tr>
</table>
</body></html>`;
}

const cardRow = (label: string, value: string) => `
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 8px;">
    <tr>
      <td style="color:rgba(245,240,232,0.55);font-size:12px;text-transform:uppercase;letter-spacing:.6px;padding:4px 0;">${escapeHtml(label)}</td>
      <td align="right" style="color:#f5f0e8;font-size:14px;font-weight:600;padding:4px 0;">${value}</td>
    </tr>
  </table>`;

function todayInCancun(): string {
  // Cancun is UTC-5 year-round (no DST). Format YYYY-MM-DD.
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

function isRealEmail(e?: string | null): e is string {
  return !!e && e.includes("@") && !e.endsWith("@placeholder.sc");
}

// Same formula as computePackageCounts (src/lib/lessonPackageUsage.ts):
// used = completed/no_show linked lessons (Playing Lesson / Campo = 2 slots).
const weightOf = (t?: string | null) =>
  ["Campo", "Playing Lesson", "Field Lesson"].includes(t || "") ? 2 : 1;

const sortKey = (l: any) =>
  `${l.lesson_date}|${String(l.lesson_time || "00:00").slice(0, 5)}|${l.id}`;

serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const resendApiKey = Deno.env.get("RESEND_API_KEY");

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
        .eq("name", "weekly_confirmation_send")
        .maybeSingle();
      if (tokenRow?.token && tokenRow.token === presented) authorized = true;
    }
  }
  if (!authorized) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401, headers: { "Content-Type": "application/json", ...corsHeaders },
    });
  }

  if (!resendApiKey) {
    return new Response(JSON.stringify({ success: false, error: "RESEND_API_KEY not configured" }), {
      status: 500, headers: { "Content-Type": "application/json", ...corsHeaders },
    });
  }

  const admin = createClient(supabaseUrl, serviceKey);
  const today = todayInCancun();

  // Test mode (see header): one student, one email to test_email only.
  const body = await req.json().catch(() => ({}));
  const isTest = body?.test === true;
  const testStudentId = isTest ? String(body?.student_id || "").trim() : "";
  const testEmail = isTest ? String(body?.test_email || "").trim() : "";
  if (isTest && (!testStudentId || !isRealEmail(testEmail))) {
    return new Response(JSON.stringify({ success: false, test: true, error: "test mode requires a valid student_id and test_email" }), {
      status: 400, headers: { "Content-Type": "application/json", ...corsHeaders },
    });
  }
  const testInfo = () => (isTest ? { test: true, student_id: testStudentId, sent_to: testEmail } : {});

  // Week to cover, Monday -> Sunday (Cancun wall-clock dates).
  // Default: next week (the Sunday 09:00 cron). Manual send: pass
  // { "week_start": "YYYY-MM-DD" } (must be a Monday) to email a different
  // week — e.g. the current week, sent mid-week on Santiago's request.
  const manualWeekStart = typeof body?.week_start === "string" ? body.week_start.trim() : "";
  let weekStart: string;
  if (manualWeekStart) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(manualWeekStart)) {
      return new Response(JSON.stringify({ success: false, error: "week_start must be YYYY-MM-DD" }), {
        status: 400, headers: { "Content-Type": "application/json", ...corsHeaders },
      });
    }
    if (new Date(`${manualWeekStart}T12:00:00-05:00`).getDay() !== 1) {
      return new Response(JSON.stringify({ success: false, error: "week_start must be a Monday" }), {
        status: 400, headers: { "Content-Type": "application/json", ...corsHeaders },
      });
    }
    weekStart = manualWeekStart;
  } else {
    const dow = new Date(`${today}T12:00:00-05:00`).getDay(); // 0=Sun..6=Sat
    const daysUntilMonday = ((8 - dow) % 7) || 7;
    weekStart = addDays(today, daysUntilMonday);
  }
  const weekEnd = addDays(weekStart, 6);
  const expiresAt = `${weekEnd}T23:59:59-05:00`;

  // Gate via student email settings (test mode always sends).
  const settings = await getStudentEmailSettings(admin);
  if (!isTest && !shouldSend(settings, "weekly_confirmation")) {
    return new Response(JSON.stringify({ success: true, skipped: "disabled", week_start: weekStart, sent: 0 }), {
      status: 200, headers: { "Content-Type": "application/json", ...corsHeaders },
    });
  }
  const lang = settings.language;

  let sent = 0;
  let skipped = 0;
  const errors: Array<{ student_id: string; error: string }> = [];

  try {
    // Best effort: make sure next week's lessons exist before emailing.
    // generate-recurring-lessons normally runs at slot creation, so this is
    // only a safety net — a failure here must not block the emails.
    try {
      const genResp = await fetch(`${supabaseUrl}/functions/v1/generate-recurring-lessons`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${serviceKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({}),
        signal: AbortSignal.timeout(45000),
      });
      if (!genResp.ok) console.warn("send-weekly-confirmation: generate-recurring-lessons returned", genResp.status);
    } catch (e: any) {
      console.warn("send-weekly-confirmation: generate-recurring-lessons failed, continuing:", e?.message || String(e));
    }

    // Next week's scheduled lessons (not skipped).
    const { data: lessons, error: lessonsErr } = await admin
      .from("lessons")
      .select("id, student_id, package_id, lesson_date, lesson_time, lesson_type, duration_minutes, status, skipped")
      .gte("lesson_date", weekStart)
      .lte("lesson_date", weekEnd)
      .eq("status", "scheduled")
      .eq("skipped", false);

    if (lessonsErr) throw lessonsErr;
    if (!lessons || lessons.length === 0) {
      return new Response(JSON.stringify({ success: true, ...testInfo(), week_start: weekStart, week_end: weekEnd, sent: 0, skipped: 0, note: isTest ? "no lessons next week for this student" : "no lessons next week" }), {
        status: 200, headers: { "Content-Type": "application/json", ...corsHeaders },
      });
    }

    const lessonIds = lessons.map((l: any) => l.id);

    // Attendees per lesson (joint lessons have several; backfilled for all).
    const { data: attendeeRows } = await admin
      .from("lesson_attendees")
      .select("lesson_id, student_id")
      .in("lesson_id", lessonIds);
    const attendeesByLesson = new Map<string, string[]>();
    for (const r of attendeeRows || []) {
      const arr = attendeesByLesson.get(r.lesson_id) || [];
      if (!arr.includes(r.student_id)) arr.push(r.student_id);
      attendeesByLesson.set(r.lesson_id, arr);
    }

    // Group lessons per student (each attendee gets their own email + token).
    const lessonsByStudent = new Map<string, any[]>();
    for (const l of lessons) {
      const attendees = attendeesByLesson.get(l.id) || (l.student_id ? [l.student_id] : []);
      for (const sid of attendees) {
        const arr = lessonsByStudent.get(sid) || [];
        arr.push(l);
        lessonsByStudent.set(sid, arr);
      }
    }
    for (const arr of lessonsByStudent.values()) {
      arr.sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
    }

    // Test mode: the student must have lessons next week, or there is
    // nothing to preview.
    if (isTest && !(lessonsByStudent.get(testStudentId) || []).length) {
      return new Response(JSON.stringify({ success: true, ...testInfo(), week_start: weekStart, week_end: weekEnd, sent: 0, skipped: 0, note: "no lessons next week for this student" }), {
        status: 200, headers: { "Content-Type": "application/json", ...corsHeaders },
      });
    }

    // Package progress per package: used + chronological position of each
    // scheduled lesson, so the email can say "Clase N de M · te quedan X".
    const pkgIds = Array.from(new Set(lessons.map((l: any) => l.package_id).filter(Boolean)));
    const pkgById = new Map<string, any>();
    const linkedByPkg = new Map<string, any[]>();
    if (pkgIds.length > 0) {
      const [{ data: pkgs }, { data: linked }] = await Promise.all([
        admin.from("class_packages").select("id, package_size, package_name, classes_used, classes_remaining").in("id", pkgIds),
        admin.from("lessons").select("id, package_id, status, lesson_type, lesson_date, lesson_time").in("package_id", pkgIds),
      ]);
      for (const p of pkgs || []) pkgById.set(p.id, p);
      for (const l of linked || []) {
        const arr = linkedByPkg.get(l.package_id) || [];
        arr.push(l);
        linkedByPkg.set(l.package_id, arr);
      }
    }
    const packageLineFor = (lesson: any): string | null => {
      if (!lesson.package_id) return null;
      const pkg = pkgById.get(lesson.package_id);
      if (!pkg) return null;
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
      if (size <= 0) return null;
      const scheduled = linked
        .filter((l: any) => l.status === "scheduled")
        .sort((a: any, b: any) => sortKey(a).localeCompare(sortKey(b)));
      let before = 0;
      for (const s of scheduled) {
        if (s.id === lesson.id) break;
        before += weightOf(s.lesson_type);
      }
      const number = used + before + 1;
      const remainingAfter = Math.max(0, size - used - before - weightOf(lesson.lesson_type));
      return t(lang, "weekly_confirm_lesson_line")
        .replace("{n}", String(Math.min(number, size)))
        .replace("{m}", String(size))
        .replace("{x}", String(remainingAfter));
    };

    // Profiles for every student with lessons next week.
    const studentIds = Array.from(lessonsByStudent.keys());
    const { data: profiles } = await admin
      .from("profiles")
      .select("id, email, full_name, is_managed, managed_by")
      .in("id", studentIds);
    const profileById = new Map<string, any>((profiles || []).map((p: any) => [p.id, p]));

    // Parents per student (family_links + managed_by).
    const { data: linkRows } = await admin
      .from("family_links")
      .select("parent_user_id, child_user_id")
      .in("child_user_id", studentIds);
    const parentIdsByStudent = new Map<string, string[]>();
    for (const r of linkRows || []) {
      const arr = parentIdsByStudent.get(r.child_user_id) || [];
      if (!arr.includes(r.parent_user_id)) arr.push(r.parent_user_id);
      parentIdsByStudent.set(r.child_user_id, arr);
    }
    const allParentIds = Array.from(new Set([
      ...Array.from(parentIdsByStudent.values()).flat(),
      ...studentIds.map((id) => profileById.get(id)?.managed_by).filter(Boolean),
    ]));
    const parentEmailById = new Map<string, string>();
    if (allParentIds.length > 0) {
      const { data: parents } = await admin
        .from("profiles")
        .select("id, email")
        .in("id", allParentIds);
      for (const p of parents || []) {
        if (isRealEmail(p.email)) parentEmailById.set(p.id, p.email);
      }
    }

    // Test mode processes only the one student; the real run processes all.
    for (const studentId of isTest ? [testStudentId] : studentIds) {
      try {
        const studentLessons = lessonsByStudent.get(studentId) || [];
        if (studentLessons.length === 0) { skipped++; continue; }

        // Idempotency: one email per student per week. Test mode never
        // skips on email_sent_at (it never sets it either) so the real
        // Sunday send still goes out for this student.
        const { data: existingToken } = await admin
          .from("weekly_confirmation_tokens")
          .select("id, token, email_sent_at")
          .eq("student_id", studentId)
          .eq("week_start", weekStart)
          .maybeSingle();
        if (!isTest && existingToken?.email_sent_at) { skipped++; continue; }

        const profile = profileById.get(studentId);
        const displayName = (profile?.full_name || "").split(" ")[0] || "there";

        // Recipients: test mode = test_email ONLY (no student, no parents,
        // no BCC). Otherwise the student (if they have a real email) + parents.
        const recipients: string[] = isTest ? [testEmail] : [];
        if (!isTest) {
          if (isRealEmail(profile?.email)) recipients.push(profile.email);
          for (const pid of parentIdsByStudent.get(studentId) || []) {
            const e = parentEmailById.get(pid);
            if (e && !recipients.includes(e)) recipients.push(e);
          }
          const managedBy = profile?.managed_by as string | undefined;
          if (managedBy) {
            const e = parentEmailById.get(managedBy);
            if (e && !recipients.includes(e)) recipients.push(e);
          }
        }
        if (recipients.length === 0) { skipped++; continue; }

        // Token (reuse the existing one if the cron retries before sending).
        let token: string;
        let tokenId: string;
        if (existingToken) {
          token = existingToken.token;
          tokenId = existingToken.id;
        } else {
          token = crypto.randomUUID().replace(/-/g, "");
          const { data: inserted, error: tokenErr } = await admin
            .from("weekly_confirmation_tokens")
            .insert({
              token,
              student_id: studentId,
              week_start: weekStart,
              expires_at: expiresAt,
            })
            .select("id")
            .single();
          if (tokenErr) throw tokenErr;
          tokenId = inserted.id;
        }

        const detailsHtml = studentLessons.map((l: any) => {
          const { date, time } = formatLessonDate(lang, l.lesson_date, String(l.lesson_time));
          const line = packageLineFor(l);
          const value = `${date} · ${time}${line ? ` · ${line}` : ""}`;
          return cardRow(
            `${formatLessonType(lang, l.lesson_type)} · ${l.duration_minutes || 60} min`,
            value,
          );
        }).join("");

        const weekLabel = lang === "es"
          ? `Semana del ${formatLessonDate(lang, weekStart, "12:00").date}`
          : `Week of ${formatLessonDate(lang, weekStart, "12:00").date}`;
        const html = brandedEmail({
          preheader: t(lang, "subj_weekly_confirm"),
          icon: "✅",
          title: t(lang, "weekly_confirm_title"),
          subtitle: weekLabel,
          greeting: lang === "es" ? `Hola ${displayName},` : `Hi ${displayName},`,
          intro: t(lang, "weekly_confirm_intro"),
          detailsHtml,
          ctaText: t(lang, "weekly_confirm_cta"),
          ctaHref: `${APP_URL}/confirmar/${token}`,
          closingHtml: t(lang, "weekly_confirm_close"),
        });

        const subject = isTest
          ? `[PRUEBA] ${t(lang, "subj_weekly_confirm")}`
          : t(lang, "subj_weekly_confirm");
        const resp = await fetch(RESEND_API_URL, {
          method: "POST",
          headers: { Authorization: `Bearer ${resendApiKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            from: FROM,
            reply_to: REPLY_TO,
            to: recipients,
            // Test mode: no BCC (undefined is dropped by JSON.stringify).
            bcc: isTest ? undefined : bccList(settings, "weekly_confirmation"),
            subject,
            html,
          }),
        });
        const data = await resp.json();
        if (!resp.ok) throw new Error(data?.message || "Resend send failed");

        // Test mode: never mark email_sent_at — Sunday's real send must
        // still go out for this student.
        if (!isTest) {
          await admin
            .from("weekly_confirmation_tokens")
            .update({ email_sent_at: new Date().toISOString() })
            .eq("id", tokenId);
        }

        try {
          await admin.from("email_send_log").insert({
            message_id: data?.id || crypto.randomUUID(),
            // Test mode logs under a different template so it can never
            // interfere with the real send's idempotency.
            template_name: isTest ? "weekly_confirmation_test" : "weekly_confirmation",
            recipient_email: recipients.join(","),
            status: "sent",
            metadata: {
              subject,
              student_id: studentId,
              week_start: weekStart,
              lesson_ids: studentLessons.map((l: any) => l.id),
              ...(isTest ? { test: true } : {}),
            },
          });
        } catch (_) { /* non-blocking */ }

        sent++;
      } catch (e: any) {
        errors.push({ student_id: studentId, error: e?.message || String(e) });
      }
    }

    return new Response(JSON.stringify({ success: true, ...testInfo(), week_start: weekStart, week_end: weekEnd, sent, skipped, errors }), {
      status: 200, headers: { "Content-Type": "application/json", ...corsHeaders },
    });
  } catch (err: any) {
    console.error("send-weekly-confirmation error:", err);
    return new Response(JSON.stringify({ success: false, error: err?.message || String(err) }), {
      status: 500, headers: { "Content-Type": "application/json", ...corsHeaders },
    });
  }
});

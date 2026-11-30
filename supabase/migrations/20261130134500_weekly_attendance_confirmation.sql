-- Weekly attendance confirmation (Santiago, 30 Nov 2026).
--
-- Sunday 09:00 Cancun email -> every student with lessons next week gets a
-- link to a locked public page (/confirmar/<token>) where they confirm which
-- of next week's lessons they will attend (one, both, or none). Sunday 21:00
-- Cancun the coach gets one summary email (who confirmed, who declined, who
-- did not answer). Unconfirmed lessons stay booked (flagged "Sin confirmar"
-- on the coach calendar); an explicit "No voy" cancels the lesson so the
-- slot frees up.
--
-- NOTE on project URL: the older cron jobs (0004 etc.) point at the OLD
-- project ref rlynhhrriskauwvfczkx.supabase.co. The live project is
-- qitqwtuqcgyedgqcyojq (VITE_SUPABASE_URL) — the jobs below use the live ref.
-- APPLY VIA THE SUPABASE DASHBOARD SQL EDITOR (like the other cron jobs).
-- Edge functions (send-weekly-confirmation, confirm-attendance,
-- send-weekly-attendance-summary) must be deployed separately, with
-- verify_jwt = false in supabase/config.toml.

-- One row per student per lesson: joint lessons (lesson_attendees) have
-- several students per lesson, so a single column on lessons could not hold
-- each student's answer.
create table if not exists public.lesson_confirmations (
  id uuid primary key default gen_random_uuid(),
  lesson_id uuid not null references public.lessons (id) on delete cascade,
  student_id uuid not null references public.profiles (id) on delete cascade,
  status text not null check (status in ('confirmed', 'declined')),
  responded_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (lesson_id, student_id)
);

alter table public.lesson_confirmations enable row level security;

-- Coach/admin read: the Live Calendar chip + lesson detail read these with
-- the coach's own JWT. Students read only their own rows; family parents
-- read their children's rows.
drop policy if exists "Admins and coaches can view confirmations" on public.lesson_confirmations;
create policy "Admins and coaches can view confirmations"
  on public.lesson_confirmations for select to authenticated
  using (
    has_role(auth.uid(), 'admin')
    or exists (
      select 1 from public.lessons l
      where l.id = lesson_confirmations.lesson_id
        and l.coach_id = auth.uid()
    )
    or lesson_confirmations.student_id = auth.uid()
    or is_family_parent_of(auth.uid(), lesson_confirmations.student_id)
  );

-- One token per student per week. The token identifies the student on the
-- public confirm page; it expires when that week ends (Sunday 23:59 Cancun).
create table if not exists public.weekly_confirmation_tokens (
  id uuid primary key default gen_random_uuid(),
  token text not null unique,
  student_id uuid not null references public.profiles (id) on delete cascade,
  week_start date not null,
  expires_at timestamptz not null,
  email_sent_at timestamptz,
  used_at timestamptz,
  created_at timestamptz not null default now(),
  unique (student_id, week_start)
);

alter table public.weekly_confirmation_tokens enable row level security;
-- No policies: only service_role (edge functions) reads/writes tokens.
-- The public confirm page goes through the confirm-attendance function.

-- Cron tokens (same pattern as 0004).
insert into public.internal_cron_tokens (name)
values ('weekly_confirmation_send'), ('weekly_attendance_summary')
on conflict (name) do nothing;

-- Sunday 09:00 America/Cancun (UTC-5, no DST) = 14:00 UTC Sunday.
select cron.unschedule('send-weekly-confirmation')
where exists (select 1 from cron.job where jobname = 'send-weekly-confirmation');

select cron.schedule(
  'send-weekly-confirmation',
  '0 14 * * 0',
  $$
  select net.http_post(
    url := 'https://qitqwtuqcgyedgqcyojq.supabase.co/functions/v1/send-weekly-confirmation',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select token from public.internal_cron_tokens where name = 'weekly_confirmation_send')
    ),
    body := jsonb_build_object('triggered_at', now()),
    timeout_milliseconds := 55000
  );
  $$
);

-- Sunday 21:00 America/Cancun = Monday 02:00 UTC: summary of the week's responses.
select cron.unschedule('send-weekly-attendance-summary')
where exists (select 1 from cron.job where jobname = 'send-weekly-attendance-summary');

select cron.schedule(
  'send-weekly-attendance-summary',
  '0 2 * * 1',
  $$
  select net.http_post(
    url := 'https://qitqwtuqcgyedgqcyojq.supabase.co/functions/v1/send-weekly-attendance-summary',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select token from public.internal_cron_tokens where name = 'weekly_attendance_summary')
    ),
    body := jsonb_build_object('triggered_at', now()),
    timeout_milliseconds := 55000
  );
  $$
);

-- Grants (30 Nov 2026 fix): tables created by raw SQL get no automatic
-- grants — without these, the service-role edge functions get
-- "permission denied" on the new tables (found by the test invocation).
-- service_role reads/writes both tables; authenticated users only read
-- their own confirmations through the RLS policy above.
grant select, insert, update, delete on public.lesson_confirmations to service_role;
grant select, insert, update, delete on public.weekly_confirmation_tokens to service_role;
grant select on public.lesson_confirmations to authenticated;

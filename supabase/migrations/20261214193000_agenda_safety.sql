-- Agenda safety: anti-double-booking + claim/change-request anti-forgery.
-- Margea Golf Academy, 14 Dec 2026. NOT applied by this change; review the
-- pre-checks below against the LIVE database before applying.
--
-- Scope (only these four things; the rest of the agenda report is separate):
--   1. lessons: exclusion constraint so one coach cannot hold two overlapping
--      occupying lessons (btree_gist). Joint lessons are ONE lessons row with
--      several lesson_attendees (20261127140000), so they are unaffected.
--      Interleaved every-N-weeks slots generate lessons on different dates,
--      so they are unaffected too.
--   2. lessons: unique (recurring_slot_id, lesson_date) for non-cancelled,
--      non-draft rows, so a generator re-run cannot duplicate an occurrence.
--   3. fixed_schedule_slots: a student claiming directly through PostgREST
--      can no longer change day/time/coach/duration/type/date, claim for
--      someone else, or skip the plan + weekly-schedule limit. The same
--      guard validates service_role claims (claim-recurring-slot), so the
--      limit holds even if an edge function is bypassed or regresses.
--   4. recurring_slot_change_requests: plan_at_request and target_* are
--      derived server-side; current_slot_* must belong to the requesting
--      student; a student can only cancel their own pending request and
--      cannot rewrite any other field while doing so.
--
-- Defensive behaviour: if existing data would violate (1) or (2), this
-- migration ABORTS with a count and changes nothing (the Supabase CLI wraps
-- each migration in a transaction; if applying manually in the SQL editor,
-- wrap the whole file in BEGIN; ... COMMIT; to get the same guarantee).
-- It never deletes or rewrites lessons.
-- Resolve the rows manually (cancel/merge the duplicate), then re-apply.
--
-- ── PRE-CHECKS: run these in the SQL editor BEFORE applying ────────────────
-- (a) Overlapping occupying lessons per coach (must return 0 rows):
--   select a.id, b.id, a.coach_id, a.lesson_date, a.lesson_time,
--          a.duration_minutes, a.lesson_type, a.student_id,
--          b.lesson_time, b.duration_minutes, b.lesson_type, b.student_id
--   from public.lessons a join public.lessons b
--     on a.coach_id = b.coach_id and a.id < b.id
--    and a.lesson_date = b.lesson_date
--   where a.coach_id is not null
--     and a.lesson_date is not null and a.lesson_time is not null
--     and b.lesson_time is not null
--     and (a.status is null or a.status = 'scheduled')
--     and (b.status is null or b.status = 'scheduled')
--     and coalesce(a.skipped,false) = false
--     and coalesce(b.skipped,false) = false
--     and coalesce(a.ar_status,'active') = 'active'
--     and coalesce(b.ar_status,'active') = 'active'
--     and tsrange(a.lesson_date + a.lesson_time,
--                 a.lesson_date + a.lesson_time + make_interval(mins =>
--                   case when a.lesson_type in ('Playing Lesson','Campo','Field Lesson') then 120
--                        when a.duration_minutes > 0 then a.duration_minutes else 60 end), '[)')
--      && tsrange(b.lesson_date + b.lesson_time,
--                 b.lesson_date + b.lesson_time + make_interval(mins =>
--                   case when b.lesson_type in ('Playing Lesson','Campo','Field Lesson') then 120
--                        when b.duration_minutes > 0 then b.duration_minutes else 60 end), '[)');
-- (b) Duplicate occurrence per recurring slot + date (must return 0 rows):
--   select recurring_slot_id, lesson_date, count(*), array_agg(id)
--   from public.lessons
--   where recurring_slot_id is not null and lesson_date is not null
--     and coalesce(ar_status,'active') = 'active'
--     and (status is null or status <> 'cancelled')
--   group by 1,2 having count(*) > 1;
-- (c) Occupying lessons with no coach (not covered by the constraint;
--     backfill coach_id before relying on it):
--   select count(*) from public.lessons
--   where coach_id is null and lesson_date is not null
--     and (status is null or status = 'scheduled')
--     and coalesce(skipped,false) = false
--     and coalesce(ar_status,'active') = 'active';
-- (d) Pending change requests that look forged (plan/target/current slot
--     not matching reality; review before approving any of them):
--   select r.id, r.student_id, r.plan_at_request, r.request_type,
--          r.current_slot_kind, r.current_slot_id, r.target_slot_id
--   from public.recurring_slot_change_requests r
--   left join public.fixed_schedule_slots t on t.id = r.target_slot_id
--   where r.status = 'pending' and (
--     t.id is null or t.day_of_week <> r.target_weekday
--     or t.start_time <> r.target_start_time
--     or (r.current_slot_kind = 'fixed' and not exists (
--           select 1 from public.fixed_schedule_slots f
--           where f.id = r.current_slot_id and f.student_id = r.student_id))
--     or (r.current_slot_kind = 'recurring' and not exists (
--           select 1 from public.recurring_lesson_slots s
--           where s.id = r.current_slot_id and s.student_id = r.student_id))
--   );
-- (e) Claimed fixed slots with no matching recurring slot (the known
--     claim-recurring-slot service_role gap; informational only):
--   select f.id, f.student_id, f.day_of_week, f.start_time
--   from public.fixed_schedule_slots f
--   where f.student_id is not null and f.specific_date is null
--     and not exists (select 1 from public.recurring_lesson_slots s
--                     where s.student_id = f.student_id and s.is_active
--                       and s.weekday = f.day_of_week
--                       and s.start_time = f.start_time);
-- ────────────────────────────────────────────────────────────────────────────

-- btree_gist provides the GiST equality opclass for uuid used by the
-- exclusion constraint. On Supabase it is an available/trusted extension.
do $$
begin
  if not exists (select 1 from pg_extension where extname = 'btree_gist') then
    if not exists (select 1 from pg_available_extensions where name = 'btree_gist') then
      raise exception 'agenda_safety: btree_gist is not available on this database; cannot add the lessons exclusion constraint';
    end if;
    if exists (select 1 from pg_namespace where nspname = 'extensions') then
      execute 'create extension btree_gist with schema extensions';
    else
      execute 'create extension btree_gist';
    end if;
  end if;
end $$;

-- So the uuid GiST opclass resolves whether btree_gist lives in public or
-- in the extensions schema. Everything below is schema-qualified.
set search_path to public, extensions, pg_catalog;

-- Columns this migration relies on. Most already exist (see types.ts); the
-- IF NOT EXISTS guards cover the drizzle-only / later columns so a replay
-- that only ran supabase/migrations does not fail halfway.
alter table public.lessons
  add column if not exists coach_id uuid,
  add column if not exists skipped boolean not null default false,
  add column if not exists ar_status text not null default 'active';
alter table public.recurring_lesson_slots
  add column if not exists coach_id uuid;
alter table public.fixed_schedule_slots
  add column if not exists coach_id uuid,
  add column if not exists lesson_type text not null default 'Range',
  add column if not exists specific_date date;

-- ── Helpers (private; not callable through PostgREST) ──────────────────────

-- Effective duration, mirroring claim-recurring-slot / generate-recurring-
-- lessons: Playing/Campo/Field always span 120 minutes, otherwise the stored
-- duration, falling back to 60. Keep in sync with the inline CASE in the
-- exclusion constraint below.
create or replace function public.agenda_effective_duration(
  _duration_minutes integer, _lesson_type text)
returns integer
language sql immutable
set search_path = public
as $$
  select case
    when _lesson_type in ('Playing Lesson', 'Campo', 'Field Lesson') then 120
    when _duration_minutes > 0 then _duration_minutes
    else 60
  end
$$;

-- Effective plan, mirroring public.get_effective_plan (drizzle 0016):
-- active manual override > plan_tier > 'free'. Inlined so this migration
-- does not depend on which migration system created that function.
create or replace function public.agenda_effective_plan(_user_id uuid)
returns text
language sql stable security definer
set search_path = public
as $$
  select lower(btrim(coalesce(
    (select case
       when p.manual_plan_override is not null
            and (p.override_expires_at is null or p.override_expires_at > now())
         then p.manual_plan_override
       else coalesce(p.plan_tier, 'free')
     end
     from public.profiles p where p.id = _user_id),
    'free')))
$$;

-- Max distinct weekly recurring schedules per plan (Santiago, 27 Nov 2026).
create or replace function public.agenda_max_recurring_slots(_plan text)
returns integer
language sql immutable
set search_path = public
as $$
  select case lower(btrim(coalesce(_plan, '')))
    when 'scratch' then 1
    when 'pro' then 2
    when 'apex' then 2
    else 0
  end
$$;

-- Distinct weekly schedules a student already holds: claimed weekly fixed
-- slots + active recurring slots, deduplicated by weekday+start_time (a
-- claimed fixed spot and its mirror recurring slot are ONE schedule).
-- One-off specific_date spots do not count.
create or replace function public.agenda_recurring_schedule_count(_student_id uuid)
returns integer
language sql stable security definer
set search_path = public
as $$
  select count(*)::integer from (
    select day_of_week as weekday, start_time
      from public.fixed_schedule_slots
     where student_id = _student_id and specific_date is null
    union
    select weekday, start_time
      from public.recurring_lesson_slots
     where student_id = _student_id and is_active
  ) schedules
$$;

-- Is the caller allowed to manage slots for this coach (admin, the coach
-- themself, lessons-scope staff, or calendar staff granted by that coach)?
create or replace function public.agenda_is_privileged(_coach_id uuid)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select auth.uid() is not null and (
    exists (select 1 from public.user_roles
             where user_id = auth.uid() and role::text = 'admin')
    or (_coach_id is not null and auth.uid() = _coach_id and exists (
          select 1 from public.user_roles
           where user_id = auth.uid() and role::text = 'coach'))
    or exists (select 1 from public.staff_permissions
                where user_id = auth.uid() and scope = 'lessons')
    or (_coach_id is not null and exists (
          select 1 from public.staff_permissions
           where user_id = auth.uid() and scope = 'calendar'
             and granted_by = _coach_id))
  )
$$;

revoke all on function public.agenda_effective_duration(integer, text) from public, anon, authenticated;
revoke all on function public.agenda_effective_plan(uuid) from public, anon, authenticated;
revoke all on function public.agenda_max_recurring_slots(text) from public, anon, authenticated;
revoke all on function public.agenda_recurring_schedule_count(uuid) from public, anon, authenticated;
revoke all on function public.agenda_is_privileged(uuid) from public, anon, authenticated;

-- Caller role as seen through PostgREST. NOTE: inside a SECURITY DEFINER
-- trigger current_user is the function owner (postgres), so it must never
-- be used to decide who is calling; the JWT role claim is the truth.
-- Direct DB connections (SQL editor / migrations) carry no JWT claims and
-- fall back to session_user.
create or replace function public.agenda_caller_role()
returns text
language plpgsql stable security definer
set search_path = public
as $$
declare
  v_role text;
begin
  begin
    v_role := auth.role();
  exception when undefined_function then
    v_role := null;
  end;
  if v_role is not null and v_role <> '' then
    return v_role;
  end if;
  v_role := nullif(current_setting('request.jwt.claim.role', true), '');
  if v_role is not null then
    return v_role;
  end if;
  begin
    v_role := (nullif(current_setting('request.jwt.claims', true), '')::jsonb) ->> 'role';
  exception when others then
    v_role := null;
  end;
  if v_role is not null and v_role <> '' then
    return v_role;
  end if;
  return session_user::text;
end;
$$;

revoke all on function public.agenda_caller_role() from public, anon, authenticated;

-- ── 1+2. lessons: anti-double-booking ──────────────────────────────────────

create index if not exists idx_lessons_coach_date_time
  on public.lessons (coach_id, lesson_date, lesson_time)
  where coach_id is not null and lesson_date is not null;

-- Abort (changing nothing) if existing data already violates the rules.
do $$
declare
  v_overlaps bigint;
  v_dupes bigint;
begin
  select count(*) into v_overlaps
  from public.lessons a
  join public.lessons b
    on a.coach_id = b.coach_id and a.id < b.id
   and a.lesson_date = b.lesson_date
  where a.coach_id is not null
    and a.lesson_date is not null and a.lesson_time is not null
    and b.lesson_time is not null
    and (a.status is null or a.status = 'scheduled')
    and (b.status is null or b.status = 'scheduled')
    and coalesce(a.skipped, false) = false
    and coalesce(b.skipped, false) = false
    and coalesce(a.ar_status, 'active') = 'active'
    and coalesce(b.ar_status, 'active') = 'active'
    and tsrange(a.lesson_date + a.lesson_time,
                a.lesson_date + a.lesson_time + make_interval(mins =>
                  public.agenda_effective_duration(a.duration_minutes, a.lesson_type)), '[)')
     && tsrange(b.lesson_date + b.lesson_time,
                b.lesson_date + b.lesson_time + make_interval(mins =>
                  public.agenda_effective_duration(b.duration_minutes, b.lesson_type)), '[)');

  if v_overlaps > 0 then
    raise exception 'agenda_safety: % overlapping occupying lesson pair(s) already exist for the same coach. Run pre-check (a) in the migration header, resolve them manually, then re-apply. Nothing was changed.', v_overlaps;
  end if;

  select count(*) into v_dupes from (
    select 1 from public.lessons
    where recurring_slot_id is not null and lesson_date is not null
      and coalesce(ar_status, 'active') = 'active'
      and (status is null or status <> 'cancelled')
    group by recurring_slot_id, lesson_date
    having count(*) > 1
  ) d;

  if v_dupes > 0 then
    raise exception 'agenda_safety: % recurring slot+date combination(s) already have duplicate lessons. Run pre-check (b) in the migration header, resolve them manually, then re-apply. Nothing was changed.', v_dupes;
  end if;
end $$;

-- One coach, one occupying lesson at a time. Naive local timestamps are
-- exact here: Cancun is fixed UTC-5 with no DST, and lesson_date/lesson_time
-- are already Cancun wall time. (tstzrange via AT TIME ZONE would not be
-- immutable, so it cannot be used in a constraint expression.)
-- Occupying = scheduled (or legacy null status), not skipped, not draft.
-- Completed/no_show/cancelled history is intentionally not constrained.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'lessons_no_coach_overlap'
      and conrelid = 'public.lessons'::regclass
  ) then
    alter table public.lessons
      add constraint lessons_no_coach_overlap
      exclude using gist (
        coach_id with =,
        tsrange(
          lesson_date + lesson_time,
          lesson_date + lesson_time + make_interval(mins =>
            case when lesson_type in ('Playing Lesson', 'Campo', 'Field Lesson') then 120
                 when duration_minutes > 0 then duration_minutes
                 else 60 end),
          '[)'
        ) with &&
      )
      where (
        coach_id is not null
        and lesson_date is not null
        and lesson_time is not null
        and (status is null or status = 'scheduled')
        and coalesce(skipped, false) = false
        and coalesce(ar_status, 'active') = 'active'
      );
  end if;
end $$;

comment on constraint lessons_no_coach_overlap on public.lessons is
  'Agenda safety 2026-12-14: a coach cannot hold two overlapping scheduled lessons. Joint lessons are one row + lesson_attendees.';

-- One occurrence per recurring slot per date (cancelled/draft rows excluded
-- so a cancelled occurrence can be re-created deliberately, but a skipped
-- occurrence still blocks silent resurrection by the generator).
create unique index if not exists lessons_recurring_slot_date_uidx
  on public.lessons (recurring_slot_id, lesson_date)
  where recurring_slot_id is not null
    and lesson_date is not null
    and coalesce(ar_status, 'active') = 'active'
    and (status is null or status <> 'cancelled');

-- ── 3. fixed_schedule_slots: claim guard ───────────────────────────────────
-- BEFORE UPDATE. The trigger name sorts before fixed_schedule_claim_trigger
-- so this guard validates/normalises the row before the existing claim
-- trigger (which creates the recurring slot + lessons on a direct student
-- claim) runs. Privileged callers (admin / owning coach / staff) and direct
-- database operators (postgres, supabase_admin: SQL editor, migrations)
-- are untouched. Students and service_role claim transitions are validated.
create or replace function public.agenda_guard_fixed_slot_claim()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  v_claimant uuid;
  v_plan text;
  v_max integer;
  v_count integer;
  v_start integer;
  v_end integer;
begin
  -- Direct DB operators: not an app claim path.
  if public.agenda_caller_role() in ('postgres', 'supabase_admin') then
    return new;
  end if;
  if public.agenda_caller_role() not in ('authenticated', 'service_role') then
    raise exception 'agenda_safety: fixed slots can only be claimed by a signed-in student'
      using errcode = '42501';
  end if;

  -- Coach/admin/staff managing their own slots (incl. change-request
  -- approval, which claims/releases slots as the admin).
  if public.agenda_is_privileged(old.coach_id) then
    return new;
  end if;

  -- Everyone else may ONLY claim an open slot for themself (students), or
  -- for the student named in the update (service_role edge function).
  -- Any other update (release, reassign, edit) is rejected here even if a
  -- permissive RLS policy would have allowed it.
  if old.student_id is not null or not old.is_available or new.student_id is null then
    raise exception 'agenda_safety: this fixed slot cannot be modified by a student'
      using errcode = '42501';
  end if;

  v_claimant := new.student_id;
  if auth.uid() is not null and v_claimant <> auth.uid() then
    raise exception 'agenda_safety: a student can only claim a fixed slot for themself'
      using errcode = '42501';
  end if;

  -- The slot itself is immutable during a claim: no changing day, time,
  -- coach, duration, type or date to turn an open spot into a different one.
  if new.id is distinct from old.id
     or new.day_of_week is distinct from old.day_of_week
     or new.start_time is distinct from old.start_time
     or new.duration_minutes is distinct from old.duration_minutes
     or new.lesson_type is distinct from old.lesson_type
     or new.coach_id is distinct from old.coach_id
     or new.specific_date is distinct from old.specific_date
     or new.created_by is distinct from old.created_by
     or new.notes is distinct from old.notes
     or new.created_at is distinct from old.created_at then
    raise exception 'agenda_safety: a claim cannot change the slot day/time/coach/duration/type/date'
      using errcode = '42501';
  end if;

  -- Serialise concurrent claims by the same student so the limit count
  -- below cannot be raced by two simultaneous claims.
  perform pg_advisory_xact_lock(hashtext('agenda_fixed_claim:' || v_claimant::text));

  v_start := extract(hour from old.start_time)::integer * 60
           + extract(minute from old.start_time)::integer;
  v_end := v_start + public.agenda_effective_duration(old.duration_minutes, old.lesson_type);

  if old.specific_date is null then
    -- Weekly recurring spot: plan gate + weekly schedule limit, enforced
    -- in the database (not just in claim-recurring-slot / the UI).
    v_plan := public.agenda_effective_plan(v_claimant);
    v_max := public.agenda_max_recurring_slots(v_plan);
    if v_max = 0 then
      raise exception 'agenda_safety: plan % cannot claim a fixed weekly slot', v_plan
        using errcode = '42501';
    end if;

    v_count := public.agenda_recurring_schedule_count(v_claimant);
    -- Claiming the mirror of a schedule already held does not grow the count.
    if v_count >= v_max and not exists (
      select 1 from public.recurring_lesson_slots s
       where s.student_id = v_claimant and s.is_active
         and s.weekday = old.day_of_week and s.start_time = old.start_time
    ) then
      raise exception 'agenda_safety: recurring schedule limit reached for plan % (% max)', v_plan, v_max
        using errcode = '42501';
    end if;

    -- No claiming over another student's active recurring slot or claimed
    -- weekly fixed slot with the same coach (cadence/pending moves are not
    -- evaluated here; a weekly claim clashes with an every-N-weeks slot on
    -- that slot''s weeks, so it is blocked like claim-recurring-slot does).
    if exists (
      select 1 from public.recurring_lesson_slots s
       where s.is_active and s.student_id <> v_claimant
         and s.weekday = old.day_of_week
         and (old.coach_id is null or s.coach_id = old.coach_id)
         and extract(hour from s.start_time)::integer * 60
             + extract(minute from s.start_time)::integer < v_end
         and v_start < extract(hour from s.start_time)::integer * 60
             + extract(minute from s.start_time)::integer
             + public.agenda_effective_duration(s.duration_minutes, s.lesson_type)
    ) or exists (
      select 1 from public.fixed_schedule_slots f
       where f.id <> old.id and f.student_id is not null
         and f.student_id <> v_claimant and f.specific_date is null
         and f.day_of_week = old.day_of_week
         and (old.coach_id is null or f.coach_id = old.coach_id)
         and extract(hour from f.start_time)::integer * 60
             + extract(minute from f.start_time)::integer < v_end
         and v_start < extract(hour from f.start_time)::integer * 60
             + extract(minute from f.start_time)::integer
             + public.agenda_effective_duration(f.duration_minutes, f.lesson_type)
    ) then
      raise exception 'agenda_safety: this spot overlaps another student''s recurring schedule'
        using errcode = '23P01';
    end if;
  else
    -- One-off specific-date spot: no recurring limit, but it cannot be
    -- claimed over an occupying lesson of the same coach that day.
    if old.coach_id is not null and exists (
      select 1 from public.lessons l
       where l.coach_id = old.coach_id
         and l.lesson_date = old.specific_date
         and l.lesson_time is not null
         and (l.status is null or l.status = 'scheduled')
         and coalesce(l.skipped, false) = false
         and coalesce(l.ar_status, 'active') = 'active'
         and tsrange(l.lesson_date + l.lesson_time,
                     l.lesson_date + l.lesson_time + make_interval(mins =>
                       public.agenda_effective_duration(l.duration_minutes, l.lesson_type)), '[)')
          && tsrange(old.specific_date + old.start_time,
                     old.specific_date + old.start_time + make_interval(mins =>
                       public.agenda_effective_duration(old.duration_minutes, old.lesson_type)), '[)')
    ) then
      raise exception 'agenda_safety: this spot overlaps an existing lesson'
        using errcode = '23P01';
    end if;
  end if;

  -- Normalise the claim bookkeeping; the caller cannot leave the slot
  -- looking available or backdate the claim.
  new.is_available := false;
  new.claimed_at := now();
  new.updated_at := now();
  return new;
end;
$$;

revoke all on function public.agenda_guard_fixed_slot_claim() from public, anon, authenticated;

drop trigger if exists agenda_safety_fixed_claim_guard on public.fixed_schedule_slots;
create trigger agenda_safety_fixed_claim_guard
  before update on public.fixed_schedule_slots
  for each row execute function public.agenda_guard_fixed_slot_claim();

-- Tighten the student claim policy to match the guard (the guard runs
-- before RLS WITH CHECK is evaluated, so is_available is already false).
drop policy if exists "Students can claim available slots" on public.fixed_schedule_slots;
create policy "Students can claim available slots"
  on public.fixed_schedule_slots
  for update
  to authenticated
  using (is_available = true and student_id is null)
  with check (student_id = auth.uid() and is_available = false);

-- ── 4. recurring_slot_change_requests: anti-forgery guard ──────────────────
-- BEFORE INSERT OR UPDATE. Admins and direct DB operators are untouched
-- (the review queue approves/denies as admin). Students filing a request
-- get plan/target/coach derived from reality, must own the current slot
-- they ask to move, and afterwards may only cancel their own pending
-- request without touching any other field. service_role inserts are
-- derived the same way; service_role updates (future approval path) pass.
create or replace function public.agenda_guard_change_request()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  v_target public.fixed_schedule_slots%rowtype;
  v_plan text;
begin
  if public.agenda_caller_role() in ('postgres', 'supabase_admin') then
    return new;
  end if;
  if public.agenda_caller_role() not in ('authenticated', 'service_role') then
    raise exception 'agenda_safety: change requests require a signed-in student'
      using errcode = '42501';
  end if;
  if auth.uid() is not null and exists (
    select 1 from public.user_roles
     where user_id = auth.uid() and role::text = 'admin'
  ) then
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if public.agenda_caller_role() = 'service_role' then
      return new;
    end if;
    -- Student: cancel own pending request only, nothing else may change.
    if old.student_id <> auth.uid()
       or old.status <> 'pending'
       or new.status <> 'cancelled'
       or new.id is distinct from old.id
       or new.student_id is distinct from old.student_id
       or new.coach_id is distinct from old.coach_id
       or new.request_type is distinct from old.request_type
       or new.current_slot_kind is distinct from old.current_slot_kind
       or new.current_slot_id is distinct from old.current_slot_id
       or new.target_slot_id is distinct from old.target_slot_id
       or new.target_weekday is distinct from old.target_weekday
       or new.target_start_time is distinct from old.target_start_time
       or new.target_duration_minutes is distinct from old.target_duration_minutes
       or new.target_lesson_type is distinct from old.target_lesson_type
       or new.plan_at_request is distinct from old.plan_at_request
       or new.reviewed_by is distinct from old.reviewed_by
       or new.reviewed_at is distinct from old.reviewed_at
       or new.review_note is distinct from old.review_note
       or new.effective_date is distinct from old.effective_date
       or new.created_at is distinct from old.created_at then
      raise exception 'agenda_safety: a student can only cancel their own pending change request'
        using errcode = '42501';
    end if;
    new.updated_at := now();
    return new;
  end if;

  -- INSERT (student or service_role): derive everything forgeable.
  if auth.uid() is not null and new.student_id <> auth.uid() then
    raise exception 'agenda_safety: a change request can only be filed for yourself'
      using errcode = '42501';
  end if;
  if new.status <> 'pending'
     or new.reviewed_by is not null or new.reviewed_at is not null
     or new.review_note is not null or new.effective_date is not null then
    raise exception 'agenda_safety: a new change request must start pending and unreviewed'
      using errcode = '42501';
  end if;

  select * into v_target
    from public.fixed_schedule_slots
   where id = new.target_slot_id;
  if not found or not v_target.is_available or v_target.student_id is not null
     or v_target.specific_date is not null then
    raise exception 'agenda_safety: target slot is not an open weekly fixed slot'
      using errcode = '42501';
  end if;

  -- Target snapshot and coach come from the slot row, never from the client.
  new.target_weekday := v_target.day_of_week;
  new.target_start_time := v_target.start_time;
  new.target_duration_minutes := v_target.duration_minutes;
  new.target_lesson_type := v_target.lesson_type;
  new.coach_id := v_target.coach_id;

  -- Plan comes from the profile, never from the client (no fake Apex).
  v_plan := public.agenda_effective_plan(new.student_id);
  new.plan_at_request := v_plan;

  if new.request_type = 'add_second' then
    if new.current_slot_kind is not null or new.current_slot_id is not null then
      raise exception 'agenda_safety: add_second cannot name a current slot to move'
        using errcode = '42501';
    end if;
    -- Adding a second weekly schedule is Pro/Apex only and still bounded
    -- by the plan limit at request time (approval re-checks it).
    if v_plan not in ('pro', 'apex') then
      raise exception 'agenda_safety: plan % cannot add a second recurring schedule', v_plan
        using errcode = '42501';
    end if;
    if public.agenda_recurring_schedule_count(new.student_id)
         >= public.agenda_max_recurring_slots(v_plan) then
      raise exception 'agenda_safety: recurring schedule limit already reached for plan %', v_plan
        using errcode = '42501';
    end if;
  elsif new.request_type = 'change' then
    -- The slot being moved must be the requester''s own. This is what stops
    -- a forged request from freeing/moving another student''s schedule on
    -- approval.
    if new.current_slot_kind = 'fixed' and new.current_slot_id is not null then
      if not exists (
        select 1 from public.fixed_schedule_slots f
         where f.id = new.current_slot_id
           and f.student_id = new.student_id
           and f.specific_date is null
      ) then
        raise exception 'agenda_safety: current fixed slot does not belong to the requesting student'
          using errcode = '42501';
      end if;
    elsif new.current_slot_kind = 'recurring' and new.current_slot_id is not null then
      if not exists (
        select 1 from public.recurring_lesson_slots s
         where s.id = new.current_slot_id
           and s.student_id = new.student_id
           and s.is_active
      ) then
        raise exception 'agenda_safety: current recurring slot does not belong to the requesting student'
          using errcode = '42501';
      end if;
    else
      raise exception 'agenda_safety: a change request must name the student''s current slot'
        using errcode = '42501';
    end if;
    if new.current_slot_id = new.target_slot_id then
      raise exception 'agenda_safety: target slot is the current slot'
        using errcode = '42501';
    end if;
  else
    raise exception 'agenda_safety: unknown request_type %', new.request_type
      using errcode = '42501';
  end if;

  new.created_at := now();
  new.updated_at := now();
  return new;
end;
$$;

revoke all on function public.agenda_guard_change_request() from public, anon, authenticated;

drop trigger if exists agenda_safety_change_request_guard on public.recurring_slot_change_requests;
create trigger agenda_safety_change_request_guard
  before insert or update on public.recurring_slot_change_requests
  for each row execute function public.agenda_guard_change_request();

-- Tighten the student policies to match the guard.
drop policy if exists "Students can create their own change requests" on public.recurring_slot_change_requests;
create policy "Students can create their own change requests"
  on public.recurring_slot_change_requests
  for insert
  to authenticated
  with check (
    student_id = auth.uid()
    and status = 'pending'
    and reviewed_by is null
    and reviewed_at is null
    and effective_date is null
  );

drop policy if exists "Students can cancel their own pending change requests" on public.recurring_slot_change_requests;
create policy "Students can cancel their own pending change requests"
  on public.recurring_slot_change_requests
  for update
  to authenticated
  using (student_id = auth.uid() and status = 'pending')
  with check (
    student_id = auth.uid()
    and status = 'cancelled'
    and reviewed_by is null
    and reviewed_at is null
    and effective_date is null
  );

reset search_path;

-- Multi-select delete of open times on the coach calendar (Santiago, 27 Dec 2026).
-- "Delete" means this date only: fixed schedules and weekly open spots keep
-- running on every other week, and the day is NOT blocked (no availability
-- block, nothing sent to Google Calendar).
--
-- closed_open_times = weekly open spots taken off one single date. Read by the
-- coach calendar, get-available-slots, book-lesson and apex-ai-availability.
create table if not exists public.closed_open_times (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null references public.profiles (id) on delete cascade,
  closed_date date not null,
  start_time time not null,
  created_at timestamptz not null default now(),
  unique (coach_id, closed_date, start_time)
);

alter table public.closed_open_times enable row level security;

create policy "Admins manage closed open times" on public.closed_open_times
  for all to authenticated
  using (has_role(auth.uid(), 'admin')) with check (has_role(auth.uid(), 'admin'));
create policy "Coaches manage their own closed open times" on public.closed_open_times
  for all to authenticated
  using (coach_id = auth.uid() and is_coach(auth.uid()))
  with check (coach_id = auth.uid() and is_coach(auth.uid()));
create policy "Calendar staff manage granting coach closed open times" on public.closed_open_times
  for all to authenticated
  using (coach_id = staff_access_coach(auth.uid(), 'calendar'))
  with check (coach_id = staff_access_coach(auth.uid(), 'calendar'));

revoke all on public.closed_open_times from anon;
grant select, insert, update, delete on public.closed_open_times to authenticated, service_role;

-- All or nothing. SECURITY INVOKER: the caller's own RLS decides what they can
-- touch. A count mismatch (someone booked or changed a time meanwhile) aborts.
--   _lesson_ids: skipped-week gaps -> kept closed that week
--   _spot_ids:   one-date open spots -> deleted
--   _times:      [{"date","time"}] every removed time -> weekly spots hidden that date
create or replace function public.remove_open_times(
  _coach_id uuid,
  _lesson_ids uuid[],
  _spot_ids uuid[],
  _times jsonb
)
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  _n integer;
begin
  update public.lessons
     set skip_keep_closed = true
   where id = any(_lesson_ids) and coach_id = _coach_id
     and skipped = true and coalesce(skip_keep_closed, false) = false;
  get diagnostics _n = row_count;
  if _n <> cardinality(_lesson_ids) then
    raise exception 'OPEN_TIMES_CHANGED';
  end if;

  delete from public.fixed_schedule_slots
   where id = any(_spot_ids) and coach_id = _coach_id
     and specific_date is not null and student_id is null;
  get diagnostics _n = row_count;
  if _n <> cardinality(_spot_ids) then
    raise exception 'OPEN_TIMES_CHANGED';
  end if;

  insert into public.closed_open_times (coach_id, closed_date, start_time)
  select _coach_id, (t->>'date')::date, (t->>'time')::time
    from jsonb_array_elements(_times) t
  on conflict (coach_id, closed_date, start_time) do nothing;

  return jsonb_array_length(_times);
end;
$$;

-- "Agregar horario > Horario libre" on a removed time brings it back. Returns
-- true when the original opening is available again (no new spot needed).
create or replace function public.reopen_open_time(_coach_id uuid, _date date, _time time)
returns boolean
language plpgsql
security invoker
set search_path = public
as $$
declare
  _reopened integer;
begin
  delete from public.closed_open_times
   where coach_id = _coach_id and closed_date = _date and start_time = _time;

  update public.lessons
     set skip_keep_closed = false
   where coach_id = _coach_id and lesson_date = _date and lesson_time = _time
     and skipped = true and skip_keep_closed = true;
  get diagnostics _reopened = row_count;

  return _reopened > 0 or exists (
    select 1 from public.fixed_schedule_slots s
     where s.coach_id = _coach_id and s.specific_date is null
       and s.day_of_week = extract(dow from _date) and s.start_time = _time
       and s.student_id is null and s.is_available
  );
end;
$$;

revoke all on function public.remove_open_times(uuid, uuid[], uuid[], jsonb) from public, anon;
revoke all on function public.reopen_open_time(uuid, date, time) from public, anon;
grant execute on function public.remove_open_times(uuid, uuid[], uuid[], jsonb) to authenticated;
grant execute on function public.reopen_open_time(uuid, date, time) to authenticated;

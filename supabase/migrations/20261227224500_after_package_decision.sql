-- "Al terminar el paquete": what happens with a student's weekly time once the
-- current package runs out. NULL = undecided, the time is kept (as before).
alter table public.recurring_lesson_slots
  add column if not exists after_package text
    check (after_package in ('renews','ends','pause')),
  add column if not exists after_package_id uuid,
  add column if not exists after_package_resume_on date;

-- Live state per active, package-backed slot. The free window is computed from
-- the lessons themselves, so it follows the last class if that class moves.
-- [free_from, free_until): the student no longer holds the time. free_until
-- NULL = open ended. SECURITY INVOKER: callers only see what RLS lets them.
create or replace function public.recurring_after_package_state(
  _coach_id uuid default null, _student_id uuid default null)
returns table (
  slot_id uuid, student_id uuid, package_id uuid, choice text, resume_on date,
  last_class date, free_from date, free_until date, remaining integer,
  pending_lessons integer)
language sql stable security invoker set search_path = public as $$
  with t as (select (now() at time zone 'America/Cancun')::date as today),
  s as (
    select r.*,
      -- Package of the farthest scheduled class = the one that ends last.
      coalesce((select l.package_id from lessons l, t
                 where l.recurring_slot_id = r.id and l.status = 'scheduled'
                   and not coalesce(l.skipped, false) and l.lesson_date >= t.today
                   and l.package_id is not null
                 order by l.lesson_date desc limit 1), r.package_id) as current_pkg
    from recurring_lesson_slots r
    where r.is_active and r.package_id is not null
      and not coalesce(r.no_package_intentional, false)
      and (_coach_id is null or r.coach_id = _coach_id)
      and (_student_id is null or r.student_id = _student_id)
  ),
  c as (
    select s.*,
      case
        when s.after_package = 'pause'
          and (s.after_package_resume_on is null or s.after_package_resume_on > t.today) then 'pause'
        -- A newer package means the student renewed: ask again next time.
        when s.after_package in ('renews','ends') and s.after_package_id = s.current_pkg then s.after_package
      end as eff
    from s, t
  ),
  a as (
    select c.*, case when c.eff = 'pause' then coalesce(c.after_package_id, c.current_pkg)
                     else c.current_pkg end as anchor_pkg
    from c
  ),
  n as (
    select a.*, k.is_active as pkg_active,
      coalesce(k.package_size, 0) - coalesce((
        select sum(case when l.lesson_type in ('Campo','Playing Lesson','Field Lesson') then 2 else 1 end)
        from lessons l, t where l.package_id = a.anchor_pkg and not coalesce(l.skipped, false)
          and (l.status in ('completed','no_show')
               or (l.status = 'scheduled' and l.lesson_date < t.today))), 0)::int as rem,
      (select max(l.lesson_date) from lessons l, t where l.package_id = a.anchor_pkg
         and l.status = 'scheduled' and not coalesce(l.skipped, false) and l.lesson_date >= t.today) as next_last,
      (select max(l.lesson_date) from lessons l where l.package_id = a.anchor_pkg
         and not coalesce(l.skipped, false) and l.status in ('completed','no_show','scheduled')) as any_last,
      (select count(*) from lessons l where l.package_id = a.anchor_pkg
         and l.status = 'scheduled' and not coalesce(l.skipped, false))::int as pend
    from a left join class_packages k on k.id = a.anchor_pkg
  )
  select n.id, n.student_id, n.anchor_pkg, n.eff,
    case when n.eff = 'pause' then n.after_package_resume_on end,
    coalesce(n.next_last, n.any_last),
    case when n.eff in ('ends','pause') then
      case when n.next_last is not null then n.next_last + 1
           when n.rem <= 0 or n.pkg_active is not true then t.today end
    end,
    case when n.eff = 'pause' then n.after_package_resume_on end,
    greatest(n.rem, 0), n.pend
  from n, t
$$;

-- Saves the decision on every active weekly time that shares the package.
create or replace function public.set_recurring_after_package(
  _slot_id uuid, _choice text, _resume_on date default null)
returns integer language plpgsql security invoker set search_path = public as $$
declare _slot recurring_lesson_slots; _sib record; _pkg uuid; _n integer;
begin
  if _choice is not null and _choice not in ('renews','ends','pause') then
    raise exception 'INVALID_CHOICE';
  end if;
  if _choice = 'pause' and _resume_on is not null
     and _resume_on <= (now() at time zone 'America/Cancun')::date then
    raise exception 'RESUME_DATE_IN_PAST';
  end if;
  select * into _slot from recurring_lesson_slots where id = _slot_id and is_active;
  if not found then raise exception 'SLOT_NOT_FOUND'; end if;
  if _slot.package_id is null and _choice is not null then raise exception 'NO_PACKAGE'; end if;

  -- Clear first so the state resolves to the student's current package.
  update recurring_lesson_slots r
     set after_package = null, after_package_id = null, after_package_resume_on = null
   where r.is_active and r.student_id = _slot.student_id
     and (r.id = _slot.id or r.package_id = _slot.package_id);
  get diagnostics _n = row_count;
  if _n = 0 then raise exception 'NOT_ALLOWED'; end if;
  if _choice is null then return _n; end if;

  for _sib in select r.id from recurring_lesson_slots r
               where r.is_active and r.student_id = _slot.student_id
                 and r.package_id = _slot.package_id loop
    select st.package_id into _pkg
      from recurring_after_package_state(null, _slot.student_id) st where st.slot_id = _sib.id;
    update recurring_lesson_slots
       set after_package = _choice, after_package_id = _pkg,
           after_package_resume_on = case when _choice = 'pause' then _resume_on end
     where id = _sib.id;
  end loop;
  return _n;
end $$;

-- A decision belongs to the student who made it.
create or replace function public.clear_after_package_on_student_change()
returns trigger language plpgsql set search_path = public as $$
begin
  new.after_package := null; new.after_package_id := null; new.after_package_resume_on := null;
  return new;
end $$;
create or replace trigger clear_after_package_on_student_change
  before update of student_id on public.recurring_lesson_slots
  for each row when (old.student_id is distinct from new.student_id)
  execute function public.clear_after_package_on_student_change();

-- Paused after the package but already paid the next one: the generator must
-- not fill the paused weeks. Returning NULL makes it move on to later dates.
create or replace function public.hold_lessons_during_after_package_pause()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from recurring_lesson_slots r
              where r.id = new.recurring_slot_id and r.after_package = 'pause'
                and r.after_package_id is distinct from new.package_id
                and (r.after_package_resume_on is null or new.lesson_date < r.after_package_resume_on)) then
    return null;
  end if;
  return new;
end $$;
create or replace trigger hold_lessons_during_after_package_pause
  before insert on public.lessons
  for each row when (new.auto_generated is true and new.recurring_slot_id is not null
                     and new.status = 'scheduled')
  execute function public.hold_lessons_during_after_package_pause();

-- Once the package is really over, turn the decision into the schedule's own
-- fields, which every other screen and function already understands.
create or replace function public.apply_after_package_decisions()
returns integer language plpgsql security definer set search_path = public as $$
declare _today date := (now() at time zone 'America/Cancun')::date; _r record; _n integer := 0;
begin
  for _r in select * from recurring_after_package_state()
             where choice in ('ends','pause') and free_from <= _today and pending_lessons = 0 loop
    if _r.choice = 'ends' then
      update recurring_lesson_slots set is_active = false, ends_on = _today where id = _r.slot_id;
    else
      update recurring_lesson_slots
         set paused_until = coalesce(_r.resume_on, date '2099-12-31'),
             after_package = null, after_package_id = null, after_package_resume_on = null
       where id = _r.slot_id;
    end if;
    _n := _n + 1;
  end loop;
  return _n;
end $$;

revoke all on function public.recurring_after_package_state(uuid, uuid) from public, anon;
revoke all on function public.set_recurring_after_package(uuid, text, date) from public, anon;
revoke all on function public.apply_after_package_decisions() from public, anon, authenticated;
revoke all on function public.hold_lessons_during_after_package_pause() from public, anon, authenticated;
revoke all on function public.clear_after_package_on_student_change() from public, anon, authenticated;
grant execute on function public.recurring_after_package_state(uuid, uuid) to authenticated, service_role;
grant execute on function public.set_recurring_after_package(uuid, text, date) to authenticated, service_role;
grant execute on function public.apply_after_package_decisions() to service_role;

-- 00:40 Cancún, before the nightly lesson generator (01:00).
select cron.schedule('apply-after-package-decisions', '40 5 * * *',
  'select public.apply_after_package_decisions()');

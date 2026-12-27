-- A field class uses two package classes when working out the last class.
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
  m as (
    select a.*, k.is_active as pkg_active,
      coalesce(k.package_size, 0) - coalesce((
        select sum(case when l.lesson_type in ('Campo','Playing Lesson','Field Lesson') then 2 else 1 end)
        from lessons l, t where l.package_id = a.anchor_pkg and not coalesce(l.skipped, false)
          and (l.status in ('completed','no_show')
               or (l.status = 'scheduled' and l.lesson_date < t.today))), 0)::int as rem
    from a left join class_packages k on k.id = a.anchor_pkg
  ),
  n as (
    select m.*,
      -- Last class that still fits: a field class uses two, so anything
      -- scheduled beyond the package is not part of it.
      (select max(q.lesson_date) from (
         select l.lesson_date,
           sum(case when l.lesson_type in ('Campo','Playing Lesson','Field Lesson') then 2 else 1 end)
             over (order by l.lesson_date, l.lesson_time, l.id) as run,
           row_number() over (order by l.lesson_date, l.lesson_time, l.id) as rn
         from lessons l, t where l.package_id = m.anchor_pkg
           and l.status = 'scheduled' and not coalesce(l.skipped, false) and l.lesson_date >= t.today
       ) q where q.run <= m.rem or q.rn = 1) as next_last,
      (select max(l.lesson_date) from lessons l where l.package_id = m.anchor_pkg
         and not coalesce(l.skipped, false) and l.status in ('completed','no_show','scheduled')) as any_last,
      (select count(*) from lessons l where l.package_id = m.anchor_pkg
         and l.status = 'scheduled' and not coalesce(l.skipped, false))::int as pend
    from m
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


-- Coach marks a lesson as confirmed on behalf of a student who already told
-- them (Santiago, 27 Dec 2026). Same table the student's own confirmation
-- uses, so the calendar chip, the Sunday summary and the student pop-up all
-- treat it the same way. lesson_confirmations stays select-only under RLS:
-- this function is the only write path for coaches.
-- Admin: any lesson. Coach: only their own lessons.
create or replace function public.coach_set_lesson_confirmation(
  _lesson_id uuid,
  _student_id uuid,
  _confirmed boolean
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  _uid uuid := auth.uid();
  _lesson record;
begin
  if _uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  select id, coach_id, student_id, status, skipped, lesson_date
    into _lesson
    from public.lessons
   where id = _lesson_id;

  if not found or not (
    has_role(_uid, 'admin')
    or (_lesson.coach_id = _uid and is_coach(_uid))
  ) then
    raise exception 'Lesson not found' using errcode = '42501';
  end if;

  if _lesson.status::text <> 'scheduled'
     or coalesce(_lesson.skipped, false)
     or _lesson.lesson_date < (now() at time zone 'America/Cancun')::date then
    raise exception 'This lesson can no longer be confirmed';
  end if;

  -- Attendees are the source of truth; student_id only when there are none.
  if not (
    exists (select 1 from public.lesson_attendees a
             where a.lesson_id = _lesson_id and a.student_id = _student_id)
    or (_lesson.student_id = _student_id
        and not exists (select 1 from public.lesson_attendees a where a.lesson_id = _lesson_id))
  ) then
    raise exception 'This student is not in the lesson';
  end if;

  if _confirmed then
    insert into public.lesson_confirmations (lesson_id, student_id, status, responded_at)
    values (_lesson_id, _student_id, 'confirmed', now())
    on conflict (lesson_id, student_id)
    do update set status = 'confirmed', responded_at = now();
  else
    delete from public.lesson_confirmations
     where lesson_id = _lesson_id and student_id = _student_id and status = 'confirmed';
  end if;
end;
$$;

revoke all on function public.coach_set_lesson_confirmation(uuid, uuid, boolean) from public, anon;
grant execute on function public.coach_set_lesson_confirmation(uuid, uuid, boolean) to authenticated;

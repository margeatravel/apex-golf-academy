-- Phone (Web Push) notifications for students: new video, coach notes, lesson
-- booked / cancelled, package added. Never for Pro Zone videos.
set local lock_timeout = '5s';

alter table public.profiles add column if not exists push_prompt_seen_at timestamptz;

-- Signing keys, generated inside send-push. Service role only.
create table if not exists public.push_vapid_keys (
  id boolean primary key default true check (id),
  public_key text not null,
  private_key text not null,
  created_at timestamptz not null default now()
);
alter table public.push_vapid_keys enable row level security;
revoke all on public.push_vapid_keys from public, anon, authenticated;
grant select, insert on public.push_vapid_keys to service_role;

insert into public.internal_cron_tokens (name, token)
select 'send_push', encode(extensions.gen_random_bytes(32), 'hex')
where not exists (select 1 from public.internal_cron_tokens where name = 'send_push');

-- Pro Zone broadcasts stay in the in-app bell only.
drop trigger if exists trg_broadcast_notifications_send_push on public.broadcast_notifications;
drop function if exists public.broadcast_notifications_send_push();

-- Best effort: a failed push must never block saving a lesson, video or package.
create or replace function public.push_to_student(_student uuid, _title text, _body text, _url text, _tag text)
returns void language plpgsql security definer set search_path to 'public' as $f$
declare _ids uuid[]; _token text;
begin
  -- Children without their own login: the adult who manages them gets it.
  select array_agg(distinct s.user_id) into _ids
    from public.push_subscriptions s
    join public.profiles p on p.id = _student
   where s.user_id = p.id or (p.is_managed and s.user_id = p.managed_by);
  if _ids is null then return; end if;
  select token into _token from public.internal_cron_tokens where name = 'send_push';
  perform net.http_post(
    url := 'https://qitqwtuqcgyedgqcyojq.supabase.co/functions/v1/send-push',
    headers := jsonb_build_object('Content-Type','application/json','x-push-token',_token),
    body := jsonb_build_object('user_ids', to_jsonb(_ids), 'title', _title, 'body', _body, 'url', _url, 'tag', _tag)
  );
exception when others then
  raise warning 'push_to_student failed: %', sqlerrm;
end $f$;
revoke all on function public.push_to_student(uuid,text,text,text,text) from public, anon, authenticated;

create or replace function public.push_lesson_when(_d date, _t time)
returns text language sql immutable set search_path to 'public' as $f$
  select (array['Domingo','Lunes','Martes','Miércoles','Jueves','Viernes','Sábado'])[extract(dow from _d)::int + 1]
    || ' ' || extract(day from _d)::int || ' de '
    || (array['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'])[extract(month from _d)::int]
    || coalesce(', ' || to_char(_t, 'FMHH12:MI') || case when _t < '12:00' then ' am' else ' pm' end, '')
$f$;

create or replace function public.push_on_notification()
returns trigger language plpgsql security definer set search_path to 'public' as $f$
begin
  if new.type = 'video_uploaded' and new.metadata->>'uploaded_by' = 'coach' then
    perform public.push_to_student(new.user_id, 'Tienes un video nuevo', 'Tu coach te subió un video. Toca para verlo.', '/videos', 'video-' || new.id);
  elsif new.type = 'coach_notes' then
    perform public.push_to_student(new.user_id, 'Notas de tu coach', 'Ya puedes leer las notas de tu clase.', '/lessons', 'notes-' || new.id);
  end if;
  return new;
exception when others then
  raise warning 'push_on_notification failed: %', sqlerrm;
  return new;
end $f$;

-- One push per student per save, even when several lessons are saved together.
-- Fixed-schedule rows are skipped: the generator makes them, and opening one in
-- the calendar also inserts a row.
create or replace function public.push_on_lessons_insert()
returns trigger language plpgsql security definer set search_path to 'public' as $f$
declare r record;
begin
  for r in
    select student_id, status::text as st, count(*) n, min(id::text) as id,
           min(lesson_date + coalesce(lesson_time, '00:00'::time)) as at_, bool_or(lesson_time is null) no_time
      from new_rows
     where student_id is not null and coalesce(imported, false) = false
       and (lesson_date + coalesce(lesson_time, '23:59'::time)) at time zone 'America/Cancun' > now()
       and ((status = 'scheduled' and coalesce(auto_generated, false) = false and recurring_slot_id is null)
         or (status = 'cancelled' and recurring_slot_id is not null))
     group by 1, 2
  loop
    if r.st = 'scheduled' then
      perform public.push_to_student(r.student_id,
        case when r.n = 1 then 'Clase agendada' else r.n || ' clases agendadas' end,
        case when r.n = 1 then '' else 'La primera: ' end || public.push_lesson_when(r.at_::date, case when r.no_time then null else r.at_::time end),
        '/lessons', 'lesson-' || r.id);
    else
      perform public.push_to_student(r.student_id,
        case when r.n = 1 then 'Clase cancelada' else r.n || ' clases canceladas' end,
        case when r.n = 1 then '' else 'La primera: ' end || public.push_lesson_when(r.at_::date, case when r.no_time then null else r.at_::time end),
        '/lessons', 'cancel-' || r.id);
    end if;
  end loop;
  return null;
exception when others then
  raise warning 'push_on_lessons_insert failed: %', sqlerrm;
  return null;
end $f$;

create or replace function public.push_on_lessons_update()
returns trigger language plpgsql security definer set search_path to 'public' as $f$
declare r record;
begin
  for r in
    select n.student_id, count(*) n, min(n.id::text) as id,
           min(n.lesson_date + coalesce(n.lesson_time, '00:00'::time)) as at_, bool_or(n.lesson_time is null) no_time
      from new_rows n join old_rows o on o.id = n.id
     where n.student_id is not null and n.status = 'cancelled' and o.status = 'scheduled'
       and (n.lesson_date + coalesce(n.lesson_time, '23:59'::time)) at time zone 'America/Cancun' > now()
     group by 1
  loop
    perform public.push_to_student(r.student_id,
      case when r.n = 1 then 'Clase cancelada' else r.n || ' clases canceladas' end,
      case when r.n = 1 then '' else 'La primera: ' end || public.push_lesson_when(r.at_::date, case when r.no_time then null else r.at_::time end),
      '/lessons', 'cancel-' || r.id);
  end loop;
  return null;
exception when others then
  raise warning 'push_on_lessons_update failed: %', sqlerrm;
  return null;
end $f$;

-- Size 1 rows are single lessons on account, not packages.
create or replace function public.push_on_package_insert()
returns trigger language plpgsql security definer set search_path to 'public' as $f$
begin
  if new.user_id is not null and new.is_active is true and coalesce(new.imported, false) = false
     and coalesce(new.is_archived, false) = false and new.package_size >= 2 and new.classes_remaining > 0 then
    perform public.push_to_student(new.user_id, 'Paquete agregado',
      'Se agregó un paquete de ' || new.package_size || ' clases a tu cuenta.', '/lessons', 'package-' || new.id);
  end if;
  return new;
exception when others then
  raise warning 'push_on_package_insert failed: %', sqlerrm;
  return new;
end $f$;

revoke all on function public.push_on_notification(), public.push_on_lessons_insert(), public.push_on_lessons_update(), public.push_on_package_insert() from public, anon, authenticated;

drop trigger if exists push_notifications_ins on public.notifications;
create trigger push_notifications_ins after insert on public.notifications for each row execute function public.push_on_notification();
drop trigger if exists push_lessons_ins on public.lessons;
create trigger push_lessons_ins after insert on public.lessons referencing new table as new_rows for each statement execute function public.push_on_lessons_insert();
drop trigger if exists push_lessons_upd on public.lessons;
create trigger push_lessons_upd after update on public.lessons referencing old table as old_rows new table as new_rows for each statement execute function public.push_on_lessons_update();
drop trigger if exists push_packages_ins on public.class_packages;
create trigger push_packages_ins after insert on public.class_packages for each row execute function public.push_on_package_insert();

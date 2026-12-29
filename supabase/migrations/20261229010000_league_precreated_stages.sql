-- Stages are created with the season on tentative dates; sign-up opens when
-- the coach confirms each date.
alter table public.tournament_rounds add column if not exists date_confirmed boolean not null default false;

create or replace function public.league_set_attendance(p_round uuid, p_student uuid, p_attending boolean)
returns void language plpgsql security definer set search_path = public as $$
declare v_season uuid; v_date date; v_ok boolean;
begin
  if not league_can_act_for(p_student) then raise exception 'No autorizado' using errcode = '42501'; end if;
  select r.season_id, r.round_date, r.date_confirmed into v_season, v_date, v_ok from tournament_rounds r
    join tournament_seasons s on s.id = r.season_id and s.status = 'active' where r.id = p_round;
  if not found then raise exception 'Etapa no disponible'; end if;
  if v_date < (now() at time zone 'America/Cancun')::date then raise exception 'Esta etapa ya pasó'; end if;
  if p_attending then
    if not v_ok then raise exception 'Tu Coach todavía no confirma la fecha de esta etapa'; end if;
    if not (get_effective_plan(p_student) in ('scratch','pro','apex') or get_effective_plan(auth.uid()) in ('scratch','pro','apex')) then
      raise exception 'La liga necesita mínimo el plan Scratch';
    end if;
    insert into tournament_entries (round_id, student_id, player_name, status, assigned_handicap)
    select p_round, p_student, coalesce(nullif(btrim(p.full_name), ''), 'Jugador'), 'confirmed',
           (select e.assigned_handicap from tournament_entries e join tournament_rounds r on r.id = e.round_id
             where r.season_id = v_season and e.student_id = p_student and e.assigned_handicap is not null limit 1)
      from profiles p where p.id = p_student
    on conflict (round_id, student_id) do nothing;
  else
    if exists (select 1 from tournament_entries where round_id = p_round and student_id = p_student
                and (fee_paid or card_status in ('submitted','approved'))) then
      raise exception 'Para cancelar esta etapa habla con tu Coach';
    end if;
    delete from tournament_entries where round_id = p_round and student_id = p_student;
  end if;
end $$;

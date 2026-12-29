-- Margea Junior Golf League: one annual ranking, 9-hole stages, automatic
-- pairs, scorecard photo reviewed by the coach. (The tables were still empty.)
alter table public.tournament_seasons add column if not exists total_stages integer not null default 10 check (total_stages between 1 and 24);
alter table public.tournament_rounds
  add column if not exists par integer not null default 36 check (par between 27 and 40),
  add column if not exists tee_time text;

do $$ declare c record; begin
  for c in select conname from pg_constraint
            where conrelid = 'public.tournament_entries'::regclass and contype = 'c' loop
    execute format('alter table public.tournament_entries drop constraint %I', c.conname);
  end loop;
end $$;
-- assigned_handicap is the season's INITIAL handicap, the same in every stage.
alter table public.tournament_entries
  alter column assigned_handicap type numeric(4,1),
  alter column status set default 'confirmed',
  add column if not exists pair_no integer,
  add column if not exists holes integer[],
  add column if not exists gross integer,
  add column if not exists card_path text,
  add column if not exists card_status text not null default 'none',
  add column if not exists fee_paid boolean not null default false;
alter table public.tournament_entries
  add constraint tournament_entries_hcp_check check (assigned_handicap is null or assigned_handicap between 0 and 54),
  add constraint tournament_entries_status_check check (status in ('pending','confirmed')),
  add constraint tournament_entries_card_check check (card_status in ('none','submitted','approved','returned')),
  add constraint tournament_entries_score_check check (card_status not in ('submitted','approved') or (gross is not null and assigned_handicap is not null));

-- Fees and photos are private: own entry, linked parent, or admin. Students
-- write only through the functions below.
drop policy if exists "Authenticated can view entries" on public.tournament_entries;
drop policy if exists "Students can enroll themselves as pending" on public.tournament_entries;
drop policy if exists "Students can cancel their own pending entry" on public.tournament_entries;
create policy "Own or child entries" on public.tournament_entries for select to authenticated
  using (student_id = (select auth.uid()) or student_id = any ((select public.my_family_child_ids())::uuid[]));

create or replace function public.league_can_act_for(p_student uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and (p_student = auth.uid() or p_student = any (my_family_child_ids()))
$$;

create or replace function public.league_my_players()
returns table (student_id uuid, full_name text, is_self boolean, can_join boolean)
language sql stable security definer set search_path = public as $$
  select p.id, p.full_name, p.id = auth.uid(),
         get_effective_plan(p.id) in ('scratch','pro','apex') or get_effective_plan(auth.uid()) in ('scratch','pro','apex')
  from profiles p
  where auth.uid() is not null and (p.id = auth.uid() or p.id = any (my_family_child_ids()))
  order by (p.id = auth.uid()), p.full_name
$$;

-- What everyone may see: short name, handicap, pair and approved score.
create or replace function public.league_board(p_season_id uuid)
returns table (round_id uuid, student_id uuid, player_name text, assigned_handicap numeric, pair_no integer, gross integer, fee_paid_count integer)
language sql stable security definer set search_path = public as $$
  select e.round_id, e.student_id,
         case when e.student_id = auth.uid() or e.student_id = any (my_family_child_ids()) or has_role(auth.uid(), 'admin') then e.player_name
              else split_part(btrim(e.player_name), ' ', 1)
                   || case when split_part(btrim(e.player_name), ' ', 2) <> '' then ' ' || left(split_part(btrim(e.player_name), ' ', 2), 1) || '.' else '' end
         end,
         e.assigned_handicap, e.pair_no,
         case when e.card_status = 'approved' then e.gross end,
         (count(*) filter (where e.fee_paid) over (partition by e.round_id))::integer
  from tournament_entries e join tournament_rounds r on r.id = e.round_id
  where auth.uid() is not null and r.season_id = p_season_id
$$;

-- Pairs: lower half of handicaps with upper half, repeating as little as
-- possible and never the partner of the previous stage when avoidable.
create or replace function public.league_make_pairs(p_round uuid, p_force boolean default false)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_season uuid; v_date date; v_prev uuid; v_locked boolean;
  ids uuid[]; n int; m int; bn int;
  cost numeric[]; best int[]; perm int[]; v_best numeric := null; v_cur numeric; v_d numeric;
  i int; j int; t int; x int; improved boolean; v_c numeric; v_min numeric; v_pick int;
  s record;
begin
  select season_id, round_date into v_season, v_date from tournament_rounds where id = p_round for update;
  if not found then return; end if;
  v_locked := v_date < (now() at time zone 'America/Cancun')::date
    or exists (select 1 from tournament_entries where round_id = p_round and card_status in ('submitted','approved'));

  if v_locked and not p_force then
    -- Already being played: only place whoever is left alone.
    for s in select e.id from tournament_entries e
              where e.round_id = p_round and e.assigned_handicap is not null
                and (e.pair_no is null or 1 = (select count(*) from tournament_entries o where o.round_id = p_round and o.pair_no = e.pair_no))
              order by e.created_at loop
      if (select count(*) from tournament_entries o join tournament_entries me on me.id = s.id
           where o.round_id = p_round and o.pair_no = me.pair_no) > 1 then continue; end if;
      select o.pair_no into x from tournament_entries o
       where o.round_id = p_round and o.pair_no is not null and o.id <> s.id
       group by o.pair_no order by count(*), random() limit 1;
      if x is null then
        select coalesce(max(pair_no), 0) + 1 into x from tournament_entries where round_id = p_round;
      end if;
      update tournament_entries set pair_no = x where id = s.id;
    end loop;
    return;
  end if;

  select array_agg(student_id order by assigned_handicap, student_id) into ids
    from tournament_entries where round_id = p_round and assigned_handicap is not null;
  n := coalesce(array_length(ids, 1), 0);
  if n < 2 then
    update tournament_entries set pair_no = null where round_id = p_round and pair_no is not null;
    return;
  end if;
  m := n / 2; bn := n - m;
  select id into v_prev from tournament_rounds
   where season_id = v_season and round_date < v_date order by round_date desc limit 1;

  -- cost[(i-1)*n+j]: previous times together, last stage, and keeping today's pair.
  select array_agg(c order by a, b) into cost from (
    select a, b,
      coalesce((select sum(case when e1.round_id = p_round then (case when p_force then 0 else -1 end)
                                when e1.round_id = v_prev then 10100 else 100 end)
         from tournament_entries e1
         join tournament_entries e2 on e2.round_id = e1.round_id and e2.pair_no = e1.pair_no
         join tournament_rounds r on r.id = e1.round_id and r.season_id = v_season
        where e1.student_id = ids[a] and e2.student_id = ids[b] and a <> b), 0) as c
    from generate_series(1, n) a, generate_series(1, n) b) q;

  for t in 1..40 loop
    select array_agg(g order by random()) into perm from generate_series(m + 1, n) g;
    improved := true;
    while improved loop
      improved := false;
      for i in 1..bn - 1 loop
        for j in i + 1..bn loop
          v_d := (case when i <= m then cost[(i-1)*n + perm[j]] - cost[(i-1)*n + perm[i]] else 0 end)
               + (case when j <= m then cost[(j-1)*n + perm[i]] - cost[(j-1)*n + perm[j]] else 0 end);
          if v_d < 0 then
            x := perm[i]; perm[i] := perm[j]; perm[j] := x; improved := true;
          end if;
        end loop;
      end loop;
    end loop;
    v_cur := 0;
    for i in 1..m loop v_cur := v_cur + cost[(i-1)*n + perm[i]]; end loop;
    if v_best is null or v_cur < v_best then v_best := v_cur; best := perm; end if;
  end loop;

  update tournament_entries set pair_no = null where round_id = p_round;
  for i in 1..m loop
    update tournament_entries set pair_no = i where round_id = p_round and student_id in (ids[i], ids[best[i]]);
  end loop;
  if bn > m then
    v_min := null;
    for i in 1..m loop
      v_c := cost[(best[bn]-1)*n + i] + cost[(best[bn]-1)*n + best[i]];
      if v_min is null or v_c < v_min then v_min := v_c; v_pick := i; end if;
    end loop;
    update tournament_entries set pair_no = v_pick where round_id = p_round and student_id = ids[best[bn]];
  end if;
end $$;

create or replace function public.league_entries_changed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform league_make_pairs(case when tg_op = 'DELETE' then old.round_id else new.round_id end);
  return null;
end $$;
drop trigger if exists league_pairs on public.tournament_entries;
create trigger league_pairs after insert or delete or update of assigned_handicap on public.tournament_entries
  for each row execute function public.league_entries_changed();

create or replace function public.league_set_attendance(p_round uuid, p_student uuid, p_attending boolean)
returns void language plpgsql security definer set search_path = public as $$
declare v_season uuid; v_date date;
begin
  if not league_can_act_for(p_student) then raise exception 'No autorizado' using errcode = '42501'; end if;
  select r.season_id, r.round_date into v_season, v_date from tournament_rounds r
    join tournament_seasons s on s.id = r.season_id and s.status = 'active' where r.id = p_round;
  if not found then raise exception 'Etapa no disponible'; end if;
  if v_date < (now() at time zone 'America/Cancun')::date then raise exception 'Esta etapa ya pasó'; end if;
  if p_attending then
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

create or replace function public.league_submit_card(p_round uuid, p_student uuid, p_holes integer[], p_path text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not league_can_act_for(p_student) then raise exception 'No autorizado' using errcode = '42501'; end if;
  if coalesce(array_length(p_holes, 1), 0) <> 9 or array_position(p_holes, null) is not null
     or exists (select 1 from unnest(p_holes) h where h not between 1 and 20) then
    raise exception 'Revisa los 9 hoyos';
  end if;
  if coalesce(p_path, '') not like p_student::text || '/%' then raise exception 'Falta la foto de la tarjeta'; end if;
  update tournament_entries e
     set holes = p_holes, gross = (select sum(h) from unnest(p_holes) h), card_path = p_path, card_status = 'submitted'
    from tournament_rounds r join tournament_seasons s on s.id = r.season_id and s.status = 'active'
   where e.round_id = p_round and r.id = e.round_id and e.student_id = p_student
     and e.assigned_handicap is not null and e.card_status <> 'approved'
     and r.round_date <= (now() at time zone 'America/Cancun')::date;
  if not found then raise exception 'Todavía no se puede subir la tarjeta de esta etapa'; end if;
end $$;

-- Coach: sets the initial handicap in every stage of the season.
create or replace function public.league_set_handicap(p_season uuid, p_student uuid, p_handicap numeric)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not has_role(auth.uid(), 'admin') then raise exception 'Admin only' using errcode = '42501'; end if;
  update tournament_entries e set assigned_handicap = p_handicap
    from tournament_rounds r where r.id = e.round_id and r.season_id = p_season and e.student_id = p_student;
end $$;
create or replace function public.league_repair(p_round uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not has_role(auth.uid(), 'admin') then raise exception 'Admin only' using errcode = '42501'; end if;
  perform league_make_pairs(p_round, true);
end $$;

drop function if exists public.get_ranking_scores(uuid);
revoke all on function public.league_make_pairs(uuid, boolean), public.league_entries_changed() from public, anon, authenticated;
revoke all on function public.league_can_act_for(uuid), public.league_my_players(), public.league_board(uuid),
  public.league_set_attendance(uuid, uuid, boolean), public.league_submit_card(uuid, uuid, integer[], text),
  public.league_set_handicap(uuid, uuid, numeric), public.league_repair(uuid) from public, anon;
grant execute on function public.league_can_act_for(uuid), public.league_my_players(), public.league_board(uuid),
  public.league_set_attendance(uuid, uuid, boolean), public.league_submit_card(uuid, uuid, integer[], text),
  public.league_set_handicap(uuid, uuid, numeric), public.league_repair(uuid) to authenticated;

-- Private scorecard photos: <student id>/<file>.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('league-cards', 'league-cards', false, 15728640, array['image/jpeg','image/png','image/webp','image/heic','image/heif'])
on conflict (id) do nothing;
create policy "League cards read" on storage.objects for select to authenticated using (
  bucket_id = 'league-cards' and (public.has_role((select auth.uid()), 'admin')
    or (storage.foldername(name))[1] = (select auth.uid())::text
    or (storage.foldername(name))[1] = any ((select public.my_family_child_ids())::text[])));
create policy "League cards upload" on storage.objects for insert to authenticated with check (
  bucket_id = 'league-cards' and (public.has_role((select auth.uid()), 'admin')
    or (storage.foldername(name))[1] = (select auth.uid())::text
    or (storage.foldername(name))[1] = any ((select public.my_family_child_ids())::text[])));

-- Ranking (Junior Golf Series): the tables had RLS policies but no table
-- privileges, so every read and write failed. RLS still decides who does what.
revoke all on public.tournament_seasons, public.tournament_rounds, public.tournament_entries from anon;
revoke truncate, references, trigger on public.tournament_seasons, public.tournament_rounds, public.tournament_entries from authenticated;
grant select, insert, update, delete on public.tournament_seasons, public.tournament_rounds, public.tournament_entries to authenticated;
grant all on public.tournament_seasons, public.tournament_rounds, public.tournament_entries to service_role;

-- Students can only read their own golf_rounds. The leaderboard needs the
-- total score of every confirmed player, and nothing else from their rounds.
create or replace function public.get_ranking_scores(p_season_id uuid)
returns table (id uuid, student_id uuid, tournament_round_id uuid, total_score integer, played_on date, tees text)
language sql stable security definer set search_path = public
as $$
  select g.id, g.student_id, g.tournament_round_id, g.total_score::integer, g.played_on::date, g.tees::text
  from golf_rounds g
  join tournament_rounds r on r.id = g.tournament_round_id and r.season_id = p_season_id
  join tournament_entries e on e.round_id = r.id and e.student_id = g.student_id and e.status = 'confirmed'
  where g.total_score is not null
$$;
revoke all on function public.get_ranking_scores(uuid) from public, anon;
grant execute on function public.get_ranking_scores(uuid) to authenticated, service_role;

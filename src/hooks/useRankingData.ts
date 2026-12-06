import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import type {
  RankingSeason,
  RankingRound,
  RankingEntry,
  RankingScore,
} from '@/lib/ranking';

export const RANKING_QUERY_KEY = ['ranking'];

/**
 * Junior Golf Series · Ranking — lectura compartida (página del alumno,
 * tarjeta de Home y página del coach).
 *
 * Tolerante a errores: si las tablas aún no existen (migración sin aplicar)
 * o estamos en modo demo, devuelve estado vacío en vez de romper la UI.
 * Por eso la página muestra "Aún no hay jugadas" hasta que el coach cree
 * la primera temporada.
 */
export interface RankingData {
  season: RankingSeason | null;
  rounds: RankingRound[];
  entries: RankingEntry[];
  scores: RankingScore[];
}

async function safe<T>(
  fn: () => PromiseLike<{ data: T | null; error: unknown }>,
): Promise<T | null> {
  try {
    const { data, error } = await fn();
    if (error) return null;
    return data;
  } catch {
    return null;
  }
}

export function useRankingData() {
  return useQuery<RankingData>({
    queryKey: RANKING_QUERY_KEY,
    staleTime: 30_000,
    queryFn: async () => {
      const season = await safe<RankingSeason>(() =>
        supabase
          .from('tournament_seasons')
          .select('id, name, year, course_name, status')
          .eq('status', 'active')
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
      );
      if (!season) return { season: null, rounds: [], entries: [], scores: [] };

      const rounds =
        (await safe<RankingRound[]>(() =>
          supabase
            .from('tournament_rounds')
            .select('id, season_id, name, round_date, course_name')
            .eq('season_id', season.id)
            .order('round_date', { ascending: true }),
        )) ?? [];
      const roundIds = rounds.map((r) => r.id);
      if (roundIds.length === 0) return { season, rounds, entries: [], scores: [] };

      const entries =
        (await safe<RankingEntry[]>(() =>
          supabase
            .from('tournament_entries')
            .select(
              'id, round_id, student_id, player_name, category, assigned_handicap, status',
            )
            .in('round_id', roundIds),
        )) ?? [];
      const scores =
        (await safe<RankingScore[]>(() =>
          supabase
            .from('golf_rounds')
            .select(
              'id, student_id, tournament_round_id, total_score, played_on, tees',
            )
            .in('tournament_round_id', roundIds),
        )) ?? [];

      return { season, rounds, entries, scores };
    },
  });
}

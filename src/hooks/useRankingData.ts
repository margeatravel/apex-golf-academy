import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import type { BoardRow, LeagueRound, LeagueSeason } from '@/lib/ranking';

export const RANKING_QUERY_KEY = ['ranking'];
const db = supabase as any;

/** Inscripción completa: el alumno ve la suya (y la de sus hijos); el Coach, todas. */
export interface LeagueEntry {
  id: string;
  round_id: string;
  student_id: string;
  player_name: string;
  assigned_handicap: number | null;
  pair_no: number | null;
  holes: number[] | null;
  gross: number | null;
  card_path: string | null;
  card_status: 'none' | 'submitted' | 'approved' | 'returned';
  fee_paid: boolean;
}
export interface LeaguePlayer {
  student_id: string;
  full_name: string | null;
  is_self: boolean;
  can_join: boolean;
}
export interface RankingData {
  season: LeagueSeason | null;
  rounds: LeagueRound[];
  board: BoardRow[];
  entries: LeagueEntry[];
  players: LeaguePlayer[];
}

async function rows<T>(q: PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const { data, error } = await q;
  if (error) throw error;
  return Array.isArray(data) ? (data as T[]) : [];
}

export function useRankingData() {
  const { user } = useAuth();
  return useQuery<RankingData>({
    queryKey: [...RANKING_QUERY_KEY, user?.id],
    enabled: !!user,
    staleTime: 30_000,
    queryFn: async () => {
      const [season] = await rows<LeagueSeason>(
        db.from('tournament_seasons').select('*').order('created_at', { ascending: false }).limit(1),
      );
      if (!season) return { season: null, rounds: [], board: [], entries: [], players: [] };
      const [rounds, board, players] = await Promise.all([
        rows<LeagueRound>(db.from('tournament_rounds').select('*').eq('season_id', season.id).order('round_date', { ascending: true })),
        rows<BoardRow>(db.rpc('league_board', { p_season_id: season.id })),
        rows<LeaguePlayer>(db.rpc('league_my_players')),
      ]);
      const entries = rounds.length
        ? await rows<LeagueEntry>(
            db.from('tournament_entries').select('*').in('round_id', rounds.map((r) => r.id)).order('player_name'),
          )
        : [];
      return { season, rounds, board, entries, players };
    },
  });
}

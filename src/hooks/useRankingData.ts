import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { getEffectivePlan, useAuth } from '@/contexts/AuthContext';
import { useStudentPreview } from '@/contexts/StudentPreviewContext';
import { leagueDemoData, useLeagueDemo } from '@/lib/leagueDemo';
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
  /** El Coach está viendo la página del alumno: se mira, no se guarda nada. */
  viewOnly: boolean;
  /** Datos de prueba: solo los ve el Coach y no se guarda nada. */
  demo?: boolean;
}

async function rows<T>(q: PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const { data, error } = await q;
  if (error) throw error;
  return Array.isArray(data) ? (data as T[]) : [];
}

const JOIN_PLANS = ['scratch', 'pro', 'apex'];

/** Vista previa de un alumno: él y sus hijos, leídos con la sesión del Coach. */
async function previewPlayers(studentId: string): Promise<LeaguePlayer[]> {
  const links = await rows<{ child_user_id: string }>(db.from('family_links').select('child_user_id').eq('parent_user_id', studentId));
  const list = await rows<any>(db.from('profiles').select('*').in('id', [studentId, ...links.map((l) => l.child_user_id)]));
  const ok = (p: any) => JOIN_PLANS.includes(getEffectivePlan(p));
  const self = list.find((p) => p.id === studentId);
  return list
    .map((p) => ({ student_id: p.id, full_name: p.full_name, is_self: p.id === studentId, can_join: ok(p) || (!!self && ok(self)) }))
    .sort((a, b) => Number(a.is_self) - Number(b.is_self) || (a.full_name ?? '').localeCompare(b.full_name ?? ''));
}

const shortName = (n: string) => {
  const [a, b] = n.trim().split(/\s+/);
  return b ? `${a} ${b[0]}.` : a;
};

/** `asStudent`: página del alumno (también cuando el Coach la abre en vista previa). */
export function useRankingData(asStudent = false) {
  const { user, role, effectivePlan } = useAuth();
  const { isStudentPreview } = useStudentPreview();
  const viewOnly = asStudent && (isStudentPreview || role === 'admin');
  const demo = useLeagueDemo() && role === 'admin';
  return useQuery<RankingData>({
    queryKey: [...RANKING_QUERY_KEY, user?.id, viewOnly, viewOnly ? effectivePlan : null, demo],
    enabled: !!user,
    staleTime: 30_000,
    queryFn: async () => {
      if (demo) return { ...leagueDemoData(!asStudent), viewOnly, demo: true };
      const [season] = await rows<LeagueSeason>(
        db.from('tournament_seasons').select('*').order('created_at', { ascending: false }).limit(1),
      );
      if (!season) return { season: null, rounds: [], board: [], entries: [], players: [], viewOnly };
      const [rounds, fullBoard, players] = await Promise.all([
        rows<LeagueRound>(db.from('tournament_rounds').select('*').eq('season_id', season.id).order('round_date', { ascending: true })),
        rows<BoardRow>(db.rpc('league_board', { p_season_id: season.id })),
        isStudentPreview && user
          ? previewPlayers(user.id)
          : rows<LeaguePlayer>(db.rpc('league_my_players')).then((l) =>
              viewOnly ? l.filter((p) => p.is_self).map((p) => ({ ...p, can_join: JOIN_PLANS.includes(effectivePlan) })) : l),
      ]);
      const entries = rounds.length
        ? await rows<LeagueEntry>(
            db.from('tournament_entries').select('*').in('round_id', rounds.map((r) => r.id)).order('player_name'),
          )
        : [];
      // Los alumnos ven a los demás con nombre e inicial; la vista previa también.
      const ids = players.map((p) => p.student_id);
      const board = viewOnly
        ? fullBoard.map((b) => (ids.includes(b.student_id) ? b : { ...b, player_name: shortName(b.player_name) }))
        : fullBoard;
      return { season, rounds, board, entries, players, viewOnly };
    },
  });
}

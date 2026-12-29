/**
 * Junior Golf Series · Ranking (5 dic 2026).
 *
 * Reglas aprobadas por Santiago en el mock:
 * - Una jugada mensual en Puerto Cancún, categorías por edad 8-10, 11-13, 14-17.
 * - Cada jugador tiene un handicap ASIGNADO al inicio de la gira, fijo toda
 *   la temporada. Neto = gross - handicap asignado. Es independiente del
 *   handicap WHS en vivo: este módulo no toca el cálculo WHS.
 * - Puntos por jugada y por categoría: 1º 50, 2º 40, 3º 30, 4º 20, 5º 10.
 * - Ranking general = suma de puntos de la temporada.
 * - La serie está incluida en los planes Familiar y Pro (Apex la incluye
 *   por ser superior a Pro). En v1 nada se bloquea ni se cobra: a los demás
 *   planes solo se les muestra la invitación.
 */

export type RankingCategory = '8-10' | '11-13' | '14-17';

export const RANKING_CATEGORIES: { id: RankingCategory; label: string }[] = [
  { id: '8-10', label: '8–10 años' },
  { id: '11-13', label: '11–13 años' },
  { id: '14-17', label: '14–17 años' },
];

export function isRankingCategory(v: string | null | undefined): v is RankingCategory {
  return v === '8-10' || v === '11-13' || v === '14-17';
}

/** Puntos por posición en una jugada (por categoría). */
export const RANKING_POINTS_BY_POSITION = [50, 40, 30, 20, 10] as const;

export function pointsForPosition(position: number): number {
  return RANKING_POINTS_BY_POSITION[position - 1] ?? 0;
}

export type PlanTier = 'free' | 'member' | 'scratch' | 'pro' | 'apex' | 'family' | null;

/** La serie está incluida en Familiar y Pro (Apex incluye todo lo de Pro). */
export function hasRankingAccess(effectivePlan: PlanTier): boolean {
  return effectivePlan === 'family' || effectivePlan === 'pro' || effectivePlan === 'apex';
}

export interface RankingSeason {
  id: string;
  name: string;
  year: number;
  course_name: string;
  status: string;
}

export interface RankingRound {
  id: string;
  season_id: string;
  name: string;
  round_date: string;
  course_name: string;
}

export interface RankingEntry {
  id: string;
  round_id: string;
  student_id: string;
  player_name: string;
  category: RankingCategory | null;
  assigned_handicap: number | null;
  status: 'pending' | 'confirmed';
}

export interface RankingScore {
  id: string;
  student_id: string;
  tournament_round_id: string | null;
  total_score: number;
  played_on: string;
  tees: string | null;
}

/** Un jugador en la tabla de una jugada. */
export interface RoundStandingRow {
  student_id: string;
  player_name: string;
  category: RankingCategory;
  assigned_handicap: number;
  gross: number;
  net: number;
  position: number;
  points: number;
}

/**
 * Tabla de una jugada (una categoría): ordena por neto (gross - handicap
 * asignado), desempata por gross. Solo cuentan inscripciones confirmadas
 * con score subido. Sin empates compartidos en v1: la posición es el orden.
 */
export function computeRoundStandings(
  roundId: string,
  entries: RankingEntry[],
  scores: RankingScore[],
): RoundStandingRow[] {
  const confirmed = entries.filter(
    (e) =>
      e.round_id === roundId &&
      e.status === 'confirmed' &&
      isRankingCategory(e.category) &&
      e.assigned_handicap != null,
  );
  const byStudent = new Map<string, RankingScore>();
  for (const s of scores) {
    if (s.tournament_round_id !== roundId) continue;
    // Si hubiera dos rondas ligadas a la misma jugada, queda la más reciente.
    const prev = byStudent.get(s.student_id);
    if (!prev || s.played_on >= prev.played_on) byStudent.set(s.student_id, s);
  }
  const rows: RoundStandingRow[] = [];
  for (const e of confirmed) {
    const score = byStudent.get(e.student_id);
    if (!score) continue;
    const gross = score.total_score;
    const net = gross - (e.assigned_handicap as number);
    rows.push({
      student_id: e.student_id,
      player_name: e.player_name,
      category: e.category as RankingCategory,
      assigned_handicap: e.assigned_handicap as number,
      gross,
      net,
      position: 0,
      points: 0,
    });
  }
  rows.sort((a, b) => a.net - b.net || a.gross - b.gross || a.player_name.localeCompare(b.player_name));
  // El lugar (y sus puntos) es dentro de la categoría, no entre todas.
  const placed = new Map<RankingCategory, number>();
  rows.forEach((r) => {
    r.position = (placed.get(r.category) ?? 0) + 1;
    placed.set(r.category, r.position);
    r.points = pointsForPosition(r.position);
  });
  return rows;
}

/** Un jugador en el ranking general de la temporada (una categoría). */
export interface SeasonStandingRow {
  student_id: string;
  player_name: string;
  category: RankingCategory;
  assigned_handicap: number;
  rounds_played: number;
  points: number;
  position: number;
}

/** Suma los puntos de todas las jugadas de la temporada, por categoría. */
export function computeSeasonStandings(
  rounds: RankingRound[],
  entries: RankingEntry[],
  scores: RankingScore[],
): SeasonStandingRow[] {
  const totals = new Map<string, SeasonStandingRow>();
  for (const round of rounds) {
    for (const row of computeRoundStandings(round.id, entries, scores)) {
      const key = `${row.category}:${row.student_id}`;
      const cur = totals.get(key) ?? {
        student_id: row.student_id,
        player_name: row.player_name,
        category: row.category,
        assigned_handicap: row.assigned_handicap,
        rounds_played: 0,
        points: 0,
        position: 0,
      };
      cur.rounds_played += 1;
      cur.points += row.points;
      totals.set(key, cur);
    }
  }
  const out = [...totals.values()];
  out.sort((a, b) => b.points - a.points || b.rounds_played - a.rounds_played || a.player_name.localeCompare(b.player_name));
  const placed = new Map<RankingCategory, number>();
  out.forEach((r) => {
    r.position = (placed.get(r.category) ?? 0) + 1;
    placed.set(r.category, r.position);
  });
  return out;
}

/** Fecha de hoy (YYYY-MM-DD) en Cancún, no en UTC. */
export function cancunDate(d = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Cancun' }).format(d);
}

/** La próxima jugada: la más cercana con fecha de hoy en adelante. */
export function nextRound(rounds: RankingRound[], today = new Date()): RankingRound | null {
  const todayStr = cancunDate(today);
  const upcoming = rounds
    .filter((r) => r.round_date >= todayStr)
    .sort((a, b) => a.round_date.localeCompare(b.round_date));
  return upcoming[0] ?? null;
}

/** La última jugada con scores subidos (para "resultados de la última"). */
export function lastPlayedRound(rounds: RankingRound[], scores: RankingScore[]): RankingRound | null {
  const playedIds = new Set(scores.map((s) => s.tournament_round_id));
  const played = rounds
    .filter((r) => playedIds.has(r.id))
    .sort((a, b) => b.round_date.localeCompare(a.round_date));
  return played[0] ?? null;
}

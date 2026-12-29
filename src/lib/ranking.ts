/**
 * Margea Junior Golf League — reglas de la presentación para padres
 * (28 dic 2026). Un solo ranking anual; etapas de 9 hoyos.
 *
 * - Handicap de liga: baja 2% del inicial por etapa. En 9 hoyos se usa la
 *   mitad, redondeada a golpes enteros. Neto = score - ese número.
 * - Empates: mismo lugar y mismos puntos; el siguiente lugar se salta.
 * - Es independiente del handicap WHS: este módulo no lo toca.
 */
export const LEAGUE_FEE = { total: 500, prizes: 300, fund: 100, coach: 100 } as const;
/** Premios por jugador pagado: 1º 150, 2º 100, 3º 50 (= 300). */
export const STAGE_PRIZE_PER_PLAYER = [150, 100, 50] as const;

export interface LeagueSeason {
  id: string;
  name: string;
  year: number;
  course_name: string;
  status: string;
  total_stages: number;
}
export interface LeagueRound {
  id: string;
  season_id: string;
  name: string;
  round_date: string;
  course_name: string;
  par: number;
  tee_time: string | null;
  /** false = fecha tentativa: el alumno la ve, pero aún no puede inscribirse. */
  date_confirmed: boolean;
}
/** Lo que ve cualquiera en la liga (rpc league_board). */
export interface BoardRow {
  round_id: string;
  student_id: string;
  player_name: string;
  assigned_handicap: number | null;
  pair_no: number | null;
  /** Solo si el Coach ya aprobó la tarjeta. */
  gross: number | null;
  fee_paid_count: number;
}
export interface StageRow {
  student_id: string;
  player_name: string;
  pair_no: number | null;
  gross: number;
  net: number;
  place: number;
  placePoints: number;
  pairPlace: number | null;
  pairPoints: number;
  improvePoints: number;
  hcpPoints: number;
  total: number;
}
export interface SeasonRow {
  student_id: string;
  player_name: string;
  stages: number;
  placePoints: number;
  pairPoints: number;
  improvePoints: number;
  hcpPoints: number;
  bonus: number;
  total: number;
  position: number;
}

const clean = (n: number) => Math.round(n * 1e6) / 1e6;

/** Handicap de liga en la etapa n (1 = la primera). */
export function leagueHandicap(initial: number, stageNo: number): number {
  return clean(initial * (1 - 0.02 * (stageNo - 1)));
}
/** Golpes que recibe en 9 hoyos. */
export function nineHoleStrokes(initial: number, stageNo: number): number {
  return Math.round(clean(leagueHandicap(initial, stageNo) / 2));
}
export function placePoints(place: number): number {
  return [100, 80, 65, 55, 45, 40][place - 1] ?? Math.max(0, 40 - 5 * (place - 6));
}
export function pairPlacePoints(place: number): number {
  return [60, 45, 35, 25, 15][place - 1] ?? 10;
}
export function improvementPoints(prevNet: number | null | undefined, net: number): number {
  if (!prevNet || net >= prevNet) return 0;
  return Math.round(clean(((prevNet - net) / prevNet) * 200));
}
export function handicapPoints(net: number, par: number): number {
  return net > par ? 0 : 10 + 5 * (par - net);
}
const placeOf = (value: number, all: number[]) => 1 + all.filter((v) => v < value).length;

export function sortRounds(rounds: LeagueRound[]): LeagueRound[] {
  return [...rounds].sort((a, b) => a.round_date.localeCompare(b.round_date));
}

/** Resultados de cada etapa, en orden. Solo cuentan tarjetas aprobadas. */
export function computeStages(rounds: LeagueRound[], board: BoardRow[]): Map<string, StageRow[]> {
  const out = new Map<string, StageRow[]>();
  const lastNet = new Map<string, number>();
  sortRounds(rounds).forEach((round, i) => {
    const played = board
      .filter((b) => b.round_id === round.id && b.gross != null && b.assigned_handicap != null)
      .map((b) => ({ ...b, net: (b.gross as number) - nineHoleStrokes(Number(b.assigned_handicap), i + 1) }));
    const nets = played.map((p) => p.net);

    // Pareja: suma de netos; en un grupo de 3 cuentan los 2 mejores.
    const pairs = new Map<number, number>();
    for (const no of new Set(played.map((p) => p.pair_no))) {
      if (no == null) continue;
      const two = played.filter((p) => p.pair_no === no).map((p) => p.net).sort((a, b) => a - b).slice(0, 2);
      if (two.length === 2) pairs.set(no, two[0] + two[1]);
    }
    const pairNets = [...pairs.values()];

    const rows = played.map((p): StageRow => {
      const place = placeOf(p.net, nets);
      const pairNet = p.pair_no != null ? pairs.get(p.pair_no) : undefined;
      const pairPlace = pairNet == null ? null : placeOf(pairNet, pairNets);
      const row = {
        student_id: p.student_id,
        player_name: p.player_name,
        pair_no: p.pair_no,
        gross: p.gross as number,
        net: p.net,
        place,
        placePoints: placePoints(place),
        pairPlace,
        pairPoints: pairPlace == null ? 0 : pairPlacePoints(pairPlace),
        improvePoints: improvementPoints(lastNet.get(p.student_id), p.net),
        hcpPoints: handicapPoints(p.net, round.par),
        total: 0,
      };
      row.total = row.placePoints + row.pairPoints + row.improvePoints + row.hcpPoints;
      return row;
    });
    rows.sort((a, b) => a.place - b.place || a.gross - b.gross || a.player_name.localeCompare(b.player_name));
    rows.forEach((r) => lastNet.set(r.student_id, r.net));
    out.set(round.id, rows);
  });
  return out;
}

/** Ranking anual. El bono de asistencia entra al cerrar la temporada. */
export function computeSeason(stages: Map<string, StageRow[]>, closed: boolean): SeasonRow[] {
  const totals = new Map<string, SeasonRow>();
  for (const rows of stages.values()) {
    for (const r of rows) {
      const cur = totals.get(r.student_id) ?? {
        student_id: r.student_id, player_name: r.player_name, stages: 0, placePoints: 0,
        pairPoints: 0, improvePoints: 0, hcpPoints: 0, bonus: 0, total: 0, position: 0,
      };
      cur.stages += 1;
      cur.placePoints += r.placePoints;
      cur.pairPoints += r.pairPoints;
      cur.improvePoints += r.improvePoints;
      cur.hcpPoints += r.hcpPoints;
      cur.total += r.total;
      totals.set(r.student_id, cur);
    }
  }
  const out = [...totals.values()];
  if (closed) {
    const most = Math.max(0, ...out.map((r) => r.stages));
    out.forEach((r) => { if (r.stages === most) { r.bonus = 100; r.total += 100; } });
  }
  const all = out.map((r) => -r.total);
  out.forEach((r) => { r.position = placeOf(-r.total, all); });
  return out.sort((a, b) => a.position - b.position || a.player_name.localeCompare(b.player_name));
}

/** Fecha de hoy (YYYY-MM-DD) en Cancún, no en UTC. */
export function cancunDate(d = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Cancun' }).format(d);
}
/** Tercer viernes de cada mes, sin agosto, desde enero (o el mes que sigue si ya empezó el año). */
export function tentativeFridays(year: number, count: number, today = cancunDate()): string[] {
  const out: string[] = [];
  for (let m = 0; out.length < count; m++) {
    if (m % 12 === 7) continue;
    const first = new Date(Date.UTC(year, m, 1));
    const d = 1 + ((5 - first.getUTCDay() + 7) % 7) + 14;
    const iso = new Date(Date.UTC(year, m, d)).toISOString().slice(0, 10);
    if (iso > today) out.push(iso);
  }
  return out;
}
export function nextRound(rounds: LeagueRound[], today = cancunDate()): LeagueRound | null {
  return sortRounds(rounds).find((r) => r.round_date >= today) ?? null;
}

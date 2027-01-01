import { useSyncExternalStore } from 'react';
import type { BoardRow, LeagueRound, LeagueSeason } from '@/lib/ranking';

/**
 * Datos de prueba de la liga: solo en el navegador del Coach.
 * No se lee ni se escribe nada en la base de datos; los ids no son uuid a
 * propósito, para que cualquier escritura accidental falle.
 */
const KEY = 'league-demo';
const listeners = new Set<() => void>();
const read = () => { try { return sessionStorage.getItem(KEY) === '1'; } catch { return false; } };
export function setLeagueDemo(on: boolean) {
  try { on ? sessionStorage.setItem(KEY, '1') : sessionStorage.removeItem(KEY); } catch { /* sin storage: no hay demo */ }
  listeners.forEach((l) => l());
}
export function useLeagueDemo(): boolean {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, read, () => false);
}

const NAMES = ['Mateo Garza', 'Sofía Rivas', 'Diego Lara', 'Valeria Peña', 'Camila Torres', 'Emilio Sosa'];
const HCP = [28, 14, 4, 20, 24, 10];
const GROSS = [[50, 43, 39, 47, 51, 44], [48, 44, 40, 45, 49, 43], [47, 42, 40, 46, 50, 42]];
const DATES = ['2026-10-16', '2026-11-20', '2026-12-18', '2027-01-29', '2027-02-19', '2027-03-19', '2027-04-16', '2027-05-21', '2027-06-18', '2027-07-16', '2027-09-17'];
const holesFor = (gross: number) => Array.from({ length: 9 }, (_, i) => Math.floor(gross / 9) + (i < gross % 9 ? 1 : 0));

/** `coach`: su vista (todas las inscripciones y 2 tarjetas por revisar). Si no, la del jugador 1. */
export function leagueDemoData(coach: boolean) {
  const season: LeagueSeason = { id: 'demo', name: 'Margea Junior Golf League', year: 2027, course_name: 'Puerto Cancún', status: 'active', total_stages: DATES.length };
  const rounds: LeagueRound[] = DATES.map((d, i) => ({ id: `demo-r${i + 1}`, season_id: 'demo', name: `Etapa ${i + 1}`, round_date: d, course_name: 'Puerto Cancún', par: 36, tee_time: '3:30 o 4:00 pm', date_confirmed: true }));
  const board: BoardRow[] = [];
  const entries: any[] = [];
  rounds.slice(0, 4).forEach((r, ri) => NAMES.forEach((name, i) => {
    const gross = ri < 3 ? GROSS[ri][i] : null;
    // En la vista del Coach, dos tarjetas de la Etapa 3 siguen por revisar.
    const pending = coach && ri === 2 && i < 2;
    const paid = ri < 3 || i < 4;
    const base = { round_id: r.id, student_id: `demo-p${i + 1}`, player_name: coach || i === 0 ? name : `${name.split(' ')[0]} ${name.split(' ')[1][0]}.`, assigned_handicap: HCP[i], pair_no: 1 + ((i + ri) % 3) };
    board.push({ ...base, gross: pending ? null : gross, fee_paid_count: ri < 3 ? 6 : 4 });
    if (coach || i === 0) entries.push({ ...base, id: `demo-e${ri}-${i}`, gross, holes: gross ? holesFor(gross) : null, card_path: null, card_status: gross == null ? 'none' : pending ? 'submitted' : 'approved', fee_paid: paid });
  }));
  const players = [{ student_id: 'demo-p1', full_name: NAMES[0], is_self: true, can_join: true }];
  return { season, rounds, board, entries, players };
}

import { STAGE_PRIZE_PER_PLAYER, type SeasonRow, type StageRow } from '@/lib/ranking';

const th = 'px-2 py-2 text-right font-medium';
const td = 'px-2 py-2.5 text-right';
const wrap = 'overflow-x-auto rounded-lg border border-white/10';
const head = 'bg-white/5 text-[11px] text-ivory/60';
const rowCls = (mine: boolean) => (mine ? 'bg-gold-accent/15 text-ivory' : 'text-ivory/85 odd:bg-white/[0.02]');

/** Ranking anual con el desglose de puntos. */
export function SeasonTable({ rows, mine = [], es }: { rows: SeasonRow[]; mine?: string[]; es: boolean }) {
  return (
    <div className={wrap}>
      <table className="w-full text-sm">
        <thead>
          <tr className={head}>
            <th className="px-2 py-2 text-left font-medium">#</th>
            <th className="px-2 py-2 text-left font-medium">{es ? 'Jugador' : 'Player'}</th>
            <th className={th}>{es ? 'Etapas' : 'Stages'}</th>
            <th className={`${th} hidden sm:table-cell`}>{es ? 'Lugar' : 'Place'}</th>
            <th className={`${th} hidden sm:table-cell`}>{es ? 'Pareja' : 'Pair'}</th>
            <th className={`${th} hidden sm:table-cell`}>{es ? 'Mejora' : 'Improved'}</th>
            <th className={`${th} hidden sm:table-cell`}>Hcp</th>
            <th className={th}>{es ? 'Puntos' : 'Points'}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.student_id} className={rowCls(mine.includes(r.student_id))}>
              <td className="px-2 py-2.5 font-semibold text-gold-accent">{r.position}</td>
              <td className="px-2 py-2.5 font-medium">{r.player_name}</td>
              <td className={td}>{r.stages}</td>
              <td className={`${td} hidden sm:table-cell`}>{r.placePoints}</td>
              <td className={`${td} hidden sm:table-cell`}>{r.pairPoints}</td>
              <td className={`${td} hidden sm:table-cell`}>{r.improvePoints}</td>
              <td className={`${td} hidden sm:table-cell`}>{r.hcpPoints}</td>
              <td className={`${td} font-bold`}>{r.total.toLocaleString('es-MX')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Resultados de una etapa. `paid` (solo Coach) agrega los premios. */
export function StageTable({ rows, mine = [], es, paid }: { rows: StageRow[]; mine?: string[]; es: boolean; paid?: number }) {
  const tie = (p: number) => rows.filter((r) => r.place === p).length > 1;
  return (
    <div className={wrap}>
      <table className="w-full text-sm">
        <thead>
          <tr className={head}>
            <th className="px-2 py-2 text-left font-medium">#</th>
            <th className="px-2 py-2 text-left font-medium">{es ? 'Jugador' : 'Player'}</th>
            <th className={th}>Score</th>
            <th className={th}>{es ? 'Neto' : 'Net'}</th>
            {paid != null && <th className={th}>{es ? 'Premio' : 'Prize'}</th>}
            <th className={th}>{es ? 'Puntos' : 'Points'}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.student_id} className={rowCls(mine.includes(r.student_id))}>
              <td className="px-2 py-2.5 font-semibold text-gold-accent">{r.place}</td>
              <td className="px-2 py-2.5 font-medium">{r.player_name}</td>
              <td className={td}>{r.gross}</td>
              <td className={td}>{r.net}</td>
              {paid != null && (
                <td className={td}>
                  {r.place > 3 ? '' : tie(r.place) ? (es ? 'Empate' : 'Tie') : `$${(STAGE_PRIZE_PER_PLAYER[r.place - 1] * paid).toLocaleString('es-MX')}`}
                </td>
              )}
              <td className={`${td} font-bold`}>{r.total}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

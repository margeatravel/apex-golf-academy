import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { STAGE_PRIZE_PER_PLAYER, leagueHandicap, type SeasonRow, type StageRow } from '@/lib/ranking';

const th = 'px-2 py-2 text-right font-medium';
const td = 'px-2 py-2.5 text-right';
const wrap = 'overflow-x-auto rounded-lg border border-white/10';
const head = 'bg-white/5 text-[11px] text-ivory/60';
const rowCls = (mine: boolean) => (mine ? 'bg-gold-accent/15 text-ivory' : 'text-ivory/85 odd:bg-white/[0.02]');

const PARTS = [
  { key: 'placePoints', es: 'Lugar', en: 'Place', color: '#F0C040' },
  { key: 'pairPoints', es: 'Pareja', en: 'Pair', color: '#8FC9A8' },
  { key: 'improvePoints', es: 'Mejora', en: 'Improvement', color: '#F7F4EC' },
  { key: 'hcpPoints', es: 'Pegar handicap', en: 'Playing to handicap', color: '#D98F5C' },
  { key: 'bonus', es: 'Bono de asistencia', en: 'Attendance bonus', color: '#8AB4D8' },
] as const;

/** De dónde salen los puntos de un jugador. */
function Breakdown({ row, es }: { row: SeasonRow; es: boolean }) {
  const parts = PARTS.filter((p) => p.key !== 'bonus' || row.bonus > 0);
  return (
    <div className="space-y-2 pb-1">
      <div className="flex h-2.5 gap-0.5 overflow-hidden rounded" aria-hidden="true">
        {parts.filter((p) => row[p.key] > 0).map((p) => <span key={p.key} style={{ flexGrow: row[p.key], flexBasis: 0, background: p.color }} />)}
      </div>
      <ul className="grid gap-x-6 gap-y-1 text-sm text-ivory/85 sm:grid-cols-2">
        {parts.map((p) => (
          <li key={p.key} className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: p.color }} aria-hidden="true" />
            <span className="flex-1">{es ? p.es : p.en}</span>
            <b className="text-ivory">{row[p.key].toLocaleString('es-MX')}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Los tres primeros del año. Con menos de tres jugadores no se muestra. */
function Podium({ rows, es }: { rows: SeasonRow[]; es: boolean }) {
  if (rows.length < 3) return null;
  const cell = (r: SeasonRow, first: boolean, delay: number) => {
    // El color global de los <p> taparía el negro sobre dorado.
    const ink = first ? { color: '#1a1405' } : undefined;
    return (
    <li key={r.student_id} style={{ animationDelay: `${delay}s` }} className={`league-rise min-w-0 rounded-t-xl rounded-b-md px-1.5 text-center ${first ? 'bg-gold-accent py-6 text-black' : `border border-white/10 bg-white/10 text-ivory ${r === rows[1] ? 'py-4' : 'py-2.5'}`}`}>
      <p style={ink} className={`font-heading font-bold ${first ? 'text-2xl' : 'text-lg text-gold-accent'}`}>{r.position}{es ? 'º' : ''}</p>
      <p style={ink} className="break-words text-sm font-medium leading-tight">{r.player_name}</p>
      <p style={ink} className="mt-1 text-base font-bold">{r.total.toLocaleString('es-MX')}</p>
    </li>
    );
  };
  return <ol className="grid grid-cols-3 items-end gap-2" aria-label={es ? 'Primeros lugares' : 'Top three'}>{cell(rows[1], false, 0.2)}{cell(rows[0], true, 0.45)}{cell(rows[2], false, 0)}</ol>;
}

/** Ranking anual: podio y lista. Al tocar a un jugador se ve su desglose. */
export function SeasonTable({ rows, mine = [], es }: { rows: SeasonRow[]; mine?: string[]; es: boolean }) {
  const [open, setOpen] = useState<string | null | undefined>(undefined);
  const shown = open === undefined ? rows.find((r) => mine.includes(r.student_id))?.student_id ?? null : open;
  return (
    <div className="space-y-3">
      <Podium rows={rows} es={es} />
      <ul className="overflow-hidden rounded-lg border border-white/10">
        {rows.map((r) => {
          const on = shown === r.student_id;
          return (
            <li key={r.student_id} className={`border-b border-white/10 last:border-0 ${mine.includes(r.student_id) ? 'bg-gold-accent/15' : ''}`}>
              <button type="button" aria-expanded={on} onClick={() => setOpen(on ? null : r.student_id)} className="flex min-h-[48px] w-full items-center gap-3 px-3 py-2 text-left text-sm text-ivory">
                <span className="w-6 font-semibold text-gold-accent">{r.position}</span>
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{r.player_name}</span>
                  <span className="block text-xs text-ivory/70">{r.stages} {es ? (r.stages === 1 ? 'etapa' : 'etapas') : r.stages === 1 ? 'stage' : 'stages'}</span>
                </span>
                <b>{r.total.toLocaleString('es-MX')}</b>
                <ChevronDown className={`h-4 w-4 shrink-0 text-ivory/60 transition-transform ${on ? 'rotate-180' : ''}`} />
              </button>
              {on && <div className="px-3 pb-3"><Breakdown row={r} es={es} /></div>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Cómo baja el handicap de liga, etapa por etapa. */
export function HandicapChart({ initial, total, current, es }: { initial: number; total: number; current: number; es: boolean }) {
  if (total < 2) return null;
  const vals = Array.from({ length: total }, (_, i) => leagueHandicap(initial, i + 1));
  const last = vals[total - 1];
  const x = (i: number) => 20 + (i * 280) / (total - 1);
  const y = (v: number) => (initial === last ? 50 : 28 + ((initial - v) / (initial - last)) * 42);
  const now = Math.min(Math.max(current, 1), total) - 1;
  const word = es ? 'Etapa' : 'Stage';
  const label = (i: number) => (
    <text key={i} x={x(i)} y={y(vals[i]) - 10} textAnchor={i === 0 ? 'start' : i === total - 1 ? 'end' : 'middle'} fontSize="13" fontWeight="600" fill="#F7F4EC">{vals[i].toFixed(1)}</text>
  );
  return (
    <svg viewBox="0 0 320 100" className="w-full" role="img" aria-label={es
      ? `Handicap de liga: ${vals[0].toFixed(1)} en la etapa 1, ${vals[now].toFixed(1)} en la etapa ${now + 1} y ${last.toFixed(1)} en la etapa ${total}`
      : `League handicap: ${vals[0].toFixed(1)} at stage 1, ${vals[now].toFixed(1)} at stage ${now + 1} and ${last.toFixed(1)} at stage ${total}`}>
      <polyline points={vals.map((v, i) => `${x(i)},${y(v)}`).join(' ')} fill="none" stroke="#F0C040" strokeWidth="2" />
      {vals.map((v, i) => <circle key={i} cx={x(i)} cy={y(v)} r={i === now ? 6 : 3} fill={i === now ? '#F7F4EC' : '#F0C040'} stroke="#F0C040" strokeWidth="2" />)}
      {[...new Set([0, ...(now > 1 && now < total - 2 ? [now] : []), total - 1])].map(label)}
      <text x="20" y="96" fontSize="12" fill="#F7F4EC" fillOpacity="0.8">{word} 1</text>
      <text x="300" y="96" textAnchor="end" fontSize="12" fill="#F7F4EC" fillOpacity="0.8">{word} {total}</text>
    </svg>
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

/** Pestañas de la liga (alumno y Coach). */
export function LeagueTabs<T extends string>({ tabs, value, onChange, label }: { tabs: { id: T; label: string; badge?: number }[]; value: T; onChange: (t: T) => void; label: string }) {
  return (
    <div role="tablist" aria-label={label} className="grid gap-1.5 rounded-xl league-glass p-1.5" style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}>
      {tabs.map((t) => (
        <button key={t.id} type="button" role="tab" aria-selected={t.id === value} onClick={() => onChange(t.id)}
          className={`min-h-[44px] rounded-lg px-1 text-sm font-semibold transition-colors ${t.id === value ? 'bg-ivory text-black' : 'text-ivory/80'}`}>
          <span style={t.id === value ? { color: '#0e2a20' } : undefined}>{t.label}</span>
          {!!t.badge && <span className="ml-1.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-gold-accent px-1 text-xs" style={{ color: '#1a1405' }}>{t.badge}</span>}
        </button>
      ))}
    </div>
  );
}

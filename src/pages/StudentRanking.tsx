import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import { enUS, es as esLocale } from 'date-fns/locale';
import { ArrowLeft, Calendar, Camera, Check, Flame, Loader2, Target, TrendingUp, Trophy, Users } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useLanguage } from '@/contexts/LanguageContext';
import { setLeagueDemo } from '@/lib/leagueDemo';
import { useRankingData, RANKING_QUERY_KEY } from '@/hooks/useRankingData';
import {
  LEAGUE_FEE, cancunDate, computeSeason, computeStages, leagueHandicap, nextRound, nineHoleStrokes, sortRounds,
  type LeagueRound,
} from '@/lib/ranking';
import { CardPhoto, HolesInput, holesToText, parseHoles } from '@/components/LeagueCard';
import { HandicapChart, LeagueTabs, SeasonTable, StageTable } from '@/components/LeagueTables';
import { Button } from '@/components/ui/button';
import { ApexMark } from '@/components/ApexBrand';
import { LanguageToggle } from '@/components/LanguageToggle';

const db = supabase as any;
const box = 'rounded-lg league-glass p-4 space-y-3';
const h2 = 'text-ivory font-semibold text-base';
const gold = 'bg-gold-accent text-black hover:bg-gold-accent/90';

export default function StudentRanking() {
  const { language } = useLanguage();
  const es = language === 'es';
  const L = (a: string, b: string) => (es ? a : b);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { data, isLoading, isError } = useRankingData(true);
  const [picked, setPicked] = useState<string | null>(null);
  const [stagePick, setStagePick] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<'ranking' | 'stage' | 'calendar'>('ranking');

  const season = data?.season ?? null;
  const rounds = useMemo(() => sortRounds(data?.rounds ?? []), [data?.rounds]);
  const board = data?.board ?? [];
  const entries = data?.entries ?? [];
  const players = data?.players ?? [];
  const closed = season?.status === 'closed';
  const stages = useMemo(() => computeStages(rounds, board), [rounds, board]);
  const ranking = useMemo(() => computeSeason(stages, closed), [stages, closed]);

  const today = cancunDate();
  const stageNo = (id: string) => rounds.findIndex((r) => r.id === id) + 1;
  // Quien ya juega; si nadie, el primer hijo; si no, uno mismo.
  const player =
    players.find((p) => p.student_id === picked) ??
    players.find((p) => entries.some((e) => e.student_id === p.student_id)) ??
    players[0] ?? null;
  const pid = player?.student_id ?? '';
  const mineIds = players.map((p) => p.student_id);
  const entryOf = (roundId: string) => entries.find((e) => e.round_id === roundId && e.student_id === pid) ?? null;

  const upcoming = closed ? null : nextRound(rounds, today);
  const entry = upcoming ? entryOf(upcoming.id) : null;
  const partners = entry?.pair_no != null && upcoming
    ? board.filter((b) => b.round_id === upcoming.id && b.pair_no === entry.pair_no && b.student_id !== pid)
    : [];
  // Tarjeta: la etapa más reciente ya jugada (hoy incluido) a la que fue.
  const cardRound: LeagueRound | null = closed ? null
    : [...rounds].reverse().find((r) => r.round_date <= today && entryOf(r.id)) ?? null;
  const cardEntry = cardRound ? entryOf(cardRound.id) : null;

  const withResults = rounds.filter((r) => (stages.get(r.id) ?? []).length > 0);
  const shown = withResults.find((r) => r.id === stagePick) ?? withResults[withResults.length - 1] ?? null;
  const myRow = shown ? stages.get(shown.id)?.find((r) => r.student_id === pid) : undefined;
  const myHoles = shown ? entryOf(shown.id)?.holes : null;
  const fund = rounds.reduce((a, r) => a + (board.find((b) => b.round_id === r.id)?.fee_paid_count ?? 0), 0) * LEAGUE_FEE.fund;

  // Handicap inicial de la temporada: es el mismo en todas sus etapas.
  const initialHcp = entries.find((e) => e.student_id === pid && e.assigned_handicap != null)?.assigned_handicap ?? null;
  const hcpStage = upcoming ? stageNo(upcoming.id) : rounds.length;

  // Lo que se ve primero: su lugar, sus puntos y sus medallas.
  const me = ranking.find((r) => r.student_id === pid) ?? null;
  const myRows = withResults.map((r) => stages.get(r.id)?.find((x) => x.student_id === pid) ?? null);
  const lastRow = [...myRows].reverse().find(Boolean) ?? null;
  let streak = 0;
  for (let i = myRows.length - 1; i >= 0 && myRows[i]; i--) streak++;
  const medals = [
    streak >= 2 && { icon: Flame, text: L(`${streak} etapas seguidas`, `${streak} stages in a row`) },
    lastRow?.place === 1 && { icon: Trophy, text: L('Ganó la etapa', 'Won the stage') },
    !!lastRow?.improvePoints && { icon: TrendingUp, text: L('Mejoró', 'Improved') },
    !!lastRow?.hcpPoints && { icon: Target, text: L('Pegó su handicap', 'Played to handicap') },
  ].filter(Boolean) as { icon: typeof Flame; text: string }[];
  const points = useCountUp(me?.total ?? 0);
  const firstName = (player?.full_name ?? me?.player_name ?? '').trim().split(/\s+/)[0];
  const canSendCard = !!cardRound && !!cardEntry && cardEntry.assigned_handicap != null && ['none', 'returned'].includes(cardEntry.card_status);
  const shortDay = (d: string) => format(new Date(`${d}T12:00:00`), es ? "EEE d 'de' MMM" : 'EEE, MMM d', { locale: es ? esLocale : enUS });
  const goCard = () => { setTab('stage'); setTimeout(() => document.getElementById('league-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60); };

  const refresh = () => qc.invalidateQueries({ queryKey: RANKING_QUERY_KEY });
  const attend = async (yes: boolean) => {
    if (!upcoming || !pid) return;
    if (data?.viewOnly) return void toast.info(L('Vista previa: esto lo toca el alumno. Tú puedes agregarlo desde tu Ranking.', 'Preview: the student does this. You can add them from your Ranking page.'));
    setBusy(true);
    const { error } = await db.rpc('league_set_attendance', { p_round: upcoming.id, p_student: pid, p_attending: yes });
    setBusy(false);
    if (error) return void toast.error(error.message);
    toast.success(yes ? L('Asistencia confirmada', 'Attendance confirmed') : L('Asistencia cancelada', 'Attendance cancelled'));
    refresh();
  };
  const day = (d: string) => format(new Date(`${d}T12:00:00`), es ? "EEEE d 'de' MMMM" : 'EEEE, MMMM d', { locale: es ? esLocale : enUS });

  return (
    <div className="app-bg min-h-screen pb-mobile-safe">
      <header className="glass-header sticky top-0 z-10">
        <div className="container mx-auto px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Link to="/dashboard" aria-label={L('Volver', 'Back')} className="text-ivory/80 hover:text-ivory"><ArrowLeft className="h-4 w-4" /></Link>
            <Link to="/dashboard" aria-label={L('Inicio', 'Home')}><ApexMark size="md" /></Link>
          </div>
          <LanguageToggle variant="header" />
        </div>
      </header>

      <main className="container mx-auto px-4 py-6 max-w-2xl space-y-5">
        <div className="rounded-lg league-glass px-4 py-3">
          <h1 className="font-heading text-2xl font-bold text-foreground">{season?.name ?? 'Margea Junior Golf League'}</h1>
          <p className="text-ivory/70 text-sm mt-1">{L('Una etapa al mes · 9 hoyos', 'One stage a month · 9 holes')}{season ? ` · ${season.year}` : ''}</p>
        </div>

        {isLoading ? (
          <div className="flex justify-center py-16"><Loader2 className="h-8 w-8 animate-spin text-gold-accent" /></div>
        ) : isError ? (
          <div className={box}>
            <p className="text-ivory">{L('No se pudo cargar el ranking.', 'The ranking could not be loaded.')}</p>
            <Button className={gold} onClick={refresh}>{L('Reintentar', 'Try again')}</Button>
          </div>
        ) : !season || rounds.length === 0 ? (
          <div className={`${box} text-center`}>
            <Trophy className="h-8 w-8 text-gold-accent mx-auto" />
            <p className="text-ivory font-semibold">{L('La liga está por empezar', 'The league is about to start')}</p>
            <p className="text-ivory/70 text-sm">{L('Aquí vas a ver la primera etapa en cuanto tu Coach la publique.', 'The first stage will show here once your Coach publishes it.')}</p>
          </div>
        ) : (
          <>
            {data?.demo && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-gold-accent bg-gold-accent/15 px-4 py-3">
                <p className="min-w-0 flex-1 basis-48 text-sm text-ivory"><b>{L('Datos de prueba.', 'Test data.')}</b> {L('Solo tú los ves y nada se guarda.', 'Only you see them and nothing is saved.')}</p>
                <Button size="sm" className={gold} onClick={() => setLeagueDemo(false)}>{L('Quitar', 'Remove')}</Button>
              </div>
            )}
            {players.length > 1 && (
              <div className="flex flex-wrap gap-2" role="group" aria-label={L('Jugador', 'Player')}>
                {players.map((p) => (
                  <button
                    key={p.student_id} type="button" aria-pressed={p.student_id === pid} onClick={() => setPicked(p.student_id)}
                    className={`min-h-[40px] px-4 rounded-full border text-sm ${p.student_id === pid ? 'bg-gold-accent text-black border-gold-accent' : 'league-glass text-ivory'}`}
                  >
                    {p.is_self ? L('Yo', 'Me') : p.full_name}
                  </button>
                ))}
              </div>
            )}

            <section className="relative overflow-hidden rounded-2xl league-glass px-4 py-5 text-center">
              {me && me.position <= 3 && CONFETTI.map((c, i) => (
                <span key={`${pid}-${i}`} aria-hidden="true" className="league-confetti" style={{ left: `${6 + i * 7.4}%`, background: c, animationDelay: `${0.5 + (i % 5) * 0.12}s` }} />
              ))}
              {me ? (
                <>
                  <div className="text-sm text-ivory/80">{firstName ? `${firstName}, ` : ''}{player?.is_self === false ? L('va en', 'is in') : firstName ? L('vas en', 'you are in') : L('Vas en', 'You are in')}</div>
                  <div key={`${pid}-${me.position}`} className="league-pop font-heading text-7xl font-bold leading-none text-gold-accent">{me.position}{es ? 'º' : ''}</div>
                  <div className="mt-1 text-xl font-semibold text-ivory">{points.toLocaleString('es-MX')} {L('puntos', 'points')}</div>
                  {medals.length > 0 && (
                    <ul className="mt-3 flex flex-wrap justify-center gap-1.5">
                      {medals.map((m, i) => (
                        <li key={m.text} className="league-pop inline-flex items-center gap-1 rounded-full bg-gold-accent px-2.5 py-1 text-xs font-semibold" style={{ color: '#1a1405', animationDelay: `${0.7 + i * 0.15}s` }}>
                          <m.icon className="h-3.5 w-3.5" aria-hidden="true" />{m.text}
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              ) : (
                <>
                  <Trophy className="league-pop mx-auto h-12 w-12 text-gold-accent" aria-hidden="true" />
                  <div className="mt-2 font-heading text-2xl font-bold text-ivory">{withResults.length ? L('Juega tu primera etapa', 'Play your first stage') : L('La liga está por arrancar', 'The league is about to start')}</div>
                  <div className="mt-1 text-sm text-ivory/80">{upcoming ? `${upcoming.name} · ${day(upcoming.round_date)}` : L('Tus puntos van a salir aquí.', 'Your points will show here.')}</div>
                </>
              )}
            </section>

            {canSendCard && cardRound ? (
              <Button className={`w-full min-h-[52px] text-base league-glow ${gold}`} onClick={goCard}><Camera className="h-5 w-5" />{L('Subir mi tarjeta', 'Upload my scorecard')} · {cardRound.name}</Button>
            ) : upcoming && entry ? (
              <div className="flex min-h-[52px] items-center justify-center gap-2 rounded-lg border border-gold-accent/60 px-3 text-sm font-semibold text-ivory"><Check className="h-5 w-5 text-gold-accent" aria-hidden="true" />{L('Ya estás en la', 'You are in')} {upcoming.name} · {shortDay(upcoming.round_date)}</div>
            ) : upcoming && player?.can_join && upcoming.date_confirmed ? (
              <Button className={`w-full min-h-[52px] text-base league-glow ${gold}`} disabled={busy} onClick={() => attend(true)}>{L('Voy a la', 'I’m in for')} {upcoming.name} · {shortDay(upcoming.round_date)}</Button>
            ) : upcoming && player && !player.can_join ? (
              <Button className={`w-full min-h-[52px] text-base ${gold}`} onClick={() => navigate('/plans')}>{L('Ver planes para jugar la liga', 'View plans to play the league')}</Button>
            ) : null}

            <LeagueTabs<'ranking' | 'stage' | 'calendar'> label={L('Secciones', 'Sections')} value={tab} onChange={setTab}
              tabs={[{ id: 'ranking', label: 'Ranking' }, { id: 'stage', label: L('Mi etapa', 'My stage') }, { id: 'calendar', label: L('Calendario', 'Calendar') }]} />

            {tab === 'ranking' && (
              <>
            <section className={box}>
              <h2 className={h2}>{L('Ranking anual', 'Annual ranking')}</h2>
              {ranking.length ? <SeasonTable rows={ranking} mine={mineIds} es={es} /> : <p className="text-sm text-ivory/70">{L('Aún no hay resultados.', 'No results yet.')}</p>}
              <p className="text-sm text-ivory/70">{L('Fondo anual para premios', 'Annual prize fund')}: <b className="text-ivory">${fund.toLocaleString('es-MX')}</b></p>
            </section>

            <details className={`${box} text-sm text-ivory/80`}>
              <summary className="cursor-pointer text-ivory font-semibold">{L('Cómo se ganan los puntos', 'How points work')}</summary>
              <ul className="list-disc pl-5 pt-2 space-y-1.5">
                <li>{L('Tu lugar con score neto: 100, 80, 65, 55, 45, 40 y después 5 menos por lugar.', 'Your net-score place: 100, 80, 65, 55, 45, 40, then 5 fewer per place.')}</li>
                <li>{L('Lugar de tu pareja: 60, 45, 35, 25, 15 y después 10.', 'Your pair’s place: 60, 45, 35, 25, 15, then 10.')}</li>
                <li>{L('Mejora: 2 puntos por cada 1% contra tu etapa pasada.', 'Improvement: 2 points per 1% better than your last stage.')}</li>
                <li>{L('Neto igual al par: 10 puntos, y 5 más por cada golpe debajo.', 'Net equal to par: 10 points, plus 5 for each stroke under.')}</li>
                <li>{L('Al final del año: 100 puntos a quien más etapas jugó.', 'At year end: 100 points for whoever played the most stages.')}</li>
                <li>{L('Tu handicap de liga baja 2% cada etapa y en 9 hoyos se usa la mitad.', 'Your league handicap drops 2% each stage; half of it applies over 9 holes.')}</li>
              </ul>
            </details>
              </>
            )}
            {tab === 'stage' && (
              <>
            {upcoming && (
              <section className={box}>
                <h2 className={h2}>{L('Próxima etapa', 'Next stage')}: {upcoming.name}</h2>
                <p className="flex items-start gap-2 text-sm text-ivory/80">
                  <Calendar className="h-4 w-4 mt-0.5 shrink-0" />
                  <span>{day(upcoming.round_date)}{upcoming.tee_time ? ` · ${upcoming.tee_time}` : ''}<br />{upcoming.course_name}{!upcoming.date_confirmed && <><br /><span className="text-gold-accent">{L('Fecha tentativa', 'Tentative date')}</span></>}</span>
                </p>
                {entry ? (
                  <>
                    <p className="flex items-start gap-2 text-sm text-ivory">
                      <Users className="h-4 w-4 mt-0.5 shrink-0 text-gold-accent" />
                      <span>
                        {partners.length > 0
                          ? <>{L('Tu pareja', 'Your partner')}: <b>{partners.map((p) => p.player_name).join(es ? ' y ' : ' and ')}</b></>
                          : L('Tu pareja aparece aquí cuando haya más jugadores confirmados.', 'Your partner shows here once more players confirm.')}
                      </span>
                    </p>
                    {entry.assigned_handicap != null ? (
                      <p className="text-sm text-ivory/80">
                        {L('Handicap de liga', 'League handicap')}: <b className="text-ivory">{leagueHandicap(Number(entry.assigned_handicap), stageNo(upcoming.id)).toFixed(1)}</b>
                        {' · '}{L('en 9 hoyos', 'over 9 holes')}: <b className="text-ivory">{nineHoleStrokes(Number(entry.assigned_handicap), stageNo(upcoming.id))}</b>
                      </p>
                    ) : (
                      <p className="text-sm text-ivory/80">{L('Tu Coach te va a asignar tu handicap de liga.', 'Your Coach will assign your league handicap.')}</p>
                    )}
                    <p className="text-sm text-ivory/80">
                      {L('Cuota', 'Fee')}: ${LEAGUE_FEE.total} · {entry.fee_paid ? L('pagada', 'paid') : L('pendiente, se paga con tu Coach', 'pending, pay your Coach')}
                    </p>
                    {!entry.fee_paid && entry.card_status === 'none' && (
                      <Button variant="outline" disabled={busy} onClick={() => attend(false)}>{L('Cancelar asistencia', 'Cancel attendance')}</Button>
                    )}
                  </>
                ) : player?.can_join && !upcoming.date_confirmed ? (
                  <p className="text-sm text-ivory/80">{L('La inscripción se abre cuando tu Coach confirme la fecha.', 'Sign-up opens once your Coach confirms the date.')}</p>
                ) : player?.can_join ? (
                  <>
                    <p className="text-sm text-ivory/80">{L('Cuota por etapa', 'Fee per stage')}: ${LEAGUE_FEE.total}. {L('Se paga con tu Coach.', 'Pay your Coach.')}</p>
                    <Button className={`w-full ${gold}`} disabled={busy} onClick={() => attend(true)}>{L('Confirmar asistencia', 'Confirm attendance')}</Button>
                  </>
                ) : (
                  <>
                    <p className="text-sm text-ivory/80">{L('Para jugar la liga necesitas mínimo el plan Scratch.', 'You need at least the Scratch plan to play the league.')}</p>
                    <Button className={`w-full ${gold}`} onClick={() => navigate('/plans')}>{L('Ver planes', 'View plans')}</Button>
                  </>
                )}
              </section>
            )}

            {cardRound && cardEntry && cardEntry.card_status !== 'approved' && (
              <section id="league-card" className={`${box} scroll-mt-24`}>
                <h2 className={h2}>{L('Tu tarjeta', 'Your scorecard')}: {cardRound.name}</h2>
                {cardEntry.assigned_handicap == null ? (
                  <p className="text-sm text-ivory/80">{L('Podrás subirla cuando tu Coach te asigne tu handicap de liga.', 'You can upload it once your Coach assigns your league handicap.')}</p>
                ) : (
                  <>
                    {cardEntry.card_status === 'submitted' && <p className="text-sm text-ivory/80">{L('Enviada. Los puntos salen cuando tu Coach la apruebe.', 'Sent. Points show once your Coach approves it.')}</p>}
                    {cardEntry.card_status === 'returned' && <p className="text-sm text-gold-accent">{L('Tu Coach te pidió corregirla. Revisa los hoyos y la foto, y vuelve a enviarla.', 'Your Coach asked for a correction. Check the holes and photo, then send it again.')}</p>}
                    <CardForm key={cardEntry.id + pid} round={cardRound} studentId={pid} holes={cardEntry.holes} path={cardEntry.card_path} viewOnly={!!data?.viewOnly} sent={cardEntry.card_status === 'submitted'} es={es} onSaved={refresh} />
                  </>
                )}
              </section>
            )}

            {shown && (
              <section className={box}>
                <h2 className={h2}>{L('Resultados por etapa', 'Results by stage')}</h2>
                <div className="flex flex-wrap gap-2" role="group" aria-label={L('Etapa', 'Stage')}>
                  {withResults.map((r) => (
                    <button key={r.id} type="button" aria-pressed={r.id === shown.id} onClick={() => setStagePick(r.id)}
                      className={`min-h-[36px] px-3 rounded-full border text-sm ${r.id === shown.id ? 'bg-gold-accent text-black border-gold-accent' : 'border-white/15 text-ivory/80'}`}>
                      {r.name}
                    </button>
                  ))}
                </div>
                <StageTable rows={stages.get(shown.id) ?? []} mine={mineIds} es={es} />
                {myRow && (
                  <div className="border-t border-white/10 pt-3 space-y-1.5 text-sm text-ivory/80">
                    <p className="text-ivory font-semibold">{myRow.player_name}: {myRow.total} {L('puntos', 'points')}</p>
                    <Line a={`${L('Tu lugar', 'Your place')}: ${myRow.place}`} b={myRow.placePoints} />
                    <Line a={myRow.pairPlace ? `${L('Lugar de tu pareja', 'Pair place')}: ${myRow.pairPlace}` : L('Pareja: falta la otra tarjeta', 'Pair: the other card is missing')} b={myRow.pairPoints} />
                    <Line a={L('Mejora contra tu etapa pasada', 'Improvement on your last stage')} b={myRow.improvePoints} />
                    <Line a={L('Pegar tu handicap', 'Playing to your handicap')} b={myRow.hcpPoints} />
                    {myHoles && <p>{L('Hoyo por hoyo', 'Hole by hole')}: <span className="text-ivory">{myHoles.join(' · ')}</span></p>}
                  </div>
                )}
              </section>
            )}

            {initialHcp != null && rounds.length > 1 && (
              <section className={box}>
                <h2 className={h2}>{L('Handicap de liga', 'League handicap')}{player && !player.is_self && player.full_name ? `: ${player.full_name}` : ''}</h2>
                <HandicapChart initial={Number(initialHcp)} total={rounds.length} current={hcpStage} es={es} />
                <p className="text-sm text-ivory/80">{L('Baja 2% cada etapa. El punto grande es tu etapa actual.', 'It drops 2% each stage. The large dot is your current stage.')}</p>
              </section>
            )}

              </>
            )}
            {tab === 'calendar' && (
              <>
            <section className={box}>
              <h2 className={h2}>{L('Calendario', 'Calendar')}</h2>
              <ul className="text-sm">
                {rounds.map((r) => (
                  <li key={r.id} className="flex justify-between gap-3 py-2.5 border-b border-white/10 last:border-0">
                    <span className="text-ivory">{r.name}</span>
                    <span className="text-right text-ivory/80">{day(r.round_date)}{!r.date_confirmed && ` · ${L('tentativa', 'tentative')}`}</span>
                  </li>
                ))}
              </ul>
            </section>

              </>
            )}
          </>
        )}
      </main>
    </div>
  );
}

const CONFETTI = ['#F0C040', '#8FC9A8', '#F7F4EC', '#D98F5C', '#8AB4D8', '#F0C040', '#F7F4EC', '#8FC9A8', '#D98F5C', '#F0C040', '#8AB4D8', '#F7F4EC'];

/** Cuenta de 0 al valor; sin animación si la persona pidió menos movimiento. */
function useCountUp(value: number): number {
  const [n, setN] = useState(value);
  useEffect(() => {
    if (!value || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return void setN(value);
    let raf = 0;
    const t0 = performance.now();
    const tick = (t: number) => {
      const k = Math.min(1, (t - t0) / 1100);
      setN(Math.round(value * (1 - (1 - k) ** 3)));
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return n;
}

const Line = ({ a, b }: { a: string; b: number }) => (
  <p className="flex justify-between gap-3"><span>{a}</span><b className="text-ivory">{b}</b></p>
);

function CardForm({ round, studentId, holes, path, sent, viewOnly, es, onSaved }: {
  round: LeagueRound; studentId: string; holes: number[] | null; path: string | null; sent: boolean; viewOnly: boolean; es: boolean; onSaved: () => void;
}) {
  const L = (a: string, b: string) => (es ? a : b);
  const [vals, setVals] = useState(holesToText(holes));
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);

  const send = async () => {
    if (viewOnly) return void toast.info(L('Vista previa: la tarjeta la envía el alumno. Tú puedes capturar el score desde tu Ranking.', 'Preview: the student sends the card. You can enter the score from your Ranking page.'));
    const h = parseHoles(vals);
    if (!h) return void toast.error(L('Escribe el score de los 9 hoyos.', 'Enter the score for all 9 holes.'));
    if (!file && !path) return void toast.error(L('Falta la foto de tu tarjeta firmada.', 'The photo of your signed card is missing.'));
    setBusy(true);
    try {
      let p = path;
      if (file) {
        const ext = (file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '');
        p = `${studentId}/${round.id}-${Date.now()}.${ext}`;
        const { error } = await supabase.storage.from('league-cards').upload(p, file, { contentType: file.type || 'image/jpeg' });
        if (error) throw error;
      }
      const { error } = await db.rpc('league_submit_card', { p_round: round.id, p_student: studentId, p_holes: h, p_path: p });
      if (error) throw error;
      toast.success(L('Tarjeta enviada', 'Scorecard sent'));
      setFile(null);
      onSaved();
    } catch (e: any) {
      toast.error(e?.message ?? L('No se pudo enviar.', 'It could not be sent.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <HolesInput value={vals} onChange={setVals} label={L('Hoyo', 'Hole')} />
      {path && !file && <CardPhoto path={path} alt={L('Foto de tu tarjeta', 'Your scorecard photo')} />}
      <label className="flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-lg border border-white/20 px-3 text-sm text-ivory focus-within:ring-2 focus-within:ring-gold-accent">
        <Camera className="h-4 w-4 shrink-0" />
        <span className="truncate">{file ? file.name : path ? L('Cambiar foto', 'Change photo') : L('Foto de tu tarjeta firmada', 'Photo of your signed card')}</span>
        <input type="file" accept="image/*" className="sr-only" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
      </label>
      <Button className={`w-full ${gold}`} disabled={busy} onClick={send}>
        {busy && <Loader2 className="h-4 w-4 animate-spin" />}
        {sent ? L('Volver a enviar', 'Send again') : L('Enviar tarjeta', 'Send scorecard')}
      </Button>
    </div>
  );
}

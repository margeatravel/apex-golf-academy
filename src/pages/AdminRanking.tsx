import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import { enUS, es as esLocale } from 'date-fns/locale';
import { Check, ChevronDown, ChevronRight, Eye, FlaskConical, Loader2, Plus, Shuffle, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { useLanguage } from '@/contexts/LanguageContext';
import { setLeagueDemo } from '@/lib/leagueDemo';
import { useRankingData, RANKING_QUERY_KEY, type LeagueEntry } from '@/hooks/useRankingData';
import {
  LEAGUE_FEE, STAGE_PRIZE_PER_PLAYER, cancunDate, computeSeason, computeStages, leagueHandicap, nextRound,
  nineHoleStrokes, sortRounds, tentativeFridays, type LeagueRound,
} from '@/lib/ranking';
import { CardPhoto, HolesInput, holesToText, parseHoles } from '@/components/LeagueCard';
import { LeagueTabs, SeasonTable, StageTable } from '@/components/LeagueTables';
import { InternalHeader } from '@/components/InternalHeader';
import { SocialFooter } from '@/components/SocialFooter';
import { SearchableStudentSelect, useStudentsList } from '@/components/SearchableStudentSelect';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { DateField } from '@/components/ui/date-field';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';

const db = supabase as any;
const box = 'rounded-lg league-glass p-4 space-y-3';
const field = 'bg-white/5 border-white/15 text-ivory';
const gold = 'bg-gold-accent text-black hover:bg-gold-accent/90';
const money = (n: number) => `$${n.toLocaleString('es-MX')}`;
type Ask = { title: string; body: string; action: string; run: () => PromiseLike<{ error: any }>; ok: string };

function parseHcp(v: string): number | null {
  const n = parseFloat(v.replace(',', '.'));
  return Number.isFinite(n) && n >= 0 && n <= 54 ? Math.round(n * 10) / 10 : null;
}

/** Después de agregar, mover o borrar: "Etapa N" sigue el orden de las fechas. */
async function renumber(seasonId: string): Promise<{ error: any }> {
  const { data, error } = await db.from('tournament_rounds').select('id, name').eq('season_id', seasonId).order('round_date', { ascending: true });
  if (error) return { error };
  for (const [i, r] of (data as { id: string; name: string }[]).entries()) {
    const name = `Etapa ${i + 1}`;
    if (!/^Etapa \d+$/.test(r.name) || r.name === name) continue;
    const { error: e } = await db.from('tournament_rounds').update({ name }).eq('id', r.id);
    if (e) return { error: e };
  }
  if (!data.length) return { error: null };
  return db.from('tournament_seasons').update({ total_stages: Math.min(24, data.length) }).eq('id', seasonId);
}
const thenRenumber = async (q: PromiseLike<{ error: any }>, seasonId: string) => {
  // Datos de prueba (ids que no son uuid): no se manda nada a la base de datos.
  if (!/^[0-9a-f]{8}-/.test(seasonId)) return { error: null };
  const { error } = await q;
  return error ? { error } : renumber(seasonId);
};

/** Junior Golf League — vista del Coach. */
export default function AdminRanking() {
  const { user, setPreviewTier } = useAuth();
  const navigate = useNavigate();
  const { language } = useLanguage();
  const es = language === 'es';
  const L = (a: string, b: string) => (es ? a : b);
  const qc = useQueryClient();
  const { data, isLoading, isError } = useRankingData();
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [openId, setOpenId] = useState<string | null | undefined>(undefined);
  const [tab, setTab] = useState<'stage' | 'ranking' | 'more'>('stage');
  const [seasonForm, setSeasonForm] = useState({ name: 'Margea Junior Golf League', year: String(new Date().getFullYear() + (new Date().getMonth() === 11 ? 1 : 0)), stages: '11' });
  const [newRound, setNewRound] = useState({ date: '', tee: '3:30 o 4:00 pm', par: '36' });

  const season = data?.season ?? null;
  const rounds = useMemo(() => sortRounds(data?.rounds ?? []), [data?.rounds]);
  const entries = data?.entries ?? [];
  const pending = entries.filter((e) => e.card_status === 'submitted');
  const closed = season?.status === 'closed';
  const stages = useMemo(() => computeStages(rounds, data?.board ?? []), [rounds, data?.board]);
  const ranking = useMemo(() => computeSeason(stages, closed), [stages, closed]);
  const paidTotal = entries.filter((e) => e.fee_paid).length;
  // La etapa que toca: con tarjetas por aprobar, luego la ya jugada a la que le faltan scores, luego la próxima.
  const today = cancunDate();
  const of = (id: string) => entries.filter((e) => e.round_id === id);
  const unfinished = [...rounds].reverse().find((r) => r.round_date <= today && of(r.id).length > 0 && (stages.get(r.id) ?? []).length < of(r.id).length);
  const open = openId ?? pending[0]?.round_id ?? unfinished?.id ?? nextRound(rounds)?.id ?? rounds[rounds.length - 1]?.id ?? null;
  const sel = rounds.find((r) => r.id === open) ?? null;
  const selEntries = sel ? of(sel.id) : [];
  const selResults = sel ? stages.get(sel.id) ?? [] : [];
  const selReview = selEntries.filter((e) => e.card_status === 'submitted').length;
  const selDone = selEntries.length > 0 && selResults.length === selEntries.length;
  const go = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const shortDay = (d: string) => format(new Date(`${d}T12:00:00`), es ? "EEE d 'de' MMM" : 'EEE, MMM d', { locale: es ? esLocale : enUS });

  const act = async (q: PromiseLike<{ error: any }>, ok: string): Promise<boolean> => {
    if (data?.demo) {
      toast.info(L('Datos de prueba: aquí no se guarda nada.', 'Test data: nothing is saved here.'));
      return false;
    }
    setBusy(true);
    const { error } = await q;
    setBusy(false);
    if (error) {
      toast.error(error.code === '23505' ? L('Ese alumno ya está en esta etapa.', 'That student is already in this stage.') : error.message);
      return false;
    }
    toast.success(ok);
    qc.invalidateQueries({ queryKey: RANKING_QUERY_KEY });
    return true;
  };

  const createSeason = () => {
    const year = parseInt(seasonForm.year, 10);
    const total = parseInt(seasonForm.stages, 10);
    if (!seasonForm.name.trim() || !(year > 2000) || !(total >= 1 && total <= 24)) return void toast.error(L('Revisa nombre, año y número de etapas.', 'Check the name, year and number of stages.'));
    const create = async () => {
      const { data: s, error } = await db.from('tournament_seasons').insert({ name: seasonForm.name.trim(), year, total_stages: total, course_name: 'Puerto Cancún', status: 'active', created_by: user?.id ?? null }).select('id').single();
      if (error) return { error };
      return db.from('tournament_rounds').insert(tentativeFridays(year, total).map((d, i) => ({ season_id: s.id, name: `Etapa ${i + 1}`, round_date: d, tee_time: '3:30 o 4:00 pm', par: 36, date_confirmed: true, course_name: 'Puerto Cancún', created_by: user?.id ?? null })));
    };
    void act(create(), L('Temporada y etapas creadas', 'Season and stages created'));
  };
  const playedAfter = (date: string) => rounds.some((r) => r.round_date >= date && (stages.get(r.id) ?? []).length > 0);
  const createRound = async () => {
    const par = parseInt(newRound.par, 10);
    if (!season || !newRound.date || !(par >= 27 && par <= 40)) return void toast.error(L('Elige la fecha y revisa el par.', 'Pick the date and check the par.'));
    if (rounds.some((r) => r.round_date === newRound.date)) return void toast.error(L('Ya hay una etapa ese día.', 'There is already a stage that day.'));
    if (playedAfter(newRound.date)) return void toast.error(L('Ya hay resultados en una etapa posterior a esa fecha.', 'A later stage already has results.'));
    if (await act(thenRenumber(db.from('tournament_rounds').insert({ season_id: season.id, name: `Etapa ${rounds.length + 1}`, round_date: newRound.date, tee_time: newRound.tee.trim() || null, par, date_confirmed: true, course_name: season.course_name, created_by: user?.id ?? null }), season.id), L('Etapa agregada', 'Stage added')))
      setNewRound({ ...newRound, date: '' });
  };

  return (
    <div className="app-bg min-h-screen pb-mobile-safe">
      <InternalHeader title="Junior Golf League" subtitle={L('Etapas, parejas y ranking', 'Stages, pairs and ranking')} backTo="/admin" />
      <main className="container mx-auto px-4 py-6 max-w-3xl space-y-5">
        {isLoading ? (
          <div className="flex justify-center py-16"><Loader2 className="h-8 w-8 animate-spin text-gold-accent" /></div>
        ) : isError ? (
          <div className={box}>
            <p className="text-ivory">{L('No se pudo cargar la liga.', 'The league could not be loaded.')}</p>
            <Button className={gold} onClick={() => qc.invalidateQueries({ queryKey: RANKING_QUERY_KEY })}>{L('Reintentar', 'Try again')}</Button>
          </div>
        ) : (
          <>
            {data?.demo && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-gold-accent bg-gold-accent/15 px-4 py-3">
                <p className="min-w-0 flex-1 basis-48 text-sm text-ivory"><b>{L('Datos de prueba.', 'Test data.')}</b> {L('Solo tú los ves y nada se guarda.', 'Only you see them and nothing is saved.')}</p>
                <Button size="sm" className={gold} onClick={() => setLeagueDemo(false)}>{L('Quitar', 'Remove')}</Button>
              </div>
            )}
            {season && (
              <LeagueTabs<'stage' | 'ranking' | 'more'> label={L('Secciones', 'Sections')} value={tab} onChange={setTab}
                tabs={[{ id: 'stage', label: L('Etapa', 'Stage'), badge: pending.length }, { id: 'ranking', label: 'Ranking' }, { id: 'more', label: L('Más', 'More') }]} />
            )}
            {season && tab === 'ranking' && (
              <section className="grid grid-cols-3 gap-2 text-center">
                <Stat a={L('Etapas', 'Stages')} b={String(rounds.length)} />
                <Stat a={L('Jugadores', 'Players')} b={String(new Set(entries.map((e) => e.student_id)).size)} />
                <Stat a={L('Fondo anual', 'Annual fund')} b={money(paidTotal * LEAGUE_FEE.fund)} />
              </section>
            )}

            {season && tab === 'more' && (
              <Button variant="outline" className="w-full" onClick={() => { setPreviewTier('scratch'); navigate('/ranking'); }}>
                <Eye className="h-4 w-4" />{L('Ver como alumno', 'View as student')}
              </Button>
            )}
            {!data?.demo && (!season || tab === 'more') && (
              <Button variant="outline" className="w-full" onClick={() => { setOpenId(undefined); setLeagueDemo(true); }}>
                <FlaskConical className="h-4 w-4" />{L('Ver con datos de prueba', 'View with test data')}
              </Button>
            )}

            {(!season || (closed && tab === 'more')) && (
              <section className={box}>
                <h2 className="text-ivory font-semibold">{L('Crear temporada', 'Create season')}</h2>
                <Field id="s-name" label={L('Nombre', 'Name')}><Input id="s-name" className={field} value={seasonForm.name} onChange={(e) => setSeasonForm({ ...seasonForm, name: e.target.value })} /></Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field id="s-year" label={L('Año', 'Year')}><Input id="s-year" inputMode="numeric" className={field} value={seasonForm.year} onChange={(e) => setSeasonForm({ ...seasonForm, year: e.target.value })} /></Field>
                  <Field id="s-total" label={L('Número de etapas', 'Number of stages')}><Input id="s-total" inputMode="numeric" className={field} value={seasonForm.stages} onChange={(e) => setSeasonForm({ ...seasonForm, stages: e.target.value })} /></Field>
                </div>
                <Button className={`w-full ${gold}`} disabled={busy} onClick={createSeason}>{L('Crear temporada', 'Create season')}</Button>
              </section>
            )}

            {season && tab === 'more' && !closed && rounds.length < 24 && (
              <details className="rounded-lg league-glass p-4">
                <summary className="cursor-pointer text-ivory font-semibold">{L('Agregar otra etapa', 'Add another stage')}</summary>
                <div className="space-y-3 pt-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <Field label={L('Fecha', 'Date')}><DateField value={newRound.date} onChange={(e) => setNewRound({ ...newRound, date: e.target.value })} className={`${field} w-full`} /></Field>
                  <Field id="r-tee" label={L('Salidas', 'Tee times')}><Input id="r-tee" className={field} value={newRound.tee} onChange={(e) => setNewRound({ ...newRound, tee: e.target.value })} /></Field>
                  <Field id="r-par" label={L('Par de los 9 hoyos', 'Par for 9 holes')}><Input id="r-par" inputMode="numeric" className={field} value={newRound.par} onChange={(e) => setNewRound({ ...newRound, par: e.target.value })} /></Field>
                </div>
                <Button className={`w-full ${gold}`} disabled={busy} onClick={createRound}><Plus className="h-4 w-4" />{L('Agregar etapa', 'Add stage')}</Button>
                </div>
              </details>
            )}

            {season && tab === 'stage' && rounds.some((r) => !r.date_confirmed) && (
              <p className="rounded-lg league-glass px-4 py-3 text-sm text-ivory/80">{L('Las fechas tentativas ya las ven los alumnos. Abre cada etapa y confirma su fecha para que se puedan inscribir.', 'Students already see the tentative dates. Open each stage and confirm its date so they can sign up.')}</p>
            )}

            {season && tab === 'stage' && sel && (
              <>
                <section className={box}>
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <h2 className="font-heading text-xl font-bold text-ivory">{sel.name}</h2>
                      <p className="text-sm text-ivory/80">{shortDay(sel.round_date)}{sel.tee_time ? ` · ${sel.tee_time}` : ''}</p>
                    </div>
                    <label className="shrink-0 text-sm text-ivory/80">
                      <span className="sr-only">{L('Cambiar de etapa', 'Switch stage')}</span>
                      <select value={sel.id} onChange={(e) => setOpenId(e.target.value)} className="min-h-[40px] rounded-lg border border-white/20 bg-black/30 px-2 text-sm text-ivory">
                        {rounds.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                      </select>
                    </label>
                  </div>
                  <ol>
                    <Step n={1} done={selEntries.length > 0} title={L('Jugadores', 'Players')} onClick={() => go(`players-${sel.id}`)}
                      sub={selEntries.length ? `${selEntries.length} ${L('confirmados', 'confirmed')}` : L('Nadie ha confirmado todavía', 'No one has confirmed yet')} />
                    <Step n={2} done={selDone} title={L('Tarjetas', 'Cards')} onClick={() => go(selReview ? `review-${sel.id}` : `players-${sel.id}`)}
                      sub={selReview ? `${selReview} ${L('por aprobar', 'to approve')}` : selDone ? L('Todas aprobadas', 'All approved') : sel.round_date > today ? L('Llegan después de la etapa', 'They come in after the stage') : `${L('Faltan', 'Missing')} ${selEntries.length - selResults.length}`} />
                    <Step n={3} done={selDone} title={L('Resultados', 'Results')} onClick={() => go(`results-${sel.id}`)}
                      sub={selResults.length ? (selDone ? L('Listos y publicados', 'Ready and published') : L('Parciales, faltan tarjetas', 'Partial, cards missing')) : L('Salen al aprobar las tarjetas', 'They show once cards are approved')} />
                  </ol>
                  {selReview > 0 ? (
                    <Button className={`w-full min-h-[48px] text-base league-glow ${gold}`} onClick={() => go(`review-${sel.id}`)}>{L('Aprobar tarjetas', 'Approve cards')} ({selReview})</Button>
                  ) : selEntries.length === 0 && !closed ? (
                    <Button className={`w-full min-h-[48px] text-base ${gold}`} onClick={() => go(`players-${sel.id}`)}>{L('Agregar jugadores', 'Add players')}</Button>
                  ) : selDone ? (
                    <Button className={`w-full min-h-[48px] text-base ${gold}`} onClick={() => go(`results-${sel.id}`)}>{L('Ver resultados', 'View results')}</Button>
                  ) : sel.round_date <= today && !closed ? (
                    <Button className={`w-full min-h-[48px] text-base ${gold}`} onClick={() => go(`players-${sel.id}`)}>{L('Capturar scores', 'Enter scores')}</Button>
                  ) : (
                    <p className="text-center text-sm text-ivory/80">{L('Todo listo por ahora.', 'All set for now.')}</p>
                  )}
                </section>
                <Stage
                  key={sel.id} solo round={sel} stageNo={rounds.indexOf(sel) + 1} es={es} busy={busy} act={act} setAsk={setAsk}
                  entries={selEntries} all={entries} results={selResults} siblings={rounds} playedAfter={playedAfter} seasonId={season.id} closed={closed}
                  open toggle={() => undefined}
                />
              </>
            )}

            {season && tab === 'ranking' && (
              <section className={box}>
                <h2 className="text-ivory font-semibold">{L('Ranking anual', 'Annual ranking')}</h2>
                {ranking.length > 0 ? <SeasonTable rows={ranking} es={es} /> : <p className="text-sm text-ivory/80">{L('Se llena solo cuando apruebes las tarjetas de la primera etapa.', 'It fills in once you approve the first stage’s cards.')}</p>}
              </section>
            )}
            {season && tab === 'more' && rounds.length > 0 && (
              <Button variant="outline" className="w-full" disabled={busy} onClick={() => closed
                ? void act(db.from('tournament_seasons').update({ status: 'active' }).eq('id', season.id), L('Temporada abierta', 'Season reopened'))
                : setAsk({
                    title: L('¿Cerrar la temporada?', 'Close the season?'),
                    body: L('Se suman los 100 puntos de asistencia y los alumnos ya no pueden inscribirse ni subir tarjetas. La puedes volver a abrir.', 'The 100 attendance points are added and students can no longer sign up or send cards. You can reopen it.'),
                    action: L('Cerrar temporada', 'Close season'), ok: L('Temporada cerrada', 'Season closed'),
                    run: () => db.from('tournament_seasons').update({ status: 'closed' }).eq('id', season.id),
                  })}>
                {closed ? L('Volver a abrir la temporada', 'Reopen season') : L('Cerrar temporada', 'Close season')}
              </Button>
            )}
          </>
        )}
      </main>
      <SocialFooter />
      <AlertDialog open={!!ask} onOpenChange={(o) => !o && setAsk(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{ask?.title}</AlertDialogTitle>
            <AlertDialogDescription>{ask?.body}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{L('No, volver', 'No, go back')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => { if (ask) void act(ask.run(), ask.ok); }}>{ask?.action}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

const Stat = ({ a, b }: { a: string; b: string }) => (
  <div className="rounded-lg league-glass px-2 py-3">
    <p className="text-xs text-ivory/70">{a}</p>
    <p className="text-lg font-semibold text-ivory">{b}</p>
  </div>
);
const Step = ({ n, done, title, sub, onClick }: { n: number; done: boolean; title: string; sub: string; onClick: () => void }) => (
  <li className="border-b border-white/10 last:border-0">
    <button type="button" onClick={onClick} className="flex min-h-[52px] w-full items-center gap-3 py-2 text-left">
      <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm font-bold ${done ? 'bg-gold-accent' : 'bg-white/15 text-ivory'}`} style={done ? { color: '#1a1405' } : undefined}>{done ? <Check className="h-4 w-4" /> : n}</span>
      <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-ivory">{title}</span><span className="block text-xs text-ivory/70">{sub}</span></span>
      <ChevronRight className="h-4 w-4 shrink-0 text-ivory/50" />
    </button>
  </li>
);
const Field = ({ id, label, children }: { id?: string; label: string; children: React.ReactNode }) => (
  <div className="space-y-1.5"><Label htmlFor={id} className="text-ivory/80 text-sm">{label}</Label>{children}</div>
);

function Stage({ round, stageNo, entries, all, results, siblings, playedAfter, seasonId, closed, es, busy, act, setAsk, open, toggle, solo }: {
  round: LeagueRound; stageNo: number; entries: LeagueEntry[]; all: LeagueEntry[]; results: ReturnType<typeof computeStages> extends Map<string, infer R> ? R : never;
  siblings: LeagueRound[]; playedAfter: (date: string) => boolean; seasonId: string; closed: boolean; es: boolean; busy: boolean;
  act: (q: PromiseLike<{ error: any }>, ok: string) => Promise<boolean>; setAsk: (a: Ask) => void; open: boolean; toggle: () => void; solo?: boolean;
}) {
  const L = (a: string, b: string) => (es ? a : b);
  const { data: students = [] } = useStudentsList();
  const [addId, setAddId] = useState('');
  const [addHcp, setAddHcp] = useState('');
  const [cardFor, setCardFor] = useState<string | null>(null);
  const paid = entries.filter((e) => e.fee_paid).length;
  const review = entries.filter((e) => e.card_status === 'submitted');
  const started = round.round_date <= cancunDate();
  const pairs = [...new Set(entries.map((e) => e.pair_no).filter((n): n is number => n != null))].sort((a, b) => a - b);
  const known = all.find((e) => e.student_id === addId && e.assigned_handicap != null)?.assigned_handicap ?? null;
  const date = format(new Date(`${round.round_date}T12:00:00`), es ? "EEE d 'de' MMM" : 'EEE, MMM d', { locale: es ? esLocale : enUS });

  const add = async () => {
    const st = students.find((s) => s.id === addId);
    const hcp = known ?? parseHcp(addHcp);
    if (!st) return void toast.error(L('Elige al alumno.', 'Pick the student.'));
    if (hcp == null) return void toast.error(L('Escribe su handicap inicial, de 0 a 54.', 'Enter the initial handicap, 0 to 54.'));
    if (await act(db.from('tournament_entries').insert({ round_id: round.id, student_id: st.id, player_name: st.full_name?.trim() || st.email, assigned_handicap: hcp }), L('Jugador agregado', 'Player added'))) {
      setAddId('');
      setAddHcp('');
    }
  };

  return (
    <section id={`stage-${round.id}`} className="rounded-lg league-glass scroll-mt-20">
      {!solo && (<button type="button" aria-expanded={open} onClick={toggle} className="w-full flex items-center gap-3 px-4 py-3 text-left">
        <span className="flex-1 min-w-0">
          <span className="block text-ivory font-semibold">{round.name} · {date}</span>
          <span className="block text-ivory/70 text-sm">{round.date_confirmed ? '' : `${L('Fecha tentativa', 'Tentative date')} · `}{entries.length} {L('confirmados', 'confirmed')}</span>
        </span>
        {review.length > 0 && <span className="rounded-full bg-gold-accent text-black text-xs font-semibold px-2.5 py-1">{review.length} {L('por revisar', 'to review')}</span>}
        <ChevronDown className={`h-5 w-5 text-ivory/60 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>)}

      {open && (
        <div className={`${solo ? '' : 'border-t border-white/10 '}p-4 space-y-5`}>
          {!closed && results.length === 0 && (solo ? (
            <details open={!round.date_confirmed} className="rounded-lg border border-white/10 px-3 py-2">
              <summary className="cursor-pointer text-sm text-ivory/80">{L('Cambiar fecha, horario o par', 'Change date, tee times or par')}</summary>
              <div className="pt-3"><StageDate key={round.name + round.round_date + round.date_confirmed} round={round} siblings={siblings} playedAfter={playedAfter} es={es} busy={busy} act={act} /></div>
            </details>
          ) : <StageDate key={round.name + round.round_date + round.date_confirmed} round={round} siblings={siblings} playedAfter={playedAfter} es={es} busy={busy} act={act} />)}
          {review.length > 0 && (
            <div id={`review-${round.id}`} className="space-y-5 scroll-mt-24">
              {review.map((e) => (
                <CardReview key={e.id} entry={e} es={es} busy={busy} act={act} />
              ))}
            </div>
          )}

          <div id={`players-${round.id}`} className="space-y-2 scroll-mt-24">
            <h3 className="text-ivory font-semibold text-sm">{L('Jugadores', 'Players')}</h3>
            {entries.length === 0 && <p className="text-sm text-ivory/70">{L('Nadie ha confirmado todavía.', 'No one has confirmed yet.')}</p>}
            {entries.map((e) => (
              <div key={e.id} className="border-b border-white/10 pb-3 last:border-0 space-y-2">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  <span className="min-w-0 flex-1 basis-40">
                    <span className="block text-ivory text-sm font-medium">{e.player_name}</span>
                    {e.assigned_handicap != null && (
                      <span className="block text-ivory/70 text-xs">
                        {L('Hoy', 'Today')} {leagueHandicap(Number(e.assigned_handicap), stageNo).toFixed(1)} · {L('9 hoyos', '9 holes')} {nineHoleStrokes(Number(e.assigned_handicap), stageNo)}
                        {e.card_status === 'approved' ? ` · Score ${e.gross}` : e.card_status === 'returned' ? ` · ${L('tarjeta devuelta', 'card returned')}` : ''}
                      </span>
                    )}
                  </span>
                  <HcpInput key={String(e.assigned_handicap)} entry={e} seasonId={seasonId} es={es} act={act} />
                  <label className="flex items-center gap-2 text-sm text-ivory/80">
                    <Switch checked={e.fee_paid} disabled={busy} onCheckedChange={(v) => void act(db.from('tournament_entries').update({ fee_paid: v }).eq('id', e.id), v ? L('Cuota marcada como pagada', 'Fee marked as paid') : L('Cuota marcada como pendiente', 'Fee marked as pending'))} />
                    {L('Pagó', 'Paid')} ${LEAGUE_FEE.total}
                  </label>
                  <button type="button" className="h-9 w-9 flex items-center justify-center text-red-300" aria-label={`${L('Quitar a', 'Remove')} ${e.player_name}`}
                    onClick={() => setAsk({
                      title: `${L('¿Quitar a', 'Remove')} ${e.player_name}?`,
                      body: L('Se borran su score y su cuota de esta etapa, y su pareja se reasigna.', 'Their score and fee for this stage are deleted and their partner is reassigned.'),
                      action: L('Quitar', 'Remove'), ok: L('Jugador quitado', 'Player removed'),
                      run: () => db.from('tournament_entries').delete().eq('id', e.id),
                    })}>
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
                {started && e.assigned_handicap != null && e.card_status !== 'submitted' && (
                  cardFor === e.id
                    ? <CardReview entry={e} es={es} busy={busy} act={act} manual onDone={() => setCardFor(null)} />
                    : <button type="button" className="text-sm text-gold-accent underline underline-offset-4" onClick={() => setCardFor(e.id)}>{e.card_status === 'approved' ? L('Ver o corregir score', 'View or fix score') : L('Capturar score', 'Enter score')}</button>
                )}
              </div>
            ))}
            {!closed && (
              <div className="space-y-2 pt-1">
                <SearchableStudentSelect value={addId} onValueChange={setAddId} />
                {addId && (
                  <div className="flex gap-2 items-end">
                    {known == null
                      ? <div className="flex-1"><Field id={`h-${round.id}`} label={L('Handicap inicial de la temporada', 'Initial handicap for the season')}><Input id={`h-${round.id}`} inputMode="decimal" className={field} value={addHcp} onChange={(ev) => setAddHcp(ev.target.value)} /></Field></div>
                      : <p className="flex-1 text-sm text-ivory/80 pb-2">{L('Handicap inicial', 'Initial handicap')}: {Number(known)}</p>}
                    <Button className={gold} disabled={busy} onClick={add}><Plus className="h-4 w-4" />{L('Agregar', 'Add')}</Button>
                  </div>
                )}
              </div>
            )}
          </div>

          {pairs.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-ivory font-semibold text-sm">{L('Parejas', 'Pairs')}</h3>
                {!closed && results.length === 0 && review.length === 0 && (
                  <Button variant="outline" size="sm" disabled={busy} onClick={() => void act(db.rpc('league_repair', { p_round: round.id }), L('Parejas nuevas', 'New pairs'))}><Shuffle className="h-4 w-4" />{L('Rehacer', 'Shuffle')}</Button>
                )}
              </div>
              <ul className="grid sm:grid-cols-2 gap-x-6 text-sm text-ivory/90">
                {pairs.map((n) => <li key={n} className="py-1.5 border-b border-white/10">{entries.filter((e) => e.pair_no === n).map((e) => e.player_name).join(' + ')}</li>)}
              </ul>
            </div>
          )}

          {paid > 0 && (
            <div className="text-sm text-ivory/80 space-y-1">
              <h3 className="text-ivory font-semibold text-sm">{L('Premios en vales', 'Voucher prizes')}</h3>
              <p>1º {money(paid * STAGE_PRIZE_PER_PLAYER[0])} · 2º {money(paid * STAGE_PRIZE_PER_PLAYER[1])} · 3º {money(paid * STAGE_PRIZE_PER_PLAYER[2])}</p>
              <p>{L('Fondo anual', 'Annual fund')}: {money(paid * LEAGUE_FEE.fund)}</p>
            </div>
          )}

          {results.length > 0 && (
            <div id={`results-${round.id}`} className="space-y-2 scroll-mt-24">
              <h3 className="text-ivory font-semibold text-sm">{L('Resultados', 'Results')}{results.length < entries.length ? ` · ${L('faltan', 'missing')} ${entries.length - results.length}` : ''}</h3>
              <StageTable rows={results} es={es} paid={paid} />
            </div>
          )}

          {!closed && (
            <button type="button" className="text-sm text-red-300 underline underline-offset-4" onClick={() => setAsk({
              title: `${L('¿Borrar', 'Delete')} ${round.name}?`,
              body: L('Se borran sus inscripciones, cuotas y scores. No se puede deshacer.', 'Its sign-ups, fees and scores are deleted. This cannot be undone.'),
              action: L('Borrar etapa', 'Delete stage'), ok: L('Etapa borrada', 'Stage deleted'),
              run: () => thenRenumber(db.from('tournament_rounds').delete().eq('id', round.id), seasonId),
            })}>{L('Borrar etapa', 'Delete stage')}</button>
          )}
        </div>
      )}
    </section>
  );
}

/** Fecha, salidas y par. Guardar confirma la fecha y abre la inscripción. */
function StageDate({ round, siblings, playedAfter, es, busy, act }: { round: LeagueRound; siblings: LeagueRound[]; playedAfter: (date: string) => boolean; es: boolean; busy: boolean; act: (q: PromiseLike<{ error: any }>, ok: string) => Promise<boolean> }) {
  const L = (a: string, b: string) => (es ? a : b);
  const [f, setF] = useState({ name: round.name, date: round.round_date, tee: round.tee_time ?? '', par: String(round.par) });
  const save = () => {
    const par = parseInt(f.par, 10);
    if (!f.name.trim() || !f.date || !(par >= 27 && par <= 40)) return void toast.error(L('Revisa el nombre, la fecha y el par.', 'Check the name, date and par.'));
    if (siblings.some((r) => r.id !== round.id && r.round_date === f.date)) return void toast.error(L('Ya hay una etapa ese día.', 'There is already a stage that day.'));
    if (playedAfter(f.date)) return void toast.error(L('Ya hay resultados en una etapa posterior a esa fecha.', 'A later stage already has results.'));
    void act(thenRenumber(db.from('tournament_rounds').update({ name: f.name.trim(), round_date: f.date, tee_time: f.tee.trim() || null, par, date_confirmed: true }).eq('id', round.id), round.season_id),
      round.date_confirmed ? L('Cambios guardados', 'Changes saved') : L('Fecha confirmada. Ya se pueden inscribir.', 'Date confirmed. Sign-up is open.'));
  };
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Field id={`n-${round.id}`} label={L('Nombre', 'Name')}><Input id={`n-${round.id}`} className={field} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label={L('Fecha', 'Date')}><DateField value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} className={`${field} w-full`} /></Field>
        <Field id={`t-${round.id}`} label={L('Salidas', 'Tee times')}><Input id={`t-${round.id}`} className={field} value={f.tee} onChange={(e) => setF({ ...f, tee: e.target.value })} /></Field>
        <Field id={`p-${round.id}`} label={L('Par de los 9 hoyos', 'Par for 9 holes')}><Input id={`p-${round.id}`} inputMode="numeric" className={field} value={f.par} onChange={(e) => setF({ ...f, par: e.target.value })} /></Field>
      </div>
      <Button className={round.date_confirmed ? '' : gold} variant={round.date_confirmed ? 'outline' : 'default'} disabled={busy} onClick={save}>
        {round.date_confirmed ? L('Guardar cambios', 'Save changes') : L('Confirmar fecha y abrir inscripción', 'Confirm date and open sign-up')}
      </Button>
    </div>
  );
}

/** Handicap inicial: cambia en todas las etapas de la temporada. */
function HcpInput({ entry, seasonId, es, act }: { entry: LeagueEntry; seasonId: string; es: boolean; act: (q: PromiseLike<{ error: any }>, ok: string) => Promise<boolean> }) {
  const current = entry.assigned_handicap == null ? '' : String(Number(entry.assigned_handicap));
  const [v, setV] = useState(current);
  const save = () => {
    if (v.trim() === current) return;
    const n = parseHcp(v);
    if (n == null) {
      toast.error(es ? 'Handicap de 0 a 54.' : 'Handicap from 0 to 54.');
      setV(current);
      return;
    }
    void act(db.rpc('league_set_handicap', { p_season: seasonId, p_student: entry.student_id, p_handicap: n }), es ? 'Handicap guardado' : 'Handicap saved');
  };
  return (
    <label className="flex items-center gap-2 text-sm text-ivory/80">
      {es ? 'Hcp inicial' : 'Initial hcp'}
      <Input inputMode="decimal" value={v} onChange={(e) => setV(e.target.value)} onBlur={save} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        className={`${field} h-9 w-16 text-center px-1 ${entry.assigned_handicap == null ? 'border-gold-accent' : ''}`} />
    </label>
  );
}

/** Revisar la tarjeta enviada, o capturar el score a mano. */
function CardReview({ entry, es, busy, act, manual, onDone }: {
  entry: LeagueEntry; es: boolean; busy: boolean; manual?: boolean; onDone?: () => void;
  act: (q: PromiseLike<{ error: any }>, ok: string) => Promise<boolean>;
}) {
  const L = (a: string, b: string) => (es ? a : b);
  const [vals, setVals] = useState(holesToText(entry.holes));
  const save = async () => {
    const h = parseHoles(vals);
    if (!h) return void toast.error(L('Escribe el score de los 9 hoyos.', 'Enter the score for all 9 holes.'));
    if (await act(db.from('tournament_entries').update({ holes: h, gross: h.reduce((a, b) => a + b, 0), card_status: 'approved' }).eq('id', entry.id), L('Score aprobado', 'Score approved'))) onDone?.();
  };
  return (
    <div className="rounded-lg border border-gold-accent/40 p-3 space-y-3">
      {!manual && <p className="text-ivory font-semibold text-sm">{L('Tarjeta por revisar', 'Card to review')}: {entry.player_name}</p>}
      {entry.card_path && <CardPhoto path={entry.card_path} alt={`${L('Tarjeta de', 'Card for')} ${entry.player_name}`} />}
      <HolesInput value={vals} onChange={setVals} label={L('Hoyo', 'Hole')} />
      <div className="flex gap-2">
        <Button className={`flex-1 ${gold}`} disabled={busy} onClick={save}>{manual ? L('Guardar score', 'Save score') : L('Aprobar', 'Approve')}</Button>
        {manual
          ? <Button variant="outline" onClick={onDone}>{L('Cerrar', 'Close')}</Button>
          : <Button variant="outline" disabled={busy} onClick={() => void act(db.from('tournament_entries').update({ card_status: 'returned' }).eq('id', entry.id), L('Tarjeta devuelta al alumno', 'Card returned to the student'))}>{L('Devolver', 'Return')}</Button>}
      </div>
    </div>
  );
}

import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import { enUS, es } from 'date-fns/locale';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { useLanguage } from '@/contexts/LanguageContext';
import { useRankingData, RANKING_QUERY_KEY } from '@/hooks/useRankingData';
import {
  RANKING_CATEGORIES,
  cancunDate,
  computeRoundStandings,
  computeSeasonStandings,
  hasRankingAccess,
  lastPlayedRound,
  nextRound,
  type RankingCategory,
  type RankingRound,
  type RoundStandingRow,
  type SeasonStandingRow,
} from '@/lib/ranking';
import { LogRoundModal, type CourseRow } from '@/components/LogRoundModal';
import { Button } from '@/components/ui/button';
import { ArrowLeft, Calendar, Loader2, Trophy } from 'lucide-react';
import { toast } from 'sonner';
import { ApexMark } from '@/components/ApexBrand';
import { LanguageToggle } from '@/components/LanguageToggle';

function fmtDate(dateStr: string, language: string, pattern = 'EEEE d MMMM yyyy') {
  try {
    return format(new Date(`${dateStr}T12:00:00`), pattern, { locale: language === 'es' ? es : enUS });
  } catch {
    return dateStr;
  }
}

function StandingsTable({
  rows,
  highlightId,
  showRounds,
}: {
  rows: (RoundStandingRow | SeasonStandingRow)[];
  highlightId?: string | null;
  showRounds?: boolean;
}) {
  return (
    <div className="overflow-hidden rounded-lg border border-white/10">
      <table className="w-full text-sm">
        <thead>
          <tr className="bg-white/5 text-left text-[11px] uppercase tracking-wide text-ivory/50">
            <th className="px-3 py-2 w-10">#</th>
            <th className="px-3 py-2">Jugador</th>
            <th className="px-3 py-2 text-right">HC</th>
            {showRounds ? (
              <th className="px-3 py-2 text-right">Jugadas</th>
            ) : (
              <>
                <th className="px-3 py-2 text-right">Bruto</th>
                <th className="px-3 py-2 text-right">Neto</th>
              </>
            )}
            <th className="px-3 py-2 text-right">Pts</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              key={r.student_id}
              className={
                r.student_id === highlightId
                  ? 'bg-gold-accent/15 text-ivory'
                  : 'text-ivory/85 odd:bg-white/[0.02]'
              }
            >
              <td className="px-3 py-2 font-semibold text-gold-accent">{r.position}</td>
              <td className="px-3 py-2 font-medium">{r.player_name}</td>
              <td className="px-3 py-2 text-right text-ivory/60">{r.assigned_handicap}</td>
              {showRounds ? (
                <td className="px-3 py-2 text-right">{(r as SeasonStandingRow).rounds_played}</td>
              ) : (
                <>
                  <td className="px-3 py-2 text-right">{(r as RoundStandingRow).gross}</td>
                  <td className="px-3 py-2 text-right font-semibold">{(r as RoundStandingRow).net}</td>
                </>
              )}
              <td className="px-3 py-2 text-right font-bold">{r.points}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function StudentRanking() {
  const { user, profile, effectivePlan } = useAuth();
  const { t, language } = useLanguage();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { data, isLoading } = useRankingData();
  const { season, rounds, entries, scores } = data ?? {
    season: null,
    rounds: [],
    entries: [],
    scores: [],
  };

  const [cat, setCat] = useState<RankingCategory | null>(null);
  const [scoreModalOpen, setScoreModalOpen] = useState(false);
  const [scoreRound, setScoreRound] = useState<RankingRound | null>(null);
  const [editingRound, setEditingRound] = useState<any | null>(null);
  const [busy, setBusy] = useState(false);

  // Campo fijo de la serie (Puerto Cancún) con sus tees, para el formulario
  // de subir score. Si no se puede leer, el modal usa el nombre y par 72.
  const { data: puertoCancun } = useRankingCourse();

  const myId = user?.id ?? null;
  const myConfirmedCategory = useMemo(() => {
    const mine = entries.find(
      (e) => e.student_id === myId && e.status === 'confirmed' && e.category,
    );
    return (mine?.category ?? null) as RankingCategory | null;
  }, [entries, myId]);

  // La pestaña por defecto es la categoría del alumno (si está en la serie).
  const activeCat: RankingCategory = cat ?? myConfirmedCategory ?? '8-10';

  const upcoming = useMemo(() => nextRound(rounds), [rounds]);
  const lastPlayed = useMemo(() => lastPlayedRound(rounds, scores), [rounds, scores]);
  const seasonStandings = useMemo(
    () => computeSeasonStandings(rounds, entries, scores),
    [rounds, entries, scores],
  );
  const myStanding = seasonStandings.find((r) => r.student_id === myId) ?? null;

  const entryFor = (roundId: string) =>
    entries.find((e) => e.round_id === roundId && e.student_id === myId) ?? null;
  const scoreFor = (roundId: string) =>
    scores.find((s) => s.tournament_round_id === roundId && s.student_id === myId) ?? null;

  // La jugada para subir score: la más reciente ya jugada (hoy incluido) en la
  // que estoy confirmado; si no hay, la próxima.
  const scoreTarget: RankingRound | null = useMemo(() => {
    const today = cancunDate();
    const played = rounds
      .filter((r) => r.round_date <= today && entryFor(r.id)?.status === 'confirmed')
      .sort((a, b) => b.round_date.localeCompare(a.round_date));
    if (played[0]) return played[0];
    if (upcoming && entryFor(upcoming.id)?.status === 'confirmed') return upcoming;
    return null;
  }, [upcoming, rounds, entries, myId]); // eslint-disable-line react-hooks/exhaustive-deps

  const refresh = () => qc.invalidateQueries({ queryKey: RANKING_QUERY_KEY });

  const enroll = async (roundId: string) => {
    if (!myId) return;
    setBusy(true);
    const { error } = await (supabase as any).from('tournament_entries').insert({
      round_id: roundId,
      student_id: myId,
      player_name: profile?.full_name?.trim() || 'Jugador',
      status: 'pending',
    });
    setBusy(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success(t('ranking.pendingConfirmation'));
    refresh();
  };

  const cancelEntry = async (entryId: string) => {
    setBusy(true);
    const { error } = await (supabase as any)
      .from('tournament_entries')
      .delete()
      .eq('id', entryId);
    setBusy(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    refresh();
  };

  const openScoreModal = async (round: RankingRound) => {
    setScoreRound(round);
    const mine = scoreFor(round.id);
    if (mine) {
      const { data: full } = await (supabase as any)
        .from('golf_rounds')
        .select('*')
        .eq('id', mine.id)
        .maybeSingle();
      setEditingRound(full ?? null);
    } else {
      setEditingRound(null);
    }
    setScoreModalOpen(true);
  };

  const scoreEntry = scoreTarget ? entryFor(scoreTarget.id) : null;
  const myScoreForTarget = scoreTarget ? scoreFor(scoreTarget.id) : null;

  return (
    <div className="app-bg min-h-screen pb-mobile-safe">
      <header className="glass-header sticky top-0 z-10">
        <div className="container mx-auto px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Link to="/dashboard" className="text-ivory/80 hover:text-ivory">
              <ArrowLeft className="h-4 w-4" />
            </Link>
            <Link to="/dashboard" aria-label="Home">
              <ApexMark size="md" />
            </Link>
          </div>
          <LanguageToggle variant="header" />
        </div>
      </header>

      <main className="container mx-auto px-4 py-6 max-w-2xl space-y-6">
        <section className="flex items-start gap-3 py-1">
          <div className="h-11 w-11 rounded-xl bg-gold-accent/15 border border-gold-accent/25 flex items-center justify-center shrink-0">
            <Trophy className="h-5 w-5 text-gold-accent" />
          </div>
          <div className="min-w-0">
            <h1 className="font-heading text-2xl font-bold text-foreground">{t('ranking.title')}</h1>
            <p className="text-muted-foreground text-xs mt-1 leading-relaxed">
              {t('ranking.series')}
              {season ? ` · ${season.name} ${season.year}` : ''} · {t('ranking.monthlyRound')}
            </p>
          </div>
        </section>

        {isLoading ? (
          <div className="flex items-center justify-center py-16">
            <Loader2 className="h-8 w-8 animate-spin text-gold-accent" />
          </div>
        ) : !season || rounds.length === 0 ? (
          <section className="rounded-lg border border-white/10 bg-white/5 p-6 text-center">
            <Trophy className="h-8 w-8 text-gold-accent mx-auto" />
            <p className="text-ivory font-semibold mt-3">{t('ranking.emptyTitle')}</p>
            <p className="text-ivory/60 text-sm mt-1">{t('ranking.emptyBody')}</p>
          </section>
        ) : (
          <>
            {!hasRankingAccess(effectivePlan) && (
              <section
                className="rounded-lg border p-4"
                style={{
                  background: 'linear-gradient(135deg, rgba(240,192,64,0.14), rgba(240,192,64,0.04))',
                  borderColor: 'rgba(240,192,64,0.35)',
                }}
              >
                <p className="text-gold-accent font-semibold text-sm">{t('ranking.inviteTitle')}</p>
                <p className="text-ivory/75 text-xs mt-1 leading-relaxed">{t('ranking.inviteBody')}</p>
                <Button
                  className="mt-3 bg-gold-accent text-black hover:bg-gold-accent/90"
                  onClick={() => navigate('/plans')}
                >
                  {t('ranking.viewPlans')}
                </Button>
              </section>
            )}

            {/* ── Próxima jugada ── */}
            {upcoming && (
              <section className="rounded-lg border border-white/10 bg-white/5 p-4 space-y-3">
                <p className="text-[11px] uppercase tracking-widest text-gold-accent font-semibold">
                  {t('ranking.nextRound')}
                </p>
                <div className="flex items-start gap-3">
                  <Calendar className="h-5 w-5 text-ivory/50 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <p className="text-ivory font-semibold">{upcoming.name}</p>
                    <p className="text-ivory/70 text-sm capitalize">{fmtDate(upcoming.round_date, language)}</p>
                    <p className="text-ivory/50 text-xs mt-0.5">
                      {upcoming.course_name} · 18 hoyos · 8–10, 11–13 y 14–17 años
                    </p>
                  </div>
                </div>
                {(() => {
                  const entry = entryFor(upcoming.id);
                  if (!entry) {
                    return (
                      <Button
                        className="w-full bg-gold-accent text-black hover:bg-gold-accent/90"
                        disabled={busy}
                        onClick={() => enroll(upcoming.id)}
                      >
                        {t('ranking.signUp')}
                      </Button>
                    );
                  }
                  if (entry.status === 'pending') {
                    return (
                      <div className="space-y-2">
                        <p className="text-xs text-ivory/70">{t('ranking.pendingConfirmation')}</p>
                        <button
                          type="button"
                          onClick={() => cancelEntry(entry.id)}
                          disabled={busy}
                          className="text-xs text-gold-accent hover:underline disabled:opacity-50"
                        >
                          {t('ranking.cancelSignup')}
                        </button>
                      </div>
                    );
                  }
                  return (
                    <p className="text-sm text-ivory">
                      {t('ranking.signedUp')} · {entry.category} · {t('ranking.hcAssigned')} {entry.assigned_handicap}
                    </p>
                  );
                })()}
              </section>
            )}

            {/* ── Subir score ── */}
            {scoreTarget && scoreEntry && (
              <section className="rounded-lg border border-white/10 bg-white/5 p-4 space-y-3">
                <p className="text-[11px] uppercase tracking-widest text-gold-accent font-semibold">
                  {t('ranking.uploadScore')} · {scoreTarget.name}
                </p>
                {myScoreForTarget ? (
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-sm text-ivory">
                      {t('ranking.yourScore')}: <b>{myScoreForTarget.total_score}</b>
                      <span className="text-ivory/60">
                        {' '}· {t('ranking.net')}{' '}
                        {myScoreForTarget.total_score - (scoreEntry.assigned_handicap ?? 0)}
                      </span>
                    </p>
                    <Button variant="outline" size="sm" onClick={() => openScoreModal(scoreTarget)}>
                      {t('ranking.editScore')}
                    </Button>
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-sm text-ivory/70">{t('ranking.noScoreYet')}</p>
                    <Button
                      className="bg-gold-accent text-black hover:bg-gold-accent/90"
                      onClick={() => openScoreModal(scoreTarget)}
                    >
                      {t('ranking.uploadScore')}
                    </Button>
                  </div>
                )}
                <p className="text-[11px] text-ivory/45 leading-relaxed">
                  {t('ranking.pointsNote')}
                </p>
              </section>
            )}
            {scoreTarget && !scoreEntry && (
              <p className="text-xs text-ivory/55 px-1">{t('ranking.askCoachToEnroll')}</p>
            )}

            {/* ── Resultados de la última jugada ── */}
            {lastPlayed && (
              <section className="space-y-3">
                <h2 className="text-[11px] uppercase tracking-widest text-ivory/40 font-semibold px-1">
                  {t('ranking.lastRound')} · {lastPlayed.name}
                </h2>
                {RANKING_CATEGORIES.map(({ id: c }) => {
                  const rows = computeRoundStandings(lastPlayed.id, entries, scores).filter(
                    (r) => r.category === c,
                  );
                  if (rows.length === 0) return null;
                  return (
                    <div key={c} className="space-y-1.5">
                      <p className="text-xs font-semibold text-ivory/70 px-1">
                        {RANKING_CATEGORIES.find((x) => x.id === c)?.label}
                      </p>
                      <StandingsTable rows={rows} highlightId={myId} />
                    </div>
                  );
                })}
                {computeRoundStandings(lastPlayed.id, entries, scores).length === 0 && (
                  <p className="text-xs text-ivory/55 px-1">{t('ranking.noResultsYet')}</p>
                )}
              </section>
            )}

            {/* ── Ranking general ── */}
            <section className="space-y-3">
              <h2 className="text-[11px] uppercase tracking-widest text-ivory/40 font-semibold px-1">
                {t('ranking.standings')}
              </h2>
              <div className="flex gap-2">
                {RANKING_CATEGORIES.map(({ id: c, label }) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setCat(c)}
                    className={`flex-1 py-2 rounded-lg border text-xs font-semibold transition-colors ${
                      activeCat === c
                        ? 'bg-gold-accent text-black border-gold-accent'
                        : 'bg-white/5 border-white/10 text-ivory/70 hover:bg-white/10'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {(() => {
                const rows = seasonStandings.filter((r) => r.category === activeCat);
                if (rows.length === 0) {
                  return <p className="text-xs text-ivory/55 px-1">{t('ranking.noResultsYet')}</p>;
                }
                return <StandingsTable rows={rows} highlightId={myId} showRounds />;
              })()}
              {myStanding && myStanding.category === activeCat && (
                <p className="text-xs text-gold-accent px-1">
                  {t('ranking.yourPlace')
                    .replace('{position}', String(myStanding.position))
                    .replace('{category}', RANKING_CATEGORIES.find((x) => x.id === activeCat)?.label ?? activeCat)
                    .replace('{points}', String(myStanding.points))}
                </p>
              )}
              <p className="text-[11px] text-ivory/45 leading-relaxed px-1">
                {t('ranking.pointsNote')}
              </p>
            </section>
          </>
        )}
      </main>

      {scoreTarget && scoreEntry && myId && (
        <LogRoundModal
          open={scoreModalOpen}
          onOpenChange={setScoreModalOpen}
          studentId={myId}
          round={editingRound ?? undefined}
          tournamentRoundId={scoreTarget.id}
          lockedCourse={puertoCancun}
          assignedHandicap={scoreEntry.assigned_handicap}
          defaultPlayedOn={scoreTarget.round_date}
          onSaved={refresh}
        />
      )}
    </div>
  );
}

/** Campo fijo de la serie (Puerto Cancún) con sus tees. */
function useRankingCourse() {
  return useQuery<CourseRow | null>({
    queryKey: ['ranking-course-puerto-cancun'],
    staleTime: 10 * 60_000,
    queryFn: async () => {
      try {
        const { data, error } = await (supabase as any)
          .from('courses')
          .select('id, name, par, tees')
          .ilike('name', '%Puerto Canc%')
          .limit(1)
          .maybeSingle();
        if (error || !data) {
          return { id: '', name: 'Puerto Cancún', par: 72, tees: [], is_shared: true } as CourseRow;
        }
        return {
          id: data.id,
          name: data.name,
          par: data.par ?? 72,
          tees: Array.isArray(data.tees) ? data.tees : [],
          is_shared: true,
        } as CourseRow;
      } catch {
        return { id: '', name: 'Puerto Cancún', par: 72, tees: [], is_shared: true } as CourseRow;
      }
    },
  });
}

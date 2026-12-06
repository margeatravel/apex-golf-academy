import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { useLanguage } from '@/contexts/LanguageContext';
import { useRankingData, RANKING_QUERY_KEY } from '@/hooks/useRankingData';
import {
  RANKING_CATEGORIES,
  computeSeasonStandings,
  nextRound,
  type RankingCategory,
  type RankingEntry,
  type RankingRound,
} from '@/lib/ranking';
import { InternalHeader } from '@/components/InternalHeader';
import { SocialFooter } from '@/components/SocialFooter';
import {
  SearchableStudentSelect,
  useStudentsList,
} from '@/components/SearchableStudentSelect';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { DateField } from '@/components/ui/date-field';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { ChevronDown, Loader2, Plus, Trash2, Trophy } from 'lucide-react';
import { toast } from 'sonner';

/** Fila de inscripción pendiente: el coach le pone categoría + handicap y confirma. */
function PendingEntryRow({ entry, onDone }: { entry: RankingEntry; onDone: () => void }) {
  const { t } = useLanguage();
  const [category, setCategory] = useState<RankingCategory | ''>('');
  const [hc, setHc] = useState('');
  const [busy, setBusy] = useState(false);

  const confirm = async () => {
    const n = parseInt(hc, 10);
    if (!category || isNaN(n) || n < 0 || n > 54) {
      toast.error(t('ranking.fixForm'));
      return;
    }
    setBusy(true);
    const { error } = await (supabase as any)
      .from('tournament_entries')
      .update({ status: 'confirmed', category, assigned_handicap: n })
      .eq('id', entry.id);
    setBusy(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success(t('ranking.confirmedOk'));
    onDone();
  };

  const remove = async () => {
    setBusy(true);
    const { error } = await (supabase as any)
      .from('tournament_entries')
      .delete()
      .eq('id', entry.id);
    setBusy(false);
    if (error) toast.error(error.message);
    else {
      toast.success(t('ranking.entryDeleted'));
      onDone();
    }
  };

  return (
    <div className="flex flex-col gap-2 rounded-lg border border-gold-accent/30 bg-gold-accent/5 p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-ivory font-medium">{entry.player_name}</p>
        <span className="text-[11px] px-2 py-0.5 rounded-full bg-gold-accent/20 text-gold-accent">
          {t('ranking.pending')}
        </span>
      </div>
      <div className="flex gap-2">
        <Select value={category} onValueChange={(v) => setCategory(v as RankingCategory)}>
          <SelectTrigger className="bg-white/5 border-white/10 text-ivory flex-1">
            <SelectValue placeholder={t('ranking.category')} />
          </SelectTrigger>
          <SelectContent>
            {RANKING_CATEGORIES.map((c) => (
              <SelectItem key={c.id} value={c.id}>
                {c.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Input
          type="number"
          inputMode="numeric"
          min={0}
          max={54}
          placeholder={t('ranking.assignedHc')}
          value={hc}
          onChange={(e) => setHc(e.target.value)}
          className="bg-white/5 border-white/10 text-ivory w-28"
        />
        <Button
          size="sm"
          className="bg-gold-accent text-black hover:bg-gold-accent/90"
          disabled={busy}
          onClick={confirm}
        >
          {t('ranking.confirm')}
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={remove} aria-label="Eliminar">
          <Trash2 className="h-4 w-4 text-red-400" />
        </Button>
      </div>
    </div>
  );
}

export default function AdminRanking() {
  const { user } = useAuth();
  const { t } = useLanguage();
  const qc = useQueryClient();
  const { data, isLoading } = useRankingData();
  const { data: students = [] } = useStudentsList();
  const { season, rounds, entries, scores } = data ?? {
    season: null,
    rounds: [],
    entries: [],
    scores: [],
  };

  const [seasonName, setSeasonName] = useState('Junior Golf Series');
  const [seasonYear, setSeasonYear] = useState(String(new Date().getFullYear() + 1));
  const [seasonCourse, setSeasonCourse] = useState('Puerto Cancún');
  const [roundName, setRoundName] = useState('');
  const [roundDate, setRoundDate] = useState('');
  const [roundCourse, setRoundCourse] = useState('Puerto Cancún');
  const [expandedRoundId, setExpandedRoundId] = useState<string | null>(null);
  const [enrollStudentId, setEnrollStudentId] = useState('');
  const [enrollCategory, setEnrollCategory] = useState<RankingCategory | ''>('');
  const [enrollHc, setEnrollHc] = useState('');
  const [roundToDelete, setRoundToDelete] = useState<RankingRound | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = () => qc.invalidateQueries({ queryKey: RANKING_QUERY_KEY });
  const upcoming = useMemo(() => nextRound(rounds), [rounds]);
  const openRoundId = expandedRoundId ?? upcoming?.id ?? rounds[0]?.id ?? null;
  const standings = useMemo(
    () => computeSeasonStandings(rounds, entries, scores),
    [rounds, entries, scores],
  );

  const createSeason = async () => {
    const year = parseInt(seasonYear, 10);
    if (!seasonName.trim() || isNaN(year)) {
      toast.error(t('ranking.fixForm'));
      return;
    }
    setBusy(true);
    const { error } = await (supabase as any).from('tournament_seasons').insert({
      name: seasonName.trim(),
      year,
      course_name: seasonCourse.trim() || 'Puerto Cancún',
      status: 'active',
      created_by: user?.id ?? null,
    });
    setBusy(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success(t('ranking.seasonCreated'));
    refresh();
  };

  const createRound = async () => {
    if (!season || !roundDate) {
      toast.error(t('ranking.fixForm'));
      return;
    }
    setBusy(true);
    const { error } = await (supabase as any).from('tournament_rounds').insert({
      season_id: season.id,
      name: roundName.trim() || `Jugada ${rounds.length + 1}`,
      round_date: roundDate,
      course_name: roundCourse.trim() || season.course_name,
      created_by: user?.id ?? null,
    });
    setBusy(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success(t('ranking.roundCreated'));
    setRoundName('');
    setRoundDate('');
    refresh();
  };

  const enroll = async (roundId: string) => {
    const n = parseInt(enrollHc, 10);
    const student = students.find((s) => s.id === enrollStudentId);
    if (!student || !enrollCategory || isNaN(n) || n < 0 || n > 54) {
      toast.error(t('ranking.fixForm'));
      return;
    }
    setBusy(true);
    const { error } = await (supabase as any).from('tournament_entries').insert({
      round_id: roundId,
      student_id: student.id,
      player_name: student.full_name?.trim() || student.email,
      category: enrollCategory,
      assigned_handicap: n,
      status: 'confirmed',
    });
    setBusy(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success(t('ranking.enrolledOk'));
    setEnrollStudentId('');
    setEnrollCategory('');
    setEnrollHc('');
    refresh();
  };

  const deleteRound = async () => {
    if (!roundToDelete) return;
    setBusy(true);
    const { error } = await (supabase as any)
      .from('tournament_rounds')
      .delete()
      .eq('id', roundToDelete.id);
    setBusy(false);
    setRoundToDelete(null);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success(t('ranking.roundDeleted'));
    refresh();
  };

  return (
    <div className="app-bg min-h-screen pb-mobile-safe">
      <InternalHeader
        titleKey="ranking.manageTitle"
        subtitleKey="ranking.manageSub"
        backTo="/admin"
      />

      <main className="container mx-auto px-4 py-6 max-w-2xl space-y-6">
        {isLoading ? (
          <div className="flex items-center justify-center py-16">
            <Loader2 className="h-8 w-8 animate-spin text-gold-accent" />
          </div>
        ) : !season ? (
          <section className="rounded-lg border border-white/10 bg-white/5 p-4 space-y-3">
            <div className="flex items-center gap-2">
              <Trophy className="h-5 w-5 text-gold-accent" />
              <h2 className="text-ivory font-semibold">{t('ranking.noSeason')}</h2>
            </div>
            <div className="space-y-1.5">
              <Label className="text-ivory/70 text-xs">{t('ranking.seasonName')}</Label>
              <Input
                value={seasonName}
                onChange={(e) => setSeasonName(e.target.value)}
                className="bg-white/5 border-white/10 text-ivory"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-ivory/70 text-xs">{t('ranking.seasonYear')}</Label>
                <Input
                  type="number"
                  value={seasonYear}
                  onChange={(e) => setSeasonYear(e.target.value)}
                  className="bg-white/5 border-white/10 text-ivory"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-ivory/70 text-xs">{t('ranking.seasonCourse')}</Label>
                <Input
                  value={seasonCourse}
                  onChange={(e) => setSeasonCourse(e.target.value)}
                  className="bg-white/5 border-white/10 text-ivory"
                />
              </div>
            </div>
            <Button
              className="w-full bg-gold-accent text-black hover:bg-gold-accent/90"
              disabled={busy}
              onClick={createSeason}
            >
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              {t('ranking.createSeason')}
            </Button>
          </section>
        ) : (
          <>
            <section className="rounded-lg border border-gold-accent/30 bg-gold-accent/5 p-4">
              <p className="text-ivory font-semibold">
                {season.name} {season.year}
              </p>
              <p className="text-ivory/60 text-xs mt-0.5">
                {season.course_name} · {t('ranking.monthlyRound')} · {rounds.length}{' '}
                {rounds.length === 1 ? 'jugada' : 'jugadas'}
              </p>
            </section>

            {/* ── Crear jugada ── */}
            <section className="rounded-lg border border-white/10 bg-white/5 p-4 space-y-3">
              <h2 className="text-ivory font-semibold text-sm">{t('ranking.createRound')}</h2>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label className="text-ivory/70 text-xs">{t('ranking.roundName')}</Label>
                  <Input
                    value={roundName}
                    onChange={(e) => setRoundName(e.target.value)}
                    placeholder={`Jugada ${rounds.length + 1}`}
                    className="bg-white/5 border-white/10 text-ivory"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-ivory/70 text-xs">{t('ranking.roundDate')}</Label>
                  <DateField
                    value={roundDate}
                    onChange={(e) => setRoundDate(e.target.value)}
                    className="bg-white/5 border-white/10 text-ivory w-full"
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label className="text-ivory/70 text-xs">{t('ranking.roundCourse')}</Label>
                <Input
                  value={roundCourse}
                  onChange={(e) => setRoundCourse(e.target.value)}
                  className="bg-white/5 border-white/10 text-ivory"
                />
              </div>
              <Button
                className="w-full bg-gold-accent text-black hover:bg-gold-accent/90"
                disabled={busy}
                onClick={createRound}
              >
                {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                <Plus className="h-4 w-4" /> {t('ranking.createRound')}
              </Button>
            </section>

            {/* ── Jugadas + inscripciones ── */}
            <section className="space-y-3">
              <h2 className="text-[11px] uppercase tracking-widest text-ivory/40 font-semibold px-1">
                {t('ranking.roundsTitle')}
              </h2>
              {rounds.length === 0 && (
                <p className="text-xs text-ivory/55 px-1">{t('ranking.noRounds')}</p>
              )}
              {rounds.map((round) => {
                const roundEntries = entries.filter((e) => e.round_id === round.id);
                const isOpen = openRoundId === round.id;
                return (
                  <div
                    key={round.id}
                    className="rounded-lg border border-white/10 bg-white/5 overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => setExpandedRoundId(isOpen ? null : round.id)}
                      className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-white/5"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-ivory font-semibold text-sm">{round.name}</p>
                        <p className="text-ivory/55 text-xs">
                          {round.round_date} · {round.course_name} · {roundEntries.length}{' '}
                          {t('ranking.entries').toLowerCase()}
                        </p>
                      </div>
                      <ChevronDown
                        className={`h-4 w-4 text-ivory/50 transition-transform ${isOpen ? 'rotate-180' : ''}`}
                      />
                    </button>
                    {isOpen && (
                      <div className="px-4 pb-4 space-y-3 border-t border-white/10 pt-3">
                        {roundEntries.length === 0 && (
                          <p className="text-xs text-ivory/55">{t('ranking.noEntries')}</p>
                        )}
                        {roundEntries
                          .filter((e) => e.status === 'pending')
                          .map((e) => (
                            <PendingEntryRow key={e.id} entry={e} onDone={refresh} />
                          ))}
                        {roundEntries
                          .filter((e) => e.status === 'confirmed')
                          .map((e) => (
                            <div
                              key={e.id}
                              className="flex items-center justify-between gap-2 rounded-lg border border-white/10 px-3 py-2"
                            >
                              <p className="text-sm text-ivory min-w-0">
                                {e.player_name}{' '}
                                <span className="text-ivory/50 text-xs">
                                  · {e.category} · {t('ranking.hcAssigned')} {e.assigned_handicap}
                                </span>
                              </p>
                              <span className="flex items-center gap-2 shrink-0">
                                <span className="text-[11px] px-2 py-0.5 rounded-full bg-green-accent/20 text-green-accent">
                                  {t('ranking.confirmed')}
                                </span>
                                <button
                                  type="button"
                                  aria-label="Eliminar inscripción"
                                  onClick={async () => {
                                    const { error } = await (supabase as any)
                                      .from('tournament_entries')
                                      .delete()
                                      .eq('id', e.id);
                                    if (error) toast.error(error.message);
                                    else {
                                      toast.success(t('ranking.entryDeleted'));
                                      refresh();
                                    }
                                  }}
                                >
                                  <Trash2 className="h-4 w-4 text-red-400" />
                                </button>
                              </span>
                            </div>
                          ))}

                        {/* Inscribir alumno (confirmado directo) */}
                        <div className="rounded-lg border border-white/10 p-3 space-y-2">
                          <p className="text-xs font-semibold text-ivory/80">
                            {t('ranking.enrollStudent')}
                          </p>
                          <SearchableStudentSelect
                            value={enrollStudentId}
                            onValueChange={setEnrollStudentId}
                          />
                          <div className="flex gap-2">
                            <Select
                              value={enrollCategory}
                              onValueChange={(v) => setEnrollCategory(v as RankingCategory)}
                            >
                              <SelectTrigger className="bg-white/5 border-white/10 text-ivory flex-1">
                                <SelectValue placeholder={t('ranking.category')} />
                              </SelectTrigger>
                              <SelectContent>
                                {RANKING_CATEGORIES.map((c) => (
                                  <SelectItem key={c.id} value={c.id}>
                                    {c.label}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                            <Input
                              type="number"
                              inputMode="numeric"
                              min={0}
                              max={54}
                              placeholder={t('ranking.assignedHc')}
                              value={enrollHc}
                              onChange={(e) => setEnrollHc(e.target.value)}
                              className="bg-white/5 border-white/10 text-ivory w-28"
                            />
                            <Button
                              size="sm"
                              className="bg-gold-accent text-black hover:bg-gold-accent/90"
                              disabled={busy}
                              onClick={() => enroll(round.id)}
                            >
                              {t('ranking.enroll')}
                            </Button>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => setRoundToDelete(round)}
                          className="text-xs text-red-400 hover:underline"
                        >
                          {t('ranking.deleteRound')}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </section>

            {/* ── Ranking general (vista previa) ── */}
            {standings.length > 0 && (
              <section className="space-y-3">
                <h2 className="text-[11px] uppercase tracking-widest text-ivory/40 font-semibold px-1">
                  {t('ranking.standings')}
                </h2>
                {RANKING_CATEGORIES.map(({ id: c, label }) => {
                  const rows = standings.filter((r) => r.category === c);
                  if (rows.length === 0) return null;
                  return (
                    <div key={c} className="space-y-1.5">
                      <p className="text-xs font-semibold text-ivory/70 px-1">{label}</p>
                      <div className="overflow-hidden rounded-lg border border-white/10">
                        <table className="w-full text-sm">
                          <tbody>
                            {rows.map((r) => (
                              <tr key={r.student_id} className="text-ivory/85 odd:bg-white/[0.02]">
                                <td className="px-3 py-2 font-semibold text-gold-accent w-10">
                                  {r.position}
                                </td>
                                <td className="px-3 py-2 font-medium">{r.player_name}</td>
                                <td className="px-3 py-2 text-right text-ivory/60">
                                  HC {r.assigned_handicap}
                                </td>
                                <td className="px-3 py-2 text-right text-ivory/60">
                                  {r.rounds_played} {t('ranking.roundsShort')}
                                </td>
                                <td className="px-3 py-2 text-right font-bold">{r.points} pts</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  );
                })}
              </section>
            )}
          </>
        )}
      </main>

      <SocialFooter />

      <AlertDialog open={roundToDelete != null} onOpenChange={(o) => !o && setRoundToDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('ranking.deleteRound')}</AlertDialogTitle>
            <AlertDialogDescription>{t('ranking.deleteRoundConfirm')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={deleteRound} className="bg-red-500 hover:bg-red-600">
              {t('ranking.deleteRound')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

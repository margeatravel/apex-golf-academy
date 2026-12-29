import { Link } from 'react-router-dom';
import { format } from 'date-fns';
import { enUS, es as esLocale } from 'date-fns/locale';
import { ChevronRight, Trophy } from 'lucide-react';
import { useLanguage } from '@/contexts/LanguageContext';
import { useRankingData } from '@/hooks/useRankingData';
import { computeSeason, computeStages, nextRound } from '@/lib/ranking';

/** Junior Golf League — tarjeta en el Home del alumno. Vacía hasta que haya etapas. */
export function RankingHomeCard() {
  const { language } = useLanguage();
  const es = language === 'es';
  const { data } = useRankingData(true);
  if (!data?.season || data.rounds.length === 0) return null;
  const { season, rounds, board, entries, players } = data;

  const ids = players.map((p) => p.student_id);
  const upcoming = nextRound(rounds);
  const mine = computeSeason(computeStages(rounds, board), season.status === 'closed').find((r) => ids.includes(r.student_id));
  if (!upcoming && !mine) return null;

  const going = !!upcoming && entries.some((e) => e.round_id === upcoming.id && ids.includes(e.student_id));
  const sub = mine
    ? es ? `${mine.player_name}: lugar ${mine.position} · ${mine.total} puntos` : `${mine.player_name}: place ${mine.position} · ${mine.total} points`
    : going ? (es ? 'Asistencia confirmada' : 'Attendance confirmed') : es ? 'Confirma tu asistencia' : 'Confirm your attendance';
  const title = upcoming
    ? `${upcoming.name} · ${format(new Date(`${upcoming.round_date}T12:00:00`), 'EEE d MMM', { locale: es ? esLocale : enUS })}`
    : es ? 'Ranking anual' : 'Annual ranking';

  return (
    <Link
      to="/ranking"
      style={{
        background: 'linear-gradient(135deg, rgba(240,192,64,0.14), rgba(240,192,64,0.04))',
        border: '1px solid rgba(240,192,64,0.35)',
      }}
      className="order-4 lg:order-none px-4 py-4 block rounded-lg transition-all duration-200 lg:hover:-translate-y-0.5"
    >
      <div className="flex items-center gap-3">
        <Trophy className="h-6 w-6 text-gold-accent flex-shrink-0" />
        <div className="min-w-0">
          <p className="text-xs text-gold-accent">{season.name}</p>
          <p className="text-ivory text-[15px] font-semibold mt-0.5 leading-snug">{title}</p>
          <p className="text-ivory/70 text-xs mt-0.5 truncate">{sub}</p>
        </div>
        <ChevronRight className="h-4 w-4 text-gold-accent/70 flex-shrink-0 ml-auto" />
      </div>
    </Link>
  );
}

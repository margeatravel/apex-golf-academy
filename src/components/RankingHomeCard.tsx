import { Link } from 'react-router-dom';
import { format } from 'date-fns';
import { enUS, es } from 'date-fns/locale';
import { ChevronRight, Trophy } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useLanguage } from '@/contexts/LanguageContext';
import { useRankingData } from '@/hooks/useRankingData';
import {
  RANKING_CATEGORIES,
  computeSeasonStandings,
  hasRankingAccess,
  nextRound,
} from '@/lib/ranking';

/**
 * Ranking · Junior Golf Series — tarjeta compacta en el Home del alumno
 * (5 dic 2026). Muestra la próxima jugada y el lugar del alumno en el
 * ranking general. Si no está suscrito (Familiar/Pro) o no está en la
 * serie, es una invitación. No aparece nada hasta que el coach cree la
 * primera jugada (estado vacío).
 *
 * `order-4` la deja entre Mis Clases y Mis Videos en móvil (mismo order
 * que Mis Clases: desempatan por orden en el DOM, la tarjeta va después).
 */
export function RankingHomeCard() {
  const { user, effectivePlan } = useAuth();
  const { t, language } = useLanguage();
  const { data, isLoading } = useRankingData();

  if (isLoading) return null;
  const { season, rounds, entries, scores } = data ?? {
    season: null,
    rounds: [],
    entries: [],
    scores: [],
  };
  if (!season || rounds.length === 0) return null;

  const upcoming = nextRound(rounds);
  if (!upcoming) return null;

  const myId = user?.id ?? null;
  const standings = computeSeasonStandings(rounds, entries, scores);
  const myStanding = standings.find((r) => r.student_id === myId) ?? null;
  const myEntry = entries.find(
    (e) => e.round_id === upcoming.id && e.student_id === myId,
  );

  let sub: string;
  if (myStanding) {
    sub = t('ranking.yourPlace')
      .replace('{position}', String(myStanding.position))
      .replace(
        '{category}',
        RANKING_CATEGORIES.find((x) => x.id === myStanding.category)?.label ?? myStanding.category,
      )
      .replace('{points}', String(myStanding.points));
  } else if (myEntry?.status === 'confirmed') {
    sub = `${t('ranking.signedUp')} · ${myEntry.category} · ${t('ranking.hcAssigned')} ${myEntry.assigned_handicap}`;
  } else if (myEntry?.status === 'pending') {
    sub = t('ranking.pendingConfirmation');
  } else if (hasRankingAccess(effectivePlan)) {
    sub = t('ranking.signUp');
  } else {
    sub = t('ranking.inviteTitle');
  }

  let shortDate: string;
  try {
    shortDate = format(new Date(`${upcoming.round_date}T12:00:00`), 'EEE d MMM', {
      locale: language === 'es' ? es : enUS,
    });
  } catch {
    shortDate = upcoming.round_date;
  }

  return (
    <Link
      to="/ranking"
      style={{
        background: 'linear-gradient(135deg, rgba(240,192,64,0.14), rgba(240,192,64,0.04))',
        border: '1px solid rgba(240,192,64,0.35)',
        boxShadow: '0 8px 28px rgba(240,192,64,0.10), inset 0 1px 0 rgba(255,255,255,0.06)',
      }}
      className="order-4 lg:order-none px-4 py-4 block rounded-lg transition-all duration-200 lg:hover:-translate-y-0.5"
    >
      <div className="flex items-center gap-3">
        <div
          className="h-11 w-11 rounded-2xl flex items-center justify-center flex-shrink-0"
          style={{
            background: 'rgba(240,192,64,0.20)',
            border: '1px solid rgba(240,192,64,0.45)',
          }}
        >
          <Trophy className="h-5 w-5 text-gold-accent" />
        </div>
        <div className="min-w-0">
          <p
            className="text-[10px] uppercase leading-tight"
            style={{ color: 'rgba(240,192,64,0.85)' }}
          >
            {t('ranking.title')} · {t('ranking.series')}
          </p>
          <p className="text-ivory text-[15px] font-semibold mt-1 leading-snug">
            {upcoming.name} · <span className="capitalize">{shortDate}</span>
          </p>
          <p className="text-ivory/60 text-xs mt-0.5 leading-snug truncate">{sub}</p>
        </div>
        <ChevronRight className="h-4 w-4 text-gold-accent/70 flex-shrink-0 ml-auto" />
      </div>
    </Link>
  );
}

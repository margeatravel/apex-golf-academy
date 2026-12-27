import { getCancunToday } from '@/lib/cancunDate';
import { formatShortDate } from '@/lib/pendingRecurringMove';
import { useLanguage } from '@/contexts/LanguageContext';
import { needsRenewalAnswer, type AfterPackageState } from '@/lib/afterPackage';

/** What happens after the package, or "¿Renueva?" when it is about to end. */
export function AfterPackageChip({ slot, state, onAsk, className = '' }: {
  slot: any; state?: AfterPackageState | null; onAsk?: () => void; className?: string;
}) {
  const { language } = useLanguage();
  const en = language === 'en';
  if (!state) return null;
  const today = getCancunToday();
  const cut = (v: any) => (v ? String(v).substring(0, 10) : null);
  const paused = cut(slot?.paused_until);
  if (paused && paused > today) return null;
  const base = `inline-flex items-center rounded px-1 py-[1px] font-semibold normal-case tracking-normal shrink-0 ${className}`;
  const short = (d: string) => formatShortDate(d, en ? 'en' : 'es');

  if (needsRenewalAnswer(state)) {
    // A spot with its own end date already has an answer.
    const ends = cut(slot?.ends_on);
    if (ends && ends < '2099-01-01') return null;
    return (
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); onAsk?.(); }}
        onKeyDown={(e) => e.stopPropagation()}
        className={`${base} hover:brightness-110`}
        style={{ background: '#F0C040', color: '#1a1405', fontSize: 10 }}
        title={en ? 'The package is about to end. Tap to decide.' : 'Su paquete está por terminar. Pica para decidir.'}
      >
        {en ? 'Renews?' : '¿Renueva?'}
      </button>
    );
  }
  if (!state.choice) return null;
  const label =
    state.choice === 'renews'
      ? en ? 'Renews' : 'Renueva'
      : state.choice === 'ends'
      ? state.last_class ? (en ? `Ends ${short(state.last_class)}` : `Termina ${short(state.last_class)}`) : en ? 'Doesn’t renew' : 'No renueva'
      : state.resume_on
      ? en ? `Back ${short(state.resume_on)}` : `Regresa ${short(state.resume_on)}`
      : en ? 'Pauses after package' : 'Pausa al terminar';
  const tone = state.choice === 'renews'
    ? { background: 'rgba(74,124,89,0.30)', color: '#7CC598' }
    : state.choice === 'ends'
    ? { background: 'rgba(239,68,68,0.18)', color: '#fca5a5' }
    : { background: 'rgba(148,163,184,0.2)', color: '#cbd5e1' };
  return <span className={base} style={{ ...tone, fontSize: 9 }}>{label}</span>;
}

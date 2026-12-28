import { useLanguage } from '@/contexts/LanguageContext';

/** Gold chip "Cada N semanas" / "Every N weeks"; nothing when weekly. `compact` matches the small chips on the admin weekly cards. */
export function CadenceBadge({ weeks, className = '', compact = false }: { weeks?: number | null; className?: string; compact?: boolean }) {
  const { language } = useLanguage();
  const n = Number(weeks ?? 1);
  if (!n || n <= 1) return null;
  const label = language === 'en' ? `Every ${n} weeks` : `Cada ${n} semanas`;
  return (
    <span
      className={`inline-flex items-center font-semibold shrink-0 ${compact ? 'rounded px-1 py-[1px]' : 'rounded-md px-2 py-[3px]'} ${className}`}
      style={compact
        ? { background: 'rgba(240,192,64,0.18)', color: '#F0C040', fontSize: 9 }
        : { background: 'rgba(240,192,64,0.15)', color: '#F0C040', border: '1px solid rgba(240,192,64,0.4)', fontSize: 11 }}
      title={label}
    >
      {label}
    </span>
  );
}

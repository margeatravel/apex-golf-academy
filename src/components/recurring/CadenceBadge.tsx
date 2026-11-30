import { useLanguage } from '@/contexts/LanguageContext';

/** Gold chip "Cada N semanas" / "Every N weeks"; nothing when weekly. Same size/style as the absence chip on the recurring schedule card. */
export function CadenceBadge({ weeks, className = '' }: { weeks?: number | null; className?: string }) {
  const { language } = useLanguage();
  const n = Number(weeks ?? 1);
  if (!n || n <= 1) return null;
  const label = language === 'en' ? `Every ${n} weeks` : `Cada ${n} semanas`;
  return (
    <span
      className={`inline-flex items-center rounded-md px-2 py-[3px] font-semibold shrink-0 ${className}`}
      style={{ background: 'rgba(240,192,64,0.15)', color: '#F0C040', border: '1px solid rgba(240,192,64,0.4)', fontSize: 11 }}
      title={label}
    >
      {label}
    </span>
  );
}

import { DateField } from '@/components/ui/date-field';
import { Label } from '@/components/ui/label';
import { getCancunToday } from '@/lib/cancunDate';
import { useLanguage } from '@/contexts/LanguageContext';

interface Props {
  /** '' = no end date: lessons run until the package lasts. */
  value: string;
  onChange: (v: string) => void;
  /** Earliest selectable date; defaults to today. */
  min?: string;
  /** Extra class for the wrapper. */
  className?: string;
  labelClassName?: string;
}

/**
 * Shared "Ends on" date field for recurring-spot flows (add / edit weekly
 * recurring spot). Empty means no end date: the spot keeps generating
 * lessons until the package runs out (the package cap still applies).
 * A picked date is an ADDITIONAL cap: nothing is generated on or after it,
 * so whichever comes first — end date or package end — wins.
 */
export function EndsOnField({ value, onChange, min, className, labelClassName }: Props) {
  const today = getCancunToday();
  const en = useLanguage().language === 'en';
  return (
    <div className={className ?? 'space-y-2'}>
      <div className="flex items-center justify-between">
        <Label className={labelClassName}>{en ? 'Ends on' : 'Termina el'}</Label>
        {value && (
          <button
            type="button"
            onClick={() => onChange('')}
            className="text-[11px] text-[#F0C040] hover:underline"
          >
            {en ? 'No end date' : 'Quitar fecha final'}
          </button>
        )}
      </div>
      <DateField
        value={value || undefined}
        min={min ?? today}
        onChange={(e) => onChange(e.target.value)}
        placeholder={en ? 'No end date' : 'Sin fecha final'}
      />
      <p className="text-xs text-muted-foreground">
        {value
          ? en ? 'No lessons are scheduled on or after this date.' : 'Desde esta fecha ya no se le agendan clases.'
          : en ? 'No end date.' : 'Sin fecha final.'}
      </p>
    </div>
  );
}

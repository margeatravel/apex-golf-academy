import { DateField } from '@/components/ui/date-field';
import { Label } from '@/components/ui/label';
import { getCancunToday } from '@/lib/cancunDate';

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
  return (
    <div className={className ?? 'space-y-2'}>
      <div className="flex items-center justify-between">
        <Label className={labelClassName}>Ends on</Label>
        {value && (
          <button
            type="button"
            onClick={() => onChange('')}
            className="text-[11px] text-[#F0C040] hover:underline"
          >
            No end date
          </button>
        )}
      </div>
      <DateField
        value={value || undefined}
        min={min ?? today}
        onChange={(e) => onChange(e.target.value)}
        placeholder="No end date"
      />
      <p className="text-xs text-muted-foreground">
        {value
          ? 'No lessons are scheduled on or after this date. If the package runs out first, the package wins.'
          : 'No end date — lessons are scheduled only until the package lasts.'}
      </p>
    </div>
  );
}

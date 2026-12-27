import { useEffect, useState, type ComponentProps } from 'react';
import { AddOpenSpotModal } from '@/components/AddOpenSpotModal';
import { AddLessonModal } from '@/components/AddLessonModal';
import { useLanguage } from '@/contexts/LanguageContext';

export type CalendarAddKind = 'open' | 'assign';

type OpenSpotProps = ComponentProps<typeof AddOpenSpotModal>;

interface Props extends Omit<OpenSpotProps, 'header'> {
  /** Which option is selected when the modal opens. */
  initialKind?: CalendarAddKind;
  /** Date of the tapped calendar day, prefilled when assigning a student. */
  assignDate?: string | null;
  /** False when replacing a skipped-week gap: that flow only posts open time. */
  allowAssign?: boolean;
}

/**
 * "Agregar horario" from any coach calendar: post an open spot, or book a
 * student right away. Assigning reuses AddLessonModal, so package deduction,
 * payment and accounts receivable follow the same rules as "+ Agregar clase".
 */
export function CalendarAddModal({ initialKind = 'open', assignDate, allowAssign = true, ...openSpot }: Props) {
  const { language } = useLanguage();
  const es = language === 'es';
  const [kind, setKind] = useState<CalendarAddKind>(initialKind);

  useEffect(() => {
    if (openSpot.open) setKind(initialKind);
  }, [openSpot.open, initialKind]);

  const assigning = allowAssign && kind === 'assign';

  const header = allowAssign ? (
    <div className="grid grid-cols-2 gap-1 p-1 rounded-xl border border-white/15 bg-white/5">
      {([
        ['open', es ? 'Horario libre' : 'Open spot'],
        ['assign', es ? 'Asignar a alumno' : 'Assign to student'],
      ] as [CalendarAddKind, string][]).map(([value, label]) => (
        <button
          key={value}
          type="button"
          onClick={() => setKind(value)}
          aria-pressed={kind === value}
          className={`h-10 rounded-lg text-sm font-semibold transition-colors ${
            kind === value ? 'bg-[#F0C040] text-[#1a1405]' : 'text-[#F5F0E8]/80 hover:text-[#F5F0E8]'
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  ) : null;

  return (
    <>
      <AddOpenSpotModal {...openSpot} open={openSpot.open && !assigning} header={header} />
      <AddLessonModal
        open={openSpot.open && assigning}
        onOpenChange={openSpot.onOpenChange}
        onLessonAdded={openSpot.onSpotAdded}
        calendar={{ date: assignDate ?? openSpot.defaultDate ?? null, header }}
      />
    </>
  );
}

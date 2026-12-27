import { SlotItem, SLOT_STYLE, fmtTime12h, subscriptionTierLabel, subscriptionTierStyle } from './calendarTypes';
import { Users } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

interface Props {
  slot: SlotItem;
  compact?: boolean;
  /** Set while multi-selecting; undefined = normal tile. */
  selected?: boolean;
  onClick?: (slot: SlotItem) => void;
}

/**
 * Single colored slot tile used in both the dashboard mini-calendar and the
 * full /admin/calendar grid. Color & label are driven exclusively by
 * SLOT_STYLE so the legend always matches what's on screen.
 */
export function SlotTile({ slot, compact = false, selected, onClick }: Props) {
  const style = SLOT_STYLE[slot.kind];
  const muted = slot.kind === 'skipped' || slot.status === 'cancelled';
  const sharedNames = slot.shared_with ?? [];
  const isShared = sharedNames.length > 0;
  const isPaidSub = !!slot.has_active_subscription;
  const tierLabel = subscriptionTierLabel(slot.subscription_tier);
  const tierStyle = subscriptionTierStyle(slot.subscription_tier);

  const primary =
    slot.kind === 'open'
      ? 'Open spot'
      : slot.kind === 'blocked'
      ? slot.notes || 'Blocked'
      : slot.student_name || 'Unassigned';

  const sub = slot.lesson_type ? `${slot.lesson_type}` : '';
  const hasRemaining =
    slot.package_remaining != null && (slot.kind === 'fixed' || slot.kind === 'one_time');
  // Weekly attendance confirmation: only on lesson-backed tiles that are
  // still scheduled (a cancelled lesson already shows the decline by being
  // cancelled; completed ones no longer need it). Compact mini-calendar
  // tiles only get a small ✓ once someone confirmed.
  const confirmation = slot.confirmation;
  const canShowConfirmation =
    !!confirmation && !!slot.lesson_id && slot.status === 'scheduled';
  const showConfirmation = canShowConfirmation && !compact;
  const showCompactCheck = canShowConfirmation && compact && confirmation!.confirmed > 0;
  const confirmationTone = !confirmation
    ? null
    : confirmation.confirmed >= confirmation.total
      ? { text: '#7CC598', bg: 'rgba(74,124,89,0.30)', border: 'rgba(124,197,152,0.55)' }
      : confirmation.confirmed > 0
        ? { text: '#F0C040', bg: 'rgba(240,192,64,0.18)', border: 'rgba(240,192,64,0.55)' }
        : { text: '#9CA3AF', bg: 'rgba(156,163,175,0.15)', border: 'rgba(156,163,175,0.40)' };
  const confirmationLabel = !confirmation
    ? ''
    : confirmation.confirmed >= confirmation.total
      ? '✓ Confirmado'
      : confirmation.confirmed > 0
        ? `✓ ${confirmation.confirmed}/${confirmation.total}`
        : 'Sin confirmar';

  // Package used up and nobody said whether they renew: time held, no class.
  const pendingRenewal = !!(slot.raw as any)?.pendingRenewal;
  const conflictNames = slot.conflict_with ?? [];
  const hasConflict = conflictNames.length > 0;
  return (
    <button
      type="button"
      onClick={() => onClick?.(slot)}
      aria-pressed={selected}
      className="w-full text-left rounded-md transition-colors hover:brightness-110 active:scale-[0.98]"
      style={{
        position: 'relative',
        background: style.bg,
        border: hasConflict ? '1.5px solid #ef4444' : style.border,
        borderLeft: hasConflict
          ? '1.5px solid #ef4444'
          : isPaidSub && tierStyle ? `3px solid ${tierStyle.accent}` : style.border,
        color: style.text,
        padding: compact ? '4px 6px' : '6px 8px',
        opacity: muted ? 0.75 : 1,
      }}
      title={`${fmtTime12h(slot.start_time)} · ${primary}${sub ? ' · ' + sub : ''}${
        isShared ? ` · Shared with ${sharedNames.join(', ')}` : ''
      }${hasConflict ? ` · Choque con ${conflictNames.join(', ')}` : ''}`}
    >
      {hasRemaining && (
        <span
          className="absolute rounded px-1 py-[1px] font-semibold"
          style={(() => {
            const r = slot.package_remaining!;
            // white: 6+ left · yellow: 5-3 · red: 2 or fewer (incl. 0)
            const tone =
              r >= 6
                ? { text: '#FFFFFF', bg: 'rgba(255,255,255,0.18)', border: 'rgba(255,255,255,0.55)' }
                : r >= 3
                ? { text: '#F0C040', bg: 'rgba(240,192,64,0.2)', border: 'rgba(240,192,64,0.55)' }
                : { text: '#ef4444', bg: 'rgba(239,68,68,0.15)', border: 'rgba(239,68,68,0.45)' };
            return {
              position: 'absolute' as const,
              top: compact ? 2 : 3,
              right: compact ? 3 : 4,
              zIndex: 5,
              color: tone.text,
              background: tone.bg,
              border: `1px solid ${tone.border}`,
              fontSize: compact ? 8 : 9,
              lineHeight: 1,
            };
          })()}
          title={`${slot.package_remaining} lessons left in package`}
        >
          {slot.package_remaining}
        </span>
      )}
      <div
        className="flex items-center justify-between gap-1"
        style={{ fontSize: compact ? 10 : 11, lineHeight: 1.1, opacity: 0.85, paddingRight: hasRemaining ? (compact ? 14 : 16) : undefined }}
      >
        <span className="font-medium whitespace-nowrap">
          {selected ? '✓ ' : ''}{fmtTime12h(slot.start_time)}
          {showCompactCheck && confirmationTone && (
            <span
              className="ml-1 font-bold"
              style={{ color: confirmationTone.text }}
              title={confirmationLabel.replace('✓ ', '') + (confirmation!.confirmed < confirmation!.total ? ' confirmados' : '')}
            >
              ✓{confirmation!.confirmed < confirmation!.total ? `${confirmation!.confirmed}/${confirmation!.total}` : ''}
            </span>
          )}
        </span>
        <span className="flex items-center gap-1">
          {tierLabel && tierStyle && (slot.kind === 'fixed' || slot.kind === 'one_time') && (
            <span
              className="rounded px-1 py-[1px] font-semibold uppercase tracking-wide"
              style={{
                color: tierStyle.text,
                background: tierStyle.bg,
                border: tierStyle.border,
                fontSize: compact ? 8 : 9,
                lineHeight: 1,
              }}
              title={`Active ${tierLabel} subscription`}
            >
              {tierLabel}
            </span>
          )}
          {isShared && (
            <Popover>
              <PopoverTrigger asChild>
                <span
                  role="button"
                  tabIndex={0}
                  onClick={(e) => e.stopPropagation()}
                  onKeyDown={(e) => e.stopPropagation()}
                  className="inline-flex items-center gap-0.5 rounded px-1 py-[1px] hover:bg-white/15 cursor-pointer"
                  style={{
                    background: 'rgba(240,192,64,0.18)',
                    color: '#F0C040',
                    fontSize: compact ? 8 : 9,
                  }}
                  title={`Shared with ${sharedNames.join(', ')}`}
                >
                  <Users className="h-2.5 w-2.5" />
                  {sharedNames.length > 0 && <span className="font-semibold">+{sharedNames.length}</span>}
                </span>
              </PopoverTrigger>
              <PopoverContent
                className="w-auto max-w-[220px] p-2 text-xs"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="font-semibold mb-1 text-[#F0C040]">Shared package</div>
                <div className="text-foreground/85">
                  Shared with: {sharedNames.join(', ')}
                </div>
              </PopoverContent>
            </Popover>
          )}
          {slot.kind === 'skipped' && (
            <span
              className="uppercase tracking-wider px-1 py-[1px] rounded"
              style={{
                fontSize: compact ? 8 : 9,
                background: 'rgba(156,163,175,0.2)',
                color: '#9CA3AF',
              }}
            >
              Skipped
            </span>
          )}
        </span>
      </div>
      <div
        className="font-semibold mt-0.5 break-words line-clamp-2"
        style={{ fontSize: compact ? 11 : 12, textDecoration: muted ? 'line-through' : 'none' }}
      >
        {primary}
      </div>
      {sub && !compact && (
        <div className="truncate" style={{ fontSize: 10, opacity: 0.75 }}>
          {sub}
        </div>
      )}
      {pendingRenewal && (
        <div className="mt-0.5">
          <span
            className="inline-block rounded px-1 py-[1px] font-semibold"
            style={{ color: '#F0C040', background: 'rgba(240,192,64,0.18)', border: '1px solid rgba(240,192,64,0.45)', fontSize: compact ? 8 : 9, lineHeight: 1.2 }}
            title="Se acabó su paquete. Se le guarda la hora, pero todavía no es una clase."
          >
            Por renovar
          </span>
        </div>
      )}
      {hasConflict && (
        <div className="mt-1">
          <span
            className="inline-block rounded px-1 py-[1px] font-semibold"
            style={{ color: '#fecaca', background: 'rgba(239,68,68,0.22)', border: '1px solid rgba(239,68,68,0.55)', fontSize: 9, lineHeight: 1.2 }}
            title={`Este horario también le toca a ${conflictNames.join(', ')} esta semana. Decide quién viene (skip a uno).`}
          >
            Choque: {conflictNames.join(', ')}
          </span>
        </div>
      )}
      {showConfirmation && confirmationTone && (
        <div className="mt-1">
          <span
            className="inline-block rounded px-1 py-[1px] font-semibold"
            style={{
              color: confirmationTone.text,
              background: confirmationTone.bg,
              border: `1px solid ${confirmationTone.border}`,
              fontSize: 9,
              lineHeight: 1.2,
            }}
            title={
              confirmation!.confirmed >= confirmation!.total
                ? 'All attendees confirmed this lesson'
                : confirmation!.confirmed > 0
                  ? `${confirmation!.confirmed} of ${confirmation!.total} attendees confirmed`
                  : 'Nobody confirmed this lesson yet'
            }
          >
            {confirmationLabel}
          </span>
        </div>
      )}
    </button>
  );
}
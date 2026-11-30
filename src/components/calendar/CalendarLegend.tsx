import { SLOT_STYLE } from './calendarTypes';

/**
 * Top-of-calendar legend explaining what each tile color means.
 * Rendered both on the dashboard hero and on the full /admin/calendar page.
 */
export function CalendarLegend({ compact = false }: { compact?: boolean }) {
  const order = ['fixed', 'one_time', 'open', 'skipped', 'blocked'] as const;
  return (
    <div
      className="flex flex-wrap items-center gap-x-3 gap-y-1.5"
      style={{ fontSize: compact ? 10 : 11, color: '#F5F0E8', opacity: 0.85 }}
    >
      {order.map((k) => {
        const s = SLOT_STYLE[k];
        return (
          <span key={k} className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="inline-block rounded"
              style={{
                width: compact ? 10 : 12,
                height: compact ? 10 : 12,
                background: s.bg,
                border: s.border,
              }}
            />
            {s.label}
          </span>
        );
      })}
      {/* Weekly attendance confirmation chips (Live Calendar tiles). */}
      <span className="inline-flex items-center gap-1.5">
        <span
          aria-hidden="true"
          className="inline-block rounded px-1 font-semibold"
          style={{ fontSize: compact ? 8 : 9, color: '#7CC598', background: 'rgba(74,124,89,0.30)', border: '1px solid rgba(124,197,152,0.55)' }}
        >
          ✓ Confirmado
        </span>
        <span
          aria-hidden="true"
          className="inline-block rounded px-1 font-semibold"
          style={{ fontSize: compact ? 8 : 9, color: '#9CA3AF', background: 'rgba(156,163,175,0.15)', border: '1px solid rgba(156,163,175,0.40)' }}
        >
          Sin confirmar
        </span>
      </span>
    </div>
  );
}
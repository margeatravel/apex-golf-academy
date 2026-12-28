import type { ReactNode } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useLanguage } from '@/contexts/LanguageContext';

export type PayMode = 'package' | 'per_class';

/** Typed price → number, or null when empty/invalid. Never invents a price. */
export function parsePerClassPrice(value: string): number | null {
  const n = parseFloat(value.replace(/[$,\s]/g, ''));
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * How a fixed weekly student pays: from a package, or class by class
 * (no_package_intentional + optional per_class_price). The price starts empty:
 * the coach sets it whenever he wants. `children` = the package selector.
 */
export function PayModeField({
  mode, onModeChange, price, onPriceChange, children,
}: {
  mode: PayMode;
  onModeChange: (m: PayMode) => void;
  price: string;
  onPriceChange: (v: string) => void;
  children: ReactNode;
}) {
  const { language } = useLanguage();
  const en = language === 'en';
  const options: Array<[PayMode, string]> = [
    ['package', en ? 'With a package' : 'Con paquete'],
    ['per_class', en ? 'Class by class' : 'Clase por clase'],
  ];
  return (
    <div className="space-y-2">
      <Label className="text-xs">{en ? 'How do they pay?' : '¿Cómo paga?'}</Label>
      <div className="grid grid-cols-2 gap-2">
        {options.map(([v, label]) => (
          <button
            key={v}
            type="button"
            aria-pressed={mode === v}
            onClick={() => onModeChange(v)}
            className={
              'min-h-9 rounded-md text-xs font-medium border transition-colors px-1 ' +
              (mode === v
                ? 'bg-[#F0C040] text-[#1a1405] border-[#F0C040]'
                : 'bg-transparent text-ivory/70 border-ivory/20 hover:border-ivory/40')
            }
          >
            {label}
          </button>
        ))}
      </div>
      {mode === 'package' ? children : (
        <div className="space-y-1 pt-1">
          <Label htmlFor="per-class-price" className="text-xs">
            {en ? 'Price per class (MXN) · optional' : 'Precio por clase (MXN) · opcional'}
          </Label>
          <Input
            id="per-class-price"
            inputMode="decimal"
            value={price}
            onChange={(e) => onPriceChange(e.target.value)}
            placeholder={en ? 'No price' : 'Sin precio'}
          />
          <p className="text-[11px] text-ivory/60 leading-snug">
            {en
              ? 'Classes are scheduled every week. Each one goes to accounts receivable once given or if they don’t show up. Without a price it shows as “No price” until you set it.'
              : 'Se le agendan sus clases cada semana. Cada una pasa a cuentas por cobrar al darla o si no llega. Sin precio, sale como “Sin precio” hasta que lo pongas.'}
          </p>
        </div>
      )}
    </div>
  );
}

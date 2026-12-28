import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Loader2, Pencil } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { supabase } from '@/integrations/supabase/client';
import { deliverClientPlansPdf } from '@/lib/clientPlansPdf';

type Kind = 'friends_family' | 'friends_family_pro';
/** Pesos per size; missing = the coach hasn't set it. Never filled in for him. */
type Prices = Partial<Record<'1' | '10' | '20' | '30', number>>;
const SIZES = ['1', '10', '20', '30'] as const;

const TEXT: Record<Kind, { title: string; subtitle: string; badge: string; note: string; file: string }> = {
  friends_family: {
    title: 'Friends and Family',
    subtitle: 'Solo tú los ves. No cambian tus precios normales.',
    badge: 'FRIENDS AND FAMILY',
    note: 'MXN',
    file: 'Margea-Golf-Academy-Friends-and-Family.pdf',
  },
  friends_family_pro: {
    title: 'Friends and Family Pro',
    subtitle: 'Para quien tiene la suscripción Pro. Solo tú los ves.',
    badge: 'FRIENDS AND FAMILY PRO',
    note: 'MXN   |   Con plan Pro',
    file: 'Margea-Golf-Academy-Friends-and-Family-Pro.pdf',
  },
};

const label = (size: string) => (size === '1' ? '1 clase' : `${size} clases`);
const money = (n: number) => `$${n.toLocaleString('en-US')} MXN`;

export function FriendsFamilyPricing({ userId, kind }: { userId: string; kind: Kind }) {
  const text = TEXT[kind];
  const qc = useQueryClient();
  const key = ['private-lesson-pricing', userId, kind];
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: key,
    queryFn: async () => {
      const { data: row, error } = await supabase
        .from('private_lesson_pricing' as any)
        .select('pricing')
        .eq('coach_id', userId)
        .eq('kind', kind)
        .maybeSingle();
      if (error) throw error;
      return ((row as any)?.pricing ?? {}) as Prices;
    },
  });
  const prices = useMemo<Prices>(() => data ?? {}, [data]);
  const missing = SIZES.filter((s) => !(Number(prices[s]) > 0));

  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const startEditing = () => {
    setDraft(Object.fromEntries(SIZES.map((s) => [s, prices[s] ? String(prices[s]) : ''])));
    setEditing(true);
  };

  const save = async () => {
    const next: Prices = {};
    for (const s of SIZES) {
      const raw = (draft[s] ?? '').replace(/[$,\s]/g, '');
      if (!raw) continue;
      const n = Number(raw);
      if (!Number.isInteger(n) || n <= 0) {
        toast.error(`El precio de ${label(s)} no es válido`);
        return;
      }
      next[s] = n;
    }
    setSaving(true);
    try {
      const { error } = await supabase
        .from('private_lesson_pricing' as any)
        .upsert({ coach_id: userId, kind, pricing: next, updated_at: new Date().toISOString() } as any, { onConflict: 'coach_id,kind' });
      if (error) throw error;
      qc.setQueryData(key, next);
      toast.success('Precios guardados');
      setEditing(false);
    } catch (e: any) {
      toast.error(e?.message || 'No se pudieron guardar');
    } finally {
      setSaving(false);
    }
  };

  // Prepared ahead of the tap so iOS does not block the download.
  const [pdf, setPdf] = useState<Blob | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const complete = !isLoading && !isError && missing.length === 0;
  useEffect(() => {
    let current = true;
    setPdf(null);
    setFailed(false);
    if (!complete) return;
    import('@/lib/lessonPricingPdf')
      .then(({ createLessonPricingPdf }) =>
        createLessonPricingPdf(
          {
            individual_price: prices['1']!,
            pro_individual_price: 0,
            packages: [10, 20, 30].map((n) => ({ lessons: n, price: prices[String(n) as '10' | '20' | '30']!, pro_price: 0 })),
          },
          { badge: text.badge, priceNote: text.note, title: `Margea Golf Academy - ${text.title}` },
        ))
      .then((blob) => { if (current) setPdf(blob); })
      .catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [complete, prices, attempt, text]);

  const download = async () => {
    if (!complete) {
      toast.error('Primero pon los 4 precios');
      startEditing();
      return;
    }
    if (!pdf) { setAttempt((n) => n + 1); return; }
    try {
      await deliverClientPlansPdf(pdf, text.file, `${text.title} - Margea Golf Academy`);
    } catch {
      toast.error('No se pudo descargar el PDF');
    }
  };

  return (
    <section
      aria-label={text.title}
      className="rounded-2xl p-5 space-y-4"
      style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(240,192,64,0.25)' }}
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-bold" style={{ color: '#F5F0E8' }}>{text.title}</h2>
          <p className="text-xs mt-0.5" style={{ color: '#E8D5B0', opacity: 0.75 }}>{text.subtitle}</p>
        </div>
        {!editing && !isLoading && !isError && (
          <Button size="sm" variant="ghost" onClick={startEditing} className="h-9 gap-1.5 text-ivory/80 hover:text-ivory hover:bg-white/10">
            <Pencil className="h-3.5 w-3.5" /> Editar
          </Button>
        )}
      </div>

      {isLoading ? (
        <Loader2 className="h-5 w-5 animate-spin text-ivory/40" />
      ) : isError ? (
        <Button variant="outline" size="sm" onClick={() => refetch()}>No se pudieron cargar. Reintentar</Button>
      ) : (
        <>
          {!editing && (
            <button
              type="button"
              onClick={download}
              disabled={complete && !pdf && !failed}
              className="w-full flex items-center gap-3 rounded-2xl px-4 py-3 text-left transition-all hover:brightness-105 disabled:opacity-70"
              style={{ background: 'linear-gradient(135deg, #F0C040 0%, #D9AA42 100%)' }}
            >
              <span className="h-10 w-10 flex-shrink-0 rounded-xl flex items-center justify-center" style={{ background: '#224A38' }}>
                {complete && !pdf && !failed
                  ? <Loader2 className="h-5 w-5 animate-spin" style={{ color: '#F0C040' }} />
                  : <Download className="h-5 w-5" style={{ color: '#F0C040' }} />}
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-bold" style={{ color: '#1B3A2C' }}>
                  {failed ? 'Reintentar PDF' : `Descargar PDF ${text.title}`}
                </span>
                {!complete && (
                  <span className="block text-[11px] font-medium" style={{ color: '#1B3A2C' }}>Primero pon los 4 precios</span>
                )}
              </span>
            </button>
          )}
          <div className="space-y-2">
            {SIZES.map((s) => (
              <div key={s} className="flex items-center justify-between gap-3 rounded-xl px-4 py-3" style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.06)' }}>
                <label htmlFor={`${kind}-${s}`} className="text-sm font-semibold" style={{ color: '#F5F0E8' }}>{label(s)}</label>
                {editing ? (
                  <Input
                    id={`${kind}-${s}`}
                    inputMode="numeric"
                    value={draft[s] ?? ''}
                    onChange={(e) => setDraft((d) => ({ ...d, [s]: e.target.value }))}
                    placeholder="Tu precio"
                    className="h-10 w-36 text-right"
                  />
                ) : (
                  <span className="text-sm font-bold" style={{ color: '#E8D5B0', opacity: prices[s] ? 1 : 0.6 }}>
                    {prices[s] ? money(prices[s]!) : 'Sin precio'}
                  </span>
                )}
              </div>
            ))}
          </div>
          {editing && (
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setEditing(false)} disabled={saving} className="text-ivory/80">Cancelar</Button>
              <Button onClick={save} disabled={saving} className="bg-[#F0C040] text-[#1a1405] hover:bg-[#F0C040]/90 font-semibold">
                {saving && <Loader2 className="h-4 w-4 animate-spin mr-2" />}Guardar
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

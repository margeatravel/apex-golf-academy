import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Crown, Download, Loader2, Pencil } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { supabase } from '@/integrations/supabase/client';
import { deliverClientPlansPdf } from '@/lib/clientPlansPdf';

const SIZES = ['1', '10', '20', '30'] as const;
const KINDS = ['friends_family', 'friends_family_pro'] as const;
type Size = (typeof SIZES)[number];
type Kind = (typeof KINDS)[number];
/** Pesos per size; missing = the coach hasn't set it. Never filled in for him. */
type Prices = Record<Kind, Partial<Record<Size, number>>>;
const EMPTY: Prices = { friends_family: {}, friends_family_pro: {} };

const label = (size: Size) => (size === '1' ? '1 clase' : `${size} clases`);
const money = (n?: number) => (n ? `$${n.toLocaleString('en-US')} MXN` : 'Sin precio');

/** Private price list, regular and Pro prices edited together, one PDF. */
export function FriendsFamilyPricing({ userId }: { userId: string }) {
  const qc = useQueryClient();
  const key = ['private-lesson-pricing', userId];
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: key,
    queryFn: async () => {
      const { data: rows, error } = await supabase
        .from('private_lesson_pricing' as any)
        .select('kind, pricing')
        .eq('coach_id', userId);
      if (error) throw error;
      const out: Prices = { friends_family: {}, friends_family_pro: {} };
      ((rows as any[]) ?? []).forEach((r) => { if (r.kind in out) out[r.kind as Kind] = r.pricing ?? {}; });
      return out;
    },
  });
  const prices = useMemo<Prices>(() => data ?? EMPTY, [data]);
  // Pro prices are optional: the PDF only shows the ones he filled in.
  const complete = !isLoading && !isError && SIZES.every((s) => Number(prices.friends_family[s]) > 0);

  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const startEditing = () => {
    setDraft(Object.fromEntries(KINDS.flatMap((k) => SIZES.map((s) => [`${k}-${s}`, prices[k][s] ? String(prices[k][s]) : '']))));
    setEditing(true);
  };

  const save = async () => {
    const next: Prices = { friends_family: {}, friends_family_pro: {} };
    for (const k of KINDS) {
      for (const s of SIZES) {
        const raw = (draft[`${k}-${s}`] ?? '').replace(/[$,\s]/g, '');
        if (!raw) continue;
        const n = Number(raw);
        if (!Number.isInteger(n) || n <= 0) {
          toast.error(`El precio${k === 'friends_family_pro' ? ' Pro' : ''} de ${label(s)} no es válido`);
          return;
        }
        next[k][s] = n;
      }
    }
    setSaving(true);
    try {
      const updated_at = new Date().toISOString();
      const { error } = await supabase
        .from('private_lesson_pricing' as any)
        .upsert(KINDS.map((kind) => ({ coach_id: userId, kind, pricing: next[kind], updated_at })) as any, { onConflict: 'coach_id,kind' });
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
  useEffect(() => {
    let current = true;
    setPdf(null);
    setFailed(false);
    if (!complete) return;
    const { friends_family: regular, friends_family_pro: pro } = prices;
    import('@/lib/lessonPricingPdf')
      .then(({ createLessonPricingPdf }) =>
        createLessonPricingPdf(
          {
            individual_price: regular['1']!,
            pro_individual_price: pro['1'] ?? 0,
            packages: (['10', '20', '30'] as const).map((s) => ({ lessons: Number(s), price: regular[s]!, pro_price: pro[s] ?? 0 })),
          },
          { badge: 'FRIENDS AND FAMILY', title: 'Margea Golf Academy - Friends and Family' },
        ))
      .then((blob) => { if (current) setPdf(blob); })
      .catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [complete, prices, attempt]);

  const download = async () => {
    if (!complete) {
      toast.error('Primero pon los 4 precios normales');
      startEditing();
      return;
    }
    if (!pdf) { setAttempt((n) => n + 1); return; }
    try {
      await deliverClientPlansPdf(pdf, 'Margea-Golf-Academy-Friends-and-Family.pdf', 'Friends and Family - Margea Golf Academy');
    } catch {
      toast.error('No se pudo descargar el PDF');
    }
  };

  const field = (k: Kind, s: Size, text: string, color: string) => (
    <div>
      <label htmlFor={`${k}-${s}`} className="mb-1 block text-xs" style={{ color }}>{text}</label>
      <Input
        id={`${k}-${s}`}
        inputMode="numeric"
        value={draft[`${k}-${s}`] ?? ''}
        onChange={(e) => setDraft((d) => ({ ...d, [`${k}-${s}`]: e.target.value }))}
        placeholder="Tu precio"
        className="h-10"
      />
    </div>
  );

  return (
    <section
      aria-label="Friends and Family"
      className="rounded-2xl p-5 space-y-4"
      style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(240,192,64,0.25)' }}
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-bold" style={{ color: '#F5F0E8' }}>Friends and Family</h2>
          <p className="text-xs mt-0.5" style={{ color: '#E8D5B0', opacity: 0.75 }}>Solo tú los ves. No cambian tus precios normales.</p>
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
              className="inline-flex h-8 w-fit items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition hover:brightness-105 disabled:opacity-70"
              style={{ background: '#F0C040', color: '#1B3A2C' }}
              aria-label="Descargar PDF Friends and Family"
            >
              {complete && !pdf && !failed ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
              {failed ? 'Reintentar PDF' : 'Descargar PDF'}
            </button>
          )}
          <div className="space-y-2">
            {SIZES.map((s) => (
              <div key={s} className="rounded-xl px-4 py-3" style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.06)' }}>
                {editing ? (
                  <>
                    <p className="mb-2 text-sm font-semibold" style={{ color: '#F5F0E8' }}>{label(s)}</p>
                    <div className="grid grid-cols-2 gap-3">
                      {field('friends_family', s, 'Normal', '#E8D5B0')}
                      {field('friends_family_pro', s, 'Con plan Pro (opcional)', '#D9AA42')}
                    </div>
                  </>
                ) : (
                  <>
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-sm font-semibold" style={{ color: '#F5F0E8' }}>{label(s)}</span>
                      <span className="text-sm font-bold" style={{ color: '#E8D5B0' }}>{money(prices.friends_family[s])}</span>
                    </div>
                    {prices.friends_family_pro[s] && <div className="mt-1 flex items-center justify-between gap-3 text-xs font-medium" style={{ color: '#D9AA42' }}>
                      <span className="inline-flex items-center gap-1"><Crown className="h-3 w-3" /> Con plan Pro</span>
                      <span>{money(prices.friends_family_pro[s])}</span>
                    </div>}
                  </>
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

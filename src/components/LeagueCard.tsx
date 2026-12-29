import { useEffect, useState } from 'react';
import { ImageIcon, Loader2 } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { Input } from '@/components/ui/input';

/** Captura de los 9 hoyos. Devuelve textos; `parseHoles` valida. */
export function HolesInput({ value, onChange, label }: { value: string[]; onChange: (v: string[]) => void; label: string }) {
  const sum = value.reduce((a, v) => a + (parseInt(v, 10) || 0), 0);
  return (
    <div>
      <div className="grid grid-cols-9 gap-1">
        {value.map((v, i) => (
          <label key={i} className="text-center text-[11px] text-ivory/60">
            {i + 1}
            <Input
              inputMode="numeric"
              maxLength={2}
              aria-label={`${label} ${i + 1}`}
              value={v}
              onChange={(e) => onChange(value.map((x, j) => (j === i ? e.target.value.replace(/\D/g, '') : x)))}
              className="h-10 px-0 text-center text-base bg-white/5 border-white/15 text-ivory"
            />
          </label>
        ))}
      </div>
      <p className="mt-2 text-sm text-ivory/70">Total: <b className="text-ivory">{sum || '—'}</b></p>
    </div>
  );
}

export const holesToText = (h: number[] | null | undefined): string[] =>
  Array.from({ length: 9 }, (_, i) => (h?.[i] != null ? String(h[i]) : ''));

export function parseHoles(v: string[]): number[] | null {
  const n = v.map((x) => parseInt(x, 10));
  return n.length === 9 && n.every((x) => x >= 1 && x <= 20) ? n : null;
}

/** Foto privada de la tarjeta, con enlace temporal. */
export function CardPhoto({ path, alt }: { path: string; alt: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let off = false;
    setUrl(null);
    setFailed(false);
    supabase.storage.from('league-cards').createSignedUrl(path, 3600).then(({ data, error }) => {
      if (off) return;
      if (error || !data) setFailed(true);
      else setUrl(data.signedUrl);
    });
    return () => { off = true; };
  }, [path]);
  if (failed) return <p className="flex items-center gap-2 text-xs text-ivory/60"><ImageIcon className="h-4 w-4" />{alt}: —</p>;
  if (!url) return <Loader2 className="h-5 w-5 animate-spin text-gold-accent" />;
  return (
    <a href={url} target="_blank" rel="noreferrer">
      <img src={url} alt={alt} className="max-h-72 w-full rounded-lg object-contain bg-black/30" />
    </a>
  );
}

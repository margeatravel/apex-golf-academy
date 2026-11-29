import { useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import { Copy, Link2Off, Loader2, MessageCircle, Send, Share2 } from 'lucide-react';

/**
 * "Compartir" for a lesson: creates (or reuses) a lesson_share_links token and
 * shows the /c/:token link. That URL is served by the Vercel share-lesson
 * function so WhatsApp shows a preview (thumbnail + 1-2 lines of notes);
 * the full lesson requires login + completed profile (lesson-share edge fn).
 */
export function ShareLessonButton({ lessonId, className }: { lessonId: string; className?: string }) {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState<{ id: string; token: string } | null>(null);

  const url = link ? `${window.location.origin}/c/${link.token}` : '';

  const openShare = async () => {
    setBusy(true);
    try {
      const table = supabase.from('lesson_share_links' as any);
      const { data: existing, error: selErr } = await (table as any)
        .select('id, token')
        .eq('lesson_id', lessonId)
        .is('revoked_at', null)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (selErr) throw selErr;
      let row = existing as { id: string; token: string } | null;
      if (!row) {
        const { data: created, error: insErr } = await (supabase.from('lesson_share_links' as any) as any)
          .insert({ lesson_id: lessonId })
          .select('id, token')
          .single();
        if (insErr) throw insErr;
        row = created;
      }
      setLink(row);
      setOpen(true);
    } catch (e: any) {
      toast({ title: 'No se pudo crear el link', description: e?.message ?? String(e), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      toast({ title: 'Link copiado' });
    } catch {
      toast({ title: 'No se pudo copiar', description: url, variant: 'destructive' });
    }
  };

  const whatsapp = () => {
    window.open(`https://wa.me/?text=${encodeURIComponent(url)}`, '_blank', 'noopener');
  };

  const nativeShare = async () => {
    if (navigator.share) {
      try { await navigator.share({ url }); } catch { /* cancelled */ }
    } else {
      void copy();
    }
  };

  const revoke = async () => {
    if (!link) return;
    setBusy(true);
    const { error } = await (supabase.from('lesson_share_links' as any) as any)
      .update({ revoked_at: new Date().toISOString() })
      .eq('id', link.id);
    setBusy(false);
    if (error) {
      toast({ title: 'No se pudo desactivar', description: error.message, variant: 'destructive' });
      return;
    }
    toast({ title: 'Link desactivado', description: 'Quien lo tenga ya no podrá abrir la clase.' });
    setLink(null);
    setOpen(false);
  };

  return (
    <>
      <Button variant="outline" size="sm" className={className ?? 'gap-1.5 h-8 text-xs'} onClick={openShare} disabled={busy}>
        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Share2 className="h-3.5 w-3.5" />}
        Compartir
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Compartir clase</DialogTitle>
            <DialogDescription>
              En WhatsApp se ve la foto y 1-2 líneas de las notas. Solo el alumno (y su familia) ve la clase completa al entrar a su cuenta.
            </DialogDescription>
          </DialogHeader>
          <div className="rounded-md border border-border bg-muted/40 px-3 py-2 text-xs font-mono break-all text-muted-foreground">
            {url}
          </div>
          <DialogFooter className="flex-col sm:flex-row gap-2 sm:gap-2">
            <Button variant="outline" onClick={copy} className="gap-2"><Copy className="h-4 w-4" /> Copiar</Button>
            <Button variant="outline" onClick={whatsapp} className="gap-2"><MessageCircle className="h-4 w-4" /> WhatsApp</Button>
            <Button onClick={nativeShare} className="gap-2 bg-[#4a7c59] hover:bg-[#4a7c59]/80 text-[#F5F0E8]"><Send className="h-4 w-4" /> Compartir…</Button>
          </DialogFooter>
          <button onClick={revoke} disabled={busy} className="mx-auto flex items-center gap-1.5 text-xs text-destructive hover:underline">
            <Link2Off className="h-3.5 w-3.5" /> Desactivar link
          </button>
        </DialogContent>
      </Dialog>
    </>
  );
}

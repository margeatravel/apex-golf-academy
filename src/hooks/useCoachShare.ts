import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { useDemoMode } from '@/contexts/DemoModeContext';
import { demoCoachProfile, demoCoachCode, demoAccessCode } from '@/data/demoData';

const STUDENT_SITE_URL = 'https://margeagolfacademy.com';

/**
 * Coach "Share" actions (student site link, coach code, access code), shared by
 * the hamburger (MobileMenu) and the desktop side menu (CoachDesktopSidebar).
 * `active` starts the code prefetch; `onAction` runs when a target is chosen.
 */
export function useCoachShare(active: boolean, onAction?: () => void) {
  const { user, profile: realProfile, role, effectiveIsAdmin: isAdmin } = useAuth();
  const { isDemoMode } = useDemoMode();
  const isCoachRole = role === 'coach' || (role === 'admin' && !isAdmin);
  const profile = isDemoMode ? { full_name: demoCoachProfile.full_name } : realProfile;
  const [coachCode, setCoachCode] = useState<string | null>(isDemoMode ? demoCoachCode : null);
  const [accessCode, setAccessCode] = useState<string | null>(isDemoMode ? demoAccessCode : null);
  const [inviteOpen, setInviteOpen] = useState(false);
  // Which kind of share link is currently open in the modal. `null` = closed.
  const [shareModalPurpose, setShareModalPurpose] = useState<'coach_code' | 'access_link' | null>(null);

  // Pre-fetch the coach's existing reusable invite code so it's visible
  // beside the row instead of needing two clicks.
  useEffect(() => {
    if (isDemoMode) return;
    // Both owners (admin) and partner coaches (coach role) have a personal
    // reusable coach code — prefetch it for either.
    if (!active || !(isAdmin || isCoachRole) || coachCode || !user) return;
    let cancelled = false;
    (async () => {
      const { data } = await supabase
        .from('student_invites')
        .select('code')
        .eq('inviter_id', user.id)
        .eq('is_reusable', true)
        .eq('inviter_is_coach', true)
        .is('assigned_coach_id', null)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (!cancelled && data?.code) setCoachCode(data.code);
    })();
    return () => { cancelled = true; };
  }, [active, isAdmin, isCoachRole, coachCode, user, isDemoMode]);

  // Pre-fetch the latest reusable "access link" (no coach assigned) so it
  // shows in the Share section without needing two clicks. Owner uses this
  // to invite students who don't train with them.
  useEffect(() => {
    if (isDemoMode) return;
    if (!active || !isAdmin || accessCode || !user) return;
    let cancelled = false;
    (async () => {
      const { data } = await supabase
        .from('student_invites')
        .select('code')
        .eq('inviter_id', user.id)
        .eq('is_reusable', true)
        .is('assigned_coach_id', null)
        .eq('inviter_is_coach', false)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (!cancelled && data?.code) setAccessCode(data.code);
    })();
    return () => { cancelled = true; };
  }, [active, isAdmin, accessCode, user, isDemoMode]);

  const ensureCoachCode = async (): Promise<string | null> => {
    if (coachCode) return coachCode;
    try {
      const { data, error } = await supabase.functions.invoke('create-invite', {
        body: { purpose: 'coach_code' },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      const code = data?.code || data?.invite?.code || null;
      if (code) setCoachCode(code);
      return code;
    } catch (err: any) {
      toast.error(err.message || 'Could not generate coach code');
      return null;
    }
  };

  const handleCopyStudentSite = async () => {
    // Build the welcome message (intro + coach code + plain Margea link).
    const who = profile?.full_name?.split(' ')[0] || 'Tu coach';
    const buildMessage = (code: string | null) => {
      const url = STUDENT_SITE_URL;
      return code
        ? `¡Hola! ${who} te invita a unirte a Margea Golf Academy ⛳ — sigue tus clases, videos de swing y tips de pro.\n\n` +
          `1. Crea tu cuenta aquí: ${url}\n` +
          `2. Código de coach: ${code}`
        : `¡Hola! Únete a Margea Golf Academy ⛳\n${url}`;
    };
    const codePromise: Promise<string | null> = isDemoMode
      ? Promise.resolve(demoCoachCode)
      : coachCode ? Promise.resolve(coachCode) : ensureCoachCode();

    // Copy within the same tap (iOS requires the user gesture); ClipboardItem
    // accepts a promise so the code can still be minted in the background.
    let copied = false;
    try {
      if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
        const blob = codePromise.then((c) => new Blob([buildMessage(c)], { type: 'text/plain' }));
        await navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })]);
        copied = true;
      }
    } catch { /* fall through */ }
    const message = buildMessage(await codePromise);
    if (!copied) {
      try { await navigator.clipboard.writeText(message); copied = true; } catch { /* ignore */ }
    }
    onAction?.();
    if (copied) toast.success('Mensaje de invitación copiado');
    else toast.error('No se pudo copiar el mensaje');
  };

  const openShareModal = (purpose: 'coach_code' | 'access_link') => {
    onAction?.();
    setShareModalPurpose(purpose);
    // Wait for the side sheet's close animation so the dialog overlay
    // doesn't fight with the sheet's pointer-events lock on mobile.
    setTimeout(() => setInviteOpen(true), 250);
  };

  const inviteModalProps = {
    open: inviteOpen,
    onOpenChange: (o: boolean) => {
      setInviteOpen(o);
      if (!o) setShareModalPurpose(null);
    },
    inviterName: profile?.full_name ?? null,
    purpose: shareModalPurpose ?? ('coach_code' as const),
    prefetchedCode: shareModalPurpose === 'access_link' ? accessCode : coachCode,
  };

  return { handleCopyStudentSite, openShareModal, inviteModalProps };
}

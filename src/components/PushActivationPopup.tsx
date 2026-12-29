import { useEffect, useState } from 'react';
import { Bell, Loader2, Share, SquarePlus } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { useLanguage } from '@/contexts/LanguageContext';
import { useInstallPrompt } from '@/hooks/useInstallPrompt';
import { usePushNotifications } from '@/hooks/usePushNotifications';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';

const IOS_STEPS_KEY = 'mga-push-ios-steps-seen';

function iosStepsSeen(): boolean {
  try {
    return window.localStorage.getItem(IOS_STEPS_KEY) === '1';
  } catch {
    return false;
  }
}

interface PushActivationDialogProps {
  open: boolean;
  iosSteps: boolean;
  loading: boolean;
  error: string | null;
  onActivate: () => void;
  onClose: () => void;
}

/** What the student sees; also opened from the coach settings as a preview. */
export function PushActivationDialog({ open, iosSteps, loading, error, onActivate, onClose }: PushActivationDialogProps) {
  const { language } = useLanguage();
  const es = language === 'es';

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="w-[calc(100%-2rem)] max-w-sm rounded-2xl text-center">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-primary/15">
          <Bell className="h-7 w-7 text-gold-accent" aria-hidden="true" />
        </div>
        <DialogTitle className="text-center text-xl text-ivory">
          {es ? 'Activa tus notificaciones' : 'Turn on notifications'}
        </DialogTitle>
        <DialogDescription className="text-center text-sm text-ivory/75">
          {es
            ? 'Te avisamos en tu teléfono cuando tengas un video nuevo, una clase o un paquete.'
            : 'Get a phone alert when you have a new video, lesson or package.'}
        </DialogDescription>

        {iosSteps ? (
          <>
            <ol className="space-y-3 rounded-xl bg-white/5 p-4 text-left text-sm text-ivory/90">
              <li className="flex items-center gap-3">
                <Share className="h-5 w-5 flex-shrink-0 text-gold-accent" aria-hidden="true" />
                {es ? '1. Toca el botón Compartir de Safari' : '1. Tap the Share button in Safari'}
              </li>
              <li className="flex items-center gap-3">
                <SquarePlus className="h-5 w-5 flex-shrink-0 text-gold-accent" aria-hidden="true" />
                {es ? '2. Elige "Agregar a inicio"' : '2. Choose "Add to Home Screen"'}
              </li>
              <li className="flex items-center gap-3">
                <Bell className="h-5 w-5 flex-shrink-0 text-gold-accent" aria-hidden="true" />
                {es ? '3. Abre Margea desde ahí y toca Activar' : '3. Open Margea from there and tap Turn on'}
              </li>
            </ol>
            <Button className="h-12 w-full rounded-full" onClick={onClose}>
              {es ? 'Entendido' : 'Got it'}
            </Button>
          </>
        ) : (
          <>
            {error && <p className="text-sm text-destructive">{error}</p>}
            <Button className="h-12 w-full rounded-full" disabled={loading} onClick={onActivate}>
              {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {es ? 'Activar' : 'Turn on'}
            </Button>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

/**
 * One-time pop-up inviting the student to turn on phone notifications.
 * "Activar" asks the phone for permission; the X only closes it.
 * iPhone in Safari cannot receive push, so there it shows how to add the app to
 * the Home Screen, without using up the real pop-up they get in the app.
 */
export function PushActivationPopup() {
  const { user } = useAuth();
  const { platform, isStandalone } = useInstallPrompt();
  const { ready, isSupported, isSubscribed, permission, loading, error, subscribe } = usePushNotifications();
  const [eligible, setEligible] = useState(false);
  const [open, setOpen] = useState(false);

  const iosSteps = platform === 'ios' && !isStandalone;

  useEffect(() => {
    if (!user?.id) return;
    let cancelled = false;
    void supabase
      .from('profiles')
      .select('push_prompt_seen_at')
      .eq('id', user.id)
      .maybeSingle()
      .then(({ data }) => {
        if (!cancelled) setEligible(!!data && data.push_prompt_seen_at === null);
      });
    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  const shouldShow =
    eligible && (iosSteps ? !iosStepsSeen() : ready && isSupported && !isSubscribed && permission !== 'denied');

  // Wait until no other pop-up or guided tour is on screen.
  useEffect(() => {
    if (!shouldShow || open) return;
    const timer = window.setInterval(() => {
      const busy = document.querySelector('[role="dialog"], [role="alertdialog"], .driver-popover');
      if (!busy) setOpen(true);
    }, 1500);
    return () => window.clearInterval(timer);
  }, [shouldShow, open]);

  const close = () => {
    setOpen(false);
    setEligible(false);
    if (iosSteps) {
      try {
        window.localStorage.setItem(IOS_STEPS_KEY, '1');
      } catch {
        // Private mode: it may show again next time.
      }
      return;
    }
    if (user?.id) {
      void supabase
        .from('profiles')
        .update({ push_prompt_seen_at: new Date().toISOString() })
        .eq('id', user.id)
        .then(({ error: saveError }) => {
          if (saveError) console.error('[push] could not save pop-up state', saveError);
        });
    }
  };

  const activate = async () => {
    const ok = await subscribe();
    if (ok || Notification.permission === 'denied') close();
  };

  return (
    <PushActivationDialog
      open={open}
      iosSteps={iosSteps}
      loading={loading}
      error={error}
      onActivate={() => void activate()}
      onClose={close}
    />
  );
}

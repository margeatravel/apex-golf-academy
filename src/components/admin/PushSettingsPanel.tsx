import { useState } from 'react';
import { Check, ChevronDown, Loader2, X } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { PushActivationDialog } from '@/components/PushActivationPopup';
import { useInstallPrompt } from '@/hooks/useInstallPrompt';
import { usePushNotifications } from '@/hooks/usePushNotifications';

// Informational: mirrors the triggers in 20261229040000_student_push_notifications.sql.
const PUSH_EVENTS = [
  { label: 'Video nuevo', on: true },
  { label: 'Clase agendada', on: true },
  { label: 'Clase cancelada', on: true },
  { label: 'Paquete agregado', on: true },
  { label: 'Notas del coach', on: true },
  { label: 'Videos de Pro Zone', on: false },
];

export function PushSettingsPanel() {
  const { platform, isStandalone } = useInstallPrompt();
  const { isSupported, isSubscribed, permission, loading, error, subscribe, unsubscribe } = usePushNotifications();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const [sending, setSending] = useState(false);

  const iosSteps = platform === 'ios' && !isStandalone;
  const denied = isSupported && permission === 'denied';

  const { data: status, isError, refetch } = useQuery({
    queryKey: ['push-admin-status'],
    queryFn: async () => {
      const { data, error: rpcError } = await supabase.rpc('push_admin_status');
      if (rpcError) throw rpcError;
      return data as unknown as { total: number; active: string[] };
    },
  });

  const activate = async () => {
    if (isSubscribed) return setDialogOpen(false);
    if (await subscribe()) {
      setDialogOpen(false);
      toast.success('Notificaciones activadas en este teléfono');
    }
  };

  const toggle = (on: boolean) => {
    if (!on) void unsubscribe();
    else if (iosSteps) setDialogOpen(true);
    else void activate();
  };

  const sendTest = async () => {
    if (!isSubscribed) {
      toast.error('Primero actívalas en este teléfono');
      return;
    }
    setSending(true);
    const { data, error: rpcError } = await supabase.rpc('push_test_to_me');
    setSending(false);
    if (rpcError || !data) toast.error('No se pudo mandar la prueba');
    else toast.success('Prueba enviada. Te llega en unos segundos.');
  };

  return (
    <div className="space-y-3">
      <div className="space-y-3 rounded-lg bg-white/5 p-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-sm font-medium text-ivory">En mi teléfono</p>
            <p className="mt-0.5 text-xs text-ivory/55">Actívalas para ver lo mismo que tus alumnos</p>
          </div>
          <Switch
            aria-label="Notificaciones en mi teléfono"
            checked={isSubscribed}
            disabled={loading || denied || (!isSupported && !iosSteps)}
            onCheckedChange={toggle}
          />
        </div>
        {denied && (
          <p className="text-xs text-ivory/70">Están bloqueadas. Permítelas para Margea en los ajustes de tu teléfono.</p>
        )}
        {!isSupported && !iosSteps && (
          <p className="text-xs text-ivory/70">Este navegador no permite notificaciones.</p>
        )}
        {error && !denied && <p className="text-xs text-destructive">{error}</p>}
        <div className="grid grid-cols-2 gap-2">
          <Button size="sm" className="h-10" disabled={sending} onClick={() => void sendTest()}>
            {sending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Mandarme prueba
          </Button>
          <Button size="sm" variant="outline" className="h-10" onClick={() => setDialogOpen(true)}>
            Ver el pop-up
          </Button>
        </div>
      </div>

      <div className="rounded-lg bg-white/5 p-3">
        <button
          type="button"
          aria-expanded={listOpen}
          onClick={() => {
            setListOpen(!listOpen);
            if (!listOpen) void refetch();
          }}
          className="flex w-full items-center justify-between gap-3 text-left"
        >
          <span>
            <span className="block text-sm font-medium text-ivory">Alumnos que ya las activaron</span>
            <span className="mt-0.5 block text-xs text-ivory/55">Toca para ver quiénes</span>
          </span>
          <span className="flex items-center gap-2 whitespace-nowrap text-base font-medium text-ivory">
            {status ? `${status.active.length} de ${status.total}` : isError ? 'Error' : '…'}
            <ChevronDown className={`h-4 w-4 transition-transform ${listOpen ? 'rotate-180' : ''}`} />
          </span>
        </button>
        {listOpen && status && (
          <ul className="mt-3 max-h-60 space-y-1.5 overflow-y-auto border-t border-white/10 pt-3 text-sm text-ivory/80">
            {status.active.length === 0 && <li className="text-ivory/55">Todavía nadie</li>}
            {status.active.map((name, i) => (
              <li key={`${name}-${i}`}>{name}</li>
            ))}
          </ul>
        )}
      </div>

      <div className="rounded-lg bg-white/5 p-3">
        <p className="mb-1 text-sm font-medium text-ivory">Qué les llega</p>
        {PUSH_EVENTS.map((ev) => (
          <div key={ev.label} className="flex items-center justify-between py-1.5 text-sm text-ivory/80">
            {ev.label}
            {ev.on ? (
              <Check className="h-4 w-4 text-green-400" aria-label="Sí" />
            ) : (
              <X className="h-4 w-4 text-ivory/45" aria-label="No" />
            )}
          </div>
        ))}
      </div>

      <PushActivationDialog
        open={dialogOpen}
        iosSteps={iosSteps}
        loading={loading}
        error={error}
        onActivate={() => void activate()}
        onClose={() => setDialogOpen(false)}
      />
    </div>
  );
}

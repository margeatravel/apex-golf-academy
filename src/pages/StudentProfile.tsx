import { useState, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { FamilyPanel } from '@/components/family/FamilyPanel';
import { ParentAccessManager } from '@/components/ParentAccessManager';
import { useAuth } from '@/contexts/AuthContext';
import { usePlanColors } from '@/hooks/usePlanColors';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { DateField } from '@/components/ui/date-field';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { Target, Crown, Camera, Sparkles, ChevronRight, ChevronDown, UserPlus, TrendingUp, Settings, MessageCircle } from 'lucide-react';
import { InternalHeader } from '@/components/InternalHeader';
import { Link, useNavigate } from 'react-router-dom';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { ProfileTimeline } from '@/components/profile/ProfileTimeline';
import { SocialFooter } from '@/components/SocialFooter';
import { useQuery } from '@tanstack/react-query';
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts';
import { ManagePlanButton } from '@/components/ManagePlanButton';
import { LinkCoachCard } from '@/components/LinkCoachCard';
import { InviteFriendModal } from '@/components/InviteFriendModal';
import { useLanguage } from '@/contexts/LanguageContext';
import { localeFor } from '@/lib/uiLocale';


export default function StudentProfile() {
  const { user, profile, refreshProfile, effectivePlan } = useAuth();
  const planColors = usePlanColors();
  const { toast } = useToast();
  const { t, language } = useLanguage();
  const locale = localeFor(language);
  const [loading, setLoading] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [journeyOpen, setJourneyOpen] = useState(false);
  const [newEmail, setNewEmail] = useState<string | null>(null);
  const [emailSending, setEmailSending] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get('tab');
  const tab = tabParam === 'golf' || tabParam === 'family' ? tabParam : 'info';
  // A relative signed in with a family-access link must not take over the account.
  const isParentSession = sessionStorage.getItem('apex_parent_session') === '1';
  const navigate = useNavigate();
  const es = language === 'es';
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [formData, setFormData] = useState({
    full_name: profile?.full_name || '',
    phone: profile?.phone || '',
    handicap: profile?.handicap?.toString() || '',
    goals: profile?.goals || '',
    ghin_number: (profile as any)?.ghin_number || '',
    thegrint_username: (profile as any)?.thegrint_username || '',
    handicap_goal: (profile as any)?.handicap_goal?.toString() || '',
    handicap_goal_date: (profile as any)?.handicap_goal_date || '',
  });

  // Fetch handicap history
  const { data: handicapHistory = [] } = useQuery({
    queryKey: ['handicap-history', profile?.id],
    queryFn: async () => {
      const { data } = await supabase
        .from('handicap_history')
        .select('*')
        .eq('user_id', profile?.id)
        .order('recorded_at', { ascending: true });
      return data || [];
    },
    enabled: !!profile?.id,
  });

  // 'whs_calc' es solo una referencia calculada (el manual sigue valiendo):
  // no entra en la gráfica del handicap aplicado.
  const appliedHistory = handicapHistory.filter((h) => h?.source !== 'whs_calc');
  const chartData = appliedHistory.map((h: any) => ({
    date: new Intl.DateTimeFormat(locale, { month: 'short', year: '2-digit' }).format(new Date(h.recorded_at)),
    handicap: Number(h.handicap),
  }));

  // El índice WHS lo escribe el trigger (source 'whs_auto'); cualquier otro
  // valor es manual/registrado y no se presenta como WHS.
  const lastHandicapEntry = appliedHistory[appliedHistory.length - 1];
  const isWhs = lastHandicapEntry?.source === 'whs_auto';
  // Último índice WHS calculado pero no aplicado (hay handicap manual).
  const whsCalcEntry = [...handicapHistory].reverse().find((h) => h?.source === 'whs_calc');
  const whsCalc = whsCalcEntry != null ? Number(whsCalcEntry.handicap) : null;
  const showBoth = profile?.handicap != null && !isWhs && whsCalc != null && whsCalc !== Number(profile.handicap);

  // Each tab saves only its own fields.
  const save = async (values: Record<string, unknown>) => {
    setLoading(true);
    try {
      const { error } = await supabase.from('profiles').update(values).eq('id', profile?.id);
      if (error) throw error;
      await refreshProfile();
      toast({ title: t('profile.profileUpdatedTitle'), description: t('profile.profileUpdatedDesc') });
    } catch (error: any) {
      toast({ title: 'Error', description: error.message, variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  };

  const saveInfo = (e: React.FormEvent) => {
    e.preventDefault();
    save({ full_name: formData.full_name.trim(), phone: formData.phone.trim() });
  };

  const saveGolf = (e: React.FormEvent) => {
    e.preventDefault();
    const handicapChanged = formData.handicap !== (profile?.handicap?.toString() || '');
    save({
      // Untouched handicap is left alone so a newer WHS value is never overwritten.
      ...(handicapChanged ? { handicap: formData.handicap ? parseFloat(formData.handicap) : null } : {}),
      ghin_number: formData.ghin_number.trim() || null,
      thegrint_username: formData.thegrint_username.trim() || null,
      handicap_goal: formData.handicap_goal ? parseFloat(formData.handicap_goal) : null,
      handicap_goal_date: formData.handicap_goal_date || null,
      goals: formData.goals,
    });
  };

  const changeEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    const email = (newEmail || '').trim().toLowerCase();
    if (!email || email === profile?.email?.toLowerCase()) return setNewEmail(null);
    setEmailSending(true);
    try {
      const { error } = await supabase.auth.updateUser(
        { email },
        { emailRedirectTo: `${window.location.origin}/profile` },
      );
      if (error) throw error;
      setNewEmail(null);
      toast({
        title: es ? 'Confirma tu nuevo correo' : 'Confirm your new email',
        description: es ? `Te mandamos un link a ${email}. Revisa también tu correo actual.` : `We sent a link to ${email}. Check your current inbox too.`,
      });
    } catch (error: any) {
      toast({ title: 'Error', description: error.message, variant: 'destructive' });
    } finally {
      setEmailSending(false);
    }
  };

  const field = (id: keyof typeof formData, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-sm font-medium text-ivory/80">{label}</Label>
      <Input id={id} value={formData[id]} onChange={(e) => setFormData({ ...formData, [id]: e.target.value })} className="glass-input" {...props} />
    </div>
  );

  const saveButton = (
    <Button type="submit" className="w-full btn-green h-12 text-base" disabled={loading}>
      {loading ? t('profile.saving') : t('profile.saveChanges')}
    </Button>
  );

  const row = (label: string, Icon: typeof Crown, onClick: () => void) => (
    <button type="button" onClick={onClick} className="w-full px-4 py-3 flex items-center gap-3 text-left active:bg-white/5">
      <Icon className="h-4 w-4 text-gold-accent" />
      <span className="flex-1 text-sm font-semibold text-ivory">{label}</span>
      <ChevronRight className="h-4 w-4 text-ivory/40" />
    </button>
  );

  const getInitials = (name: string | null | undefined) => {
    if (!name) return '?';
    return name.split(' ').map(w => w[0]).join('').toUpperCase().slice(0, 2);
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !profile?.id) return;
    const validTypes = ['image/jpeg', 'image/png', 'image/webp'];
    if (!validTypes.includes(file.type)) {
      toast({ title: t('profile.invalidFormatTitle'), description: t('profile.invalidFormatDesc'), variant: 'destructive' });
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast({ title: t('profile.fileTooLargeTitle'), description: t('profile.fileTooLargeDesc'), variant: 'destructive' });
      return;
    }
    setUploadingPhoto(true);
    try {
      const ext = file.name.split('.').pop();
      const filePath = `${profile.id}/avatar.${ext}`;
      const { error: uploadError } = await supabase.storage.from('avatars').upload(filePath, file, { upsert: true });
      if (uploadError) throw uploadError;
      const { data: urlData } = supabase.storage.from('avatars').getPublicUrl(filePath);
      const photoUrl = `${urlData.publicUrl}?t=${Date.now()}`;
      const { error: updateError } = await supabase.from('profiles').update({ photo_url: photoUrl }).eq('id', profile.id);
      if (updateError) throw updateError;
      await refreshProfile();
      toast({ title: t('profile.photoUpdatedTitle'), description: t('profile.photoUpdatedDesc') });
    } catch (err: any) {
      toast({ title: t('profile.uploadFailedTitle'), description: err.message, variant: 'destructive' });
    } finally {
      setUploadingPhoto(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const CustomTooltip = ({ active, payload }: any) => {
    if (active && payload && payload.length) {
      return (
        <div className="glass-card-sm px-3 py-2 text-sm">
          <p className="text-ivory font-medium">{payload[0].value}</p>
          <p className="text-ivory/50 text-xs">{payload[0].payload.date}</p>
        </div>
      );
    }
    return null;
  };

  return (
    <div className="app-bg min-h-screen">
      <InternalHeader title={es ? 'Mi perfil' : 'My profile'} subtitle={es ? 'Tus datos, tu golf y tu familia' : 'Your info, your golf and your family'} backTo="/dashboard" />

      <main className="container mx-auto px-4 py-6 pb-32 max-w-2xl space-y-6">
        {/* Header */}
        <div className="glass-card p-5 flex items-center gap-4">
          <button type="button" onClick={() => fileInputRef.current?.click()} disabled={uploadingPhoto}
            className="relative rounded-full overflow-hidden flex items-center justify-center shrink-0 bg-green-accent h-20 w-20 group" aria-label={t('profile.changePhoto')}>
            {profile?.photo_url ? (
              <img src={profile.photo_url} alt="Profile" className="w-full h-full object-cover" />
            ) : (
              <span className="text-ivory text-2xl font-semibold">{getInitials(profile?.full_name)}</span>
            )}
            <span className="absolute bottom-0 right-0 h-7 w-7 rounded-full bg-gold-accent text-primary-foreground flex items-center justify-center border-2 border-background">
              <Camera className="h-3.5 w-3.5" />
            </span>
          </button>
          <input ref={fileInputRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={handlePhotoUpload} />
          <div className="min-w-0 flex-1">
            <h2 className="font-heading text-2xl font-bold text-ivory truncate">{profile?.full_name || '—'}</h2>
            {(() => {
              const tier = effectivePlan;
              const isPaid = ['family', 'scratch', 'pro', 'apex'].includes(tier);
              const labels: Record<string, string> = { free: t('profile.tierFree'), member: t('profile.tierFree'), family: t('profile.tierFamily'), scratch: t('profile.tierScratch'), pro: t('profile.tierPro'), apex: t('profile.tierApex') };
              const color = (planColors as any)[tier] || planColors.free;
              return (
                <Link to="/plans" className="inline-flex items-center gap-1.5 mt-1.5 rounded-full px-3 py-1 text-xs font-semibold border" style={{ color, borderColor: `${color}66`, backgroundColor: `${color}1a` }}>
                  {isPaid ? <Crown className="h-3.5 w-3.5" /> : <Sparkles className="h-3.5 w-3.5" />}
                  {labels[tier] || labels.free}
                  <span className="opacity-70">· {isPaid ? (es ? 'Administrar' : 'Manage') : (es ? 'Mejorar' : 'Upgrade')}</span>
                </Link>
              );
            })()}
            <p className="text-sm text-ivory/60 mt-2 flex items-center gap-1.5">
              <Target className="h-4 w-4 text-gold-accent" />
              HCP {profile?.handicap ?? '—'}
              {(profile as any)?.handicap_goal != null && <> → <span className="text-gold-accent font-semibold">{(profile as any).handicap_goal}</span></>}
            </p>
          </div>
        </div>

        {!(profile as any)?.assigned_coach_id && <LinkCoachCard />}

        <Tabs value={tab} onValueChange={(v) => setSearchParams({ tab: v }, { replace: true })}>
          <TabsList className="grid w-full grid-cols-3 h-12 rounded-2xl bg-white/5 border border-white/10 p-1">
            {[['info', es ? 'Mis datos' : 'My info'], ['golf', 'Golf'], ['family', es ? 'Familia' : 'Family']].map(([value, label]) => (
              <TabsTrigger key={value} value={value} className="h-full rounded-xl text-sm text-ivory/60 data-[state=active]:bg-green-accent data-[state=active]:text-ivory">{label}</TabsTrigger>
            ))}
          </TabsList>

          <TabsContent value="info" className="space-y-4 mt-4">
            <form onSubmit={saveInfo} className="glass-card p-5 space-y-4">
              {field('full_name', t('profile.fullName'), { autoComplete: 'name' })}
              {field('phone', t('profile.phoneNumber'), { type: 'tel', autoComplete: 'tel' })}
              {saveButton}
            </form>

            <div className="glass-card p-5 space-y-3">
              <p className="text-sm font-medium text-ivory/80">{t('profile.email')}</p>
              <div className="flex items-center justify-between gap-3">
                <p className="text-ivory truncate">{profile?.email}</p>
                {!isParentSession && newEmail === null && (
                  <button type="button" onClick={() => setNewEmail('')} className="text-sm font-semibold text-gold-accent shrink-0">{es ? 'Cambiar' : 'Change'}</button>
                )}
              </div>
              {(user as any)?.new_email && user?.id === profile?.id && (
                <p className="text-xs text-gold-accent">{es ? 'Pendiente de confirmar' : 'Waiting for confirmation'}: {(user as any).new_email}</p>
              )}
              {newEmail !== null && (
                <form onSubmit={changeEmail} className="space-y-2">
                  <Input type="email" required autoFocus aria-label={es ? 'Nuevo correo' : 'New email'} placeholder={es ? 'Nuevo correo' : 'New email'} value={newEmail} onChange={(e) => setNewEmail(e.target.value)} className="glass-input" />
                  <div className="flex gap-2">
                    <Button type="button" variant="ghost" className="flex-1 text-ivory/70" onClick={() => setNewEmail(null)}>{es ? 'Cancelar' : 'Cancel'}</Button>
                    <Button type="submit" className="flex-1 btn-green" disabled={emailSending}>{es ? 'Enviar confirmación' : 'Send confirmation'}</Button>
                  </div>
                </form>
              )}
            </div>

            <div className="glass-card overflow-hidden divide-y divide-white/[0.06]">
              {row(es ? 'Mi plan' : 'My plan', Crown, () => navigate('/plans'))}
              {row(es ? 'Ajustes y contraseña' : 'Settings & password', Settings, () => navigate('/settings'))}
              {row(es ? 'Invitar a un amigo' : 'Invite a friend', UserPlus, () => setInviteOpen(true))}
              {row(es ? 'Contactar Coach' : 'Contact Coach', MessageCircle, () => window.open('https://wa.me/19153143415?text=Hola%20coach!%20Tengo%20una%20duda%20sobre%20las%20clases', '_blank', 'noopener,noreferrer'))}
            </div>
          </TabsContent>

          <TabsContent value="golf" className="space-y-4 mt-4">
        {/* Handicap WHS */}
        <div className="glass-card p-5">
          <h3 className="section-header-gold flex items-center gap-2 mb-2"><Target className="h-4 w-4" /> {es ? 'Handicap WHS' : 'WHS Handicap'}</h3>
          {profile?.handicap != null ? (
            showBoth ? (
              <>
                <div className="flex items-end gap-6">
                  <div>
                    <p className="text-xs text-ivory/50">{es ? 'Registrado' : 'Entered'}</p>
                    <p className="text-4xl font-heading font-bold text-ivory tabular-nums">{profile.handicap}</p>
                  </div>
                  <div>
                    <p className="text-xs text-ivory/50">{es ? 'WHS calculado' : 'WHS calculated'}</p>
                    <p className="text-4xl font-heading font-bold text-gold-accent tabular-nums">{whsCalc}</p>
                  </div>
                </div>
                <p className="text-xs text-ivory/50 mt-1">{es ? 'El calculado es solo referencia: el registrado es el que vale.' : 'The calculated value is for reference only; the entered one applies.'}</p>
              </>
            ) : (
              <>
                <p className="text-4xl font-heading font-bold text-ivory tabular-nums">{profile.handicap}</p>
                <p className="text-xs text-ivory/50 mt-1">{isWhs ? (es ? 'Calculado automáticamente con tus rondas (WHS).' : 'Calculated automatically from your rounds (WHS).') : (es ? 'Registrado manualmente — el cálculo automático está en pausa.' : 'Entered manually — automatic calculation is paused.')}</p>
              </>
            )
          ) : (
            <p className="text-sm text-ivory/70">{es ? 'Sin índice aún — sube al menos 3 rondas con tee.' : 'No index yet — log at least 3 rounds with a tee.'}</p>
          )}
        </div>

            <form onSubmit={saveGolf} className="glass-card p-5 space-y-4">
              {field('ghin_number', t('profile.ghinNumber'), { inputMode: 'numeric', placeholder: '1234567' })}
              {field('thegrint_username', t('profile.theGrintUsername'))}
              {field('handicap', t('profile.currentHandicap'), { type: 'number', step: '0.1' })}
              <div className="grid grid-cols-2 gap-3">
                {field('handicap_goal', t('profile.handicapGoal'), { type: 'number', step: '0.1' })}
                <div className="space-y-1.5">
                  <Label htmlFor="handicap_goal_date" className="text-sm font-medium text-ivory/80">{t('profile.targetDate')}</Label>
                  <DateField id="handicap_goal_date" value={formData.handicap_goal_date}
                    onChange={(e) => setFormData({ ...formData, handicap_goal_date: e.target.value })} className="glass-input" />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="goals" className="text-sm font-medium text-ivory/80">{t('profile.goalsAndAreasToImprove')}</Label>
                <Textarea id="goals" value={formData.goals} onChange={(e) => setFormData({ ...formData, goals: e.target.value })}
                  placeholder={t('profile.goalsPlaceholder')} className="glass-input min-h-[90px] resize-none" />
              </div>
              {saveButton}
            </form>

        {/* Goal progress */}
        {((profile as any)?.handicap_goal != null || chartData.length > 1) && (
          <div className="glass-card p-5">
            <h3 className="section-header-gold flex items-center gap-2 mb-3"><Target className="h-4 w-4" /> {es ? 'Mi meta' : 'My goal'}</h3>
            {(profile as any)?.handicap_goal != null && profile?.handicap != null && (() => {
              const start = chartData.length ? chartData[0].handicap : Number(profile.handicap);
              const goal = Number((profile as any).handicap_goal);
              const cur = Number(profile.handicap);
              const pct = start === goal ? 100 : Math.max(0, Math.min(100, ((start - cur) / (start - goal)) * 100));
              return (
                <div className="mb-3">
                  <div className="flex justify-between text-xs text-ivory/60 mb-1.5">
                    <span>{es ? 'Inicio' : 'Start'} {start}</span>
                    <span className="text-ivory font-semibold">{es ? 'Hoy' : 'Now'} {cur}</span>
                    <span className="text-gold-accent">{es ? 'Meta' : 'Goal'} {goal}</span>
                  </div>
                  <div className="h-2.5 rounded-full bg-white/10 overflow-hidden">
                    <div className="h-full rounded-full bg-gradient-to-r from-green-accent to-gold-accent" style={{ width: `${pct}%` }} />
                  </div>
                  {(profile as any)?.handicap_goal_date && (
                    <p className="text-[11px] text-ivory/45 mt-1.5">{es ? 'Fecha objetivo' : 'Target date'}: {new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${(profile as any).handicap_goal_date}T12:00:00`))}</p>
                  )}
                </div>
              );
            })()}
            {chartData.length > 1 && (
              <div className="h-[110px]">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={chartData}>
                    <XAxis dataKey="date" tick={{ fill: 'rgba(245,240,232,0.4)', fontSize: 10 }} axisLine={false} tickLine={false} />
                    <YAxis hide domain={['auto', 'auto']} />
                    <Tooltip content={<CustomTooltip />} />
                    <Line type="monotone" dataKey="handicap" stroke="#4a7c59" strokeWidth={2} dot={{ fill: '#F0C040', r: 3, strokeWidth: 0 }} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        )}

            {row(es ? 'Mis avances' : 'My progress', TrendingUp, () => navigate('/pro-zone/stats?view=reports'))}

            <Collapsible open={journeyOpen} onOpenChange={setJourneyOpen}>
              <CollapsibleTrigger asChild>
                <button type="button" className="glass-card w-full px-4 py-3 flex items-center gap-3 text-left">
                  <Sparkles className="h-4 w-4 text-gold-accent" />
                  <span className="flex-1 text-sm font-semibold text-ivory">{es ? 'Mi recorrido' : 'My journey'}</span>
                  <ChevronDown className={`h-4 w-4 text-ivory/50 transition-transform ${journeyOpen ? 'rotate-180' : ''}`} />
                </button>
              </CollapsibleTrigger>
              <CollapsibleContent className="pt-4">
                {profile?.id && <ProfileTimeline studentId={profile.id} language={language} locale={locale} />}
              </CollapsibleContent>
            </Collapsible>
          </TabsContent>

          <TabsContent value="family" className="space-y-6 mt-4">
            <FamilyPanel />
            {profile?.id && <ParentAccessManager studentId={profile.id} />}
          </TabsContent>
        </Tabs>
        <InviteFriendModal open={inviteOpen} onOpenChange={setInviteOpen} inviterName={profile?.full_name} />

      </main>

      <SocialFooter />

    </div>
  );
}

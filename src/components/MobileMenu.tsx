import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Menu, X, Users, Calendar, BarChart3, User, LogOut, UserCog, GraduationCap, BookOpen, CircleDot, CreditCard, DollarSign, Upload, LinkIcon, Settings, Sparkles, Star, ShieldCheck, Trophy, Medal, Hash, Share2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { Separator } from '@/components/ui/separator';
import { toast } from 'sonner';
import { useAuth } from '@/contexts/AuthContext';
import { useLanguage } from '@/contexts/LanguageContext';
import { LanguageToggle } from '@/components/LanguageToggle';
import { replayTour } from '@/components/GuidedTour';
import { InviteFriendModal } from '@/components/InviteFriendModal';
import { useCoachShare } from '@/hooks/useCoachShare';
import { useStudentNavEntries } from '@/hooks/useStudentNavEntries';
import { getTierTheme } from '@/lib/tierTheme';
import { supabase } from '@/integrations/supabase/client';
import { useDemoMode } from '@/contexts/DemoModeContext';
import { demoCoachProfile } from '@/data/demoData';
import ApexBrand from '@/components/ApexBrand';
import { Inbox } from 'lucide-react';

interface MobileMenuProps {
  isCoach: boolean;
  onSignOut: () => void;
  currentView: 'coach' | 'student';
}

export function MobileMenu({ isCoach, onSignOut, currentView }: MobileMenuProps) {
  const [isOpen, setIsOpen] = useState(false);
  const navigate = useNavigate();
  const { user, profile: realProfile, effectivePlan, role, hasPermission, setPreviewTier, clearPreview, effectiveIsAdmin, refreshProfile } = useAuth();
  const { isDemoMode } = useDemoMode();
  const profile = isDemoMode
    ? { ...(realProfile || {}), full_name: demoCoachProfile.full_name, email: demoCoachProfile.email, photo_url: demoCoachProfile.photo_url }
    : realProfile;
  const { t, language } = useLanguage();
  const isAdmin = effectiveIsAdmin;
  const isCoachRole = role === 'coach' || (role === 'admin' && !effectiveIsAdmin);
  // Non-owner coach view gets extra vertical breathing room on the top-nav
  // rows now that the Share section has been consolidated into one button.
  // Owner view keeps its existing density unchanged.
  const coachNavRowH = !isAdmin && isCoachRole ? 'h-14' : 'h-12';
  const can = (scope: string) => isAdmin || isCoachRole || hasPermission(scope);
  // Pro Zone media management is admin-only (owner), not partner coaches.
  const canProZone = isAdmin || hasPermission('pro_zone');
  const canStudents = can('students');
  const canLessons = can('lessons');
  const canRevenue = can('revenue');
  const canAnalysis = can('analysis_requests');
  const canSettings = can('settings');
  const canStudentFacingProZone = hasPermission('pro_zone');
  const [previewExpanded, setPreviewExpanded] = useState(false);
  const { handleCopyStudentSite, openShareModal, inviteModalProps } = useCoachShare(
    isOpen && currentView === 'coach',
    () => setIsOpen(false),
  );
  // Whether the consolidated "Share" row is expanded to show its 3 targets.
  const [shareExpanded, setShareExpanded] = useState(false);

  // Single canonical student nav list — identical to the desktop sidebar.
  const { entries: studentNavEntries } = useStudentNavEntries();

  // Tier theme: the student drawer matches the desktop sidebar exactly
  // (plan-based background + border). Coach view keeps its solid fallback.
  const { navBg: tierNavBg, border: tierBorder } = getTierTheme(effectivePlan);

  const handleReplayTour = async () => {
    if (!user) return;
    setIsOpen(false);
    toast.success(t('dashboard.restartingTour'));
    // Wait for the Sheet close animation to finish so the driver.js overlay
    // isn't blocked by the closing backdrop / pointer-events lock on mobile.
    await new Promise((resolve) => setTimeout(resolve, 350));
    await replayTour(user.id, currentView);
  };

  // Testing helper (coach view): reopen the one-time student onboarding quiz
  // for the current account. Clears the seen/completed stamps but keeps the
  // previous answers until the quiz is answered again.
  const handleReplayOnboarding = async () => {
    if (!user) return;
    if (!window.confirm(t('nav.replayOnboardingConfirm'))) return;
    setIsOpen(false);
    const { error } = await supabase
      .from('profiles')
      .update({ onboarding_seen_at: null, onboarding_completed_at: null, onboarding_completed: false } as any)
      .eq('id', user.id);
    if (error) {
      toast.error(error.message);
      return;
    }
    // Refresh the cached profile before navigating: StudentOnboarding bounces
    // back to '/' while the cache still says onboarding_completed=true.
    await refreshProfile();
    navigate('/onboarding');
  };

  const handleNavigation = (path: string) => {
    navigate(path);
    setIsOpen(false);
  };

  const handleSignOut = () => {
    setIsOpen(false);
    onSignOut();
  };

  const previewAs = (
    tier: 'free' | 'member' | 'scratch' | 'pro' | 'apex',
  ) => {
    setPreviewTier(tier);
    setPreviewExpanded(false);
    navigate('/dashboard');
    setIsOpen(false);
  };

  return (
    <Sheet open={isOpen} onOpenChange={setIsOpen}>
      <SheetTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          /* In coach view we keep the side menu visible on desktop too, so the
             header stays compact and never overflows. */
          className={`relative p-2 text-ivory/80 hover:text-ivory hover:bg-white/10 ${
            currentView === 'coach' ? '' : 'lg:hidden'
          }`}
        >
          <Menu className="h-6 w-6" />
          <span className="sr-only">{t('nav.openMenu')}</span>
        </Button>
      </SheetTrigger>
      <SheetContent
        side={currentView === 'student' ? 'left' : 'right'}
        className={`w-[270px] p-0 backdrop-blur-xl flex flex-col overflow-hidden ${
          currentView === 'student' ? 'border-r border-white/10' : 'border-l border-white/10'
        }`}
        style={{
          // Student view uses the same plan-based theme as the desktop
          // sidebar; coach view keeps the solid dark-green fallback so the
          // menu feels instant — no white flash on slower devices.
          background: currentView === 'student' ? tierNavBg : '#0d1f18',
          ...(currentView === 'student' ? { borderRight: `1px solid ${tierBorder}` } : {}),
        }}
      >
        <SheetHeader
          className="px-5 pb-4 border-b border-white/10"
          style={{
            // Clear the device status bar / notch on mobile so the logo and
            // title are never cut off. Falls back to 24px on devices without
            // safe-area support.
            paddingTop: 'calc(env(safe-area-inset-top, 0px) + 1rem)',
          }}
        >
          <SheetTitle className="flex items-center gap-2.5">
            <ApexBrand size="sm" />
          </SheetTitle>
        </SheetHeader>

        <nav className="flex flex-col py-2 overflow-y-auto flex-1 min-h-0">
          {currentView === 'coach' ? (
            <>
              {(isAdmin || isCoachRole) && <Button variant="ghost" onClick={() => handleNavigation('/admin/inbox')} className={`coach-menu-dup flex items-center justify-start gap-3 ${coachNavRowH} px-5 rounded-none text-foreground`}><Inbox className="h-5 w-5 text-accent" /><span>{language === 'es' ? 'Bandeja de entrada' : 'Inbox'}</span></Button>}
              {/* Desktop only: phones have Subscribers in CoachBottomNav. */}
              {(isAdmin || isCoachRole) && (
                <button onClick={() => handleNavigation('/admin/subscribers')} className={`hidden lg:flex items-center gap-3 ${coachNavRowH} px-5 text-left text-ivory/80 hover:text-ivory hover:bg-white/10 transition-colors`}>
                  <UserCog className="h-5 w-5 text-ivory/50" />
                  <span className="font-medium">{t('admin.navSubscribers')}</span>
                </button>
              )}
              {canLessons && (
                <button onClick={() => handleNavigation('/admin/fixed-schedule')} className={`flex items-center gap-3 ${coachNavRowH} px-5 text-left text-ivory/80 hover:text-ivory hover:bg-white/10 transition-colors`}>
                  <Calendar className="h-5 w-5 text-ivory/50" />
                  <span className="font-medium">{t('nav.prioritySpot')}</span>
                </button>
              )}
              {!isAdmin && canStudentFacingProZone && (
                <button onClick={() => handleNavigation('/pro-zone')} className={`flex items-center gap-3 ${coachNavRowH} px-5 text-left text-ivory/80 hover:text-ivory hover:bg-white/10 transition-colors`}>
                  <Star className="h-5 w-5 text-gold-accent" />
                  <span className="font-medium">{t('nav.proZoneStar')}</span>
                </button>
              )}
              {isAdmin && (
                <button
                  onClick={() => handleNavigation('/admin/coaches')}
                  className="coach-menu-dup flex items-center gap-3 h-12 px-5 text-left text-ivory/80 hover:text-ivory hover:bg-white/10 transition-colors"
                >
                  <ShieldCheck className="h-5 w-5 text-gold-accent" />
                  <span className="font-medium">{t('nav.coachAccess')}</span>
                </button>
              )}
              {isAdmin && (
                <button
                  onClick={() => handleNavigation('/admin/staff')}
                  className="coach-menu-dup flex items-center gap-3 h-12 px-5 text-left text-ivory/80 hover:text-ivory hover:bg-white/10 transition-colors"
                >
                  <ShieldCheck className="h-5 w-5 text-ivory/50" />
                  <span className="font-medium">{t('nav.staffAccess')}</span>
                </button>
              )}
              {canSettings && (
                <>
                  <button onClick={() => handleNavigation('/admin/settings')} className={`coach-menu-dup flex items-center gap-3 ${coachNavRowH} px-5 text-left text-ivory/80 hover:text-ivory hover:bg-white/10 transition-colors`}>
                    <Settings className="h-5 w-5 text-ivory/50" />
                    <span className="font-medium">{t('nav.settings')}</span>
                  </button>
                  {isCoachRole && !isAdmin && (
                    <button onClick={() => handleNavigation('/admin/integrations/google-calendar')} className={`coach-menu-dup flex items-center gap-3 ${coachNavRowH} px-5 text-left text-ivory/80 hover:text-ivory hover:bg-white/10 transition-colors`}>
                      <LinkIcon className="h-5 w-5 text-ivory/50" />
                      <span className="font-medium">Google Calendar &amp; Stripe</span>
                    </button>
                  )}
                  {isAdmin && (
                    <button onClick={() => handleNavigation('/admin/integrations')} className="coach-menu-dup flex items-center gap-3 h-12 px-5 text-left text-ivory/80 hover:text-ivory hover:bg-white/10 transition-colors">
                      <LinkIcon className="h-5 w-5 text-ivory/50" />
                      <span className="font-medium">Google Calendar &amp; Stripe</span>
                    </button>
                  )}
                  <button onClick={() => handleNavigation('/admin/plans-billing')} className={`coach-menu-dup flex items-center gap-3 ${coachNavRowH} px-5 text-left text-ivory/80 hover:text-ivory hover:bg-white/10 transition-colors`}>
                    <CreditCard className="h-5 w-5 text-ivory/50" />
                    <span className="font-medium">{t('nav.plansAndBilling')}</span>
                  </button>
                  <button onClick={() => handleNavigation('/admin/pricing')} className={`coach-menu-dup flex items-center gap-3 ${coachNavRowH} px-5 text-left text-ivory/80 hover:text-ivory hover:bg-white/10 transition-colors`}>
                    <BookOpen className="h-5 w-5 text-ivory/50" />
                    <span className="font-medium">{t('nav.lessonPackagePricing')}</span>
                  </button>
                  <button onClick={() => handleNavigation('/admin/gamification')} className={`flex items-center gap-3 ${coachNavRowH} px-5 text-left text-ivory/80 hover:text-ivory hover:bg-white/10 transition-colors`}>
                    <Trophy className="h-5 w-5 text-gold-accent" />
                    <span className="font-medium">{t('nav.gamificationScPoints')}</span>
                  </button>
                  {/* Ranking · Junior Golf Series (5 dic 2026) — solo el admin. */}
                  {isAdmin && (
                    <button onClick={() => handleNavigation('/admin/ranking')} className={`coach-menu-dup flex items-center gap-3 ${coachNavRowH} px-5 text-left text-ivory/80 hover:text-ivory hover:bg-white/10 transition-colors`}>
                      <Medal className="h-5 w-5 text-gold-accent" />
                      <span className="font-medium">Ranking</span>
                    </button>
                  )}
                  {isCoachRole && !isAdmin && (
                    <button onClick={() => handleNavigation('/admin/profile')} className={`flex items-center gap-3 ${coachNavRowH} px-5 text-left text-ivory/80 hover:text-ivory hover:bg-white/10 transition-colors`}>
                      <User className="h-5 w-5 text-ivory/50" />
                      <span className="font-medium">{t('nav.profile')}</span>
                    </button>
                  )}
                </>
              )}
              {(isAdmin || isCoachRole) && (
                <>
                  <Separator className="my-2 bg-white/10 coach-menu-dup" />
                  {/* Consolidated Share entry — opens a target picker; each target
                      still supports WhatsApp (Web Share API for site link,
                      InviteFriendModal for coach code / access code). */}
                  <div className="coach-menu-dup">
                    <button
                      onClick={() => setShareExpanded((v) => !v)}
                      className="flex items-center gap-3 h-12 px-5 text-left text-ivory/85 hover:text-ivory hover:bg-white/10 transition-colors w-full"
                    >
                      <Share2 className="h-5 w-5 text-ivory/60" />
                      <span className="font-medium flex-1">{t('nav.share')}</span>
                      <span className="text-ivory/40 text-sm">{shareExpanded ? '▾' : '▸'}</span>
                    </button>
                    {shareExpanded && (
                      <div className="pl-12 pr-5 pb-2 space-y-1">
                        <button
                          onClick={handleCopyStudentSite}
                          className="flex items-center gap-2 w-full text-left px-3 py-2 rounded-md text-sm text-ivory/80 hover:text-ivory hover:bg-white/10"
                        >
                          <LinkIcon className="h-4 w-4 text-ivory/50" />
                          <span>{t('nav.shareStudentSiteLink')}</span>
                        </button>
                        <button
                          onClick={() => { setShareExpanded(false); openShareModal('coach_code'); }}
                          className="flex items-center gap-2 w-full text-left px-3 py-2 rounded-md text-sm text-ivory/80 hover:text-ivory hover:bg-white/10"
                        >
                          <Hash className="h-4 w-4 text-green-accent" />
                          <span>{t('nav.shareCoachCode')}</span>
                        </button>
                        {isAdmin && (
                          <button
                            onClick={() => { setShareExpanded(false); openShareModal('access_link'); }}
                            className="flex items-center gap-2 w-full text-left px-3 py-2 rounded-md text-sm text-ivory/80 hover:text-ivory hover:bg-white/10 disabled:opacity-60"
                          >
                            <Hash className="h-4 w-4 text-gold-accent" />
                            <span>{t('nav.shareAccessCode')}</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </>
              )}
            </>
          ) : (
            <>
              {/* Student drawer renders the SAME canonical flat list as the
                  desktop sidebar (useStudentNavEntries): Inicio, Mis clases,
                  Videos, Pro Zone, Reporte de avances, Margea AI, Mi perfil. */}
              {studentNavEntries.map((item) => (
                <button
                  key={item.label}
                  onClick={() => { item.onClick(); setIsOpen(false); }}
                  aria-current={item.active ? 'page' : undefined}
                  className="flex items-center gap-3 h-10 px-5 text-left hover:bg-white/10 transition-colors w-full"
                  style={{ color: item.active ? '#FFFFFF' : 'rgba(245,240,232,0.8)' }}
                >
                  <item.Icon className="h-5 w-5" style={{ color: item.color ?? 'rgba(245,240,232,0.5)' }} />
                  <span className="font-medium">{item.label}</span>
                </button>
              ))}
            </>
          )}

          <Separator className="my-2 bg-white/10" />

          {isCoach && currentView === 'student' && (
            <button
              onClick={() => {
                clearPreview();
                handleNavigation('/admin');
              }}
              className="flex items-center gap-3 h-10 px-5 text-left text-ivory/80 hover:text-ivory hover:bg-white/10 transition-colors"
            >
              <UserCog className="h-5 w-5 text-ivory/50" />
              <span className="font-medium">{t('nav.backToCoachView')}</span>
            </button>
          )}

          {/* "Student Preview" entry removed from side menu — the same
              function is available in the app dropdown; it was duplicated here. */}

          {currentView === 'coach' && <Separator className="my-2 bg-white/10" />}

          {currentView === 'coach' && (
            <button
              onClick={handleReplayTour}
              className="flex items-center gap-3 h-10 px-5 text-left text-ivory/80 hover:text-ivory hover:bg-white/10 transition-colors"
            >
              <Sparkles className="h-5 w-5 text-gold-accent" />
              <span className="font-medium">{t('nav.replayTour')}</span>
            </button>
          )}

          {currentView === 'coach' && (
            <button
              onClick={handleReplayOnboarding}
              className="flex items-center gap-3 h-10 px-5 text-left text-ivory/80 hover:text-ivory hover:bg-white/10 transition-colors"
            >
              <GraduationCap className="h-5 w-5 text-gold-accent" />
              <span className="font-medium">{t('nav.replayOnboarding')}</span>
            </button>
          )}



          {/* Language toggle — coach view only; students manage language in Settings */}
          {currentView === 'coach' && (
            <div className="flex items-center justify-between h-10 px-5">
              <span className="text-sm font-medium text-ivory/70">{t('language.label')}</span>
              <LanguageToggle variant="inline" />
            </div>
          )}

          <button
            onClick={handleSignOut}
            className="flex items-center gap-3 h-10 px-5 text-left text-red-400 hover:bg-red-400/10 transition-colors"
          >
            <LogOut className="h-5 w-5" />
            <span className="font-medium">{t('nav.signOut')}</span>
          </button>
        </nav>
      </SheetContent>
      {currentView === 'coach' && isAdmin && (
        <InviteFriendModal {...inviteModalProps} />
      )}
    </Sheet>
  );
}

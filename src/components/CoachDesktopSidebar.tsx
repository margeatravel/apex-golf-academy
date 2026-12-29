import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Home, CalendarDays, Repeat, DollarSign, Users, Inbox, Settings, LinkIcon, CreditCard, BookOpen, Share2, Hash, Medal, ShieldCheck, ChevronDown } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useLanguage } from '@/contexts/LanguageContext';
import { InviteFriendModal } from '@/components/InviteFriendModal';
import { useCoachShare } from '@/hooks/useCoachShare';
import { ApexMark } from '@/components/ApexBrand';

const GOLD = '#F2C040';

// Preview routes render the student portal, so the coach menu stays out of them.
const EXCLUDED_PREFIXES = ['/admin/student-preview', '/admin/coach-preview', '/admin/family/preview'];

type Entry = { label: string; Icon: typeof Home; path: string; also?: string[]; color?: string };

/**
 * Coach side menu — desktop (lg+) only, same look as the student sidebar in
 * StudentBottomNav. Phones and tablets keep CoachBottomNav. The header menu
 * (MobileMenu) hides on desktop what is listed here and keeps the rest.
 */
export function CoachDesktopSidebar() {
  const { user, role, effectiveIsAdmin } = useAuth();
  const { t, language } = useLanguage();
  const { pathname, search } = useLocation();
  const navigate = useNavigate();

  const visible =
    !!user &&
    (role === 'admin' || role === 'coach') &&
    (pathname === '/admin' || pathname.startsWith('/admin/')) &&
    !EXCLUDED_PREFIXES.some((p) => pathname.startsWith(p));

  const [shareOpen, setShareOpen] = useState(false);
  const { handleCopyStudentSite, openShareModal, inviteModalProps } = useCoachShare(visible && shareOpen);

  // Reserves the 240px for the fixed menu (see index.css).
  useEffect(() => {
    if (!visible) return;
    document.body.classList.add('coach-desktop-nav');
    return () => document.body.classList.remove('coach-desktop-nav');
  }, [visible]);

  if (!visible) return null;

  const es = language === 'es';
  const daily: Entry[] = [
    { label: t('nav.home'), Icon: Home, path: '/admin' },
    { label: t('adminTabs.recurring'), Icon: Repeat, path: '/admin/lessons?section=recurring' },
    { label: t('adminTabs.liveCalendar'), Icon: CalendarDays, path: '/admin/lessons?section=calendar', also: ['/admin/calendar'] },
    { label: t('admin.navStudents'), Icon: Users, path: '/admin/students', also: ['/admin/student/'] },
    { label: t('admin.navRevenue'), Icon: DollarSign, path: '/admin/revenue', color: GOLD },
    { label: es ? 'Bandeja de entrada' : 'Inbox', Icon: Inbox, path: '/admin/inbox' },
    ...(effectiveIsAdmin ? [{ label: 'Ranking', Icon: Medal, path: '/admin/ranking', color: GOLD }] : []),
  ];
  const management: Entry[] = [
    { label: 'Google Calendar & Stripe', Icon: LinkIcon, path: effectiveIsAdmin ? '/admin/integrations' : '/admin/integrations/google-calendar' },
    { label: t('nav.plansAndBilling'), Icon: CreditCard, path: '/admin/plans-billing' },
    { label: es ? 'Precios de clases' : 'Lesson pricing', Icon: BookOpen, path: '/admin/pricing' },
  ];
  const access: Entry[] = [
    ...(effectiveIsAdmin
      ? [
          { label: t('nav.coachAccess'), Icon: ShieldCheck, path: '/admin/coaches' },
          { label: t('nav.staffAccess'), Icon: ShieldCheck, path: '/admin/staff' },
        ]
      : []),
    { label: t('nav.settings'), Icon: Settings, path: '/admin/settings' },
  ];

  const isActive = (e: Entry) => {
    if (e.also?.some((p) => pathname.startsWith(p))) return true;
    const [path, query] = e.path.split('?');
    if (query) return pathname === path && new URLSearchParams(search).get('section') === new URLSearchParams(query).get('section');
    return path === '/admin' ? pathname === '/admin' : pathname === path || pathname.startsWith(`${path}/`);
  };

  const rowClass = 'flex items-center gap-3 px-3 min-h-9 py-1 w-full flex-shrink-0 rounded-xl text-left transition-colors hover:bg-white/[0.06]';
  const idleColor = 'rgba(245,240,232,0.75)';
  const renderEntry = (item: Entry) => {
    const active = isActive(item);
    return (
      <button
        key={item.path}
        type="button"
        onClick={() => navigate(item.path)}
        aria-current={active ? 'page' : undefined}
        className={rowClass}
        style={{
          background: active ? 'rgba(255,255,255,0.10)' : 'transparent',
          color: item.color ?? (active ? '#FFFFFF' : idleColor),
        }}
      >
        <item.Icon className="h-[18px] w-[18px] flex-shrink-0" strokeWidth={active ? 2.4 : 2} />
        <span className="text-sm font-medium leading-tight">{item.label}</span>
      </button>
    );
  };
  const heading = (label: string) => (
    <p className="px-3 pt-3 pb-1 text-[11px] text-ivory/50">{label}</p>
  );
  const shareRow = 'flex items-center gap-2 w-full text-left pl-11 pr-3 min-h-8 rounded-xl text-[13px] text-ivory/75 hover:text-ivory hover:bg-white/[0.06]';

  return (
    <>
    <aside
      className="hidden lg:flex fixed left-0 top-0 bottom-0 z-30 w-60 flex-col gap-1 px-3 py-5"
      aria-label={t('misc.navPrimary')}
      style={{
        background: 'rgba(9,20,14,0.88)',
        backdropFilter: 'blur(20px)',
        WebkitBackdropFilter: 'blur(20px)',
        borderRight: '1px solid rgba(124,197,152,0.3)',
      }}
    >
      <button type="button" onClick={() => navigate('/admin')} className="flex items-center gap-3 px-2 pb-5 text-left">
        <ApexMark size="sm" glow />
        <span className="min-w-0">
          <span className="block text-ivory font-heading font-bold text-sm leading-tight">{t('misc.academyName')}</span>
          <span className="block text-ivory/60 text-[10px] uppercase tracking-[0.18em]">{t('misc.academyTag')}</span>
        </span>
      </button>

      <nav className="flex flex-col gap-0.5 overflow-y-auto">
        {daily.map(renderEntry)}
        {heading(es ? 'Administración' : 'Management')}
        {management.map(renderEntry)}
        <button type="button" onClick={() => setShareOpen((v) => !v)} aria-expanded={shareOpen} className={rowClass} style={{ color: idleColor }}>
          <Share2 className="h-[18px] w-[18px] flex-shrink-0" />
          <span className="text-sm font-medium flex-1">{es ? 'Compartir links' : 'Share links'}</span>
          <ChevronDown className={`h-4 w-4 transition-transform ${shareOpen ? 'rotate-180' : ''}`} />
        </button>
        {shareOpen && (
          <>
            <button type="button" onClick={handleCopyStudentSite} className={shareRow}>
              <LinkIcon className="h-3.5 w-3.5 flex-shrink-0" />{t('nav.shareStudentSiteLink')}
            </button>
            <button type="button" onClick={() => openShareModal('coach_code')} className={shareRow}>
              <Hash className="h-3.5 w-3.5 flex-shrink-0" />{t('nav.shareCoachCode')}
            </button>
            {effectiveIsAdmin && (
              <button type="button" onClick={() => openShareModal('access_link')} className={shareRow}>
                <Hash className="h-3.5 w-3.5 flex-shrink-0" />{t('nav.shareAccessCode')}
              </button>
            )}
          </>
        )}
        {access.map(renderEntry)}
      </nav>
    </aside>
    <InviteFriendModal {...inviteModalProps} />
    </>
  );
}

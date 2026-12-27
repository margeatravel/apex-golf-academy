import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Home, Calendar, DollarSign, UserCog, Users, Inbox, Medal, Clock, Settings } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useLanguage } from '@/contexts/LanguageContext';
import { ApexMark } from '@/components/ApexBrand';

const GOLD = '#F2C040';

// Preview routes render the student portal, so the coach menu stays out of them.
const EXCLUDED_PREFIXES = ['/admin/student-preview', '/admin/coach-preview', '/admin/family/preview'];

/**
 * Coach side menu — desktop (lg+) only, same look as the student sidebar in
 * StudentBottomNav. Phones and tablets keep CoachBottomNav. The header menu
 * (MobileMenu) is still there with every other option.
 */
export function CoachDesktopSidebar() {
  const { user, role, effectiveIsAdmin } = useAuth();
  const { t, language } = useLanguage();
  const { pathname } = useLocation();
  const navigate = useNavigate();

  const visible =
    !!user &&
    (role === 'admin' || role === 'coach') &&
    (pathname === '/admin' || pathname.startsWith('/admin/')) &&
    !EXCLUDED_PREFIXES.some((p) => pathname.startsWith(p));

  // Reserves the 240px for the fixed menu (see index.css).
  useEffect(() => {
    if (!visible) return;
    document.body.classList.add('coach-desktop-nav');
    return () => document.body.classList.remove('coach-desktop-nav');
  }, [visible]);

  if (!visible) return null;

  const entries = [
    { label: t('nav.home'), Icon: Home, path: '/admin' },
    { label: t('admin.navCalendar'), Icon: Calendar, path: '/admin/lessons', also: ['/admin/calendar'] },
    { label: t('admin.navStudents'), Icon: Users, path: '/admin/students', also: ['/admin/student/'] },
    { label: t('admin.navSubscribers'), Icon: UserCog, path: '/admin/subscribers' },
    { label: t('admin.navRevenue'), Icon: DollarSign, path: '/admin/revenue', color: GOLD },
    { label: language === 'es' ? 'Bandeja de entrada' : 'Inbox', Icon: Inbox, path: '/admin/inbox' },
    ...(effectiveIsAdmin ? [{ label: 'Ranking', Icon: Medal, path: '/admin/ranking', color: GOLD }] : []),
    { label: t('nav.prioritySpot'), Icon: Clock, path: '/admin/fixed-schedule' },
    { label: t('nav.settings'), Icon: Settings, path: '/admin/settings' },
  ] as Array<{ label: string; Icon: typeof Home; path: string; also?: string[]; color?: string }>;

  const isActive = (e: { path: string; also?: string[] }) =>
    e.path === '/admin'
      ? pathname === '/admin'
      : pathname.startsWith(e.path) || !!e.also?.some((p) => pathname.startsWith(p));

  return (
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

      <nav className="flex flex-col gap-1 overflow-y-auto">
        {entries.map((item) => {
          const active = isActive(item);
          return (
            <button
              key={item.path}
              type="button"
              onClick={() => navigate(item.path)}
              aria-current={active ? 'page' : undefined}
              className="flex items-center gap-3 px-3 h-10 flex-shrink-0 rounded-xl text-left transition-colors hover:bg-white/[0.06]"
              style={{
                background: active ? 'rgba(255,255,255,0.10)' : 'transparent',
                color: item.color ?? (active ? '#FFFFFF' : 'rgba(245,240,232,0.75)'),
              }}
            >
              <item.Icon className="h-[18px] w-[18px]" strokeWidth={active ? 2.4 : 2} />
              <span className="text-sm font-medium">{item.label}</span>
            </button>
          );
        })}
      </nav>
    </aside>
  );
}

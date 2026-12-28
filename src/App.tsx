import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, Navigate, useLocation } from "react-router-dom";
import { Suspense, useEffect } from "react";
import { lazyPage } from "@/lib/lazyPage";
import { AuthProvider } from "@/contexts/AuthContext";
import { DemoModeProvider } from "@/contexts/DemoModeContext";
import { DemoModeBanner } from "@/components/DemoModeBanner";
import { ParentSessionBanner } from "@/components/ParentSessionBanner";
import { LanguageProvider } from "@/contexts/LanguageContext";
import { ProtectedRoute } from "@/components/ProtectedRoute";
import { StickyBookLesson } from "@/components/StickyBookLesson";
import TierPreviewBanner from "@/components/TierPreviewBanner";
import CoachPreviewBanner from "@/components/CoachPreviewBanner";
import { CoachFAB } from "@/components/CoachFAB";
import { VideoUploadFAB } from "@/components/VideoUploadFAB";
import { StudentBottomNav } from "@/components/StudentBottomNav";
import { CoachBottomNav } from "@/components/CoachBottomNav";
import { CoachDesktopSidebar } from "@/components/CoachDesktopSidebar";
import { GuidedTour } from "@/components/GuidedTour";
import { StaffUtilityBar } from "@/components/StaffUtilityBar";
import Auth from "./pages/Auth";
import PublicLanding from "./pages/PublicLanding";
import AuthCallback from "./pages/AuthCallback";
import GoogleCalendarReturn from "./pages/oauth/GoogleCalendarReturn";
import { ProZoneGate } from "./components/ProZoneGate";
import { useAuth } from "@/contexts/AuthContext";
import { getStaffLandingRoute } from "@/lib/staffLanding";
import { Loader2 } from "lucide-react";

// Each page downloads only when it is opened.
const ForgotPassword = lazyPage(() => import("./pages/ForgotPassword"));
const ResetPassword = lazyPage(() => import("./pages/ResetPassword"));
const StudentDashboard = lazyPage(() => import("./pages/StudentDashboard"));
const StudentOnboarding = lazyPage(() => import("./pages/StudentOnboarding"));
const StudentProfile = lazyPage(() => import("./pages/StudentProfile"));
const StudentCalendarConnect = lazyPage(() => import("./pages/StudentCalendarConnect"));
const StudentSettings = lazyPage(() => import("./pages/StudentSettings"));
const StudentDrills = lazyPage(() => import("./pages/StudentDrills"));
const StudentLessons = lazyPage(() => import("./pages/StudentLessons"));
const StudentVideos = lazyPage(() => import("./pages/StudentVideos"));
const StudentAiCoach = lazyPage(() => import("./pages/StudentAiCoach"));
const StudentHighlights = lazyPage(() => import("./pages/StudentHighlights"));
const FamilyChildView = lazyPage(() => import("./pages/FamilyChildView"));
const StudentFamily = lazyPage(() => import("./pages/StudentFamily"));
const StudentRanking = lazyPage(() => import("./pages/StudentRanking"));
const AdminRanking = lazyPage(() => import("./pages/AdminRanking"));
const VideoUpload = lazyPage(() => import("./pages/VideoUpload"));
const PlanSelectionPage = lazyPage(() => import("./pages/PlanSelectionPage"));
const StudentFixedSchedule = lazyPage(() => import("./pages/StudentFixedSchedule"));
const AdminFixedSchedule = lazyPage(() => import("./pages/AdminFixedSchedule"));
const AdminAvailability = lazyPage(() => import("./pages/AdminAvailability"));
const ProZone = lazyPage(() => import("./pages/ProZone"));
const ProZoneCategory = lazyPage(() => import("./pages/ProZoneCategory"));
const ProZoneStats = lazyPage(() => import("./pages/ProZoneStats"));
const CompareSwings = lazyPage(() => import("./pages/CompareSwings"));
const ProZoneSwingAnalysis = lazyPage(() => import("./pages/ProZoneSwingAnalysis"));
const AdminProZone = lazyPage(() => import("./pages/AdminProZone"));
const AdminFamily = lazyPage(() => import("./pages/AdminFamily"));
const AdminFamilyPreview = lazyPage(() => import("./pages/AdminFamilyPreview"));
const AdminDashboard = lazyPage(() => import("./pages/AdminDashboard"));
const AdminStudentDetail = lazyPage(() => import("./pages/AdminStudentDetail"));
const AdminUploadVideo = lazyPage(() => import("./pages/AdminUploadVideo"));
const AdminStudents = lazyPage(() => import("./pages/AdminStudents"));
const AdminStudentPreview = lazyPage(() => import("./pages/AdminStudentPreview"));
const AdminCoachPreview = lazyPage(() => import("./pages/AdminCoachPreview"));
const AdminLessons = lazyPage(() => import("./pages/AdminLessons"));
const AdminCalendar = lazyPage(() => import("./pages/AdminCalendar"));
const AdminAnalysisRequests = lazyPage(() => import("./pages/AdminAnalysisRequests"));
const CoachInbox = lazyPage(() => import("./pages/CoachInbox"));
const AdminRevenue = lazyPage(() => import("./pages/AdminRevenue"));
const AdminBulkImport = lazyPage(() => import("./pages/AdminBulkImport"));
const AdminMergeStudents = lazyPage(() => import("./pages/AdminMergeStudents"));
const AdminBulkPackageFix = lazyPage(() => import("./pages/AdminBulkPackageFix"));
const AdminSettings = lazyPage(() => import("./pages/AdminSettings"));
const AdminPlansBillingPage = lazyPage(() => import("./pages/AdminSettings").then((m) => ({ default: m.AdminPlansBillingPage })));
const AdminLessonPricingPage = lazyPage(() => import("./pages/AdminSettings").then((m) => ({ default: m.AdminLessonPricingPage })));
const AdminGamificationPage = lazyPage(() => import("./pages/AdminSettings").then((m) => ({ default: m.AdminGamificationPage })));
const CoachProfile = lazyPage(() => import("./pages/CoachProfile"));
const AdminEmailDomain = lazyPage(() => import("./pages/AdminEmailDomain"));
const AdminInviteCodes = lazyPage(() => import("./pages/AdminInviteCodes"));
const CoachGoogleCalendarPage = lazyPage(() => import("./pages/AdminIntegrations").then((m) => ({ default: m.CoachGoogleCalendarPage })));
const StaffStripePage = lazyPage(() => import("./pages/AdminIntegrations").then((m) => ({ default: m.StaffStripePage })));
const OwnerIntegrationsPage = lazyPage(() => import("./pages/AdminIntegrations").then((m) => ({ default: m.OwnerIntegrationsPage })));
const Notifications = lazyPage(() => import("./pages/Notifications"));
const AdminStripePayments = lazyPage(() => import("./pages/AdminStripePayments"));
const AdminSubscribers = lazyPage(() => import("./pages/AdminSubscribers"));
const AdminStaff = lazyPage(() => import("./pages/AdminStaff"));
const AdminCoaches = lazyPage(() => import("./pages/AdminCoaches"));
const StaffMenu = lazyPage(() => import("./pages/StaffMenu"));
const PaymentSuccess = lazyPage(() => import("./pages/PaymentSuccess"));
const AnalysisLink = lazyPage(() => import("./pages/AnalysisLink"));
const NotFound = lazyPage(() => import("./pages/NotFound"));
const NotAuthorized = lazyPage(() => import("./pages/NotAuthorized"));
const SharedVideo = lazyPage(() => import("./pages/SharedVideo"));
const ConfirmAttendance = lazyPage(() => import("./pages/ConfirmAttendance"));
const PrivacyPolicy = lazyPage(() => import("./pages/PrivacyPolicy"));

const PageLoader = () => (
  <div className="flex items-center justify-center min-h-screen">
    <Loader2 className="h-8 w-8 animate-spin text-primary" />
  </div>
);

/** Once a coach is in, fetch the pages they open most so navigation is instant. */
const PrefetchCoachPages = () => {
  const { role } = useAuth();
  useEffect(() => {
    if (role !== 'admin' && role !== 'coach') return;
    const timer = window.setTimeout(() => {
      [
        () => import("./pages/AdminStudentDetail"),
        () => import("./pages/AdminStudents"),
        () => import("./pages/AdminCalendar"),
      ].forEach((load) => load().catch(() => {}));
    }, 2500);
    return () => window.clearTimeout(timer);
  }, [role]);
  return null;
};

const queryClient = new QueryClient();

/**
 * Root redirector.
 * - Admins ALWAYS land on /admin (coach view) — never auto-route to /dashboard.
 * - Staff land on their first assigned scope.
 * - Students land on /dashboard.
 * - Logged-out users see the public landing (never the login form directly:
 *   Google's OAuth brand verification requires a homepage that names the app
 *   and explains what it does without logging in).
 */
const RoleHome = () => {
  const { user, role, permissions, isStaffView, loading, isRefreshingProfile } = useAuth();
  if (loading || (user && (role === null || isRefreshingProfile))) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }
  if (!user) return <PublicLanding />;
  if (role === 'admin' || role === 'coach') return <Navigate to="/admin" replace />;
  if (isStaffView) {
    const target = getStaffLandingRoute(permissions);
    return <Navigate to={target ?? '/not-authorized'} replace />;
  }
  return <Navigate to="/dashboard" replace />;
};

/**
 * Scroll to top of the page on every route change so navigation
 * always lands at the top of the destination page.
 */
const ScrollToTop = () => {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  }, [pathname]);
  return null;
};

const App = () => (
  <QueryClientProvider client={queryClient}>
    <LanguageProvider>
      <TooltipProvider>
        <Toaster />
        <Sonner />
        <BrowserRouter>
          <AuthProvider>
          <DemoModeProvider>
          <DemoModeBanner />
          <ScrollToTop />
          <ParentSessionBanner />
          <TierPreviewBanner />
          <CoachPreviewBanner />
          <StickyBookLesson />
          <CoachFAB />
          <VideoUploadFAB />
          <StudentBottomNav />
          <CoachBottomNav />
          <CoachDesktopSidebar />
          <GuidedTour />
          <StaffUtilityBar />
          <PrefetchCoachPages />
          <Suspense fallback={<PageLoader />}>
          <Routes>
            <Route path="/" element={<RoleHome />} />
            <Route path="/auth" element={<Auth />} />
            <Route path="/auth/callback" element={<AuthCallback />} />
            <Route path="/oauth/google-calendar/return" element={<GoogleCalendarReturn />} />
            <Route path="/auth/forgot" element={<ForgotPassword />} />
            <Route path="/auth/reset" element={<ResetPassword />} />
            {/* Public shared video page (no auth required) */}
            <Route path="/v/:videoId" element={<SharedVideo />} />
            {/* Weekly attendance confirmation — locked public page, no auth.
                Global nav/FABs/banners hide on /confirmar routes. */}
            <Route path="/confirmar/:token" element={<ConfirmAttendance />} />
            <Route path="/privacidad" element={<PrivacyPolicy />} />
            <Route path="/not-authorized" element={
              <ProtectedRoute>
                <NotAuthorized />
              </ProtectedRoute>
            } />
            
            {/* One-time onboarding quiz for brand-new students */}
            <Route path="/onboarding" element={
              <ProtectedRoute>
                <StudentOnboarding />
              </ProtectedRoute>
            } />

            {/* Student Routes (also used as preview for admin) */}
            <Route path="/dashboard" element={
              <ProtectedRoute requireStudent>
                <StudentDashboard />
              </ProtectedRoute>
            } />
            <Route path="/calendar-connect" element={
              <ProtectedRoute requireStudent>
                <StudentCalendarConnect />
              </ProtectedRoute>
            } />
            <Route path="/profile" element={
              <ProtectedRoute requireStudent>
                <StudentProfile />
              </ProtectedRoute>
            } />
            <Route path="/settings" element={
              <ProtectedRoute requireStudent>
                <StudentSettings />
              </ProtectedRoute>
            } />
            <Route path="/lessons" element={
              <ProtectedRoute requireStudent>
                <StudentLessons />
              </ProtectedRoute>
            } />
            <Route path="/lessons/fixed-schedule" element={
              <ProtectedRoute requireStudent>
                <StudentFixedSchedule />
              </ProtectedRoute>
            } />
            <Route path="/videos" element={
              <ProtectedRoute requireStudent>
                <StudentVideos />
              </ProtectedRoute>
            } />
            <Route path="/highlights" element={
              <ProtectedRoute requireStudent>
                <StudentHighlights />
              </ProtectedRoute>
            } />
            <Route path="/drills" element={
              <ProtectedRoute requireStudent>
                <StudentDrills />
              </ProtectedRoute>
            } />
            <Route path="/ai-coach" element={
              <ProtectedRoute requireStudent allowStaffPermission="pro_zone">
                <StudentAiCoach />
              </ProtectedRoute>
            } />
            <Route path="/videos/upload" element={
              <ProtectedRoute requireStudent>
                <VideoUpload />
              </ProtectedRoute>
            } />
            <Route path="/plans" element={
              <ProtectedRoute requireStudent>
                <PlanSelectionPage />
              </ProtectedRoute>
            } />
            <Route path="/pro-zone" element={
              <ProtectedRoute requireStudent allowStaffPermission="pro_zone">
                <ProZoneGate><ProZone /></ProZoneGate>
              </ProtectedRoute>
            } />
            <Route path="/pro-zone/compare" element={
              <ProtectedRoute requireStudent allowStaffPermission="pro_zone">
                <ProZoneGate><CompareSwings /></ProZoneGate>
              </ProtectedRoute>
            } />
            <Route path="/pro-zone/stats" element={
              <ProtectedRoute requireStudent allowStaffPermission="pro_zone">
                <ProZoneStats />
              </ProtectedRoute>
            } />
            <Route path="/pro-zone/swing-analysis" element={
              <ProtectedRoute requireStudent allowStaffPermission="pro_zone">
                <ProZoneGate><ProZoneSwingAnalysis /></ProZoneGate>
              </ProtectedRoute>
            } />
            <Route path="/pro-zone/:category" element={
              <ProtectedRoute requireStudent allowStaffPermission="pro_zone">
                <ProZoneGate><ProZoneCategory /></ProZoneGate>
              </ProtectedRoute>
            } />
            {/* Ranking · Junior Golf Series (5 dic 2026) */}
            <Route path="/ranking" element={
              <ProtectedRoute requireStudent>
                <StudentRanking />
              </ProtectedRoute>
            } />
            <Route path="/notifications" element={
              <ProtectedRoute>
                <Notifications />
              </ProtectedRoute>
            } />
            <Route path="/analisis" element={
              <ProtectedRoute requireStudent>
                <AnalysisLink />
              </ProtectedRoute>
            } />
            <Route path="/payment-success" element={
              <ProtectedRoute requireStudent>
                <PaymentSuccess />
              </ProtectedRoute>
            } />
            <Route path="/family" element={
              <ProtectedRoute requireStudent>
                <StudentFamily />
              </ProtectedRoute>
            } />
            <Route path="/family/:childId" element={
              <ProtectedRoute>
                <FamilyChildView />
              </ProtectedRoute>
            } />
            
            {/* Admin/Coach Routes */}
            <Route path="/admin/inbox" element={<ProtectedRoute requireAdmin><CoachInbox /></ProtectedRoute>} />
            <Route path="/admin" element={
              <ProtectedRoute requireAdmin>
                <AdminDashboard />
              </ProtectedRoute>
            } />
            <Route path="/admin/profile" element={
              <ProtectedRoute>
                <CoachProfile />
              </ProtectedRoute>
            } />
            <Route path="/admin/student/:studentId" element={
              <ProtectedRoute requirePermission="students">
                <AdminStudentDetail />
              </ProtectedRoute>
            } />
            <Route path="/admin/upload-video" element={
              <ProtectedRoute requirePermission="students">
                <AdminUploadVideo />
              </ProtectedRoute>
            } />
            <Route path="/admin/student-preview/:studentId" element={
              <ProtectedRoute requirePermission="students">
                <AdminStudentPreview />
              </ProtectedRoute>
            } />
            <Route path="/admin/coach-preview/:coachId" element={
              <ProtectedRoute requireAdmin>
                <AdminCoachPreview />
              </ProtectedRoute>
            } />
            <Route path="/admin/students" element={
              <ProtectedRoute requirePermission="students">
                <AdminStudents />
              </ProtectedRoute>
            } />
            <Route path="/admin/lessons" element={
              <ProtectedRoute requirePermission="lessons">
                <AdminLessons />
              </ProtectedRoute>
            } />
            <Route path="/admin/calendar" element={
              <ProtectedRoute requirePermission="calendar">
                <AdminCalendar />
              </ProtectedRoute>
            } />
            <Route path="/admin/fixed-schedule" element={
              <ProtectedRoute requirePermission="lessons">
                <AdminFixedSchedule />
              </ProtectedRoute>
            } />
            <Route path="/admin/availability" element={
              <ProtectedRoute requirePermission="lessons">
                <AdminAvailability />
              </ProtectedRoute>
            } />
            <Route path="/admin/analysis-requests" element={
              <ProtectedRoute requirePermission="analysis_requests">
                <AdminAnalysisRequests />
              </ProtectedRoute>
            } />
            <Route path="/admin/bulk-import" element={
              <ProtectedRoute requireAdmin>
                <AdminBulkImport />
              </ProtectedRoute>
            } />
            <Route path="/admin/merge-students" element={
              <ProtectedRoute requireAdmin>
                <AdminMergeStudents />
              </ProtectedRoute>
            } />
            <Route path="/admin/bulk-package-fix" element={
              <ProtectedRoute requireAdmin>
                <AdminBulkPackageFix />
              </ProtectedRoute>
            } />
            <Route path="/admin/settings" element={
              <ProtectedRoute requirePermission="settings">
                <AdminSettings />
              </ProtectedRoute>
            } />
            <Route path="/admin/plans-billing" element={
              <ProtectedRoute requirePermission="plans_billing">
                <AdminPlansBillingPage />
              </ProtectedRoute>
            } />
            <Route path="/admin/pricing" element={
              <ProtectedRoute requirePermission="lesson_pricing">
                <AdminLessonPricingPage />
              </ProtectedRoute>
            } />
            <Route path="/admin/gamification" element={
              <ProtectedRoute requirePermission="settings">
                <AdminGamificationPage />
              </ProtectedRoute>
            } />
            <Route path="/admin/pro-zone" element={
              <ProtectedRoute requirePermission="pro_zone">
                <AdminProZone />
              </ProtectedRoute>
            } />
            {/* Ranking · Junior Golf Series — gestión del coach (5 dic 2026) */}
            <Route path="/admin/ranking" element={
              <ProtectedRoute requireAdmin>
                <AdminRanking />
              </ProtectedRoute>
            } />
            <Route path="/admin/family" element={
              <ProtectedRoute requirePermission="lessons">
                <AdminFamily />
              </ProtectedRoute>
            } />
            <Route path="/admin/family/preview/:linkId" element={
              <ProtectedRoute requirePermission="lessons">
                <AdminFamilyPreview />
              </ProtectedRoute>
            } />
            <Route path="/admin/revenue" element={
              <ProtectedRoute requirePermission="revenue">
                <AdminRevenue />
              </ProtectedRoute>
            } />
            <Route path="/admin/stripe-payments" element={
              <ProtectedRoute requirePermission="stripe_payments">
                <AdminStripePayments />
              </ProtectedRoute>
            } />
            <Route path="/admin/subscribers" element={
              <ProtectedRoute requirePermission="subscribers">
                <AdminSubscribers />
              </ProtectedRoute>
            } />
            <Route path="/admin/staff" element={
              <ProtectedRoute requireAdmin>
                <AdminStaff />
              </ProtectedRoute>
            } />
            <Route path="/admin/coaches" element={
              <ProtectedRoute requireAdmin>
                <AdminCoaches />
              </ProtectedRoute>
            } />
            <Route path="/staff" element={
              <ProtectedRoute>
                <StaffMenu />
              </ProtectedRoute>
            } />
            <Route path="/admin/email-domain" element={
              <ProtectedRoute requireAdmin>
                <AdminEmailDomain />
              </ProtectedRoute>
            } />
            <Route path="/admin/invites" element={
              <ProtectedRoute requireAdmin>
                <AdminInviteCodes />
              </ProtectedRoute>
            } />
            <Route path="/admin/integrations" element={
              <ProtectedRoute requireAdmin>
                <OwnerIntegrationsPage />
              </ProtectedRoute>
            } />
            <Route path="/admin/integrations/google-calendar" element={
              <ProtectedRoute requirePermission="google_calendar">
                <CoachGoogleCalendarPage />
              </ProtectedRoute>
            } />

            <Route path="/admin/integrations/stripe" element={
              <ProtectedRoute requirePermission="stripe">
                <StaffStripePage />
              </ProtectedRoute>
            } />

            {/* Catch-all */}
            <Route path="*" element={<NotFound />} />
            </Routes>
          </Suspense>
          </DemoModeProvider>
          </AuthProvider>
        </BrowserRouter>
      </TooltipProvider>
    </LanguageProvider>
  </QueryClientProvider>
);

export default App;

import { lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation, useParams } from 'react-router-dom';
import { AppErrorBoundary } from './components/common/AppErrorBoundary';
import { ProtectedRoute } from './components/layout/ProtectedRoute';
import { NativeWorkspaceBoundary } from './features/workspaces/NativeWorkspaceBoundary';
import { isFounderWorkspaceEnabled } from './lib/demoMode';
import { WebAnalytics } from './lib/webAnalytics';
import { LibraryGate } from './features/library/LibraryGate';
import { PageContainer } from './components/layout/PageFrame';

const WorkspacePreviewPage = lazy(() => import('./features/workspaces/WorkspacePreviewPage').then((module) => ({ default: module.WorkspacePreviewPage })));
const PersonalWorkspacesPage = lazy(() => import('./features/workspaces/PersonalWorkspacesPage').then((module) => ({ default: module.PersonalWorkspacesPage })));
const AppShell = lazy(() => import('./components/layout/AppShell').then((module) => ({ default: module.AppShell })));
const LandingPage = lazy(() => import('./pages/LandingPage').then((module) => ({ default: module.LandingPage })));
const NotFoundPage = lazy(() => import('./pages/NotFoundPage').then((module) => ({ default: module.NotFoundPage })));
const EnexiaCallback = lazy(() => import('./features/auth/EnexiaSignIn').then(module => ({ default: module.EnexiaCallback })));
const LoginPage = lazy(() => import('./features/auth/LoginPage').then((module) => ({ default: module.LoginPage })));
const SignupPage = lazy(() => import('./features/auth/SignupPage').then((module) => ({ default: module.SignupPage })));
const VerifyEmailPage = lazy(() => import('./features/auth/VerifyEmailPage').then((module) => ({ default: module.VerifyEmailPage })));
const ForgotPasswordPage = lazy(() =>
  import('./features/auth/ForgotPasswordPage').then((module) => ({ default: module.ForgotPasswordPage })),
);
const ResetPasswordPage = lazy(() =>
  import('./features/auth/ResetPasswordPage').then((module) => ({ default: module.ResetPasswordPage })),
);
const PricingPage = lazy(() => import('./features/pricing/PricingPage').then((module) => ({ default: module.PricingPage })));
const UseCasesPage = lazy(() => import('./features/useCases/UseCasesPage').then((module) => ({ default: module.UseCasesPage })));
// The guides. Public, prerendered, and the only pages here written for a reader
// who has not heard the product's name - see src/features/guides/GuideLayout.tsx.
const WhyDealsGoQuietPage = lazy(() =>
  import('./features/guides/WhyDealsGoQuietPage').then((module) => ({ default: module.WhyDealsGoQuietPage })),
);
const QuoteToCashPage = lazy(() =>
  import('./features/guides/QuoteToCashPage').then((module) => ({ default: module.QuoteToCashPage })),
);
const EarlyAccessRequestPage = lazy(() =>
  import('./features/earlyAccess/EarlyAccessRequestPage').then((module) => ({ default: module.EarlyAccessRequestPage })),
);
const LegalPage = lazy(() => import('./features/legal/LegalPage').then((module) => ({ default: module.LegalPage })));
const ValidationFeedbackPage = lazy(() =>
  import('./features/validation/ValidationFeedbackPage').then((module) => ({ default: module.ValidationFeedbackPage })),
);
const AdminDashboardPage = lazy(() =>
  import('./features/admin/AdminDashboardPage').then((module) => ({ default: module.AdminDashboardPage })),
);
const TodayPage = lazy(() => import('./features/dashboard/DashboardPage').then((module) => ({ default: module.TodayPage })));
const TimelinePage = lazy(() => import('./features/timeline/TimelinePage').then((module) => ({ default: module.TimelinePage })));
const OperatingSystemPage = lazy(() =>
  import('./features/operatingSystem/OperatingSystemPage').then((module) => ({ default: module.OperatingSystemPage })),
);
const DailyCapturePage = lazy(() =>
  import('./features/dailyCapture/DailyCapturePage').then((module) => ({ default: module.DailyCapturePage })),
);
const LeadsPage = lazy(() => import('./features/leads/LeadsPage').then((module) => ({ default: module.LeadsPage })));
const OpportunitiesPage = lazy(() =>
  import('./features/opportunities/OpportunitiesPage').then((module) => ({ default: module.OpportunitiesPage })),
);
const SalesAssetsPage = lazy(() =>
  import('./features/assets/SalesAssetsPage').then((module) => ({ default: module.SalesAssetsPage })),
);
const QuotesPage = lazy(() => import('./features/quotes/QuotesPage').then((module) => ({ default: module.QuotesPage })));
const MoneyPage = lazy(() => import('./features/revenue/MoneyPage').then((module) => ({ default: module.MoneyPage })));
const SettingsPage = lazy(() => import('./features/settings/SettingsPage').then((module) => ({ default: module.SettingsPage })));
const SalesReviewsPage = lazy(() =>
  import('./features/reviews/SalesReviewsPage').then((module) => ({ default: module.SalesReviewsPage })),
);
const PortfolioPage = lazy(() => import('./features/portfolio/PortfolioPage').then((module) => ({ default: module.PortfolioPage })));
const ReportsPage = lazy(() => import('./features/reports/ReportsPage').then((module) => ({ default: module.ReportsPage })));
const DashboardsPage = lazy(() => import('./features/dashboards/DashboardsPage').then((module) => ({ default: module.DashboardsPage })));
const SalesPlaybookPage = lazy(() =>
  import('./features/playbook/SalesPlaybookPage').then((module) => ({ default: module.SalesPlaybookPage })),
);
const AccountsPage = lazy(() => import('./features/accounts/AccountsPage').then((module) => ({ default: module.AccountsPage })));
const StakeholdersPage = lazy(() => import('./features/stakeholders/StakeholdersPage').then((module) => ({ default: module.StakeholdersPage })));
const ObjectionsPage = lazy(() => import('./features/objections/ObjectionsPage').then((module) => ({ default: module.ObjectionsPage })));
const AskMemoirePage = lazy(() => import('./features/v31/AskMemoirePage').then((module) => ({ default: module.AskMemoirePage })));
const FounderImportReviewPage = lazy(() =>
  import('./features/imports/FounderImportReviewPage').then((module) => ({ default: module.FounderImportReviewPage })),
);
const BusinessVaultPage = lazy(() =>
  import('./features/vault/BusinessVaultPage').then((module) => ({ default: module.BusinessVaultPage })),
);
const PortfolioCoveragePage = lazy(() =>
  import('./features/coverage/PortfolioCoveragePage').then((module) => ({ default: module.PortfolioCoveragePage })),
);
const FirstRunPage = lazy(() =>
  import('./features/onboarding/FirstRunPage').then((module) => ({ default: module.FirstRunPage })),
);

function App() {
  return (
    <BrowserRouter>
      <AppErrorBoundary>
      {/* Inside the router so a client-side navigation counts as a pageview,
          and outside Suspense so a lazy chunk still loading never delays it. */}
      <WebAnalytics />
      <Suspense fallback={<RouteLoading />}>
        <Routes>
          {/* Public routes */}
          <Route path="/" element={<LandingPage />} />
          {import.meta.env.VITE_ENABLE_WORKSPACE_PREVIEW === 'true' && (
            <Route path="/preview/workspaces" element={<WorkspacePreviewPage />} />
          )}
          <Route path="/enexia/callback" element={<EnexiaCallback />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/signup" element={<SignupPage />} />
          <Route path="/verify-email" element={<VerifyEmailPage />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route path="/pricing" element={<PricingPage />} />
          <Route path="/use-cases" element={<UseCasesPage />} />
          <Route path="/why-deals-go-quiet" element={<WhyDealsGoQuietPage />} />
          <Route path="/quote-to-cash" element={<QuoteToCashPage />} />
          <Route path="/request-access" element={<EarlyAccessRequestPage />} />
          <Route path="/privacy" element={<Navigate to="/legal/privacy" replace />} />
          <Route path="/terms" element={<Navigate to="/legal/terms" replace />} />
          <Route path="/legal/:document" element={<LegalPage />} />
          {/* Shared Pipeline Defense brief links, retired with the brief on
              2026-09-15. None was ever opened; an old one lands on the home
              page rather than on a 404. */}
          <Route path="/share/brief" element={<Navigate to="/" replace />} />

          {/* The welcome. Protected like the rest of `/app`, but deliberately
              outside the shell: a first-run screen framed by a navigation rail
              of eleven destinations the person has no reason to understand yet
              is the confusion it exists to prevent. React Router ranks this
              static path above the shell's catch-all child. */}
          <Route
            path="/app/start"
            element={
              <ProtectedRoute>
                <NativeWorkspaceBoundary><FirstRunPage /></NativeWorkspaceBoundary>
              </ProtectedRoute>
            }
          />

          {/* The operator console. Outside `/app` on purpose, and not merely
              outside the shell: everything under `/app` is one person's
              workspace, and this is the business that runs it. A route inside
              `/app` would have to be excluded from the rail, from the phone tab
              bar and from the six-destination contract, one exception at a
              time - and would still read, to anyone glancing at the URL, as a
              seventh place to work.

              Signing in is all this route checks. Who may see the numbers is
              decided in api/admin-metrics.ts, from environment variables that
              never reach the bundle, because a gate in the browser is a gate
              the browser can open. */}
          <Route
            path="/admin"
            element={
              <ProtectedRoute>
                <AdminDashboardPage />
              </ProtectedRoute>
            }
          />

          {import.meta.env.VITE_ENABLE_PERSONAL_WORKSPACES === 'true' && (
            <Route path="/app/workspaces" element={<ProtectedRoute><PersonalWorkspacesPage /></ProtectedRoute>} />
          )}

          {/* Protected app routes */}
          <Route
            path="/app"
            element={
              <ProtectedRoute>
                <NativeWorkspaceBoundary><AppShell /></NativeWorkspaceBoundary>
              </ProtectedRoute>
            }
          >
            <Route index element={<Navigate to="/app/today" replace />} />

            {/* Primary destinations declared in src/config/featureRegistry.ts.
                Products, Reports and Dashboards are independent workspaces
                following the explicit navigation decision on 2026-10-01. */}
            <Route path="today" element={<TodayPage />} />
            <Route path="leads" element={<LeadsPage />} />
            <Route path="accounts" element={<AccountsPage />} />
            <Route path="opportunities" element={<OpportunitiesRouteEntry />} />
            {/* Money owns Orders, Collections and Margin. The canonical URL is
                unchanged so every existing bookmark, digest link and manager
                link still lands here; `?view=` picks which of the three. */}
            <Route path="revenue" element={<MoneyPage />} />
            <Route path="timeline" element={<TimelinePage />} />
            <Route path="reviews" element={<ReviewsRouteEntry />} />
            <Route path="products" element={<PageContainer><PortfolioPage /></PageContainer>} />
            <Route path="reports" element={<PageContainer><ReportsPage /></PageContainer>} />
            <Route path="dashboards" element={<PageContainer><DashboardsPage /></PageContainer>} />

            {/* Global actions: reachable everywhere, not destinations. */}
            <Route path="capture" element={<DailyCapturePage />} />
            <Route path="ask" element={<AskMemoirePage />} />
            <Route path="activity" element={<ActivityRouteEntry />} />
            {/* Both were rail rows of their own until 2026-09-07 and are now
                views of Money. The pages are unchanged; only where you reach
                them from moved, so these keep working as permanent links. The
                separation the 2026-08-06 note argued for survives - an order
                you fulfil and a receivable you chase are still different tabs,
                not a merged list. */}
            <Route path="cost-analysis" element={<LegacyRedirect to="/app/revenue" params={{ view: 'margin' }} />} />
            <Route path="cash-collection" element={<LegacyRedirect to="/app/revenue" params={{ view: 'collections' }} />} />
            <Route path="vault" element={<BusinessVaultPage />} />
            <Route path="settings" element={<SettingsPage />} />

            {/* Contextual surfaces: opened from a record, a search result or a
                deep link, never from the nav rail. */}
            <Route path="quotes" element={<QuotesPage />} />
            {/* The customer x line grid. It was the Business Vault until
                2026-08-09; the Vault is now business memory, and a grid of
                accounts against lines belongs beside Accounts. Contextual
                rather than a fifteenth rail row: reached from the Accounts
                header and from the Vault's Library, both of which are places
                someone is already asking a coverage question. */}
            <Route path="portfolio-coverage" element={<PortfolioCoveragePage />} />
            {/* The Account and Opportunity pages show stakeholders and
                objections in place. These two routes are the editors behind
                those panels - reachable from the record, never from the rail.
                Redirecting them instead would have silently removed the only
                way to create, edit or delete either record. */}
            <Route path="stakeholders" element={<StakeholdersPage />} />
            <Route path="objections" element={<ObjectionsPage />} />
            {/* Was the "Operating System" destination. It is the only editor for
                initiative records, so the route survives as the must-win-work
                editor behind Review; only the standalone destination and the
                "we are an operating system" framing are gone. */}
            <Route path="operating-system" element={<OperatingSystemPage />} />
            {/* The Pipeline Defense brief was removed on 2026-09-15: no brief was
                ever saved to the cloud, and every question it answered is on the
                deal itself now - MEDDIC scored from the records, and the move
                Today ranks. A link to one deal's defense card opens that deal. */}
            <Route path="pipeline-defense" element={<LegacyPipelineDefenseRedirect />} />
            <Route path="pipeline-defense/review-pack/:id" element={<LegacyRedirect to="/app/reviews" />} />

            {/* Hidden until the workspace has real outcome evidence. The routes
                stay resolvable so existing records are never stranded. */}
            <Route path="playbook" element={<LibraryGate title="Playbook"><SalesPlaybookPage /></LibraryGate>} />
            <Route path="assets" element={<LibraryGate title="Assets"><SalesAssetsPage /></LibraryGate>} />

            {/* Founder-only operator tooling. */}
            <Route path="imports" element={<FounderImportReviewPage />} />
            <Route
              path="validation-feedback"
              element={isFounderWorkspaceEnabled ? <ValidationFeedbackPage /> : <Navigate to="/app/today" replace />}
            />

            {/* Retired destinations. Deep links, bookmarks and shared links keep
                working; each lands on the surface that now owns the job. */}
            {/* Followed Today until 2026-08-02, when the Business lens took the
                name "Dashboard" in the rail. A bookmark to /app/dashboard now
                lands on the page that carries that name; the daily loop it used
                to forward to is one tap away and is not what someone typing
                "dashboard" is looking for. */}
            {/* The rail calls this destination "Orders" but its route is
                /app/revenue, so /app/orders is the URL an operator types or
                bookmarks after reading the rail. It 404'd. */}
            <Route path="orders" element={<LegacyRedirect to="/app/revenue" />} />
            {/* Both lenses are now rendered inside Review > Learning &
                Analytics, by the same components these routes used to mount, so
                these forward rather than hold a second copy of the reading.
                They were rail rows until 2026-09-07 and routes until
                2026-09-09; the gap between those two dates was deliberate -
                a row was removed only after the reading had somewhere to live,
                and the route only after that reading was the same component. */}
            <Route path="dashboard" element={<LegacyRedirect to="/app/reviews" params={{ view: 'analytics' }} />} />
            <Route path="business" element={<LegacyRedirect to="/app/reviews" params={{ view: 'analytics' }} />} />
            <Route path="plan" element={<LegacyRedirect to="/app/timeline" params={{ view: 'upcoming' }} />} />
            <Route path="calendar" element={<LegacyRedirect to="/app/timeline" params={{ view: 'history' }} />} />
            <Route path="weekly-brief" element={<LegacyRedirect to="/app/reviews" />} />
            <Route path="onboarding/pipeline-review" element={<LegacyRedirect to="/app/reviews" />} />
            <Route path="onboarding/sales-operating-setup" element={<LegacyRedirect to="/app/settings" />} />
            <Route path="onboarding/quick-start" element={<LegacyRedirect to="/app/today" />} />

            {/* Legacy V0 routes, downgraded out of the primary surface. */}
            <Route path="accounts/:accountId" element={<LegacyAccountRouteRedirect />} />
            <Route path="journey" element={<LegacyRedirect to="/app/accounts" />} />
            <Route path="history" element={<LegacyRedirect to="/app/timeline" params={{ view: 'history' }} />} />
            <Route path="entities" element={<Navigate to="/app/accounts" replace />} />
            <Route path="entities/:entityId" element={<Navigate to="/app/accounts" replace />} />
            <Route path="deals" element={<Navigate to="/app/opportunities" replace />} />
            <Route path="deals/new" element={<Navigate to="/app/opportunities" replace />} />
            <Route path="deals/:id" element={<LegacyDealRouteRedirect />} />
            <Route path="deals/:id/edit" element={<LegacyDealRouteRedirect />} />
            <Route path="search" element={<Navigate to="/app/ask" replace />} />

            {/* Singular/plural. `/app/plan` and `/app/dashboard` redirected and
                `/app/review` 404'd, which is a coin toss the operator has to
                lose once to learn. The rail writes the plural; both are typed. */}
            <Route path="review" element={<LegacyRedirect to="/app/reviews" />} />
            <Route path="account" element={<LegacyRedirect to="/app/accounts" />} />
            <Route path="opportunity" element={<LegacyRedirect to="/app/opportunities" />} />
            <Route path="stakeholder" element={<LegacyRedirect to="/app/stakeholders" />} />
            <Route path="quote" element={<LegacyRedirect to="/app/quotes" />} />
            <Route path="objection" element={<LegacyRedirect to="/app/objections" />} />

            {/* Anything else under /app is still a Memoire page as far as the
                operator is concerned, so it keeps the shell - rail, header, a
                way back - rather than dropping to a bare document. */}
            <Route path="*" element={<NotFoundPage />} />
          </Route>

          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </Suspense>
      </AppErrorBoundary>
    </BrowserRouter>
  );
}

/**
 * Redirects a retired route while keeping its query string and hash.
 *
 * A plain <Navigate> drops them, which would have quietly broken every deep
 * link that carries a record id - `/app/activity?activityId=...` is generated
 * by Today, the plan board and Search, and would have landed on an unfiltered
 * Timeline with the record nowhere in sight. `params` supplies the destination
 * defaults (which tab to open) without overwriting anything the caller sent.
 */
function LegacyRedirect({ to, params }: { to: string; params?: Record<string, string> }) {
  const location = useLocation();
  const search = new URLSearchParams(location.search);
  for (const [key, value] of Object.entries(params || {})) {
    if (!search.has(key)) search.set(key, value);
  }
  const query = search.toString();
  return <Navigate to={`${to}${query ? `?${query}` : ''}${location.hash}`} replace />;
}

function LegacyDealRouteRedirect() {
  const { id = '' } = useParams();
  return <LegacyRedirect to="/app/opportunities" params={{ opportunityId: id }} />;
}

/**
 * `/app/pipeline-defense?dealId=opp-<id>` was where Today's defense moves
 * landed. The page is gone; the deal it pointed at is not.
 */
function LegacyPipelineDefenseRedirect() {
  const location = useLocation();
  const dealId = new URLSearchParams(location.search).get('dealId') || '';
  const opportunityId = dealId.replace(/^opp-/, '');
  return <Navigate to={opportunityId ? `/app/opportunities?opportunityId=${encodeURIComponent(opportunityId)}` : '/app/opportunities'} replace />;
}

/**
 * `/app/activity` serves two jobs that used to be one.
 *
 * The bare URL is a request for the analysis - "how am I working" - and that
 * reading now lives in Review > Learning & Analytics, rendered by the very
 * component this route used to mount. So it forwards there.
 *
 * But `/app/activity?activityId=...` has been a live deep link since the ledger
 * lived here - Today, Search and the daily digest all generate it, and it is
 * expected to open that exact touch with its detail modal. A row id is a request
 * for a record, not for a reading, so it keeps forwarding to Plan > History
 * where the record and its modal live. Two forwards, and which one you get
 * depends on what you asked for.
 */
function ActivityRouteEntry() {
  const location = useLocation();
  const hasRecordId = new URLSearchParams(location.search).has('activityId');
  if (hasRecordId) return <LegacyRedirect to="/app/timeline" params={{ view: 'history' }} />;
  return <LegacyRedirect to="/app/reviews" params={{ view: 'analytics' }} />;
}

/**
 * `/app/opportunities?view=leads` was the Leads tab for one day (2026-09-15)
 * before Leads became its own destination. The link still exists in anything
 * shared or bookmarked in that window, and it is a request for the leads, so it
 * lands on them - carrying any other parameter it had.
 */
function OpportunitiesRouteEntry() {
  const location = useLocation();
  const search = new URLSearchParams(location.search);
  if (search.get('view') === 'leads') {
    search.delete('view');
    const query = search.toString();
    return <Navigate to={`/app/leads${query ? `?${query}` : ''}${location.hash}`} replace />;
  }
  return <OpportunitiesPage />;
}

function ReviewsRouteEntry() {
  const location = useLocation();
  const search = new URLSearchParams(location.search);
  const destinations = new Map([
    ['portfolio', '/app/products'],
    ['reports', '/app/reports'],
    ['dashboards', '/app/dashboards'],
  ]);
  const destination = destinations.get(search.get('view') || '');
  if (destination) {
    search.delete('view');
    const query = search.toString();
    return <Navigate to={`${destination}${query ? `?${query}` : ''}${location.hash}`} replace />;
  }
  return <SalesReviewsPage />;
}

function LegacyAccountRouteRedirect() {
  const { accountId = '' } = useParams();
  return <Navigate to={`/app/accounts?accountId=${encodeURIComponent(accountId)}`} replace />;
}

function RouteLoading() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50 px-4">
      <div
        className="flex items-center gap-3 rounded-lg border border-gray-200 bg-white px-4 py-3 text-sm font-semibold text-gray-600 shadow-sm"
        aria-label="Loading Memoire workspace"
      >
        <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-brand-blue" />
        Loading Memoire workspace...
      </div>
    </div>
  );
}

export default App;

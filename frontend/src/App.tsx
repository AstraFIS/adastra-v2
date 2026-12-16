import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from '@/auth/AuthContext';
import RequireAuth from '@/auth/RequireAuth';
import RequirePlatform from '@/auth/RequirePlatform';
import RequireRole from '@/auth/RequireRole';
import AdminLayout from '@/layouts/AdminLayout';
import AdAccessPage from '@/pages/AdAccessPage';
import AdCategoriesPage from '@/pages/AdCategoriesPage';
import BingDashboardPage from '@/pages/BingDashboardPage';
import FacebookAdDetailPage from '@/pages/FacebookAdDetailPage';
import FacebookDashboardPage from '@/pages/FacebookDashboardPage';
import FacebookInsightsPage from '@/pages/FacebookInsightsPage';
import FinancePage from '@/pages/FinancePage';
import HomePage from '@/pages/HomePage';
import LoginPage from '@/pages/LoginPage';
import NotFoundPage from '@/pages/NotFoundPage';
import PlatformPage from '@/pages/PlatformPage';
import UsersPage from '@/pages/UsersPage';
import { hidesFinancials, homePath } from '@/lib/access';

/** Finance is all spend and profit: users with hide_financials go back to the overview. */
/** "/" is the overview; users without it go to their first platform instead. */
function HomeRoute() {
  const { user } = useAuth();
  const home = homePath(user);
  if (home === '/') return <HomePage />;
  if (home) return <Navigate to={home} replace />;
  return (
    <div className="mx-auto max-w-md py-20 text-center">
      <p className="text-lg font-bold text-ink">No access yet</p>
      <p className="mt-2 text-sm text-ink-2">Your account has no pages on its access list. Ask an admin to add one.</p>
    </div>
  );
}

function FinanceRoute() {
  const { user } = useAuth();
  return hidesFinancials(user) ? <Navigate to="/" replace /> : <FinancePage />;
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />

      <Route element={<RequireAuth />}>
        <Route path="/" element={<AdminLayout />}>
          <Route index element={<HomeRoute />} />
          <Route element={<RequirePlatform platform="facebook" />}>
            <Route path="platforms/facebook" element={<FacebookDashboardPage />} />
            <Route path="platforms/facebook/insights" element={<FacebookInsightsPage />} />
            <Route path="platforms/facebook/ads/:adName" element={<FacebookAdDetailPage />} />
          </Route>
          <Route element={<RequirePlatform platform="microsoft" />}>
            <Route path="platforms/microsoft" element={<BingDashboardPage />} />
          </Route>
          <Route path="finance" element={<FinanceRoute />} />
          <Route path="platforms/:slug" element={<PlatformPage />} />
          <Route element={<RequireRole roles={['admin']} />}>
            <Route path="users" element={<UsersPage />} />
            <Route path="ad-access" element={<AdAccessPage />} />
            <Route path="ad-access/categories" element={<AdCategoriesPage />} />
          </Route>
        </Route>
      </Route>

      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}

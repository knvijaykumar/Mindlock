import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AdminProtectedRoute } from './components/AdminProtectedRoute';
import { ProtectedRoute } from './components/ProtectedRoute';
import { AdminAuthProvider } from './context/AdminAuthContext';
import { SessionProvider, useSession } from './context/SessionContext';
import { AdminDashboardPage } from './pages/AdminDashboardPage';
import { AdminLoginPage } from './pages/AdminLoginPage';
import { DashboardPage } from './pages/DashboardPage';
import { LoginPage } from './pages/LoginPage';

function RootRedirect() {
  const { session } = useSession();
  return <Navigate to={session ? '/dashboard' : '/login'} replace />;
}

export function App() {
  return (
    <SessionProvider>
      <AdminAuthProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route element={<ProtectedRoute />}>
              <Route path="/dashboard" element={<DashboardPage />} />
            </Route>
            <Route path="/admin/login" element={<AdminLoginPage />} />
            <Route path="/organizer/login" element={<Navigate to="/admin/login" replace />} />
            <Route element={<AdminProtectedRoute />}>
              <Route path="/admin" element={<AdminDashboardPage />} />
            </Route>
            <Route path="/" element={<RootRedirect />} />
            <Route path="*" element={<RootRedirect />} />
          </Routes>
        </BrowserRouter>
      </AdminAuthProvider>
    </SessionProvider>
  );
}

export default App;

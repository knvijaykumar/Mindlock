import { Navigate, Outlet } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { useAdminAuth } from '../context/AdminAuthContext';

export function AdminProtectedRoute() {
  const { organiser, accessToken, isChecking } = useAdminAuth();

  if (isChecking) {
    return (
      <main className="min-h-screen bg-[#05060b] text-zinc-300 flex items-center justify-center ml-ambient-bg">
        <div className="flex items-center gap-3 text-sm font-mono">
          <Loader2 className="w-5 h-5 animate-spin text-cyan-400" aria-hidden="true" />
          Verifying organiser access...
        </div>
      </main>
    );
  }

  if (!organiser || !accessToken) {
    return <Navigate to="/admin/login" replace />;
  }

  return <Outlet />;
}


import { useCallback, useEffect, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  ClipboardCheck,
  Download,
  FileText,
  Image as ImageIcon,
  Layers,
  LayoutDashboard,
  LockKeyhole,
  LogOut,
  Mail,
  Menu,
  RefreshCw,
  ScrollText,
  ShieldAlert,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import { AuditLogsSection } from '../components/admin/AuditLogsSection';
import { AttendanceSection } from '../components/admin/AttendanceSection';
import { ExportSection } from '../components/admin/ExportSection';
import { HallsSection } from '../components/admin/HallsSection';
import { LevelsSection } from '../components/admin/LevelsSection';
import { OverviewSection } from '../components/admin/OverviewSection';
import { QualificationWinnersSection } from '../components/admin/QualificationWinnersSection';
import { ScreenshotsSection } from '../components/admin/ScreenshotsSection';
import { SubmissionsScoresSection } from '../components/admin/SubmissionsScoresSection';
import { TeamsSection } from '../components/admin/TeamsSection';
import { Button, Skeleton, StatusBadge } from '../components/ui';
import { useAdminAuth } from '../context/AdminAuthContext';
import { adminApi, type AdminHall, type AdminLevel, type AdminTeam } from '../lib/adminApi';

const NAV_ITEMS = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'teams', label: 'Teams', icon: Users },
  { id: 'halls', label: 'Halls', icon: Building2 },
  { id: 'attendance', label: 'Attendance', icon: ClipboardCheck },
  { id: 'levels', label: 'Levels & Questions', icon: Layers },
  { id: 'submissions', label: 'Submissions & Scores', icon: FileText },
  { id: 'winners', label: 'Qualification & Winners', icon: Trophy },
  { id: 'screenshots', label: 'Screenshots', icon: ImageIcon },
  { id: 'logs', label: 'Audit Logs', icon: ScrollText },
  { id: 'export', label: 'Export', icon: Download },
];

export function AdminDashboardPage() {
  const { organiser, accessToken, signOut } = useAdminAuth();

  const [section, setSection] = useState('overview');
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const [teams, setTeams] = useState<AdminTeam[]>([]);
  const [halls, setHalls] = useState<AdminHall[]>([]);
  const [levels, setLevels] = useState<AdminLevel[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isConnectingGmail, setIsConnectingGmail] = useState(false);
  const [toast, setToast] = useState<{ kind: 'success' | 'error'; msg: string } | null>(null);

  const notify = useCallback((kind: 'success' | 'error', msg: string) => {
    setToast({ kind, msg });
    window.setTimeout(() => {
      setToast((prev) => (prev?.msg === msg ? null : prev));
    }, 5000);
  }, []);

  const refreshCore = useCallback(async () => {
    if (!accessToken) return;
    try {
      const [tRes, hRes, lRes] = await Promise.all([
        adminApi.listTeams(accessToken),
        adminApi.listHalls(accessToken),
        adminApi.listLevels(accessToken),
      ]);
      setTeams(tRes.teams);
      setHalls(hRes.halls);
      setLevels(lRes.levels);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to load organiser data.');
    } finally {
      setIsLoading(false);
    }
  }, [accessToken, notify]);

  useEffect(() => {
    void refreshCore();
  }, [refreshCore]);

  if (!organiser || !accessToken) {
    return null;
  }

  async function handleConnectGmail() {
    if (!accessToken) return;
    setIsConnectingGmail(true);
    try {
      const res = await adminApi.authorizeGmail(accessToken);
      const popup = window.open(res.authorizationUrl, '_blank', 'noopener,noreferrer');
      if (!popup) {
        window.location.assign(res.authorizationUrl);
      }
    } catch (err) {
      notify(
        'error',
        err instanceof Error ? err.message : 'Unable to start Gmail authorization.'
      );
    } finally {
      setIsConnectingGmail(false);
    }
  }

  const activeNav = NAV_ITEMS.find((n) => n.id === section) || NAV_ITEMS[0];

  const sidebarContent = (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between px-5 py-5 border-b border-white/[0.08]">
        <div className="flex items-center gap-2.5">
          <div className="flex items-center justify-center w-8 h-8 rounded-lg bg-gradient-to-br from-violet-600/30 to-cyan-500/20 border border-white/15">
            <LockKeyhole className="w-4 h-4 text-cyan-300" aria-hidden="true" />
          </div>
          <div>
            <div className="text-sm font-extrabold tracking-[0.16em] text-white">MINDLOCK</div>
            <div className="text-[10px] font-mono uppercase tracking-[0.16em] text-zinc-500">
              Control Centre
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setSidebarOpen(false)}
          className="lg:hidden rounded-lg p-1.5 text-zinc-400 hover:text-white cursor-pointer"
          aria-label="Close navigation"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = section === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setSection(item.id);
                setSidebarOpen(false);
              }}
              className={`w-full flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-xs font-medium transition cursor-pointer ${
                isActive
                  ? 'bg-gradient-to-r from-violet-600/25 to-cyan-500/15 text-white border border-white/15'
                  : 'text-zinc-400 hover:text-white hover:bg-white/[0.05] border border-transparent'
              }`}
            >
              <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-cyan-300' : 'text-zinc-500'}`} />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="border-t border-white/[0.08] p-4 space-y-3">
        <div className="rounded-xl bg-[#070910] border border-white/[0.08] p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-white truncate">{organiser.name}</span>
            <StatusBadge tone="qualified" className="text-[10px] px-2 py-0">
              {organiser.role}
            </StatusBadge>
          </div>
          <div className="mt-1 text-[11px] font-mono text-zinc-500 truncate">{organiser.email}</div>
        </div>
        <Button variant="secondary" fullWidth onClick={() => void signOut()} className="text-xs py-2">
          <LogOut className="w-3.5 h-3.5" />
          Sign out
        </Button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#05060b] text-zinc-100 flex ml-ambient-bg">
      {/* Desktop sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 border-r border-white/[0.08] bg-[#070910]/90 backdrop-blur-xl sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile drawer */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/70"
            onClick={() => setSidebarOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-50 w-64 bg-[#070910] border-r border-white/10 h-full">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-20 border-b border-white/[0.08] bg-[#05060b]/80 backdrop-blur-xl px-4 sm:px-6 lg:px-8 py-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden rounded-lg border border-white/10 bg-white/[0.04] p-2 text-zinc-300 cursor-pointer"
              aria-label="Open navigation"
            >
              <Menu className="w-4 h-4" />
            </button>
            <h1 className="text-lg sm:text-xl font-bold text-white truncate">
              {activeNav.label}
            </h1>
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              onClick={() => void handleConnectGmail()}
              isLoading={isConnectingGmail}
              className="text-xs px-3 py-2"
            >
              <Mail className="w-3.5 h-3.5" />
              Connect Gmail
            </Button>
            <Button
              variant="secondary"
              onClick={() => void refreshCore()}
              disabled={isLoading}
              className="text-xs px-3 py-2"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
              Refresh
            </Button>
          </div>
        </header>

        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6 ml-page-enter">
          {toast && (
            <div
              role={toast.kind === 'error' ? 'alert' : 'status'}
              className={`flex items-center gap-2.5 rounded-xl border px-4 py-3 text-sm ${
                toast.kind === 'success'
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                  : 'bg-red-500/10 border-red-500/30 text-red-300'
              }`}
            >
              {toast.kind === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <ShieldAlert className="w-4 h-4 shrink-0" />
              )}
              <span>{toast.msg}</span>
            </div>
          )}

          {isLoading ? (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <Skeleton className="h-28" />
              <Skeleton className="h-28" />
              <Skeleton className="h-28" />
            </div>
          ) : (
            <>
              {section === 'overview' && (
                <OverviewSection teams={teams} halls={halls} levels={levels} onNavigate={setSection} />
              )}
              {section === 'teams' && (
                <TeamsSection jwt={accessToken} teams={teams} halls={halls} onRefresh={refreshCore} notify={notify} />
              )}
              {section === 'halls' && (
                <HallsSection jwt={accessToken} halls={halls} teams={teams} onRefresh={refreshCore} notify={notify} />
              )}
              {section === 'attendance' && (
                <AttendanceSection jwt={accessToken} halls={halls} notify={notify} />
              )}
              {section === 'levels' && (
                <LevelsSection jwt={accessToken} levels={levels} onRefresh={refreshCore} notify={notify} />
              )}
              {section === 'submissions' && (
                <SubmissionsScoresSection jwt={accessToken} teams={teams} notify={notify} />
              )}
              {section === 'winners' && (
                <QualificationWinnersSection jwt={accessToken} teams={teams} onRefresh={refreshCore} notify={notify} />
              )}
              {section === 'screenshots' && (
                <ScreenshotsSection jwt={accessToken} teams={teams} notify={notify} />
              )}
              {section === 'logs' && (
                <AuditLogsSection jwt={accessToken} teams={teams} notify={notify} />
              )}
              {section === 'export' && (
                <ExportSection jwt={accessToken} teams={teams} halls={halls} notify={notify} />
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}


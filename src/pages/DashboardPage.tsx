import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  CheckCircle2,
  LockKeyhole,
  LogOut,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { CountdownTimer } from '../components/CountdownTimer';
import { LevelCard } from '../components/LevelCard';
import { ScreenshotUploader } from '../components/ScreenshotUploader';
import { Button, Card, ProgressBar, Skeleton, StatusBadge } from '../components/ui';
import { useSession } from '../context/SessionContext';
import {
  ApiError,
  fetchLevelsStatus,
  sendHeartbeat,
  sendLockout,
  sendLockoutBeacon,
  submitAnswer,
  type LevelsStatusResponse,
} from '../lib/api';

const HEARTBEAT_INTERVAL_MS = 30 * 1000;

export function DashboardPage() {
  const { session, logout } = useSession();
  const navigate = useNavigate();
  const lockingOutRef = useRef(false);
  const isUnloadingRef = useRef(false);
  const tabSwitchTimerRef = useRef<number | null>(null);

  const [data, setData] = useState<LevelsStatusResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [selectedLevelId, setSelectedLevelId] = useState<'L1' | 'L2' | 'L3' | null>(null);
  const [answer, setAnswer] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitFeedback, setSubmitFeedback] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);

  const forceLogoutWithNotice = useCallback(
    (notice: string) => {
      logout();
      navigate('/login', { replace: true, state: { notice } });
    },
    [logout, navigate]
  );

  const loadStatus = useCallback(async () => {
    if (!session) return;
    setLoadError(null);
    try {
      const response = await fetchLevelsStatus(session.sessionToken);
      setData(response);
      setSelectedLevelId((prev) => {
        if (prev && response.levels.some((l) => l.levelId === prev && l.status === 'active')) {
          return prev;
        }
        const firstActive = response.levels.find((l) => l.status === 'active');
        return firstActive ? firstActive.levelId : null;
      });
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        forceLogoutWithNotice(
          'Your session has expired or been locked. Please contact an organiser.'
        );
        return;
      }
      setLoadError(err instanceof Error ? err.message : 'Unable to load challenge status.');
    } finally {
      setIsLoading(false);
    }
  }, [session, forceLogoutWithNotice]);

  // Initial status fetch
  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  // Periodic heartbeat every 30s
  useEffect(() => {
    if (!session) return;
    const token = session.sessionToken;
    const id = window.setInterval(async () => {
      try {
        await sendHeartbeat(token);
      } catch (err) {
        if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
          forceLogoutWithNotice(
            'Your session expired or was locked. Contact an organiser to unlock your team.'
          );
        }
      }
    }, HEARTBEAT_INTERVAL_MS);

    return () => window.clearInterval(id);
  }, [session, forceLogoutWithNotice]);

  // Refresh-safe tab-switch lockout & network reconnection recovery
  useEffect(() => {
    if (!session) return;
    const token = session.sessionToken;

    const clearPendingTabTimer = () => {
      if (tabSwitchTimerRef.current !== null) {
        window.clearTimeout(tabSwitchTimerRef.current);
        tabSwitchTimerRef.current = null;
      }
    };

    const handleBeforeUnload = () => {
      isUnloadingRef.current = true;
      clearPendingTabTimer();
    };

    const handlePageHide = () => {
      isUnloadingRef.current = true;
      clearPendingTabTimer();
    };

    const handlePageShow = () => {
      isUnloadingRef.current = false;
      clearPendingTabTimer();
      void loadStatus();
    };

    const handleOnline = () => {
      void loadStatus();
    };

    const handleVisibilityChange = () => {
      if (!document.hidden) {
        isUnloadingRef.current = false;
        clearPendingTabTimer();
        return;
      }

      clearPendingTabTimer();
      tabSwitchTimerRef.current = window.setTimeout(() => {
        tabSwitchTimerRef.current = null;
        if (document.hidden && !isUnloadingRef.current && !lockingOutRef.current) {
          lockingOutRef.current = true;
          sendLockoutBeacon(token, 'tab_switch');
          forceLogoutWithNotice(
            'Session locked because the tab was switched or hidden. Contact an organiser to unlock your team.'
          );
        }
      }, 150);
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('beforeunload', handleBeforeUnload);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('pageshow', handlePageShow);
    window.addEventListener('online', handleOnline);

    return () => {
      clearPendingTabTimer();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('pageshow', handlePageShow);
      window.removeEventListener('online', handleOnline);
    };
  }, [session, forceLogoutWithNotice, loadStatus]);

  async function handleLogout() {
    if (!session || lockingOutRef.current) return;
    lockingOutRef.current = true;
    await sendLockout(session.sessionToken, 'manual_lockout');
    forceLogoutWithNotice('Your session has ended and your team is now locked.');
  }

  async function handleSubmitAnswer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!session || !activeLevel) return;

    const trimmed = answer.trim();
    if (!trimmed) {
      setSubmitFeedback({ kind: 'error', text: 'Please enter an answer before submitting.' });
      return;
    }

    setIsSubmitting(true);
    setSubmitFeedback(null);
    try {
      const result = await submitAnswer(session.sessionToken, activeLevel.levelId, trimmed);
      setAnswer('');
      if (result.isCorrect) {
        setSubmitFeedback({
          kind: 'success',
          text: `${activeLevel.levelId} answer accepted and marked complete.`,
        });
      } else {
        setSubmitFeedback({
          kind: 'error',
          text: `Incorrect answer (attempt ${result.attemptNumber}). ${result.attemptsRemaining} attempt(s) remaining.`,
        });
      }
      await loadStatus();
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 401) {
          forceLogoutWithNotice(
            'Your session has expired or been locked. Contact an organiser.'
          );
          return;
        }
        setSubmitFeedback({ kind: 'error', text: err.message });
      } else {
        setSubmitFeedback({ kind: 'error', text: 'Unable to submit answer right now.' });
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  if (!session) {
    return null;
  }

  const levels = data?.levels || [];
  const activeLevel =
    levels.find((l) => l.levelId === selectedLevelId && l.status === 'active') ||
    levels.find((l) => l.status === 'active') ||
    null;

  return (
    <div className="relative min-h-screen bg-[#05060b] text-zinc-100 overflow-x-hidden ml-ambient-bg">
      <header className="sticky top-0 z-20 border-b border-white/[0.08] bg-[#05060b]/80 backdrop-blur-xl">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8 py-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex items-center justify-center w-9 h-9 rounded-xl bg-gradient-to-br from-violet-600/25 to-cyan-500/20 border border-white/15 shrink-0">
              <LockKeyhole className="w-4 h-4 text-cyan-300" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h1 className="text-base font-extrabold tracking-[0.18em] text-white truncate">
                MINDLOCK
              </h1>
              <p className="text-xs text-zinc-400 truncate">Participant Console</p>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <div className="hidden sm:flex flex-col items-end">
              <span className="text-xs font-semibold text-zinc-100">{session.teamName}</span>
              <span className="text-[11px] font-mono text-cyan-300/90">{session.teamCode}</span>
            </div>
            <Button
              type="button"
              variant="ghost"
              onClick={() => void loadStatus()}
              disabled={isLoading}
              aria-label="Refresh status"
              className="p-2"
            >
              <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() => void handleLogout()}
              className="px-3.5 py-2 text-xs"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              Log out
            </Button>
          </div>
        </div>
      </header>

      <main className="relative z-10 mx-auto max-w-6xl px-4 sm:px-6 lg:px-8 py-8 sm:py-10 space-y-8 ml-page-enter">
        {loadError && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-xl bg-red-500/10 border border-red-500/30 px-4 py-3 text-sm text-red-300"
          >
            <ShieldAlert className="w-4 h-4 mt-0.5 shrink-0 text-red-400" aria-hidden="true" />
            <span>{loadError}</span>
          </div>
        )}

        {/* Welcome & Timer Row */}
        <section className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <Card glow="violet" className="lg:col-span-2 p-6 sm:p-8 flex flex-col justify-between">
            <div>
              <StatusBadge tone="active" pulse className="mb-4">
                Active Session
              </StatusBadge>
              <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-white">
                Welcome, {data?.team.teamName || session.teamName}
              </h2>
              <p className="mt-2 text-sm text-zinc-400 max-w-xl leading-relaxed">
                Stay on this tab while competing. Switching to another tab will lock your active
                session until an organiser unlocks your team.
              </p>
            </div>

            <div className="mt-6 flex flex-wrap items-center gap-3 pt-5 border-t border-white/[0.08]">
              <div className="rounded-xl bg-[#070910] border border-white/10 px-4 py-2.5">
                <span className="block text-[10px] font-mono uppercase tracking-[0.18em] text-zinc-500">
                  Team ID
                </span>
                <span className="text-sm font-mono font-semibold text-cyan-300">
                  {data?.team.teamCode || session.teamCode}
                </span>
              </div>
              <div className="inline-flex items-center gap-1.5 rounded-xl bg-white/[0.04] border border-white/[0.08] px-3.5 py-2.5 text-xs text-zinc-400">
                <ShieldCheck className="w-4 h-4 text-violet-400" aria-hidden="true" />
                In-memory session
              </div>
            </div>

            {data?.team.members && data.team.members.length > 0 && (
              <div className="mt-5 pt-4 border-t border-white/[0.08]">
                <div className="flex items-center gap-2 text-[11px] font-mono uppercase tracking-[0.18em] text-zinc-500 mb-2.5">
                  <Users className="w-3.5 h-3.5 text-violet-400" aria-hidden="true" />
                  Team Members ({data.team.members.length})
                </div>
                <div className="flex flex-wrap gap-2">
                  {data.team.members.map((m, idx) => (
                    <span
                      key={`${m.email}-${idx}`}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#070910] border border-white/10 px-3 py-1.5 text-xs text-zinc-200"
                    >
                      {m.name}
                      {m.role === 'leader' && (
                        <span className="text-[10px] font-mono uppercase text-cyan-400">
                          Leader
                        </span>
                      )}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </Card>

          <Card glow="cyan" className="p-6 sm:p-8 flex flex-col justify-between">
            <CountdownTimer
              serverTime={data?.serverTime || null}
              targetEndTime={activeLevel?.endTime || null}
              label={activeLevel ? `${activeLevel.levelId} Countdown` : 'Countdown Timer'}
            />
          </Card>
        </section>

        {/* Level Cards */}
        <section aria-labelledby="levels-heading">
          <div className="flex items-center justify-between gap-4 mb-4">
            <h2
              id="levels-heading"
              className="text-xs font-mono uppercase tracking-[0.22em] text-zinc-400"
            >
              Challenge Stages
            </h2>
            {data && (
              <span className="text-[11px] font-mono text-zinc-500">
                Synced {new Date(data.serverTime).toLocaleTimeString()}
              </span>
            )}
          </div>

          {isLoading ? (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              <Skeleton className="h-44" />
              <Skeleton className="h-44" />
              <Skeleton className="h-44" />
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              {levels.map((level) => (
                <button
                  key={level.levelId}
                  type="button"
                  onClick={() => {
                    if (level.status === 'active') {
                      setSelectedLevelId(level.levelId);
                      setSubmitFeedback(null);
                    }
                  }}
                  className={`text-left ${level.status === 'active' ? 'cursor-pointer' : 'cursor-default'}`}
                >
                  <LevelCard
                    level={{
                      id: level.levelId,
                      label: `Level ${level.levelId.slice(1)}`,
                      title: `${level.levelId} – ${level.levelName}`,
                      status: level.status,
                    }}
                  />
                </button>
              ))}
            </div>
          )}
        </section>

        {/* Active Level Question & Submission */}
        <Card className="p-6 sm:p-8">
          {isLoading ? (
            <div className="space-y-4">
              <Skeleton className="h-6 w-48" />
              <Skeleton className="h-28 w-full" />
              <Skeleton className="h-11 w-full" />
            </div>
          ) : activeLevel && activeLevel.question ? (
            <div className="space-y-6">
              <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-white/[0.08]">
                <div>
                  <span className="text-[11px] font-mono uppercase tracking-[0.2em] text-cyan-400">
                    {activeLevel.levelId} &middot; {activeLevel.levelName}
                  </span>
                  <h2 className="mt-1 text-xl sm:text-2xl font-bold text-white">
                    {activeLevel.question.title}
                  </h2>
                </div>
                <StatusBadge tone="active" pulse>
                  {activeLevel.attemptsRemaining} of {activeLevel.maxAttempts} attempts left
                </StatusBadge>
              </div>

              <div className="rounded-xl bg-[#070910] border border-white/10 p-5 sm:p-6">
                <p className="whitespace-pre-wrap text-sm sm:text-base text-zinc-200 leading-relaxed">
                  {activeLevel.question.description}
                </p>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs text-zinc-400 font-mono">
                  <span>Attempts used</span>
                  <span>
                    {activeLevel.attemptsUsed} / {activeLevel.maxAttempts}
                  </span>
                </div>
                <ProgressBar value={activeLevel.attemptsUsed} max={activeLevel.maxAttempts} />
              </div>

              {submitFeedback && (
                <div
                  role={submitFeedback.kind === 'error' ? 'alert' : 'status'}
                  className={`flex items-start gap-2.5 rounded-xl border px-4 py-3 text-sm ${
                    submitFeedback.kind === 'success'
                      ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                      : 'bg-red-500/10 border-red-500/30 text-red-300'
                  }`}
                >
                  {submitFeedback.kind === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0 text-emerald-400" aria-hidden="true" />
                  ) : (
                    <ShieldAlert className="w-4 h-4 mt-0.5 shrink-0 text-red-400" aria-hidden="true" />
                  )}
                  <span>{submitFeedback.text}</span>
                </div>
              )}

              <form onSubmit={(e) => void handleSubmitAnswer(e)} className="flex flex-col sm:flex-row gap-3">
                <input
                  type="text"
                  value={answer}
                  onChange={(e) => setAnswer(e.target.value)}
                  disabled={isSubmitting || activeLevel.attemptsRemaining <= 0}
                  maxLength={500}
                  placeholder="Enter your answer..."
                  className="flex-1 rounded-xl bg-[#070910] border border-white/10 px-4 py-3 text-sm text-white placeholder-zinc-500 focus:outline-none focus:ring-2 focus:ring-cyan-400/60 focus:border-cyan-400/60 disabled:opacity-50"
                />
                <Button
                  type="submit"
                  isLoading={isSubmitting}
                  disabled={activeLevel.attemptsRemaining <= 0}
                  className="px-6 py-3 shrink-0"
                >
                  <Send className="w-4 h-4" aria-hidden="true" />
                  Submit Answer
                </Button>
              </form>
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-white/15 bg-[#070910]/70 px-5 py-10 sm:py-12 text-center">
              <p className="text-sm font-medium text-zinc-200">
                No active question right now
              </p>
              <p className="mt-2 text-xs text-zinc-500 max-w-md mx-auto leading-relaxed">
                Wait for the organisers to unlock the next stage, or click refresh to check for updates.
              </p>
            </div>
          )}
        </Card>

        {/* Screenshot Upload */}
        <Card className="p-6 sm:p-8">
          <ScreenshotUploader
            sessionToken={session.sessionToken}
            uploaded={data?.screenshots.uploaded ?? 0}
            remaining={data?.screenshots.remaining ?? 2}
            onUploaded={() => void loadStatus()}
            onAuthFailure={(msg) => forceLogoutWithNotice(msg)}
          />
        </Card>
      </main>
    </div>
  );
}

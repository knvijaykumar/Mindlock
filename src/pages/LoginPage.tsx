import { useState, type FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { Eye, EyeOff, LockKeyhole, ShieldAlert } from 'lucide-react';
import { Button, Card, Input } from '../components/ui';
import { useSession } from '../context/SessionContext';
import { ApiError, loginTeam } from '../lib/api';

export function LoginPage() {
  const { session, setSession } = useSession();
  const navigate = useNavigate();
  const location = useLocation();
  const routeNotice =
    location.state &&
    typeof location.state === 'object' &&
    'notice' in location.state &&
    typeof (location.state as { notice?: unknown }).notice === 'string'
      ? (location.state as { notice: string }).notice
      : null;

  const [teamCode, setTeamCode] = useState('');
  const [accessCode, setAccessCode] = useState('');
  const [showAccessCode, setShowAccessCode] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(routeNotice);
  const [isSubmitting, setIsSubmitting] = useState(false);

  if (session) {
    return <Navigate to="/dashboard" replace />;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);

    const trimmedTeamCode = teamCode.trim();
    if (!trimmedTeamCode || !accessCode) {
      setErrorMessage('Please enter both your Team ID and Access Code.');
      return;
    }

    setIsSubmitting(true);
    try {
      const data = await loginTeam({
        teamCode: trimmedTeamCode,
        accessCode,
      });
      setSession(data);
      setAccessCode('');
      navigate('/dashboard', { replace: true });
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMessage(err.message);
      } else {
        setErrorMessage('Unable to log in right now. Please try again.');
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <main className="relative min-h-screen w-full bg-[#05060b] text-zinc-100 flex items-center justify-center px-4 py-10 overflow-hidden ml-ambient-bg">
      <div className="w-full max-w-md ml-page-enter">
        <div className="mb-8 text-center">
          <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-gradient-to-br from-violet-600/25 to-cyan-500/20 border border-white/15 shadow-[0_0_32px_-10px_rgba(139,92,246,0.55)] mb-4">
            <LockKeyhole className="w-7 h-7 text-cyan-300" aria-hidden="true" />
          </div>
          <h1 className="text-3xl font-extrabold tracking-[0.14em] text-white">
            MINDLOCK
          </h1>
          <p className="mt-2 text-sm text-zinc-400">
            Sign in with your assigned Team ID and Access Code
          </p>
        </div>

        <Card glow="violet" className="p-6 sm:p-8">
          <form onSubmit={handleSubmit} autoComplete="off" className="space-y-5" noValidate>
            {errorMessage && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-xl bg-red-500/10 border border-red-500/30 px-4 py-3 text-sm text-red-300"
              >
                <ShieldAlert className="w-4 h-4 mt-0.5 shrink-0 text-red-400" aria-hidden="true" />
                <span>{errorMessage}</span>
              </div>
            )}

            <Input
              id="mindlockTeamCode"
              name="mindlockTeamCode"
              type="text"
              label="Team ID"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              data-lpignore="true"
              data-1p-ignore="true"
              readOnly
              onFocus={(e) => e.currentTarget.removeAttribute('readonly')}
              placeholder="e.g. MIND-001"
              value={teamCode}
              onChange={(e) => setTeamCode(e.target.value)}
              disabled={isSubmitting}
              required
              className="font-mono"
            />

            <Input
              id="mindlockAccessCode"
              name="mindlockAccessCode"
              type={showAccessCode ? 'text' : 'password'}
              label="Access Code"
              autoComplete="one-time-code"
              spellCheck={false}
              data-lpignore="true"
              data-1p-ignore="true"
              readOnly
              onFocus={(e) => e.currentTarget.removeAttribute('readonly')}
              placeholder="Enter your team access code"
              value={accessCode}
              onChange={(e) => setAccessCode(e.target.value)}
              disabled={isSubmitting}
              required
              rightSlot={
                <button
                  type="button"
                  onClick={() => setShowAccessCode((prev) => !prev)}
                  disabled={isSubmitting}
                  aria-label={showAccessCode ? 'Hide access code' : 'Show access code'}
                  className="rounded-lg p-1.5 text-zinc-400 hover:text-cyan-300 focus:outline-none transition cursor-pointer"
                >
                  {showAccessCode ? (
                    <EyeOff className="w-4 h-4" aria-hidden="true" />
                  ) : (
                    <Eye className="w-4 h-4" aria-hidden="true" />
                  )}
                </button>
              }
            />

            <Button type="submit" fullWidth isLoading={isSubmitting}>
              {isSubmitting ? 'Signing in...' : 'Enter MINDLOCK'}
            </Button>
          </form>

          <p className="mt-6 text-center text-xs text-zinc-500 leading-relaxed">
            One active device per team. Switching tabs during the challenge will lock your session until an organiser unlocks your team.
          </p>
        </Card>
      </div>
    </main>
  );
}

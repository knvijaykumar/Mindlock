import { useState, type FormEvent } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { Eye, EyeOff, ShieldAlert, ShieldCheck } from 'lucide-react';
import { Button, Card, Input } from '../components/ui';
import { useAdminAuth } from '../context/AdminAuthContext';

export function AdminLoginPage() {
  const { organiser, accessToken, authError, signIn } = useAdminAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  if (organiser && accessToken) {
    return <Navigate to="/admin" replace />;
  }

  const displayedError = errorMessage || authError;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);

    if (!email.trim() || !password) {
      setErrorMessage('Please enter both your email and password.');
      return;
    }

    setIsSubmitting(true);
    try {
      await signIn(email, password);
      setPassword('');
      navigate('/admin', { replace: true });
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <main className="relative min-h-screen w-full bg-[#05060b] text-zinc-100 flex items-center justify-center px-4 py-10 overflow-hidden ml-ambient-bg">
      <div className="w-full max-w-md ml-page-enter">
        <div className="mb-8 text-center">
          <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-gradient-to-br from-violet-600/25 to-cyan-500/20 border border-white/15 shadow-[0_0_32px_-10px_rgba(6,182,212,0.5)] mb-4">
            <ShieldCheck className="w-7 h-7 text-violet-300" aria-hidden="true" />
          </div>
          <h1 className="text-3xl font-extrabold tracking-[0.14em] text-white">
            MINDLOCK
          </h1>
          <p className="mt-2 text-sm text-zinc-400">
            Organiser Control Centre Sign-In
          </p>
        </div>

        <Card glow="cyan" className="p-6 sm:p-8">
          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-5" noValidate>
            {displayedError && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-xl bg-red-500/10 border border-red-500/30 px-4 py-3 text-sm text-red-300"
              >
                <ShieldAlert className="w-4 h-4 mt-0.5 shrink-0 text-red-400" aria-hidden="true" />
                <span>{displayedError}</span>
              </div>
            )}

            <Input
              id="adminEmail"
              name="email"
              type="email"
              label="Organiser Email"
              autoComplete="email"
              placeholder="organiser@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={isSubmitting}
              required
            />

            <Input
              id="adminPassword"
              name="password"
              type={showPassword ? 'text' : 'password'}
              label="Password"
              autoComplete="current-password"
              placeholder="Enter organiser password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={isSubmitting}
              required
              rightSlot={
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  disabled={isSubmitting}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="rounded-lg p-1.5 text-zinc-400 hover:text-cyan-300 focus:outline-none transition cursor-pointer"
                >
                  {showPassword ? (
                    <EyeOff className="w-4 h-4" aria-hidden="true" />
                  ) : (
                    <Eye className="w-4 h-4" aria-hidden="true" />
                  )}
                </button>
              }
            />

            <Button type="submit" fullWidth isLoading={isSubmitting}>
              {isSubmitting ? 'Verifying...' : 'Sign In as Organiser'}
            </Button>
          </form>

          <p className="mt-6 text-center text-xs text-zinc-500 leading-relaxed">
            Restricted access. Only authorised event organisers may sign in.
          </p>
        </Card>
      </div>
    </main>
  );
}


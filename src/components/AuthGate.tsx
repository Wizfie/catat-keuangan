import { Eye, EyeOff, Loader2, Lock, Moon, ShieldCheck, Sun, Wallet } from 'lucide-react';
import { useEffect, useState } from 'react';
import { signInSupabase } from '../services/supabaseSync';
import { useFinanceStore } from '../store/useFinanceStore';

const ATTEMPT_KEY = 'dompetku_login_guard_v1';
const MAX_ATTEMPTS_BEFORE_LOCK = 5;

interface GuardState {
  failures: number;
  lockedUntil: number;
}

function readGuard(): GuardState {
  try {
    const raw = sessionStorage.getItem(ATTEMPT_KEY);
    if (!raw) return { failures: 0, lockedUntil: 0 };
    const parsed = JSON.parse(raw) as Partial<GuardState>;
    return {
      failures: Number(parsed.failures) || 0,
      lockedUntil: Number(parsed.lockedUntil) || 0,
    };
  } catch {
    return { failures: 0, lockedUntil: 0 };
  }
}

function saveGuard(state: GuardState) {
  try {
    sessionStorage.setItem(ATTEMPT_KEY, JSON.stringify(state));
  } catch {
    // ignore storage errors
  }
}

function clearGuard() {
  try {
    sessionStorage.removeItem(ATTEMPT_KEY);
  } catch {
    // ignore storage errors
  }
}

export function AuthGate() {
  const { integration, theme, toggleTheme, updateIntegration } = useFinanceStore();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lockSeconds, setLockSeconds] = useState(() => {
    const g = readGuard();
    return Math.max(0, Math.ceil((g.lockedUntil - Date.now()) / 1000));
  });

  useEffect(() => {
    if (lockSeconds <= 0) return;
    const timer = window.setInterval(() => {
      const g = readGuard();
      const rem = Math.max(0, Math.ceil((g.lockedUntil - Date.now()) / 1000));
      setLockSeconds(rem);
      if (rem <= 0) window.clearInterval(timer);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [lockSeconds]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || lockSeconds > 0) return;

    const cleanEmail = email.trim();
    if (!cleanEmail || !password) {
      setErrorMsg('Masukkan email dan password Anda.');
      return;
    }

    setBusy(true);
    setErrorMsg(null);

    const res = await signInSupabase(integration, cleanEmail, password);
    setPassword('');

    if (res.ok && res.session?.user) {
      clearGuard();
      updateIntegration({
        supabaseUserId: res.session.user.id,
        syncEnabled: true,
      });
      setBusy(false);
      return;
    }

    // Track consecutive failed attempts for client-side cooldown
    const prev = readGuard();
    const nextFailures = prev.failures + 1;
    let lockedUntil = 0;

    if (res.rateLimited) {
      lockedUntil = Date.now() + 60_000;
    } else if (nextFailures >= MAX_ATTEMPTS_BEFORE_LOCK) {
      // Progressive lockout: 30s at 5 failures, 120s at 10+
      const seconds = nextFailures >= 10 ? 120 : 30;
      lockedUntil = Date.now() + seconds * 1000;
    }

    saveGuard({ failures: nextFailures, lockedUntil });
    if (lockedUntil > Date.now()) {
      setLockSeconds(Math.ceil((lockedUntil - Date.now()) / 1000));
    }

    setErrorMsg(res.message);
    setBusy(false);
  };

  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center bg-background px-4 py-8 text-foreground">
      {/* Top-right Dark/Light Toggle */}
      <button
        type="button"
        onClick={toggleTheme}
        className="fixed right-4 top-4 flex h-9 w-9 items-center justify-center rounded-md border border-border bg-card text-muted-foreground shadow-2xs transition hover:bg-muted hover:text-foreground"
        aria-label={theme === 'dark' ? 'Ganti ke Light Mode' : 'Ganti ke Dark Mode'}
        title={theme === 'dark' ? 'Light Mode' : 'Dark Mode'}
      >
        {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
      </button>

      <div className="w-full max-w-sm rounded-xl border border-border bg-card p-6 shadow-xs space-y-5">
        <div className="flex flex-col items-center text-center">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary text-primary-foreground">
            <Wallet size={20} strokeWidth={2} />
          </div>
          <h1 className="mt-3 text-base font-semibold tracking-tight text-foreground">
            Masuk ke DompetKu
          </h1>
          <span className="mt-1.5 inline-flex items-center gap-1 rounded-md border border-border bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
            <ShieldCheck size={12} className="text-primary" /> Akses Pribadi · Sinkron Otomatis
          </span>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5" noValidate>
          <div>
            <label htmlFor="auth-email" className="mb-1.5 block text-xs font-medium text-card-foreground">
              Email
            </label>
            <input
              id="auth-email"
              name="email"
              type="email"
              inputMode="email"
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              required
              disabled={busy || lockSeconds > 0}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="nama@email.com"
              className="h-10 w-full rounded-md border border-input bg-card px-3 text-sm text-foreground shadow-2xs outline-none transition focus:border-primary focus:ring-2 focus:ring-ring/15 disabled:opacity-60"
            />
          </div>

          <div>
            <label htmlFor="auth-password" className="mb-1.5 block text-xs font-medium text-card-foreground">
              Password
            </label>
            <div className="relative">
              <input
                id="auth-password"
                name="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                required
                disabled={busy || lockSeconds > 0}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="h-10 w-full rounded-md border border-input bg-card pl-3 pr-10 text-sm text-foreground shadow-2xs outline-none transition focus:border-primary focus:ring-2 focus:ring-ring/15 disabled:opacity-60"
              />
              <button
                type="button"
                tabIndex={-1}
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Sembunyikan password' : 'Tampilkan password'}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-subtle-foreground hover:text-card-foreground"
              >
                {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </div>
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="rounded-md border border-expense-border bg-expense-soft px-3 py-2 text-xs font-medium text-expense-soft-foreground"
            >
              {errorMsg}
            </div>
          )}

          {lockSeconds > 0 && (
            <div className="rounded-md border border-warning-border bg-warning-soft px-3 py-2 text-xs font-medium text-warning-soft-foreground tabular-nums">
              Terlalu banyak percobaan gagal. Coba lagi dalam {lockSeconds} detik.
            </div>
          )}

          <button
            type="submit"
            disabled={busy || lockSeconds > 0}
            className="flex h-10 w-full items-center justify-center gap-2 rounded-md bg-primary text-xs font-semibold text-primary-foreground shadow-2xs transition hover:bg-primary-hover disabled:opacity-50"
          >
            {busy ? (
              <>
                <Loader2 size={14} className="animate-spin" /> Memverifikasi...
              </>
            ) : (
              <>
                <Lock size={14} /> Masuk
              </>
            )}
          </button>
        </form>

        <p className="border-t border-border-subtle pt-3 text-center text-[11px] text-subtle-foreground">
          Sesi login tersimpan otomatis di perangkat ini & diproteksi RLS Supabase.
        </p>
      </div>
    </div>
  );
}

import { StrictMode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { ThermalPrintApp } from './apps/ThermalPrintApp';
import { AuthGate } from './components/AuthGate';
import { useSupabaseRealtime } from './hooks/useSupabaseRealtime';
import { useFinanceStore } from './store/useFinanceStore';
import './index.css';

function ProtectedThermalApp() {
  useSupabaseRealtime();
  const { integration, authEmail, authReady, theme } = useFinanceStore();
  const hasSupabaseConfig = Boolean(
    integration.supabaseUrl.trim() && integration.supabaseAnonKey.trim()
  );
  const isOfflineAuthenticatedDevice =
    typeof navigator !== 'undefined' &&
    navigator.onLine === false &&
    Boolean(integration.syncedForUserId);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
  }, [theme]);

  if (hasSupabaseConfig && !authReady) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-50 text-zinc-500">
        <div className="flex items-center gap-2.5 rounded-xl border border-zinc-200 bg-white px-4 py-3 text-xs font-medium shadow-2xs">
          <span className="h-2 w-2 rounded-full bg-blue-600 animate-pulse" />
          Memeriksa sesi akun...
        </div>
      </div>
    );
  }

  if (hasSupabaseConfig && !authEmail && !isOfflineAuthenticatedDevice) {
    return <AuthGate />;
  }

  return <ThermalPrintApp />;
}

createRoot(document.getElementById('thermal-root')!).render(
  <StrictMode>
    <ProtectedThermalApp />
  </StrictMode>
);

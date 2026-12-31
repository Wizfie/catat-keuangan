import {
  CalendarClock,
  Check,
  ChevronDown,
  CloudDownload,
  CloudUpload,
  Copy,
  Loader2,
  LogOut,
  Radio,
  ShieldCheck,
  Smartphone,
  Sparkles,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { InfoTooltip } from '../components/InfoTooltip';
import { Select } from '../components/Select';
import {
  clearQueuedUpsertsAfterFullPush,
  flushOfflineQueue,
  hasPendingOfflineOps,
} from '../services/offlineSyncQueue';
import {
  getSupabaseSession,
  pullStateFromSupabase,
  pushStateToSupabase,
  signInSupabase,
  signOutSupabase,
} from '../services/supabaseSync';
import { useFinanceStore } from '../store/useFinanceStore';
import { computeWeeklySpending } from '../utils/financeCalc';
import { formatCompactIDR, formatIDR, formatPeriodRangeLabel } from '../utils/format';

export function TelegramSyncView() {
  const {
    wallets,
    categories,
    transactions,
    budgets,
    reminders,
    selectedMonth,
    monthCutoffDay,
    setMonthCutoffDay,
    integration,
    authEmail,
    realtimeStatus,
    realtimeMessage,
    updateIntegration,
    replaceAllData,
    setMobileSheetOpen,
  } = useFinanceStore();

  const [authInputEmail, setAuthInputEmail] = useState('');
  const [authInputPassword, setAuthInputPassword] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authFeedback, setAuthFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const weekly = useMemo(() => computeWeeklySpending(transactions), [transactions]);
  const weeklyMax = useMemo(() => Math.max(...weekly.daily.map((d) => d.amount), 1), [weekly]);
  const [widgetTheme, setWidgetTheme] = useState<'light' | 'dark'>('light');
  const cutoffOptions = useMemo(
    () =>
      Array.from({ length: 28 }, (_, i) => {
        const d = i + 1;
        const suffix = d === 1 ? ' (Awal bulan / kalender)' : d === 25 ? ' (Umum tanggal gajian)' : '';
        return { value: String(d), label: `Tanggal ${d}${suffix}` };
      }),
    []
  );

  const [syncBusy, setSyncBusy] = useState(false);
  const [syncStatus, setSyncStatus] = useState<string | null>(null);
  const [widgetToken, setWidgetToken] = useState('');
  const [copiedWidget, setCopiedWidget] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [showTechDetails, setShowTechDetails] = useState(false);
  const [serverSecrets, setServerSecrets] = useState<{
    telegramBotToken: boolean;
    telegramWebhookSecret: boolean;
    allowedChatIds: boolean;
    geminiApiKey: boolean;
    ariaRouterApiKey?: boolean;
    ocrSpaceApiKey: boolean;
    linked: boolean;
    linkedChatId: string | null;
    linkedUsername: string | null;
  } | null>(null);
  const [checkingSecrets, setCheckingSecrets] = useState(false);
  const [secretsCheckErr, setSecretsCheckErr] = useState<string | null>(null);
  const hasEnvUrl = Boolean((import.meta.env.VITE_SUPABASE_URL ?? '').trim());
  const hasEnvAnon = Boolean((import.meta.env.VITE_SUPABASE_ANON_KEY ?? '').trim());
  const hasLegacyGemini = Boolean(integration.geminiApiKey.trim());
  const hasLegacyTg = Boolean(integration.telegramBotToken.trim() || integration.telegramChatId.trim());

  const fetchServerSecretStatus = async () => {
    const baseUrl = (integration.supabaseUrl || import.meta.env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
    if (!baseUrl || !authEmail) {
      setServerSecrets(null);
      return;
    }
    setCheckingSecrets(true);
    setSecretsCheckErr(null);
    try {
      const session = await getSupabaseSession(integration);
      if (!session?.access_token) {
        setServerSecrets(null);
        return;
      }
      const res = await fetch(`${baseUrl}/functions/v1/telegram-bot`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      if (!res.ok) throw new Error(`Status ${res.status}`);
      const json = (await res.json()) as NonNullable<typeof serverSecrets>;
      setServerSecrets(json);
    } catch {
      setSecretsCheckErr('Gagal cek status secrets server.');
    } finally {
      setCheckingSecrets(false);
    }
  };

  useEffect(() => {
    if (authEmail) {
      void fetchServerSecretStatus();
    } else {
      setServerSecrets(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authEmail]);

  const handleCopyIosWidget = async () => {
    const appOrigin =
      typeof window !== 'undefined'
        ? `${window.location.origin}${window.location.pathname.replace(/\/$/, '')}`
        : 'https://username.github.io/catatan-keuangan';
    const fnBase = integration.supabaseUrl.trim()
      ? `${integration.supabaseUrl.trim().replace(/\/+$/, '')}/functions/v1/widget-summary`
      : 'https://PROJECT_REF.supabase.co/functions/v1/widget-summary';
    const tok = widgetToken.trim() || 'GANTI_DENGAN_WIDGET_TOKEN_ANDA';

    const snippet = `// DompetKu iOS Widget (Scriptable) — Monitor Pengeluaran Minggu Ini + Catat Cepat
const CONFIG = {
  APP_URL: "${appOrigin}",
  WIDGET_API_URL: "${fnBase}",
  WIDGET_TOKEN: "${tok}",
};
// Panduan lengkap & skrip penuh tersedia di file ios-widget/dompetku-widget.js pada repository.`;

    await navigator.clipboard.writeText(snippet);
    setCopiedWidget(true);
    setTimeout(() => setCopiedWidget(false), 2000);
  };

  const handlePushSupabase = async () => {
    setSyncBusy(true);
    const res = await pushStateToSupabase(integration, {
      wallets,
      categories,
      transactions,
      budgets,
      reminders,
    });
    if (res.ok) {
      clearQueuedUpsertsAfterFullPush();
      updateIntegration({ lastSyncedAt: new Date().toISOString() });
    }
    setSyncStatus(res.message);
    setSyncBusy(false);
  };

  const handlePullSupabase = async () => {
    setSyncBusy(true);
    if (hasPendingOfflineOps()) {
      const flushRes = await flushOfflineQueue(integration, () => ({
        wallets,
        categories,
        transactions,
        budgets,
        reminders,
      }));
      if (!flushRes.ok) {
        setSyncStatus(
          `Pull dibatalkan agar perubahan offline tidak tertimpa: ${flushRes.message ?? 'masih offline'}`
        );
        setSyncBusy(false);
        return;
      }
    }
    const res = await pullStateFromSupabase(integration);
    if (res.ok && res.data) {
      replaceAllData(res.data);
      updateIntegration({ lastSyncedAt: new Date().toISOString() });
    }
    setSyncStatus(res.message);
    setSyncBusy(false);
  };

  const handleSignIn = async () => {
    if (!authInputEmail.trim() || !authInputPassword) {
      setAuthFeedback({ ok: false, text: 'Isi email dan password Supabase terlebih dahulu.' });
      return;
    }
    setAuthBusy(true);
    setAuthFeedback(null);
    const res = await signInSupabase(integration, authInputEmail, authInputPassword);
    setAuthFeedback({ ok: res.ok, text: res.message });
    setSyncStatus(res.message);
    setAuthInputPassword('');
    if (res.ok && res.session?.user) {
      updateIntegration({ supabaseUserId: res.session.user.id, syncEnabled: true });
    }
    setAuthBusy(false);
  };

  const handleSignOut = async () => {
    if (hasPendingOfflineOps()) {
      const ok = window.confirm(
        'Masih ada perubahan offline yang belum terkirim ke Supabase. Tetap keluar dari akun?'
      );
      if (!ok) return;
    }
    setAuthBusy(true);
    const res = await signOutSupabase(integration);
    if (res.ok) {
      updateIntegration({ syncedForUserId: undefined });
      setAuthFeedback(null);
    } else {
      setAuthFeedback({ ok: false, text: res.message });
    }
    setSyncStatus(res.message);
    setAuthBusy(false);
  };

  const handleCopyLinkCommand = async () => {
    if (!integration.supabaseUserId) return;
    await navigator.clipboard.writeText(`/link ${integration.supabaseUserId}`);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 1800);
  };

  const inputCls =
    'h-9 w-full rounded-md border border-zinc-200 bg-white px-3 text-xs text-zinc-900 shadow-2xs outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15';

  return (
    <div className="space-y-4">
      {/* Primary Sync & Account Card (clean everyday view) */}
      <section className="rounded-xl border border-zinc-200 bg-white p-5 shadow-2xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <h3 className="text-sm font-semibold text-zinc-950">Integrasi & Cloud Sync</h3>
            <InfoTooltip
              align="left"
              text="Opsional. Data utama tersimpan lokal di browser; backend webhook & schema tersedia di supabase/schema.sql dan supabase/functions/telegram-bot."
            />
          </div>
          <span
            className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[10px] font-medium ${
              realtimeStatus === 'live'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                : realtimeStatus === 'error'
                  ? 'border-rose-200 bg-rose-50 text-rose-700'
                  : realtimeStatus === 'connecting' || realtimeStatus === 'syncing'
                    ? 'border-blue-200 bg-blue-50 text-blue-700'
                    : 'border-zinc-200 bg-zinc-50 text-zinc-500'
            }`}
          >
            <Radio size={11} className={realtimeStatus === 'live' ? 'animate-pulse' : ''} />
            {realtimeStatus === 'live'
              ? 'Realtime Live'
              : realtimeStatus === 'error'
                ? 'Error'
                : realtimeStatus === 'connecting'
                  ? 'Menyambungkan...'
                  : realtimeStatus === 'syncing'
                    ? 'Sinkronisasi...'
                    : 'Offline / Lokal'}
          </span>
        </div>

        {/* Supabase Auth Box (required for strict RLS + Realtime) */}
        <div className="rounded-lg border border-zinc-200 bg-zinc-50/60 p-3 space-y-2">
          {authEmail ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 text-xs">
                <p className="font-semibold text-zinc-900 truncate">Masuk sebagai {authEmail}</p>
                <p className="text-[11px] text-zinc-500">
                  Realtime Sync aktif otomatis saat online.
                </p>
              </div>
              <button
                type="button"
                disabled={authBusy}
                onClick={handleSignOut}
                className="inline-flex h-7 items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-2.5 text-[11px] font-medium text-zinc-700 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50"
              >
                <LogOut size={12} /> Keluar
              </button>
            </div>
          ) : (
            <>
              <p className="text-[11px] font-medium text-zinc-600">
                Login Supabase Auth (wajib agar RLS & Realtime berjalan aman)
              </p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <input
                  type="email"
                  value={authInputEmail}
                  onChange={(e) => setAuthInputEmail(e.target.value)}
                  placeholder="Email akun Supabase"
                  className={inputCls}
                />
                <input
                  type="password"
                  value={authInputPassword}
                  onChange={(e) => setAuthInputPassword(e.target.value)}
                  placeholder="Password"
                  className={inputCls}
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={authBusy}
                  onClick={() => handleSignIn()}
                  className="h-8 rounded-md bg-blue-600 px-3 text-xs font-medium text-white shadow-2xs hover:bg-blue-700 disabled:opacity-50"
                >
                  {authBusy ? 'Memproses...' : 'Masuk'}
                </button>
              </div>
              {authFeedback && (
                <p
                  className={`rounded-md border px-2.5 py-1.5 text-[11px] font-medium ${
                    authFeedback.ok
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                      : 'border-rose-200 bg-rose-50 text-rose-700'
                  }`}
                >
                  {authFeedback.text}
                </p>
              )}
            </>
          )}
        </div>

        {realtimeMessage && (
          <div
            className={`rounded-md border px-3 py-2 text-[11px] ${
              realtimeStatus === 'error'
                ? 'border-rose-200 bg-rose-50/70 text-rose-700'
                : 'border-zinc-200 bg-zinc-50/70 text-zinc-600'
            }`}
          >
            {realtimeMessage}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={syncBusy}
            onClick={handlePushSupabase}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-3 text-xs font-medium text-white shadow-2xs hover:bg-blue-700 disabled:opacity-50"
          >
            <CloudUpload size={13} /> Push ke Supabase
          </button>
          <button
            type="button"
            disabled={syncBusy}
            onClick={handlePullSupabase}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-800 shadow-2xs hover:bg-zinc-50 disabled:opacity-50"
          >
            <CloudDownload size={13} /> Pull dari Supabase
          </button>
          {integration.lastSyncedAt && (
            <span className="text-[11px] text-zinc-400">
              Terakhir sync: {new Date(integration.lastSyncedAt).toLocaleString('id-ID')}
            </span>
          )}
        </div>

        {syncStatus && (
          <div className="rounded-lg border border-zinc-200 bg-zinc-900 px-3 py-2 text-xs font-medium text-white">
            {syncStatus}
          </div>
        )}
      </section>

      {/* Everyday Cutoff Setting */}
      <section className="rounded-xl border border-border bg-card p-5 shadow-2xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <CalendarClock size={15} className="text-primary" />
            <h3 className="text-sm font-semibold text-foreground">Pengaturan Cutoff Bulanan</h3>
            <InfoTooltip
              align="left"
              text="Tentukan tanggal awal siklus bulanan (misal tanggal gajian 25). Periode Desember 2026 dengan cutoff 25 mencakup 25 Nov – 24 Des 2026."
            />
          </div>
          <span className="rounded-md border border-primary-soft-border bg-primary-soft px-2 py-0.5 text-[11px] font-medium text-primary-soft-foreground">
            {formatPeriodRangeLabel(selectedMonth, monthCutoffDay)}
          </span>
        </div>
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
          <div className="sm:w-64">
            <Select
              value={String(monthCutoffDay)}
              onChange={(v) => {
                const day = Number(v);
                setMonthCutoffDay(day);
                setSyncStatus(`Cutoff bulanan diubah ke tanggal ${day}.`);
              }}
              ariaLabel="Tanggal cutoff bulanan"
              options={cutoffOptions}
            />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {[1, 15, 20, 25, 28].map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => {
                  setMonthCutoffDay(d);
                  setSyncStatus(`Cutoff bulanan diubah ke tanggal ${d}.`);
                }}
                className={`h-8 rounded-md border px-2.5 text-xs font-medium transition ${
                  monthCutoffDay === d
                    ? 'border-primary bg-primary-soft text-primary-soft-foreground'
                    : 'border-border bg-card text-foreground hover:bg-muted'
                }`}
              >
                Tgl {d}
              </button>
            ))}
          </div>
        </div>
        <p className="text-[11px] text-muted-foreground">
          Berlaku untuk ringkasan Beranda, Budget, Analitik, filter Riwayat Transaksi, dan Export laporan. Tersimpan otomatis di browser Anda.
        </p>
      </section>

      {/* Collapsible Technical Details & Initial Setup (closed by default) */}
      <section className="rounded-xl border border-border bg-card shadow-2xs overflow-hidden">
        <button
          type="button"
          onClick={() => setShowTechDetails((v) => !v)}
          aria-expanded={showTechDetails}
          className="flex w-full items-center justify-between gap-3 px-5 py-3.5 text-left transition hover:bg-muted"
        >
          <div className="min-w-0">
            <p className="text-sm font-semibold text-foreground">Detail Teknis / Setup</p>
            <p className="truncate text-[11px] text-muted-foreground">
              Env & Secrets server, UUID/tautan Bot Telegram, AI Baca Struk, dan preview iOS Widget
            </p>
          </div>
          <ChevronDown
            size={16}
            className={`shrink-0 text-muted-foreground transition-transform duration-200 ${
              showTechDetails ? 'rotate-180' : ''
            }`}
          />
        </button>

        {showTechDetails && (
          <div className="space-y-4 border-t border-border-subtle p-5">
            <div className="rounded-lg border border-zinc-200 bg-zinc-50/60 p-3.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-900">
                  <Sparkles size={14} className="text-blue-600" /> AI Baca Struk (Gemini → DeepSeek → OCR)
                  <InfoTooltip
                    align="left"
                    text="Semua API key disimpan aman hanya di Supabase Edge Functions Secrets. Web app & bot memakai urutan: Gemini AI → DeepSeek Vision (Aria Router) → OCR gratis."
                  />
                </div>
                <span
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-medium ${
                    hasLegacyGemini
                      ? 'border-amber-200 bg-amber-50 text-amber-700'
                      : 'border-emerald-200 bg-emerald-50 text-emerald-700'
                  }`}
                >
                  <ShieldCheck size={11} />
                  {hasLegacyGemini ? 'Key Lokal Ada' : 'Server Secrets / OCR Lokal'}
                </span>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {[
                  { label: 'GEMINI_API_KEY', value: serverSecrets?.geminiApiKey },
                  { label: 'ARIA_ROUTER_API_KEY', value: serverSecrets?.ariaRouterApiKey },
                  { label: 'OCR_SPACE_API_KEY', value: serverSecrets?.ocrSpaceApiKey },
                ].map((item) => (
                  <div
                    key={item.label}
                    className="flex items-center justify-between gap-2 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-[11px]"
                  >
                    <code className="truncate text-zinc-600">{item.label}</code>
                    <span
                      className={`shrink-0 rounded-md border px-2 py-0.5 text-[10px] font-medium ${
                        item.value === true
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                          : item.value === false
                            ? 'border-rose-200 bg-rose-50 text-rose-700'
                            : 'border-zinc-200 bg-zinc-50 text-zinc-500'
                      }`}
                    >
                      {item.value === true ? 'Terisi' : item.value === false ? 'Belum diset' : 'Login dulu'}
                    </span>
                  </div>
                ))}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-500">
                <span>Saat login Supabase, web app otomatis memakai AI server (receipt-ai) tanpa expose key, lalu fallback Tesseract.js jika offline.</span>
                {hasLegacyGemini && (
                  <button
                    type="button"
                    onClick={() => updateIntegration({ geminiApiKey: '' })}
                    className="shrink-0 font-medium text-rose-600 hover:underline"
                  >
                    Hapus key browser
                  </button>
                )}
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center gap-1.5">
                <h4 className="text-xs font-semibold text-zinc-700">1. Environment Supabase Frontend</h4>
                <InfoTooltip
                  align="left"
                  text="Jalankan supabase/schema.sql di SQL Editor Supabase (termasuk blok Realtime di bagian bawah), lalu login dengan akun Supabase Auth agar RLS dan Auto-Sync Realtime aktif."
                />
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {[
                  { label: 'VITE_SUPABASE_URL', ok: hasEnvUrl || Boolean(integration.supabaseUrl.trim()), viaEnv: hasEnvUrl },
                  { label: 'VITE_SUPABASE_ANON_KEY', ok: hasEnvAnon || Boolean(integration.supabaseAnonKey.trim()), viaEnv: hasEnvAnon },
                ].map((item) => (
                  <div
                    key={item.label}
                    className="flex items-center justify-between gap-2 rounded-lg border border-zinc-200 bg-zinc-50/60 px-3 py-2 text-[11px]"
                  >
                    <code className="truncate text-zinc-600">{item.label}</code>
                    <span
                      className={`shrink-0 rounded-md border px-2 py-0.5 text-[10px] font-medium ${
                        item.ok
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                          : 'border-rose-200 bg-rose-50 text-rose-700'
                      }`}
                    >
                      {item.ok ? (item.viaEnv ? 'Terisi (Env)' : 'Terisi') : 'Belum diisi'}
                    </span>
                  </div>
                ))}
              </div>
              {authEmail && integration.supabaseUserId && (
                <p className="truncate font-mono text-[11px] text-zinc-500">
                  UUID Akun: <span className="text-zinc-900">{integration.supabaseUserId}</span>
                </p>
              )}
            </div>

            <div className="space-y-2.5 border-t border-zinc-100 pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <h4 className="text-xs font-semibold text-zinc-700">2. Bot Telegram (Alert & Webhook)</h4>
                  <InfoTooltip
                    align="left"
                    text="Token & webhook secret disimpan aman di Supabase Edge Functions Secrets agar tidak pernah terekspos di browser."
                  />
                </div>
                <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700">
                  <ShieldCheck size={11} /> Dikelola di Supabase Secrets
                </span>
              </div>

              <div className="rounded-lg border border-zinc-200 bg-zinc-50/60 p-3 space-y-2.5 text-[11px] text-zinc-600">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {[
                    { label: 'TELEGRAM_BOT_TOKEN', value: serverSecrets?.telegramBotToken },
                    { label: 'TELEGRAM_WEBHOOK_SECRET', value: serverSecrets?.telegramWebhookSecret },
                    { label: 'ALLOWED_TELEGRAM_CHAT_IDS', value: serverSecrets?.allowedChatIds },
                    {
                      label: 'Tautan Akun Telegram',
                      value: serverSecrets?.linked,
                      okText: serverSecrets?.linkedUsername
                        ? `Tertaut (@${serverSecrets.linkedUsername})`
                        : 'Tertaut',
                      failText: 'Belum ditautkan',
                    },
                  ].map((item) => (
                    <div
                      key={item.label}
                      className="flex items-center justify-between gap-2 rounded-lg border border-zinc-200 bg-white px-3 py-1.5"
                    >
                      <code className="truncate text-zinc-600">{item.label}</code>
                      <span
                        className={`shrink-0 rounded-md border px-2 py-0.5 text-[10px] font-medium ${
                          item.value === true
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                            : item.value === false
                              ? 'border-amber-200 bg-amber-50 text-amber-700'
                              : 'border-zinc-200 bg-zinc-50 text-zinc-500'
                        }`}
                      >
                        {item.value === true
                          ? item.okText ?? 'Terisi'
                          : item.value === false
                            ? item.failText ?? 'Belum diset'
                            : 'Login dulu'}
                      </span>
                    </div>
                  ))}
                </div>

                {authEmail && (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      disabled={checkingSecrets}
                      onClick={() => void fetchServerSecretStatus()}
                      className="inline-flex h-7 items-center gap-1 rounded-md border border-zinc-200 bg-white px-2.5 text-[11px] font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50"
                    >
                      {checkingSecrets ? <Loader2 size={11} className="animate-spin" /> : <Radio size={11} />}
                      Cek Status Ulang
                    </button>
                    {secretsCheckErr && <span className="text-rose-600">{secretsCheckErr}</span>}
                  </div>
                )}

                {hasLegacyTg && (
                  <div className="flex items-center justify-between gap-2 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-amber-800">
                    <span>Masih ada token/chat ID lama tersimpan di browser ini.</span>
                    <button
                      type="button"
                      onClick={() => updateIntegration({ telegramBotToken: '', telegramChatId: '' })}
                      className="shrink-0 font-semibold text-rose-600 hover:underline"
                    >
                      Hapus
                    </button>
                  </div>
                )}
                {integration.supabaseUserId && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                    <span className="truncate">
                      Tautkan di chat bot: <code className="text-zinc-900">/link {integration.supabaseUserId}</code>
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopyLinkCommand()}
                      className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-zinc-200 bg-white px-2.5 text-[11px] font-medium text-zinc-800 hover:bg-zinc-50"
                    >
                      {copiedLink ? <Check size={12} className="text-emerald-600" /> : <Copy size={12} />}
                      {copiedLink ? 'Tersalin!' : 'Salin /link'}
                    </button>
                  </div>
                )}
              </div>
            </div>

            <div className="space-y-3 border-t border-zinc-100 pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <h4 className="flex items-center gap-1.5 text-xs font-semibold text-zinc-700">
                    <Smartphone size={13} className="text-blue-600" /> 3. iOS Home Screen Widget (Scriptable)
                  </h4>
                  <InfoTooltip
                    align="left"
                    text="Widget iPhone menampilkan Monitor Pengeluaran Minggu Ini (Sen–Min) & tombol Catat Cepat (?action=add). Deploy Edge Function supabase/functions/widget-summary lalu tempel ios-widget/dompetku-widget.js di app Scriptable."
                  />
                </div>
                <div className="inline-flex rounded-md bg-zinc-100 p-0.5 text-[11px] font-medium">
                  <button
                    type="button"
                    onClick={() => setWidgetTheme('light')}
                    className={`rounded-sm px-2 py-0.5 ${
                      widgetTheme === 'light' ? 'bg-white text-zinc-950 shadow-2xs' : 'text-zinc-500'
                    }`}
                  >
                    Light
                  </button>
                  <button
                    type="button"
                    onClick={() => setWidgetTheme('dark')}
                    className={`rounded-sm px-2 py-0.5 ${
                      widgetTheme === 'dark' ? 'bg-white text-zinc-950 shadow-2xs' : 'text-zinc-500'
                    }`}
                  >
                    Dark
                  </button>
                </div>
              </div>

          {/* Live Preview of Small & Medium iOS Widgets */}
          <div
            data-preserve-theme="true"
            className={`flex flex-wrap items-start gap-3 rounded-xl border p-3.5 transition-colors ${
              widgetTheme === 'dark'
                ? 'border-zinc-800 bg-zinc-900'
                : 'border-zinc-200 bg-zinc-100/80'
            }`}
          >
            {/* Small Widget Preview */}
            <button
              type="button"
              onClick={() => setMobileSheetOpen(true)}
              className={`flex h-[156px] w-[156px] flex-col justify-between rounded-[22px] border p-3 text-left shadow-xs transition active:scale-[0.98] ${
                widgetTheme === 'dark'
                  ? 'border-zinc-800 bg-zinc-950 text-zinc-50'
                  : 'border-zinc-200 bg-white text-zinc-950'
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-[11px] font-semibold text-blue-600">DompetKu</span>
                <span
                  className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                    widgetTheme === 'dark' ? 'bg-zinc-900 text-zinc-400' : 'bg-zinc-100 text-zinc-500'
                  }`}
                >
                  Mgg Ini
                </span>
              </div>
              <div>
                <p className="text-lg font-bold tracking-tight tabular-nums">
                  {formatCompactIDR(weekly.thisWeekTotal)}
                </p>
                <p
                  className={`mt-0.5 text-[10px] font-medium ${
                    weekly.deltaPercent !== null && weekly.deltaPercent > 0
                      ? 'text-rose-500'
                      : 'text-emerald-600'
                  }`}
                >
                  {weekly.deltaPercent !== null
                    ? `${weekly.deltaPercent > 0 ? '+' : ''}${weekly.deltaPercent}% vs mgg lalu`
                    : `${weekly.txCount} transaksi`}
                </p>
              </div>
              <div
                className={`w-full rounded-md py-1 text-center text-[11px] font-semibold text-blue-600 ${
                  widgetTheme === 'dark' ? 'bg-blue-950' : 'bg-blue-50'
                }`}
              >
                + Catat Cepat
              </div>
            </button>

            {/* Medium Widget Preview */}
            <div
              onClick={() => setMobileSheetOpen(true)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => e.key === 'Enter' && setMobileSheetOpen(true)}
              className={`flex h-[156px] w-full max-w-[324px] cursor-pointer flex-col justify-between rounded-[22px] border p-3.5 shadow-xs transition active:scale-[0.99] ${
                widgetTheme === 'dark'
                  ? 'border-zinc-800 bg-zinc-950 text-zinc-50'
                  : 'border-zinc-200 bg-white text-zinc-950'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] font-semibold text-blue-600">DompetKu</span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                      widgetTheme === 'dark' ? 'bg-zinc-900 text-zinc-400' : 'bg-zinc-100 text-zinc-500'
                    }`}
                  >
                    Minggu Ini
                  </span>
                </div>
                <span className="rounded-md bg-blue-600 px-2 py-0.5 text-[10px] font-semibold text-white">
                  + Catat Cepat
                </span>
              </div>

              <div className="flex items-end justify-between gap-2">
                <div className="min-w-0">
                  <p className={`text-[10px] ${widgetTheme === 'dark' ? 'text-zinc-400' : 'text-zinc-500'}`}>
                    Pengeluaran
                  </p>
                  <p className="text-lg font-bold tracking-tight tabular-nums">
                    {formatIDR(weekly.thisWeekTotal)}
                  </p>
                  <p className="text-[10px] font-medium">
                    <span
                      className={
                        weekly.deltaPercent !== null && weekly.deltaPercent > 0
                          ? 'text-rose-500'
                          : 'text-emerald-600'
                      }
                    >
                      {weekly.deltaPercent !== null
                        ? `${weekly.deltaPercent > 0 ? '+' : ''}${weekly.deltaPercent}% vs mgg lalu`
                        : `${weekly.txCount} trx`}
                    </span>
                  </p>
                </div>

                <div className="flex items-end gap-1.5 shrink-0">
                  {weekly.daily.map((d) => {
                    const h = d.amount > 0 ? Math.max(8, Math.round((d.amount / weeklyMax) * 34)) : 6;
                    const barLabel =
                      d.amount === 0
                        ? ''
                        : d.amount >= 1_000_000
                          ? `${(d.amount / 1_000_000).toFixed(1).replace('.0', '')}jt`
                          : d.amount >= 1_000
                            ? `${Math.round(d.amount / 1_000)}k`
                            : String(Math.round(d.amount));
                    return (
                      <div key={d.date} className="flex flex-col items-center gap-0.5">
                        {barLabel && (
                          <span
                            className={`text-[8px] leading-none tabular-nums ${
                              d.isToday
                                ? 'font-bold text-blue-600'
                                : widgetTheme === 'dark'
                                  ? 'text-zinc-400'
                                  : 'text-zinc-500'
                            }`}
                          >
                            {barLabel}
                          </span>
                        )}
                        <div
                          className={`w-3 rounded-[3px] ${
                            d.isToday
                              ? 'bg-blue-600'
                              : widgetTheme === 'dark'
                                ? 'bg-blue-950'
                                : 'bg-blue-100'
                          }`}
                          style={{ height: `${h}px` }}
                        />
                        <span
                          className={`text-[9px] leading-none ${
                            d.isToday
                              ? 'font-bold text-blue-600'
                              : widgetTheme === 'dark'
                                ? 'text-zinc-500'
                                : 'text-zinc-400'
                          }`}
                        >
                          {d.dayLabel.slice(0, 2)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <input
              type="password"
              value={widgetToken}
              onChange={(e) => setWidgetToken(e.target.value)}
              placeholder="WIDGET_TOKEN (opsional, untuk pre-fill config)"
              className="h-9 flex-1 min-w-[200px] rounded-md border border-zinc-200 bg-white px-3 text-xs text-zinc-900 shadow-2xs outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15"
            />
            <button
              type="button"
              onClick={handleCopyIosWidget}
              className="inline-flex h-9 items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-800 shadow-2xs hover:bg-zinc-50"
            >
              {copiedWidget ? <Check size={13} className="text-emerald-600" /> : <Copy size={13} />}
              {copiedWidget ? 'Tersalin' : 'Copy Config Widget iOS'}
            </button>
          </div>
          </div>
        </div>
        )}
      </section>
    </div>
  );
}

import {
  AlertTriangle,
  BarChart3,
  Bell,
  Bot,
  BriefcaseBusiness,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  FileDown,
  LayoutDashboard,
  ListOrdered,
  Menu,
  Moon,
  Plus,
  Printer,
  ShieldAlert,
  Sun,
  Tags,
  Wallet,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AuthGate } from './components/AuthGate';
import { MobileBottomSheet } from './components/MobileBottomSheet';
import { QuickEntryPanel } from './components/QuickEntryPanel';
import { SyncConflictModal } from './components/SyncConflictModal';
import { TransactionDetailCard } from './components/TransactionDetailCard';
import { InfoTooltip } from './components/InfoTooltip';
import { useSupabaseRealtime } from './hooks/useSupabaseRealtime';
import { loadReceivables, sendReceivablesTelegramAlert } from './services/receivablesSync';
import { readPersistedSupabaseConfig } from './services/supabaseSync';
import { useFinanceStore } from './store/useFinanceStore';
import type { NavTab } from './types/finance';
import { computeBudgetStatuses, computeNetWorth, getActiveReminders } from './utils/financeCalc';
import {
  formatCompactIDR,
  formatIDR,
  formatMonthLabel,
  formatPeriodRangeLabel,
  formatShortMonthLabel,
  getCurrentPeriodMonthKey,
  getTodayDateStr,
  shiftMonth,
} from './utils/format';
import { AnalyticsView } from './views/AnalyticsView';
import { BusinessReviewView } from './views/BusinessReviewView';
import { CategoriesView } from './views/CategoriesView';
import { DashboardView } from './views/DashboardView';
import { RemindersView } from './views/RemindersView';
import { ThermalPrintApp } from './apps/ThermalPrintApp';
import { ReportsView } from './views/ReportsView';
import { TelegramSyncView } from './views/TelegramSyncView';
import { TransactionsView } from './views/TransactionsView';
import { WalletsView } from './views/WalletsView';

const NAV_ITEMS: Array<{ id: NavTab; label: string; shortLabel: string; icon: typeof LayoutDashboard }> = [
  { id: 'dashboard', label: 'Beranda', shortLabel: 'Beranda', icon: LayoutDashboard },
  { id: 'transactions', label: 'Transaksi', shortLabel: 'Transaksi', icon: ListOrdered },
  { id: 'wallets', label: 'Dompet & Net Worth', shortLabel: 'Dompet', icon: Wallet },
  { id: 'budgets', label: 'Budget & Alert', shortLabel: 'Budget', icon: ShieldAlert },
  { id: 'analytics', label: 'Chart & Analitik', shortLabel: 'Analitik', icon: BarChart3 },
  { id: 'categories', label: 'Kategori & Sub', shortLabel: 'Kategori', icon: Tags },
  { id: 'reminders', label: 'Pengingat', shortLabel: 'Pengingat', icon: CalendarClock },
  { id: 'reports', label: 'Export Report', shortLabel: 'Export', icon: FileDown },
  { id: 'telegram', label: 'Bot Telegram & Sync', shortLabel: 'Bot & Sync', icon: Bot },
];

const UTILITY_NAV_ITEMS: Array<{ id: NavTab; label: string; shortLabel: string; icon: typeof LayoutDashboard }> = [
  { id: 'business', label: 'Rekap Usaha', shortLabel: 'Rekap Usaha', icon: BriefcaseBusiness },
  { id: 'thermal', label: 'Cetak Struk Thermal', shortLabel: 'Cetak Struk', icon: Printer },
];

export default function App() {
  const {
    activeTab,
    setActiveTab,
    selectedMonth,
    setSelectedMonth,
    monthCutoffDay,
    theme,
    toggleTheme,
    setIsMobileLayout,
    selectedTransactionId,
    setSelectedTransactionId,
    mobileSheetOpen,
    setMobileSheetOpen,
    wallets,
    budgets,
    transactions,
    categories,
    reminders,
    alerts,
    integration,
    authEmail,
    authReady,
    pendingSyncConflict,
    realtimeStatus,
    realtimeMessage,
    addAlert,
    markAllAlertsRead,
    dismissAlert,
  } = useFinanceStore();

  useSupabaseRealtime();

  const [isDesktop, setIsDesktop] = useState(
    typeof window !== 'undefined' ? window.matchMedia('(min-width: 1024px)').matches : true
  );
  const [rightPaneTab, setRightPaneTab] = useState<'entry' | 'insights'>('entry');
  const [alertPopoverOpen, setAlertPopoverOpen] = useState(false);
  const [monthPickerOpen, setMonthPickerOpen] = useState(false);
  const [pickerYear, setPickerYear] = useState(() => Number(selectedMonth.slice(0, 4)) || new Date().getFullYear());
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [dismissedLoginBanner, setDismissedLoginBanner] = useState(false);
  const hasSupabaseConfig = Boolean(integration.supabaseUrl.trim() && integration.supabaseAnonKey.trim());

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', theme === 'dark' ? '#09090b' : '#2563eb');
    }
  }, [theme]);

  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const sync = () => {
      setIsDesktop(mq.matches);
      setIsMobileLayout(!mq.matches);
    };
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, [setIsMobileLayout]);

  // Handle deep-link quick actions from iOS Widget / PWA Shortcuts (?action=add, ?tab=...)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const action = params.get('action');
    const tab = params.get('tab') as NavTab | null;

    if (tab && NAV_ITEMS.some((n) => n.id === tab)) {
      setActiveTab(tab);
    }

    if (action === 'add' || action === 'scan') {
      if (window.matchMedia('(min-width: 1024px)').matches) {
        setRightPaneTab('entry');
      } else {
        setMobileSheetOpen(true);
      }
    }

    if (action || tab) {
      const cleanUrl = `${window.location.pathname}${window.location.hash}`;
      window.history.replaceState({}, '', cleanUrl);
    }
  }, [setActiveTab, setMobileSheetOpen]);

  const nw = useMemo(() => computeNetWorth(wallets), [wallets]);
  const budgetStatuses = useMemo(
    () => computeBudgetStatuses(budgets, transactions, categories, selectedMonth, monthCutoffDay),
    [budgets, transactions, categories, selectedMonth, monthCutoffDay]
  );
  const currentPeriodKey = getCurrentPeriodMonthKey(new Date(), monthCutoffDay);
  const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
  const dueReminders = useMemo(() => getActiveReminders(reminders), [reminders]);
  const unreadAlerts = alerts.filter((a) => !a.read).length;
  const rcvTgInFlightRef = useRef<Set<string>>(new Set());

  // Auto-check receivable due dates (in-app alert, browser notification, and Telegram alert max 1x/day per item)
  useEffect(() => {
    const NOTIFY_KEY = 'dompetku_rcv_notified_v1';
    const TG_NOTIFY_KEY = 'dompetku_rcv_tg_notified_v1';

    const readDailyMap = (key: string, today: string): Record<string, string> => {
      try {
        const raw = localStorage.getItem(key);
        if (!raw) return {};
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        if (!parsed || typeof parsed !== 'object') return {};
        const pruned: Record<string, string> = {};
        for (const [k, v] of Object.entries(parsed)) {
          if (v === today) pruned[k] = today;
        }
        return pruned;
      } catch {
        return {};
      }
    };

    const writeDailyMap = (key: string, map: Record<string, string>) => {
      try {
        localStorage.setItem(key, JSON.stringify(map));
      } catch {
        // ignore storage quota errors
      }
    };

    const checkDueReceivables = () => {
      const today = getTodayDateStr();
      const dueItems = loadReceivables().filter(
        (item) => item.status !== 'settled' && Boolean(item.dueDate) && item.dueDate! <= today
      );
      if (dueItems.length === 0) return;

      const browserNotified = readDailyMap(NOTIFY_KEY, today);
      let browserNotifiedDirty = false;
      const canNotifyBrowser =
        typeof Notification !== 'undefined' && Notification.permission === 'granted';

      const canSendTelegram = Boolean(readPersistedSupabaseConfig() && authEmail);
      const tgNotified = canSendTelegram ? readDailyMap(TG_NOTIFY_KEY, today) : {};

      for (const item of dueItems) {
        const remaining = Math.max(0, Math.round(item.amount - item.paidAmount));
        if (remaining <= 0) continue;

        const isToday = item.dueDate === today;
        const alertId = `rcv-due-${item.id}-${today}`;
        const title = isToday
          ? `Jatuh Tempo Hari Ini: ${item.counterparty}`
          : `Piutang Lewat Tempo: ${item.counterparty}`;
        const message = isToday
          ? `Sisa tagihan ${formatIDR(remaining)} jatuh tempo hari ini (${item.dueDate}).`
          : `Sisa tagihan ${formatIDR(remaining)} melewati jatuh tempo (${item.dueDate}).`;

        addAlert({
          id: alertId,
          severity: isToday ? 'warning' : 'danger',
          title,
          message,
        });

        if (canNotifyBrowser && browserNotified[item.id] !== today) {
          try {
            new Notification(title, { body: message, tag: alertId });
            browserNotified[item.id] = today;
            browserNotifiedDirty = true;
          } catch {
            // ignore notification errors on unsupported contexts
          }
        }

        if (
          canSendTelegram &&
          tgNotified[item.id] !== today &&
          !rcvTgInFlightRef.current.has(alertId)
        ) {
          rcvTgInFlightRef.current.add(alertId);
          void sendReceivablesTelegramAlert(item.id)
            .then((res) => {
              if (res.ok) {
                const latest = readDailyMap(TG_NOTIFY_KEY, today);
                latest[item.id] = today;
                writeDailyMap(TG_NOTIFY_KEY, latest);
              }
            })
            .finally(() => {
              rcvTgInFlightRef.current.delete(alertId);
            });
        }
      }

      if (browserNotifiedDirty) {
        writeDailyMap(NOTIFY_KEY, browserNotified);
      }
    };

    checkDueReceivables();

    const onVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        checkDueReceivables();
      }
    };
    window.addEventListener('focus', onVisibilityOrFocus);
    document.addEventListener('visibilitychange', onVisibilityOrFocus);
    return () => {
      window.removeEventListener('focus', onVisibilityOrFocus);
      document.removeEventListener('visibilitychange', onVisibilityOrFocus);
    };
  }, [addAlert, authEmail, hasSupabaseConfig]);

  useEffect(() => {
    if (selectedTransactionId && isDesktop) {
      setRightPaneTab('insights');
    }
  }, [selectedTransactionId, isDesktop]);

  const renderMainView = () => {
    switch (activeTab) {
      case 'dashboard':
        return <DashboardView />;
      case 'transactions':
        return <TransactionsView />;
      case 'wallets':
        return <WalletsView initialSection="wallets" />;
      case 'budgets':
        return <WalletsView initialSection="budgets" />;
      case 'analytics':
        return <AnalyticsView />;
      case 'categories':
        return <CategoriesView />;
      case 'reminders':
        return <RemindersView />;
      case 'reports':
        return <ReportsView />;
      case 'business':
        return <BusinessReviewView />;
      case 'thermal':
        return <ThermalPrintApp embedded />;
      case 'telegram':
        return <TelegramSyncView />;
    }
  };

  const isThermalMode = activeTab === 'thermal' || activeTab === 'business';
  const isOfflineAuthenticatedDevice =
    typeof navigator !== 'undefined' &&
    navigator.onLine === false &&
    Boolean(integration.syncedForUserId);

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

  return (
    <div className="min-h-screen bg-zinc-50 text-zinc-950">
      {/* Minimalist Top Bar */}
      <header className="sticky top-0 z-30 border-b border-zinc-200 bg-white/95 backdrop-blur-xs">
          <div className="mx-auto flex h-14 max-w-[1440px] items-center justify-between gap-1.5 px-2.5 sm:gap-2 sm:px-5">
            {/* Brand */}
            <div className="flex items-center gap-2 min-w-0 sm:gap-2.5">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-white">
                <Wallet size={16} strokeWidth={2} />
              </div>
              <div className="min-w-0 leading-tight">
                <h1 className="truncate text-sm font-semibold tracking-tight text-zinc-950">
                  DompetKu
                </h1>
                <p className="truncate text-[11px] text-zinc-500 tabular-nums">
                  {isDesktop && 'Net Worth '}
                  <span className="font-medium text-blue-600" title={formatIDR(nw.netWorth)}>
                    <span className="sm:hidden">{formatCompactIDR(nw.netWorth)}</span>
                    <span className="hidden sm:inline">{formatIDR(nw.netWorth)}</span>
                  </span>
                </p>
              </div>
            </div>

            {/* Month Switcher (hidden on Thermal Utility mode) */}
            {!isThermalMode && (
            <div className="relative flex shrink-0 items-center rounded-md border border-zinc-200 bg-white p-0.5 shadow-2xs">
              <button
                type="button"
                onClick={() => setSelectedMonth(shiftMonth(selectedMonth, -1))}
                className="flex h-7 w-6 items-center justify-center rounded-sm text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-900 sm:w-7"
                aria-label="Bulan sebelumnya"
              >
                <ChevronLeft size={14} />
              </button>
              <button
                type="button"
                onClick={() => {
                  const opening = !monthPickerOpen;
                  if (opening) {
                    setPickerYear(Number(selectedMonth.slice(0, 4)) || new Date().getFullYear());
                  }
                  setMonthPickerOpen(opening);
                  setAlertPopoverOpen(false);
                }}
                title={`Periode: ${formatPeriodRangeLabel(selectedMonth, monthCutoffDay)} (klik untuk pilih bulan)`}
                className="flex min-w-[54px] flex-col items-center justify-center whitespace-nowrap rounded-sm px-1 py-0.5 text-center transition hover:bg-zinc-100 sm:min-w-[126px] sm:px-1.5"
              >
                <span className="text-xs font-medium leading-tight text-zinc-800">
                  {isDesktop ? formatMonthLabel(selectedMonth) : formatShortMonthLabel(selectedMonth)}
                </span>
                {monthCutoffDay > 1 && (
                  <span className="hidden text-[9px] leading-none text-blue-600 sm:block">
                    {formatPeriodRangeLabel(selectedMonth, monthCutoffDay)}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setSelectedMonth(shiftMonth(selectedMonth, 1))}
                className="flex h-7 w-6 items-center justify-center rounded-sm text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-900 sm:w-7"
                aria-label="Bulan berikutnya"
              >
                <ChevronRight size={14} />
              </button>

              {monthPickerOpen && (
                <div className="absolute left-1/2 top-full z-50 mt-2 w-64 max-w-[90vw] -translate-x-1/2 rounded-xl border border-zinc-200 bg-white p-3 shadow-lg">
                  <div className="mb-2 flex items-center justify-between border-b border-zinc-100 pb-2">
                    <span className="text-xs font-semibold text-zinc-900">Filter Periode</span>
                    <button
                      type="button"
                      onClick={() => setMonthPickerOpen(false)}
                      className="rounded-sm p-0.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
                    >
                      <X size={14} />
                    </button>
                  </div>

                  <div className="mb-2.5 flex items-center justify-between rounded-md border border-zinc-200 bg-zinc-50/70 px-1 py-0.5">
                    <button
                      type="button"
                      onClick={() => setPickerYear((y) => y - 1)}
                      className="flex h-6 w-6 items-center justify-center rounded-sm text-zinc-500 hover:bg-white hover:text-zinc-900"
                      aria-label="Tahun sebelumnya"
                    >
                      <ChevronLeft size={13} />
                    </button>
                    <span className="text-xs font-semibold text-zinc-900 tabular-nums">{pickerYear}</span>
                    <button
                      type="button"
                      onClick={() => setPickerYear((y) => y + 1)}
                      className="flex h-6 w-6 items-center justify-center rounded-sm text-zinc-500 hover:bg-white hover:text-zinc-900"
                      aria-label="Tahun berikutnya"
                    >
                      <ChevronRight size={13} />
                    </button>
                  </div>

                  <div className="grid grid-cols-3 gap-1.5">
                    {MONTH_NAMES.map((mName, idx) => {
                      const mKey = `${pickerYear}-${String(idx + 1).padStart(2, '0')}`;
                      const isSelected = selectedMonth === mKey;
                      const isCurrent = currentPeriodKey === mKey;
                      return (
                        <button
                          key={mKey}
                          type="button"
                          onClick={() => {
                            setSelectedMonth(mKey);
                            setMonthPickerOpen(false);
                          }}
                          className={`h-8 rounded-md border text-xs font-medium transition ${
                            isSelected
                              ? 'border-blue-600 bg-blue-600 text-white'
                              : isCurrent
                                ? 'border-blue-300 bg-blue-50/70 text-blue-700 hover:bg-blue-50'
                                : 'border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50'
                          }`}
                        >
                          {mName}
                        </button>
                      );
                    })}
                  </div>

                  <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-zinc-100 pt-2">
                    <span className="truncate text-[10px] text-zinc-500 tabular-nums">
                      {formatPeriodRangeLabel(selectedMonth, monthCutoffDay)}
                    </span>
                    {selectedMonth !== currentPeriodKey && (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedMonth(currentPeriodKey);
                          setMonthPickerOpen(false);
                        }}
                        className="shrink-0 text-[11px] font-medium text-blue-600 hover:underline"
                      >
                        Periode ini
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
            )}

            {/* Right Controls */}
            <div className="flex shrink-0 items-center gap-1.5">
              {hasSupabaseConfig && (
                <button
                  type="button"
                  onClick={() => setActiveTab('telegram')}
                  title={
                    !authEmail
                      ? 'Belum login akun Supabase — klik untuk masuk agar data tersinkron'
                      : pendingSyncConflict
                        ? 'Konflik sinkronisasi awal — klik untuk memilih'
                        : realtimeMessage ||
                          (realtimeStatus === 'live'
                            ? `Supabase Realtime Live (${authEmail})`
                            : realtimeStatus === 'error'
                              ? 'Sinkronisasi bermasalah'
                              : 'Status sinkronisasi cloud')
                  }
                  className={`${
                    !authEmail || pendingSyncConflict || realtimeStatus === 'error'
                      ? 'inline-flex'
                      : 'hidden sm:inline-flex'
                  } h-8 items-center gap-1.5 rounded-md border px-2 text-[11px] font-medium transition ${
                    !authEmail || pendingSyncConflict
                      ? 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
                      : realtimeStatus === 'live'
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                        : realtimeStatus === 'error'
                          ? 'border-rose-200 bg-rose-50 text-rose-700'
                          : 'border-zinc-200 bg-white text-zinc-600'
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      !authEmail || pendingSyncConflict
                        ? 'bg-amber-500 animate-pulse'
                        : realtimeStatus === 'live'
                          ? 'bg-emerald-500'
                          : realtimeStatus === 'error'
                            ? 'bg-rose-500'
                            : realtimeStatus === 'connecting' || realtimeStatus === 'syncing'
                              ? 'bg-blue-500 animate-pulse'
                              : 'bg-zinc-400'
                    }`}
                  />
                  <span>
                    {!authEmail
                      ? 'Login'
                      : pendingSyncConflict
                        ? 'Sync'
                        : realtimeStatus === 'live'
                          ? 'Live'
                          : realtimeStatus === 'error'
                            ? 'Err'
                            : realtimeStatus === 'connecting' || realtimeStatus === 'syncing'
                              ? 'Sync...'
                              : 'Lokal'}
                  </span>
                </button>
              )}

              {/* Dark / Light Mode Toggle (desktop/tablet header; mobile lives in menu drawer) */}
              <button
                type="button"
                onClick={toggleTheme}
                className="hidden h-8 w-8 items-center justify-center rounded-md border border-zinc-200 bg-white text-zinc-600 shadow-2xs transition hover:bg-zinc-100 hover:text-zinc-950 sm:flex"
                aria-label={theme === 'dark' ? 'Ganti ke Light Mode' : 'Ganti ke Dark Mode'}
                title={theme === 'dark' ? 'Light Mode' : 'Dark Mode'}
              >
                {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
              </button>

              {/* Alerts Bell */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setAlertPopoverOpen((v) => !v);
                    setMonthPickerOpen(false);
                    if (!alertPopoverOpen) markAllAlertsRead();
                  }}
                  className="relative flex h-8 w-8 items-center justify-center rounded-md border border-zinc-200 bg-white text-zinc-600 shadow-2xs transition hover:bg-zinc-100 hover:text-zinc-950"
                  aria-label="Notifikasi & Alert"
                >
                  <Bell size={15} />
                  {unreadAlerts > 0 && (
                    <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-semibold text-white">
                      {unreadAlerts}
                    </span>
                  )}
                </button>

                {alertPopoverOpen && (
                  <div className="absolute right-0 mt-2 w-80 max-w-[90vw] rounded-xl border border-zinc-200 bg-white p-3 shadow-lg z-50">
                    <div className="mb-2 flex items-center justify-between border-b border-zinc-100 pb-2">
                      <span className="text-xs font-semibold text-zinc-900">Notifikasi & Alert</span>
                      <button
                        type="button"
                        onClick={() => setAlertPopoverOpen(false)}
                        className="rounded-sm p-0.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
                      >
                        <X size={14} />
                      </button>
                    </div>
                    {alerts.length === 0 ? (
                      <p className="py-5 text-center text-xs text-zinc-400">Tidak ada peringatan.</p>
                    ) : (
                      <div className="max-h-72 space-y-2 overflow-y-auto">
                        {alerts.map((al) => (
                          <div
                            key={al.id}
                            className={`flex items-start justify-between gap-2 rounded-lg border p-2.5 text-xs ${
                              al.severity === 'danger'
                                ? 'border-rose-200 bg-rose-50/60 text-rose-900'
                                : 'border-amber-200 bg-amber-50/60 text-amber-900'
                            }`}
                          >
                            <div className="min-w-0">
                              <p className="font-semibold">{al.title}</p>
                              <p className="mt-0.5 text-[11px] opacity-85">{al.message}</p>
                            </div>
                            <button
                              type="button"
                              onClick={() => dismissAlert(al.id)}
                              className="shrink-0 opacity-60 hover:opacity-100"
                            >
                              <X size={13} />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Mobile Menu Button (replaces crowded top pill bar) */}
              {!isDesktop && (
                <button
                  type="button"
                  onClick={() => {
                    setAlertPopoverOpen(false);
                    setMobileMenuOpen(true);
                  }}
                  className="relative flex h-8 w-8 items-center justify-center rounded-md border border-zinc-200 bg-white text-zinc-600 shadow-2xs transition hover:bg-zinc-100 hover:text-zinc-950"
                  aria-label="Buka menu navigasi"
                >
                  <Menu size={16} />
                  {integration.syncEnabled && realtimeStatus === 'live' && (
                    <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-emerald-500" />
                  )}
                </button>
              )}
            </div>
          </div>
        </header>

        {/* Unauthenticated Local-Mode Notice (prevents Cloudflare OTP vs Supabase Auth confusion) */}
        {hasSupabaseConfig && !authEmail && !dismissedLoginBanner && activeTab !== 'telegram' && (
          <div className="border-b border-amber-200 bg-amber-50/70">
            <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-2 px-3 py-2 text-xs text-amber-900 sm:px-5">
              <div className="flex items-center gap-2 min-w-0">
                <AlertTriangle size={14} className="shrink-0 text-amber-600" />
                <span className="truncate">
                  Mode lokal — belum login akun Supabase. Login agar data tersinkron otomatis ke cloud.
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setActiveTab('telegram')}
                  className="h-7 rounded-md bg-blue-600 px-2.5 text-[11px] font-semibold text-white hover:bg-blue-700"
                >
                  Masuk Akun
                </button>
                <button
                  type="button"
                  onClick={() => setDismissedLoginBanner(true)}
                  className="rounded-md p-1 text-amber-700/70 hover:bg-amber-100 hover:text-amber-900"
                  aria-label="Tutup pemberitahuan"
                >
                  <X size={13} />
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Body Layout */}
        {isDesktop ? (
          <div
            className={`mx-auto grid max-w-[1440px] gap-5 px-5 py-5 ${
              isThermalMode
                ? 'grid-cols-[216px_minmax(0,1fr)]'
                : 'grid-cols-[216px_minmax(0,1fr)_384px]'
            }`}
          >
            {/* Left Sidebar (shadcn Dashboard style) */}
            <aside className="sticky top-[4.75rem] flex h-[calc(100vh-6rem)] flex-col justify-between">
              <nav className="space-y-0.5">
                <p className="px-2.5 pb-1.5 text-[11px] font-medium text-zinc-400">Menu</p>
                {NAV_ITEMS.map((item) => {
                  const Icon = item.icon;
                  const active = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setActiveTab(item.id)}
                      className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-xs font-medium transition ${
                        active
                          ? 'bg-blue-50 text-blue-700 font-semibold'
                          : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-950'
                      }`}
                    >
                      <Icon size={15} strokeWidth={active ? 2.1 : 1.8} />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}

                <div className="mt-4 border-t border-zinc-200 pt-3">
                  <p className="px-2.5 pb-1.5 text-[11px] font-medium text-zinc-400">Alat Usaha</p>
                  {UTILITY_NAV_ITEMS.map((item) => {
                    const Icon = item.icon;
                    const active = activeTab === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setActiveTab(item.id)}
                        className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-xs font-medium transition ${
                          active
                            ? 'bg-blue-50 text-blue-700 font-semibold'
                            : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-950'
                        }`}
                      >
                        <Icon size={15} strokeWidth={active ? 2.1 : 1.8} />
                        <span className="truncate">{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              </nav>

              <p className="px-2.5 pt-4 text-[10px] font-medium text-zinc-400 tabular-nums">
                DompetKu v{__APP_VERSION__}
              </p>
            </aside>

            {/* Center Primary Content */}
            <main className="min-w-0 pb-10">{renderMainView()}</main>

            {/* Right Companion Pane (hidden on Thermal Utility mode so no calculator/finance input overlaps) */}
            {!isThermalMode && (
            <aside className="sticky top-[4.75rem] h-[calc(100vh-6rem)] overflow-y-auto pr-0.5">
              <div className="rounded-xl border border-zinc-200 bg-white p-4 shadow-2xs space-y-3.5">
                <div className="grid grid-cols-2 gap-1 rounded-lg bg-zinc-100 p-1 text-xs font-medium">
                  <button
                    type="button"
                    onClick={() => setRightPaneTab('entry')}
                    className={`rounded-md py-1.5 transition ${
                      rightPaneTab === 'entry'
                        ? 'bg-white text-zinc-950 shadow-2xs font-semibold'
                        : 'text-zinc-500 hover:text-zinc-900'
                    }`}
                  >
                    Catat & Struk
                  </button>
                  <button
                    type="button"
                    onClick={() => setRightPaneTab('insights')}
                    className={`rounded-md py-1.5 transition ${
                      rightPaneTab === 'insights'
                        ? 'bg-white text-zinc-950 shadow-2xs font-semibold'
                        : 'text-zinc-500 hover:text-zinc-900'
                    }`}
                  >
                    Detail & Alert
                    {budgetStatuses.some((b) => b.status !== 'safe') && (
                      <span className="ml-1.5 inline-block h-1.5 w-1.5 rounded-full bg-rose-500 align-middle" />
                    )}
                  </button>
                </div>

                {rightPaneTab === 'entry' ? (
                  <QuickEntryPanel />
                ) : (
                  <div className="space-y-3">
                    {selectedTransactionId ? (
                      <TransactionDetailCard
                        txId={selectedTransactionId}
                        onClose={() => setSelectedTransactionId(null)}
                      />
                    ) : (
                      <div className="flex items-center justify-center gap-1.5 rounded-lg border border-dashed border-zinc-200 px-3 py-3 text-xs text-zinc-400">
                        <span>Belum ada transaksi dipilih</span>
                        <InfoTooltip
                          align="right"
                          text="Klik transaksi di panel kiri untuk melihat detail lengkap dan rincian item struk."
                        />
                      </div>
                    )}

                    {/* Compact Net Worth */}
                    <div className="rounded-lg border border-zinc-200 bg-zinc-50/50 p-3 space-y-1.5">
                      <p className="text-[11px] font-medium text-zinc-500">Ringkasan Net Worth</p>
                      <div className="flex justify-between text-xs">
                        <span className="text-zinc-500">Total Aset</span>
                        <span className="font-medium text-emerald-600 tabular-nums">{formatIDR(nw.totalAssets)}</span>
                      </div>
                      <div className="flex justify-between text-xs">
                        <span className="text-zinc-500">Total Liabilitas</span>
                        <span className="font-medium text-rose-600 tabular-nums">-{formatIDR(nw.totalLiabilities)}</span>
                      </div>
                      <div className="flex justify-between border-t border-zinc-200 pt-1.5 text-xs font-semibold">
                        <span className="text-zinc-900">Net Worth</span>
                        <span className="text-blue-600 tabular-nums">{formatIDR(nw.netWorth)}</span>
                      </div>
                    </div>

                    {/* Budget Monitor */}
                    <div className="space-y-2">
                      <p className="text-[11px] font-medium text-zinc-500">Monitor Budget</p>
                      {budgetStatuses.map((b) => (
                        <div key={b.budget.id} className="rounded-lg border border-zinc-200 p-2.5 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate font-medium text-zinc-800">
                              {b.categoryName}
                              {b.subCategoryName ? ` / ${b.subCategoryName}` : ''}
                            </span>
                            <span
                              className={`shrink-0 font-semibold tabular-nums ${
                                b.status === 'exceeded'
                                  ? 'text-rose-600'
                                  : b.status === 'warning'
                                    ? 'text-amber-600'
                                    : 'text-emerald-600'
                              }`}
                            >
                              {b.percent}%
                            </span>
                          </div>
                          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-zinc-100">
                            <div
                              className={`h-full rounded-full ${
                                b.status === 'exceeded'
                                  ? 'bg-rose-600'
                                  : b.status === 'warning'
                                    ? 'bg-amber-500'
                                    : 'bg-blue-600'
                              }`}
                              style={{ width: `${Math.min(100, b.percent)}%` }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>

                    {dueReminders.length > 0 && (
                      <div className="rounded-lg border border-amber-200 bg-amber-50/50 p-3 text-xs text-amber-900">
                        <p className="flex items-center gap-1.5 font-medium">
                          <AlertTriangle size={13} /> {dueReminders.length} Pengingat Aktif
                        </p>
                        <ul className="mt-1.5 space-y-1 text-[11px] text-amber-800">
                          {dueReminders.slice(0, 3).map((d) => (
                            <li key={d.reminder.id}>· {d.reminder.title}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </aside>
            )}
          </div>
        ) : (
          /* Mobile-First Layout */
          <div className="px-3 py-3 pb-safe">
            <main className="mx-auto max-w-lg">{renderMainView()}</main>
          </div>
        )}

        {/* Mobile Bottom Navigation Bar */}
        {!isDesktop && (
          <nav className="fixed bottom-0 left-0 right-0 z-30 border-t border-zinc-200 bg-white/95 backdrop-blur-xs">
            <div className="mx-auto grid max-w-lg grid-cols-5 items-center px-2 py-1.5">
              {(
                [
                  { id: 'dashboard', label: 'Beranda', icon: LayoutDashboard },
                  { id: 'transactions', label: 'Transaksi', icon: ListOrdered },
                ] as const
              ).map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveTab(item.id)}
                    className={`flex flex-col items-center gap-0.5 py-1 text-[10px] font-medium ${
                      active ? 'text-blue-600' : 'text-zinc-400'
                    }`}
                  >
                    <Icon size={18} strokeWidth={active ? 2.2 : 1.8} />
                    <span>{item.label}</span>
                  </button>
                );
              })}

              {/* Clean Minimalist FAB */}
              <div className="flex justify-center">
                <button
                  type="button"
                  onClick={() => setMobileSheetOpen(true)}
                  aria-label="Catat transaksi baru"
                  className="-mt-4 flex h-11 w-11 items-center justify-center rounded-xl bg-blue-600 text-white shadow-md shadow-blue-600/20 ring-4 ring-white transition hover:bg-blue-700 active:scale-95"
                >
                  <Plus size={20} strokeWidth={2.2} />
                </button>
              </div>

              {(
                [
                  { id: 'wallets', label: 'Dompet', icon: Wallet },
                  { id: 'analytics', label: 'Analitik', icon: BarChart3 },
                ] as const
              ).map((item) => {
                const Icon = item.icon;
                const active =
                  activeTab === item.id || (item.id === 'wallets' && activeTab === 'budgets');
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveTab(item.id)}
                    className={`flex flex-col items-center gap-0.5 py-1 text-[10px] font-medium ${
                      active ? 'text-blue-600' : 'text-zinc-400'
                    }`}
                  >
                    <Icon size={18} strokeWidth={active ? 2.2 : 1.8} />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          </nav>
        )}

        {/* Mobile Menu Drawer (secondary pages accessible cleanly without top pill clutter) */}
        {mobileMenuOpen && !isDesktop && (
          <div
            className="fixed inset-0 z-50 flex items-end justify-center bg-zinc-950/40 backdrop-blur-[1px]"
            onClick={() => setMobileMenuOpen(false)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-lg rounded-t-2xl border-t border-zinc-200 bg-white p-4 pb-6 shadow-xl"
            >
              <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-zinc-200" />
              <div className="mb-3 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold text-zinc-950">Menu DompetKu</h2>
                  {hasSupabaseConfig && (
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab('telegram');
                        setMobileMenuOpen(false);
                      }}
                      className={`inline-flex h-6 items-center gap-1 rounded-md border px-1.5 text-[10px] font-medium ${
                        !authEmail || pendingSyncConflict
                          ? 'border-amber-200 bg-amber-50 text-amber-800'
                          : realtimeStatus === 'live'
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                            : realtimeStatus === 'error'
                              ? 'border-rose-200 bg-rose-50 text-rose-700'
                              : 'border-zinc-200 bg-zinc-50 text-zinc-600'
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          !authEmail || pendingSyncConflict
                            ? 'bg-amber-500'
                            : realtimeStatus === 'live'
                              ? 'bg-emerald-500'
                              : realtimeStatus === 'error'
                                ? 'bg-rose-500'
                                : 'bg-blue-500'
                        }`}
                      />
                      {!authEmail
                        ? 'Belum Login'
                        : pendingSyncConflict
                          ? 'Pilih Sync'
                          : realtimeStatus === 'live'
                            ? 'Live'
                            : realtimeStatus === 'error'
                              ? 'Sync Err'
                              : 'Sync'}
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={toggleTheme}
                    className="inline-flex h-7 items-center gap-1 rounded-md border border-zinc-200 bg-white px-2 text-[11px] font-medium text-zinc-700 hover:bg-zinc-50"
                    aria-label={theme === 'dark' ? 'Ganti ke Light Mode' : 'Ganti ke Dark Mode'}
                  >
                    {theme === 'dark' ? <Sun size={13} /> : <Moon size={13} />}
                    <span>{theme === 'dark' ? 'Terang' : 'Gelap'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setMobileMenuOpen(false)}
                    className="rounded-md p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
                    aria-label="Tutup menu"
                  >
                    <X size={16} />
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {NAV_ITEMS.map((item) => {
                  const Icon = item.icon;
                  const active = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setActiveTab(item.id);
                        setMobileMenuOpen(false);
                      }}
                      className={`flex items-center gap-2.5 rounded-lg border px-3 py-2.5 text-left text-xs font-medium transition ${
                        active
                          ? 'border-blue-200 bg-blue-50 text-blue-700 font-semibold'
                          : 'border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50'
                      }`}
                    >
                      <Icon size={15} strokeWidth={active ? 2.2 : 1.8} className="shrink-0" />
                      <span className="truncate">{item.shortLabel}</span>
                      {item.id === 'telegram' && integration.syncEnabled && (
                        <span
                          className={`ml-auto h-1.5 w-1.5 shrink-0 rounded-full ${
                            realtimeStatus === 'live'
                              ? 'bg-emerald-500'
                              : realtimeStatus === 'error'
                                ? 'bg-rose-500'
                                : 'bg-blue-500'
                          }`}
                        />
                      )}
                    </button>
                  );
                })}
              </div>

              <div className="mt-3 border-t border-zinc-100 pt-3">
                <p className="mb-1.5 text-[11px] font-medium text-zinc-400">Alat Usaha (Terpisah)</p>
                <div className="grid grid-cols-1 gap-1.5">
                  {UTILITY_NAV_ITEMS.map((item) => {
                    const Icon = item.icon;
                    const active = activeTab === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setActiveTab(item.id);
                          setMobileMenuOpen(false);
                        }}
                        className={`flex items-center gap-2.5 rounded-lg border px-3 py-2.5 text-left text-xs font-medium transition ${
                          active
                            ? 'border-blue-200 bg-blue-50 text-blue-700 font-semibold'
                            : 'border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50'
                        }`}
                      >
                        <Icon size={15} strokeWidth={active ? 2.2 : 1.8} className="shrink-0" />
                        <span className="truncate">{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <p className="mt-3 border-t border-zinc-100 pt-2.5 text-center text-[10px] font-medium text-zinc-400 tabular-nums">
                DompetKu v{__APP_VERSION__}
              </p>
            </div>
          </div>
        )}

        {/* Mobile Bottom Sheet */}
        {!isDesktop && (
          <MobileBottomSheet
            open={mobileSheetOpen}
            onClose={() => setMobileSheetOpen(false)}
            title="Catat Transaksi & Scan Struk"
          >
            <QuickEntryPanel onSuccess={() => setMobileSheetOpen(false)} />
          </MobileBottomSheet>
        )}

        {/* Mobile Transaction Detail Modal */}
        {selectedTransactionId && !isDesktop && (
          <div
            className="fixed inset-0 z-50 flex items-end justify-center bg-zinc-950/40 p-3 sm:items-center"
            onClick={() => setSelectedTransactionId(null)}
          >
            <div onClick={(e) => e.stopPropagation()} className="w-full max-w-md">
              <TransactionDetailCard
                txId={selectedTransactionId}
                onClose={() => setSelectedTransactionId(null)}
              />
            </div>
          </div>
        )}

        {/* First-Sync Conflict Resolution Modal (prevents silent overwrite of local setup data) */}
        <SyncConflictModal />
    </div>
  );
}

import {
  AlertTriangle,
  BarChart3,
  Bell,
  Bot,
  BriefcaseBusiness,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FileDown,
  HandCoins,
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
import { BudgetsView } from './views/BudgetsView';
import { BusinessReviewView } from './views/BusinessReviewView';
import { CategoriesView } from './views/CategoriesView';
import { DashboardView } from './views/DashboardView';
import { ReceivablesView } from './views/ReceivablesView';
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
  { id: 'receivables', label: 'Piutang', shortLabel: 'Piutang', icon: HandCoins },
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

    if (tab && [...NAV_ITEMS, ...UTILITY_NAV_ITEMS].some((n) => n.id === tab)) {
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
        return <WalletsView />;
      case 'budgets':
        return <BudgetsView />;
      case 'receivables':
        return <ReceivablesView />;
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

  const isThermalMode =
    activeTab === 'thermal' || activeTab === 'business' || activeTab === 'receivables';
  const thermalHref = `${import.meta.env.BASE_URL}thermal.html`;
  const isOfflineAuthenticatedDevice =
    typeof navigator !== 'undefined' &&
    navigator.onLine === false &&
    Boolean(integration.syncedForUserId);

  if (hasSupabaseConfig && !authReady) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background text-muted-foreground">
        <div className="flex items-center gap-2.5 rounded-xl border border-border bg-card px-4 py-3 text-xs font-medium shadow-2xs">
          <span className="h-2 w-2 rounded-full bg-primary animate-pulse" />
          Memeriksa sesi akun...
        </div>
      </div>
    );
  }

  if (hasSupabaseConfig && !authEmail && !isOfflineAuthenticatedDevice) {
    return <AuthGate />;
  }

  return (
    <div className="min-h-screen bg-background text-foreground">
      {/* Minimalist Top Bar */}
      <header className="sticky top-0 z-30 border-b border-border bg-card/95 backdrop-blur-xs">
          <div className="mx-auto flex h-14 max-w-[1440px] items-center justify-between gap-1.5 px-2.5 sm:gap-2 sm:px-5">
            {/* Brand */}
            <div className="flex items-center gap-2 min-w-0 sm:gap-2.5">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                <Wallet size={16} strokeWidth={2} />
              </div>
              <div className="min-w-0 leading-tight">
                <h1 className="truncate text-sm font-semibold tracking-tight text-foreground">
                  DompetKu
                </h1>
                <p className="truncate text-[11px] text-muted-foreground tabular-nums">
                  {isDesktop && 'Net Worth '}
                  <span className="font-medium text-primary" title={formatIDR(nw.netWorth)}>
                    <span className="sm:hidden">{formatCompactIDR(nw.netWorth)}</span>
                    <span className="hidden sm:inline">{formatIDR(nw.netWorth)}</span>
                  </span>
                </p>
              </div>
            </div>

            {/* Month Switcher (hidden on Thermal Utility mode) */}
            {!isThermalMode && (
            <div className="relative flex shrink-0 items-center rounded-md border border-border bg-card p-0.5 shadow-2xs">
              <button
                type="button"
                onClick={() => setSelectedMonth(shiftMonth(selectedMonth, -1))}
                className="flex h-7 w-6 items-center justify-center rounded-sm text-muted-foreground transition hover:bg-muted hover:text-foreground sm:w-7"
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
                className="flex min-w-[54px] flex-col items-center justify-center whitespace-nowrap rounded-sm px-1 py-0.5 text-center transition hover:bg-muted sm:min-w-[126px] sm:px-1.5"
              >
                <span className="text-xs font-medium leading-tight text-foreground">
                  {isDesktop ? formatMonthLabel(selectedMonth) : formatShortMonthLabel(selectedMonth)}
                </span>
                {monthCutoffDay > 1 && (
                  <span className="hidden text-[9px] leading-none text-primary sm:block">
                    {formatPeriodRangeLabel(selectedMonth, monthCutoffDay)}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setSelectedMonth(shiftMonth(selectedMonth, 1))}
                className="flex h-7 w-6 items-center justify-center rounded-sm text-muted-foreground transition hover:bg-muted hover:text-foreground sm:w-7"
                aria-label="Bulan berikutnya"
              >
                <ChevronRight size={14} />
              </button>

              {monthPickerOpen && (
                <div className="absolute left-1/2 top-full z-50 mt-2 w-64 max-w-[90vw] -translate-x-1/2 rounded-xl border border-border bg-popover p-3 shadow-lg">
                  <div className="mb-2 flex items-center justify-between border-b border-border-subtle pb-2">
                    <span className="text-xs font-semibold text-foreground">Filter Periode</span>
                    <button
                      type="button"
                      onClick={() => setMonthPickerOpen(false)}
                      className="rounded-sm p-0.5 text-subtle-foreground hover:bg-muted hover:text-card-foreground"
                    >
                      <X size={14} />
                    </button>
                  </div>

                  <div className="mb-2.5 flex items-center justify-between rounded-md border border-border bg-muted/70 px-1 py-0.5">
                    <button
                      type="button"
                      onClick={() => setPickerYear((y) => y - 1)}
                      className="flex h-6 w-6 items-center justify-center rounded-sm text-muted-foreground hover:bg-card hover:text-foreground"
                      aria-label="Tahun sebelumnya"
                    >
                      <ChevronLeft size={13} />
                    </button>
                    <span className="text-xs font-semibold text-foreground tabular-nums">{pickerYear}</span>
                    <button
                      type="button"
                      onClick={() => setPickerYear((y) => y + 1)}
                      className="flex h-6 w-6 items-center justify-center rounded-sm text-muted-foreground hover:bg-card hover:text-foreground"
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
                              ? 'border-primary bg-primary text-primary-foreground'
                              : isCurrent
                                ? 'border-primary-soft-border bg-primary-soft/70 text-primary-soft-foreground hover:bg-primary-soft'
                                : 'border-border bg-card text-card-foreground hover:bg-muted'
                          }`}
                        >
                          {mName}
                        </button>
                      );
                    })}
                  </div>

                  <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-border-subtle pt-2">
                    <span className="truncate text-[10px] text-muted-foreground tabular-nums">
                      {formatPeriodRangeLabel(selectedMonth, monthCutoffDay)}
                    </span>
                    {selectedMonth !== currentPeriodKey && (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedMonth(currentPeriodKey);
                          setMonthPickerOpen(false);
                        }}
                        className="shrink-0 text-[11px] font-medium text-primary hover:underline"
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
                      ? 'border-warning-border bg-warning-soft text-warning-soft-foreground hover:opacity-90'
                      : realtimeStatus === 'live'
                        ? 'border-income-border bg-income-soft text-income-soft-foreground'
                        : realtimeStatus === 'error'
                          ? 'border-expense-border bg-expense-soft text-expense-soft-foreground'
                          : 'border-border bg-card text-muted-foreground'
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      !authEmail || pendingSyncConflict
                        ? 'bg-warning animate-pulse'
                        : realtimeStatus === 'live'
                          ? 'bg-income'
                          : realtimeStatus === 'error'
                            ? 'bg-expense'
                            : realtimeStatus === 'connecting' || realtimeStatus === 'syncing'
                              ? 'bg-primary animate-pulse'
                              : 'bg-subtle-foreground'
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
                className="hidden h-8 w-8 items-center justify-center rounded-md border border-border bg-card text-muted-foreground shadow-2xs transition hover:bg-muted hover:text-foreground sm:flex"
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
                  className="relative flex h-8 w-8 items-center justify-center rounded-md border border-border bg-card text-muted-foreground shadow-2xs transition hover:bg-muted hover:text-foreground"
                  aria-label="Notifikasi & Alert"
                >
                  <Bell size={15} />
                  {unreadAlerts > 0 && (
                    <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-expense-strong px-1 text-[10px] font-semibold text-expense-foreground">
                      {unreadAlerts}
                    </span>
                  )}
                </button>

                {alertPopoverOpen && (
                  <div className="absolute right-0 mt-2 w-80 max-w-[90vw] rounded-xl border border-border bg-popover p-3 shadow-lg z-50">
                    <div className="mb-2 flex items-center justify-between border-b border-border-subtle pb-2">
                      <span className="text-xs font-semibold text-foreground">Notifikasi & Alert</span>
                      <button
                        type="button"
                        onClick={() => setAlertPopoverOpen(false)}
                        className="rounded-sm p-0.5 text-subtle-foreground hover:bg-muted hover:text-card-foreground"
                      >
                        <X size={14} />
                      </button>
                    </div>
                    {alerts.length === 0 ? (
                      <p className="py-5 text-center text-xs text-subtle-foreground">Tidak ada peringatan.</p>
                    ) : (
                      <div className="max-h-72 space-y-2 overflow-y-auto">
                        {alerts.map((al) => (
                          <div
                            key={al.id}
                            className={`flex items-start justify-between gap-2 rounded-lg border p-2.5 text-xs ${
                              al.severity === 'danger'
                                ? 'border-expense-border bg-expense-soft text-expense-soft-foreground'
                                : 'border-warning-border bg-warning-soft text-warning-soft-foreground'
                            }`}
                          >
                            <div className="min-w-0">
                              <p className="font-semibold">{al.title}</p>
                              <p className="mt-0.5 text-[11px]">{al.message}</p>
                            </div>
                            <button
                              type="button"
                              onClick={() => dismissAlert(al.id)}
                              className="shrink-0 opacity-75 hover:opacity-100"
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
                  className="relative flex h-8 w-8 items-center justify-center rounded-md border border-border bg-card text-muted-foreground shadow-2xs transition hover:bg-muted hover:text-foreground"
                  aria-label="Buka menu navigasi"
                >
                  <Menu size={16} />
                  {integration.syncEnabled && realtimeStatus === 'live' && (
                    <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-income" />
                  )}
                </button>
              )}
            </div>
          </div>
        </header>

        {/* Unauthenticated Local-Mode Notice (prevents Cloudflare OTP vs Supabase Auth confusion) */}
        {hasSupabaseConfig && !authEmail && !dismissedLoginBanner && activeTab !== 'telegram' && (
          <div className="border-b border-warning-border bg-warning-soft">
            <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-2 px-3 py-2 text-xs text-warning-soft-foreground sm:px-5">
              <div className="flex items-center gap-2 min-w-0">
                <AlertTriangle size={14} className="shrink-0 text-warning" />
                <span className="truncate">
                  Mode lokal — belum login akun Supabase. Login agar data tersinkron otomatis ke cloud.
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setActiveTab('telegram')}
                  className="h-7 rounded-md bg-primary px-2.5 text-[11px] font-semibold text-primary-foreground hover:bg-primary-hover"
                >
                  Masuk Akun
                </button>
                <button
                  type="button"
                  onClick={() => setDismissedLoginBanner(true)}
                  className="rounded-md p-1 text-warning-soft-foreground hover:bg-warning-border/40"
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
                <p className="px-2.5 pb-1.5 text-[11px] font-medium text-subtle-foreground">Menu</p>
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
                          ? 'bg-primary-soft text-primary-soft-foreground font-semibold'
                          : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                      }`}
                    >
                      <Icon size={15} strokeWidth={active ? 2.1 : 1.8} />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}

                <div className="mt-4 border-t border-border pt-3">
                  <p className="px-2.5 pb-1.5 text-[11px] font-medium text-subtle-foreground">Alat Usaha</p>
                  {UTILITY_NAV_ITEMS.map((item) => {
                    const Icon = item.icon;
                    if (item.id === 'thermal') {
                      return (
                        <a
                          key={item.id}
                          href={thermalHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-xs font-medium text-muted-foreground transition hover:bg-muted hover:text-foreground"
                        >
                          <Icon size={15} strokeWidth={1.8} className="shrink-0" />
                          <span className="truncate">{item.label}</span>
                          <ExternalLink size={12} className="ml-auto shrink-0 text-subtle-foreground" aria-hidden="true" />
                        </a>
                      );
                    }
                    const active = activeTab === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setActiveTab(item.id)}
                        className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-xs font-medium transition ${
                          active
                            ? 'bg-primary-soft text-primary-soft-foreground font-semibold'
                            : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                        }`}
                      >
                        <Icon size={15} strokeWidth={active ? 2.1 : 1.8} />
                        <span className="truncate">{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              </nav>

              <p className="px-2.5 pt-4 text-[10px] font-medium text-subtle-foreground tabular-nums">
                DompetKu v{__APP_VERSION__}
              </p>
            </aside>

            {/* Center Primary Content */}
            <main className="min-w-0 pb-10">{renderMainView()}</main>

            {/* Right Companion Pane (hidden on Thermal Utility mode so no calculator/finance input overlaps) */}
            {!isThermalMode && (
            <aside className="sticky top-[4.75rem] h-[calc(100vh-6rem)] overflow-y-auto pr-0.5">
              <div className="rounded-xl border border-border bg-card p-4 shadow-2xs space-y-3.5">
                <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1 text-xs font-medium">
                  <button
                    type="button"
                    onClick={() => setRightPaneTab('entry')}
                    className={`rounded-md py-1.5 transition ${
                      rightPaneTab === 'entry'
                        ? 'bg-card text-foreground shadow-2xs font-semibold'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    Catat & Struk
                  </button>
                  <button
                    type="button"
                    onClick={() => setRightPaneTab('insights')}
                    className={`rounded-md py-1.5 transition ${
                      rightPaneTab === 'insights'
                        ? 'bg-card text-foreground shadow-2xs font-semibold'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    Detail & Alert
                    {budgetStatuses.some((b) => b.status !== 'safe') && (
                      <span className="ml-1.5 inline-block h-1.5 w-1.5 rounded-full bg-expense align-middle" />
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
                      <div className="flex items-center justify-center gap-1.5 rounded-lg border border-dashed border-border px-3 py-3 text-xs text-subtle-foreground">
                        <span>Belum ada transaksi dipilih</span>
                        <InfoTooltip
                          align="right"
                          text="Klik transaksi di panel kiri untuk melihat detail lengkap dan rincian item struk."
                        />
                      </div>
                    )}

                    {/* Budget Alerts Monitor (shows only warning/exceeded items) */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <p className="text-[11px] font-medium text-muted-foreground">Monitor Budget</p>
                        <button
                          type="button"
                          onClick={() => setActiveTab('budgets')}
                          className="text-[11px] font-medium text-primary hover:underline"
                        >
                          Semua ({budgetStatuses.length})
                        </button>
                      </div>
                      {(() => {
                        const alertBudgets = budgetStatuses.filter((b) => b.status !== 'safe');
                        if (budgetStatuses.length === 0) {
                          return (
                            <p className="rounded-lg border border-dashed border-border px-3 py-2.5 text-center text-[11px] text-subtle-foreground">
                              Belum ada budget diatur.
                            </p>
                          );
                        }
                        if (alertBudgets.length === 0) {
                          return (
                            <p className="rounded-lg border border-income-border bg-income-soft px-3 py-2 text-[11px] font-medium text-income-soft-foreground">
                              Semua budget aman ({budgetStatuses.length} aturan).
                            </p>
                          );
                        }
                        return alertBudgets.map((b) => (
                          <button
                            key={b.budget.id}
                            type="button"
                            onClick={() => setActiveTab('budgets')}
                            className="block w-full rounded-lg border border-border p-2.5 text-left text-xs transition hover:border-primary/50"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate font-medium text-foreground">
                                {b.categoryName}
                                {b.subCategoryName ? ` / ${b.subCategoryName}` : ''}
                              </span>
                              <span
                                className={`shrink-0 font-semibold tabular-nums ${
                                  b.status === 'exceeded' ? 'text-expense' : 'text-warning'
                                }`}
                              >
                                {b.percent}%
                              </span>
                            </div>
                            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted">
                              <div
                                className={`h-full rounded-full ${
                                  b.status === 'exceeded' ? 'bg-expense-strong' : 'bg-warning'
                                }`}
                                style={{ width: `${Math.min(100, b.percent)}%` }}
                              />
                            </div>
                          </button>
                        ));
                      })()}
                    </div>

                    {dueReminders.length > 0 && (
                      <div className="rounded-lg border border-warning-border bg-warning-soft p-3 text-xs text-warning-soft-foreground">
                        <p className="flex items-center gap-1.5 font-medium">
                          <AlertTriangle size={13} className="text-warning" /> {dueReminders.length} Pengingat Aktif
                        </p>
                        <ul className="mt-1.5 space-y-1 text-[11px] text-warning-soft-foreground">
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
          <nav className="fixed bottom-0 left-0 right-0 z-30 border-t border-border bg-card/95 backdrop-blur-xs">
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
                      active ? 'text-primary' : 'text-subtle-foreground'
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
                  className="-mt-4 flex h-11 w-11 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-md shadow-primary/20 ring-4 ring-card transition hover:bg-primary-hover active:scale-95"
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
                      active ? 'text-primary' : 'text-subtle-foreground'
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
              className="w-full max-w-lg rounded-t-2xl border-t border-border bg-card p-4 pb-6 shadow-xl"
            >
              <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-border" />
              <div className="mb-3 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold text-foreground">Menu DompetKu</h2>
                  {hasSupabaseConfig && (
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab('telegram');
                        setMobileMenuOpen(false);
                      }}
                      className={`inline-flex h-6 items-center gap-1 rounded-md border px-1.5 text-[10px] font-medium ${
                        !authEmail || pendingSyncConflict
                          ? 'border-warning-border bg-warning-soft text-warning-soft-foreground'
                          : realtimeStatus === 'live'
                            ? 'border-income-border bg-income-soft text-income-soft-foreground'
                            : realtimeStatus === 'error'
                              ? 'border-expense-border bg-expense-soft text-expense-soft-foreground'
                              : 'border-border bg-muted text-muted-foreground'
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          !authEmail || pendingSyncConflict
                            ? 'bg-warning'
                            : realtimeStatus === 'live'
                              ? 'bg-income'
                              : realtimeStatus === 'error'
                                ? 'bg-expense'
                                : 'bg-primary'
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
                    className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-card px-2 text-[11px] font-medium text-card-foreground hover:bg-muted"
                    aria-label={theme === 'dark' ? 'Ganti ke Light Mode' : 'Ganti ke Dark Mode'}
                  >
                    {theme === 'dark' ? <Sun size={13} /> : <Moon size={13} />}
                    <span>{theme === 'dark' ? 'Terang' : 'Gelap'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setMobileMenuOpen(false)}
                    className="rounded-md p-1 text-subtle-foreground hover:bg-muted hover:text-card-foreground"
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
                          ? 'border-primary-soft-border bg-primary-soft text-primary-soft-foreground font-semibold'
                          : 'border-border bg-card text-card-foreground hover:bg-muted'
                      }`}
                    >
                      <Icon size={15} strokeWidth={active ? 2.2 : 1.8} className="shrink-0" />
                      <span className="truncate">{item.shortLabel}</span>
                      {item.id === 'telegram' && integration.syncEnabled && (
                        <span
                          className={`ml-auto h-1.5 w-1.5 shrink-0 rounded-full ${
                            realtimeStatus === 'live'
                              ? 'bg-income'
                              : realtimeStatus === 'error'
                                ? 'bg-expense'
                                : 'bg-primary'
                          }`}
                        />
                      )}
                    </button>
                  );
                })}
              </div>

              <div className="mt-3 border-t border-border-subtle pt-3">
                <p className="mb-1.5 text-[11px] font-medium text-subtle-foreground">Alat Usaha (Terpisah)</p>
                <div className="grid grid-cols-1 gap-1.5">
                  {UTILITY_NAV_ITEMS.map((item) => {
                    const Icon = item.icon;
                    if (item.id === 'thermal') {
                      return (
                        <a
                          key={item.id}
                          href={thermalHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() => setMobileMenuOpen(false)}
                          className="flex items-center gap-2.5 rounded-lg border border-border bg-card px-3 py-2.5 text-left text-xs font-medium text-card-foreground transition hover:bg-muted"
                        >
                          <Icon size={15} strokeWidth={1.8} className="shrink-0" />
                          <span className="truncate">{item.label}</span>
                          <ExternalLink size={13} className="ml-auto shrink-0 text-subtle-foreground" aria-hidden="true" />
                        </a>
                      );
                    }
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
                            ? 'border-primary-soft-border bg-primary-soft text-primary-soft-foreground font-semibold'
                            : 'border-border bg-card text-card-foreground hover:bg-muted'
                        }`}
                      >
                        <Icon size={15} strokeWidth={active ? 2.2 : 1.8} className="shrink-0" />
                        <span className="truncate">{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <p className="mt-3 border-t border-border-subtle pt-2.5 text-center text-[10px] font-medium text-subtle-foreground tabular-nums">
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

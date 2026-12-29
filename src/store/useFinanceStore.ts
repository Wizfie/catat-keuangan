import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { createDemoSeedData, DEFAULT_CATEGORIES } from '../data/seedData';
import type {
  AlertItem,
  Budget,
  Category,
  IntegrationConfig,
  NavTab,
  Reminder,
  Transaction,
  Wallet,
} from '../types/finance';
import { computeBudgetStatuses } from '../utils/financeCalc';
import {
  clampCutoffDay,
  formatIDR,
  generateId,
  getCurrentMonthKey,
  getCurrentPeriodMonthKey,
  getPeriodMonthKey,
} from '../utils/format';
import {
  enqueueOfflineOp,
  getOfflineQueueCount,
  removeOfflineOp,
} from '../services/offlineSyncQueue';
import {
  deleteRemoteEntity,
  sendTelegramDirectMessage,
  triggerBrowserNotification,
  upsertRemoteEntity,
  type RealtimeConnectionStatus,
  type SyncBundle,
  type SyncEntityMap,
  type SyncTable,
} from '../services/supabaseSync';
import { upsertUserSettingsToCloud } from '../services/userSettingsSync';

function applyTransactionToWallets(wallets: Wallet[], tx: Transaction, direction: 1 | -1): Wallet[] {
  const delta = tx.amount * direction;
  const now = new Date().toISOString();

  return wallets.map((w) => {
    if (tx.type === 'income' && w.id === tx.walletId) {
      const next = w.kind === 'liability' ? Math.max(0, w.balance - delta) : w.balance + delta;
      return { ...w, balance: next, updatedAt: now };
    }

    if (tx.type === 'expense' && w.id === tx.walletId) {
      // Spending from an asset decreases balance; spending on credit card/liability increases debt owed!
      const next = w.kind === 'liability' ? Math.max(0, w.balance + delta) : w.balance - delta;
      return { ...w, balance: next, updatedAt: now };
    }

    if (tx.type === 'transfer') {
      if (w.id === tx.walletId) {
        const next = w.kind === 'liability' ? Math.max(0, w.balance + delta) : w.balance - delta;
        return { ...w, balance: next, updatedAt: now };
      }
      if (w.id === tx.toWalletId) {
        const next = w.kind === 'liability' ? Math.max(0, w.balance - delta) : w.balance + delta;
        return { ...w, balance: next, updatedAt: now };
      }
    }

    if (tx.type === 'debt_payment') {
      if (w.id === tx.walletId) {
        return { ...w, balance: w.balance - delta, updatedAt: now };
      }
      if (w.id === tx.toWalletId) {
        return { ...w, balance: Math.max(0, w.balance - delta), updatedAt: now };
      }
    }

    return w;
  });
}

interface FinanceStore {
  wallets: Wallet[];
  categories: Category[];
  transactions: Transaction[];
  budgets: Budget[];
  reminders: Reminder[];
  alerts: AlertItem[];
  integration: IntegrationConfig;

  // UI state
  activeTab: NavTab;
  selectedMonth: string;
  monthCutoffDay: number;
  theme: 'light' | 'dark';
  isMobileLayout: boolean;
  selectedTransactionId: string | null;
  mobileSheetOpen: boolean;

  setActiveTab: (tab: NavTab) => void;
  setSelectedMonth: (month: string) => void;
  setMonthCutoffDay: (day: number) => void;
  applyRemoteMonthCutoffDay: (day: number) => void;
  setTheme: (theme: 'light' | 'dark') => void;
  toggleTheme: () => void;
  setIsMobileLayout: (mobile: boolean) => void;
  setSelectedTransactionId: (id: string | null) => void;
  setMobileSheetOpen: (open: boolean) => void;

  // Transactions
  addTransaction: (input: Omit<Transaction, 'id' | 'createdAt' | 'updatedAt'>) => {
    tx: Transaction;
    triggeredAlerts: AlertItem[];
  };
  updateTransaction: (id: string, patch: Partial<Omit<Transaction, 'id' | 'createdAt'>>) => void;
  deleteTransaction: (id: string) => void;

  // Wallets
  addWallet: (input: Omit<Wallet, 'id' | 'createdAt' | 'updatedAt'>) => void;
  updateWallet: (id: string, patch: Partial<Wallet>) => void;
  deleteWallet: (id: string) => void;

  // Categories & Sub-categories
  addCategory: (input: Omit<Category, 'id'>) => void;
  updateCategory: (id: string, patch: Partial<Category>) => void;
  deleteCategory: (id: string) => void;
  addSubCategory: (categoryId: string, name: string) => void;
  renameSubCategory: (categoryId: string, subCategoryId: string, name: string) => void;
  deleteSubCategory: (categoryId: string, subCategoryId: string) => void;

  // Budgets
  addBudget: (input: Omit<Budget, 'id' | 'createdAt'>) => void;
  updateBudget: (id: string, patch: Partial<Budget>) => void;
  deleteBudget: (id: string) => void;

  // Reminders
  addReminder: (input: Omit<Reminder, 'id' | 'createdAt'>) => void;
  updateReminder: (id: string, patch: Partial<Reminder>) => void;
  deleteReminder: (id: string) => void;
  markReminderDoneThisMonth: (id: string) => void;

  // Alerts
  addAlert: (input: Omit<AlertItem, 'id' | 'read' | 'createdAt'> & { id?: string; createdAt?: string }) => void;
  markAllAlertsRead: () => void;
  dismissAlert: (id: string) => void;

  // Runtime Supabase Realtime state (not persisted)
  realtimeStatus: RealtimeConnectionStatus;
  realtimeMessage: string | null;
  authEmail: string | null;
  authReady: boolean;
  pendingSyncConflict: { userId: string; remote: Partial<SyncBundle> } | null;
  syncReconnectNonce: number;
  setRealtimeState: (status: RealtimeConnectionStatus, message?: string | null) => void;
  setAuthEmail: (email: string | null) => void;
  setAuthReady: (ready: boolean) => void;
  setPendingSyncConflict: (conflict: { userId: string; remote: Partial<SyncBundle> } | null) => void;
  bumpSyncReconnect: () => void;
  applyRemoteUpsert: <T extends SyncTable>(table: T, record: SyncEntityMap[T]) => void;
  applyRemoteDelete: (table: SyncTable, id: string) => void;

  // Integration & Data management
  updateIntegration: (patch: Partial<IntegrationConfig>) => void;
  replaceAllData: (data: {
    wallets?: Wallet[];
    categories?: Category[];
    transactions?: Transaction[];
    budgets?: Budget[];
    reminders?: Reminder[];
  }) => void;
  loadDemoData: () => void;
  resetEmptyData: () => void;
}

function createInitialWallets(): Wallet[] {
  const iso = new Date().toISOString();
  return [
    {
      id: 'w_cash_default',
      name: 'Dompet Tunai',
      kind: 'asset',
      subType: 'cash',
      balance: 0,
      color: '#10b981',
      icon: 'Banknote',
      createdAt: iso,
      updatedAt: iso,
    },
  ];
}

const envSupabaseUrl =
  typeof import.meta !== 'undefined' ? (import.meta.env?.VITE_SUPABASE_URL as string | undefined) ?? '' : '';
const envSupabaseAnon =
  typeof import.meta !== 'undefined' ? (import.meta.env?.VITE_SUPABASE_ANON_KEY as string | undefined) ?? '' : '';

const DEFAULT_INTEGRATION: IntegrationConfig = {
  supabaseUrl: envSupabaseUrl,
  supabaseAnonKey: envSupabaseAnon,
  supabaseUserId: '',
  syncEnabled: Boolean(envSupabaseUrl && envSupabaseAnon),
  telegramBotToken: '',
  telegramChatId: '',
  telegramWebhookUrl: '',
  telegramAlertOnBudget: true,
  telegramDailyReminder: true,
  geminiApiKey: '',
};

function canAutoSync(state: FinanceStore): boolean {
  return Boolean(
    state.integration.syncEnabled &&
      state.integration.supabaseUrl.trim() &&
      state.integration.supabaseAnonKey.trim() &&
      state.authEmail
  );
}

function shouldQueueOffline(state: FinanceStore): boolean {
  return Boolean(
    state.integration.syncEnabled &&
      state.integration.supabaseUrl.trim() &&
      state.integration.supabaseAnonKey.trim()
  );
}

function isBrowserOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

function queueAwareUpsert<T extends SyncTable>(
  getState: () => FinanceStore,
  setState: (partial: Partial<FinanceStore> | ((s: FinanceStore) => Partial<FinanceStore>)) => void,
  table: T,
  item: SyncEntityMap[T]
): void {
  const cur = getState();
  if (!shouldQueueOffline(cur)) return;

  if (!canAutoSync(cur) || isBrowserOffline()) {
    const count = enqueueOfflineOp(table, item.id, 'upsert');
    setState({
      realtimeStatus: 'error',
      realtimeMessage: `Offline — tersimpan di antrean sync (${count} tertunda).`,
    });
    return;
  }

  void upsertRemoteEntity(cur.integration, table, item).then((res) => {
    if (!res.ok) {
      const count = enqueueOfflineOp(table, item.id, 'upsert');
      setState({
        realtimeStatus: 'error',
        realtimeMessage: `${res.message ?? `Gagal sync ${table}`} (${count} di antrean offline).`,
      });
    } else {
      removeOfflineOp(table, item.id);
      setState((s) => ({
        integration: { ...s.integration, lastSyncedAt: new Date().toISOString() },
      }));
    }
  });
}

function queueAwareDelete(
  getState: () => FinanceStore,
  setState: (partial: Partial<FinanceStore> | ((s: FinanceStore) => Partial<FinanceStore>)) => void,
  table: SyncTable,
  id: string
): void {
  const cur = getState();
  if (!shouldQueueOffline(cur)) return;

  if (!canAutoSync(cur) || isBrowserOffline()) {
    const count = enqueueOfflineOp(table, id, 'delete');
    setState({
      realtimeStatus: 'error',
      realtimeMessage: `Offline — hapus masuk antrean sync (${count} tertunda).`,
    });
    return;
  }

  void deleteRemoteEntity(cur.integration, table, id).then((res) => {
    if (!res.ok) {
      const count = enqueueOfflineOp(table, id, 'delete');
      setState({
        realtimeStatus: 'error',
        realtimeMessage: `${res.message ?? `Gagal hapus ${table}`} (${count} di antrean offline).`,
      });
    } else {
      removeOfflineOp(table, id);
      setState((s) => ({
        integration: { ...s.integration, lastSyncedAt: new Date().toISOString() },
      }));
    }
  });
}

function upsertById<T extends { id: string }>(list: T[], item: T, prepend = false): T[] {
  const exists = list.some((x) => x.id === item.id);
  if (exists) {
    return list.map((x) => (x.id === item.id ? item : x));
  }
  return prepend ? [item, ...list] : [...list, item];
}

export const useFinanceStore = create<FinanceStore>()(
  persist(
    (set, get) => ({
      wallets: createInitialWallets(),
      categories: DEFAULT_CATEGORIES,
      transactions: [],
      budgets: [],
      reminders: [],
      alerts: [],
      integration: DEFAULT_INTEGRATION,
      realtimeStatus: 'idle',
      realtimeMessage: null,
      authEmail: null,
      authReady: false,
      pendingSyncConflict: null,
      syncReconnectNonce: 0,

      activeTab: 'dashboard',
      selectedMonth: getCurrentMonthKey(),
      monthCutoffDay: 1,
      theme: 'light',
      isMobileLayout: false,
      selectedTransactionId: null,
      mobileSheetOpen: false,

      setActiveTab: (activeTab) => set({ activeTab }),
      setSelectedMonth: (selectedMonth) => set({ selectedMonth }),
      setMonthCutoffDay: (day) => {
        const clamped = clampCutoffDay(day);
        set({
          monthCutoffDay: clamped,
          selectedMonth: getCurrentPeriodMonthKey(new Date(), clamped),
        });
        void upsertUserSettingsToCloud({ monthCutoffDay: clamped });
      },
      applyRemoteMonthCutoffDay: (day) => {
        const clamped = clampCutoffDay(day);
        if (get().monthCutoffDay === clamped) return;
        set({
          monthCutoffDay: clamped,
          selectedMonth: getCurrentPeriodMonthKey(new Date(), clamped),
        });
      },
      setTheme: (theme) => set({ theme }),
      toggleTheme: () => set((s) => ({ theme: s.theme === 'dark' ? 'light' : 'dark' })),
      setIsMobileLayout: (isMobileLayout) => set({ isMobileLayout }),
      setSelectedTransactionId: (selectedTransactionId) => set({ selectedTransactionId }),
      setMobileSheetOpen: (mobileSheetOpen) => set({ mobileSheetOpen }),

      addTransaction: (input) => {
        const now = new Date().toISOString();
        const tx: Transaction = {
          ...input,
          id: generateId('tx'),
          createdAt: now,
          updatedAt: now,
        };

        const state = get();
        const nextWallets = applyTransactionToWallets(state.wallets, tx, 1);
        const nextTransactions = [tx, ...state.transactions];
        const triggeredAlerts: AlertItem[] = [];

        // Check budget thresholds for expense transactions
        if (tx.type === 'expense') {
          const txMonth = getPeriodMonthKey(tx.date, state.monthCutoffDay);
          const beforeStatuses = computeBudgetStatuses(
            state.budgets,
            state.transactions,
            state.categories,
            txMonth,
            state.monthCutoffDay
          );
          const afterStatuses = computeBudgetStatuses(
            state.budgets,
            nextTransactions,
            state.categories,
            txMonth,
            state.monthCutoffDay
          );

          for (const after of afterStatuses) {
            const before = beforeStatuses.find((b) => b.budget.id === after.budget.id);
            const label = after.subCategoryName
              ? `${after.categoryName} / ${after.subCategoryName}`
              : after.categoryName;

            if (after.status === 'exceeded' && (!before || before.spent < after.spent)) {
              const alert: AlertItem = {
                id: generateId('alert'),
                severity: 'danger',
                title: `Melampaui Budget: ${label}`,
                message: `Terpakai ${formatIDR(after.spent)} (${after.percent}%) dari batas ${formatIDR(after.budget.limit)}.`,
                createdAt: now,
                read: false,
                budgetId: after.budget.id,
              };
              triggeredAlerts.push(alert);
              triggerBrowserNotification(alert.title, alert.message);
              if (
                after.budget.notifyTelegram &&
                state.integration.telegramAlertOnBudget &&
                state.integration.telegramBotToken &&
                state.integration.telegramChatId
              ) {
                void sendTelegramDirectMessage(
                  state.integration.telegramBotToken,
                  state.integration.telegramChatId,
                  `🚨 <b>${alert.title}</b>\n${alert.message}`
                );
              }
            } else if (
              after.status === 'warning' &&
              before &&
              before.status === 'safe'
            ) {
              const alert: AlertItem = {
                id: generateId('alert'),
                severity: 'warning',
                title: `Mendekati Batas Budget: ${label}`,
                message: `Terpakai ${formatIDR(after.spent)} (${after.percent}%) dari batas ${formatIDR(after.budget.limit)}.`,
                createdAt: now,
                read: false,
                budgetId: after.budget.id,
              };
              triggeredAlerts.push(alert);
              triggerBrowserNotification(alert.title, alert.message);
            }
          }
        }

        set({
          wallets: nextWallets,
          transactions: nextTransactions,
          alerts: [...triggeredAlerts, ...state.alerts].slice(0, 30),
        });

        const cur = get();
        if (shouldQueueOffline(cur)) {
          const affectedWalletIds = new Set([tx.walletId, tx.toWalletId].filter(Boolean) as string[]);
          const affectedWallets = nextWallets.filter((w) => affectedWalletIds.has(w.id));
          if (!canAutoSync(cur) || isBrowserOffline()) {
            for (const w of affectedWallets) enqueueOfflineOp('wallets', w.id, 'upsert');
            const count = enqueueOfflineOp('transactions', tx.id, 'upsert');
            set({
              realtimeStatus: 'error',
              realtimeMessage: `Offline — transaksi masuk antrean sync (${count} tertunda).`,
            });
          } else {
            void (async () => {
              let failed = false;
              let failMsg: string | undefined;
              for (const w of affectedWallets) {
                const wRes = await upsertRemoteEntity(cur.integration, 'wallets', w);
                if (!wRes.ok) {
                  enqueueOfflineOp('wallets', w.id, 'upsert');
                  failed = true;
                  failMsg = wRes.message;
                } else {
                  removeOfflineOp('wallets', w.id);
                }
              }
              const res = await upsertRemoteEntity(cur.integration, 'transactions', tx);
              if (!res.ok) {
                enqueueOfflineOp('transactions', tx.id, 'upsert');
                failed = true;
                failMsg = res.message;
              } else {
                removeOfflineOp('transactions', tx.id);
              }
              if (failed) {
                const count = getOfflineQueueCount();
                set({
                  realtimeStatus: 'error',
                  realtimeMessage: `${failMsg ?? 'Gagal auto-sync transaksi.'} (${count} di antrean offline).`,
                });
              } else {
                set((s) => ({ integration: { ...s.integration, lastSyncedAt: new Date().toISOString() } }));
              }
            })();
          }
        }

        return { tx, triggeredAlerts };
      },

      updateTransaction: (id, patch) => {
        const state = get();
        const existing = state.transactions.find((t) => t.id === id);
        if (!existing) return;

        const updated: Transaction = {
          ...existing,
          ...patch,
          updatedAt: new Date().toISOString(),
        };

        // Revert old wallet impact, apply new wallet impact
        const revertedWallets = applyTransactionToWallets(state.wallets, existing, -1);
        const nextWallets = applyTransactionToWallets(revertedWallets, updated, 1);

        set({
          wallets: nextWallets,
          transactions: state.transactions.map((t) => (t.id === id ? updated : t)),
        });

        const cur = get();
        if (shouldQueueOffline(cur)) {
          const affectedWalletIds = new Set(
            [existing.walletId, existing.toWalletId, updated.walletId, updated.toWalletId].filter(Boolean) as string[]
          );
          const affectedWallets = nextWallets.filter((w) => affectedWalletIds.has(w.id));
          if (!canAutoSync(cur) || isBrowserOffline()) {
            for (const w of affectedWallets) enqueueOfflineOp('wallets', w.id, 'upsert');
            const count = enqueueOfflineOp('transactions', updated.id, 'upsert');
            set({
              realtimeStatus: 'error',
              realtimeMessage: `Offline — perubahan masuk antrean sync (${count} tertunda).`,
            });
          } else {
            void (async () => {
              let failed = false;
              let failMsg: string | undefined;
              for (const w of affectedWallets) {
                const wRes = await upsertRemoteEntity(cur.integration, 'wallets', w);
                if (!wRes.ok) {
                  enqueueOfflineOp('wallets', w.id, 'upsert');
                  failed = true;
                  failMsg = wRes.message;
                } else {
                  removeOfflineOp('wallets', w.id);
                }
              }
              const res = await upsertRemoteEntity(cur.integration, 'transactions', updated);
              if (!res.ok) {
                enqueueOfflineOp('transactions', updated.id, 'upsert');
                failed = true;
                failMsg = res.message;
              } else {
                removeOfflineOp('transactions', updated.id);
              }
              if (failed) {
                const count = getOfflineQueueCount();
                set({
                  realtimeStatus: 'error',
                  realtimeMessage: `${failMsg ?? 'Gagal update transaksi.'} (${count} di antrean offline).`,
                });
              } else {
                set((s) => ({ integration: { ...s.integration, lastSyncedAt: new Date().toISOString() } }));
              }
            })();
          }
        }
      },

      deleteTransaction: (id) => {
        const state = get();
        const existing = state.transactions.find((t) => t.id === id);
        if (!existing) return;

        const nextWallets = applyTransactionToWallets(state.wallets, existing, -1);
        set({
          wallets: nextWallets,
          transactions: state.transactions.filter((t) => t.id !== id),
          selectedTransactionId: state.selectedTransactionId === id ? null : state.selectedTransactionId,
        });

        const cur = get();
        if (shouldQueueOffline(cur)) {
          const affectedWalletIds = new Set([existing.walletId, existing.toWalletId].filter(Boolean) as string[]);
          const affectedWallets = nextWallets.filter((w) => affectedWalletIds.has(w.id));
          if (!canAutoSync(cur) || isBrowserOffline()) {
            for (const w of affectedWallets) enqueueOfflineOp('wallets', w.id, 'upsert');
            const count = enqueueOfflineOp('transactions', id, 'delete');
            set({
              realtimeStatus: 'error',
              realtimeMessage: `Offline — hapus transaksi masuk antrean sync (${count} tertunda).`,
            });
          } else {
            void (async () => {
              const res = await deleteRemoteEntity(cur.integration, 'transactions', id);
              let failed = !res.ok;
              let failMsg = res.message;
              if (!res.ok) enqueueOfflineOp('transactions', id, 'delete');
              else removeOfflineOp('transactions', id);
              for (const w of affectedWallets) {
                const wRes = await upsertRemoteEntity(cur.integration, 'wallets', w);
                if (!wRes.ok) {
                  enqueueOfflineOp('wallets', w.id, 'upsert');
                  failed = true;
                  failMsg = wRes.message;
                } else {
                  removeOfflineOp('wallets', w.id);
                }
              }
              if (failed) {
                set({
                  realtimeStatus: 'error',
                  realtimeMessage: `${failMsg ?? 'Gagal hapus transaksi.'} (masuk antrean offline).`,
                });
              } else {
                set((s) => ({ integration: { ...s.integration, lastSyncedAt: new Date().toISOString() } }));
              }
            })();
          }
        }
      },

      addWallet: (input) => {
        const now = new Date().toISOString();
        const wallet: Wallet = {
          ...input,
          id: generateId('w'),
          createdAt: now,
          updatedAt: now,
        };
        set((s) => ({ wallets: [...s.wallets, wallet] }));
        queueAwareUpsert(get, set, 'wallets', wallet);
      },

      updateWallet: (id, patch) => {
        set((s) => ({
          wallets: s.wallets.map((w) =>
            w.id === id ? { ...w, ...patch, updatedAt: new Date().toISOString() } : w
          ),
        }));
        const updated = get().wallets.find((w) => w.id === id);
        if (updated) queueAwareUpsert(get, set, 'wallets', updated);
      },

      deleteWallet: (id) => {
        set((s) => ({
          wallets: s.wallets.filter((w) => w.id !== id),
        }));
        queueAwareDelete(get, set, 'wallets', id);
      },

      addCategory: (input) => {
        const cat: Category = { ...input, id: generateId('cat') };
        set((s) => ({
          categories: [...s.categories, cat],
        }));
        queueAwareUpsert(get, set, 'categories', cat);
      },

      updateCategory: (id, patch) => {
        set((s) => ({
          categories: s.categories.map((c) => (c.id === id ? { ...c, ...patch } : c)),
        }));
        const updated = get().categories.find((c) => c.id === id);
        if (updated) queueAwareUpsert(get, set, 'categories', updated);
      },

      deleteCategory: (id) => {
        set((s) => ({
          categories: s.categories.filter((c) => c.id !== id),
        }));
        queueAwareDelete(get, set, 'categories', id);
      },

      addSubCategory: (categoryId, name) => {
        const trimmed = name.trim();
        if (!trimmed) return;
        set((s) => ({
          categories: s.categories.map((c) =>
            c.id === categoryId
              ? {
                  ...c,
                  subCategories: [...c.subCategories, { id: generateId('sub'), name: trimmed }],
                }
              : c
          ),
        }));
        const updated = get().categories.find((c) => c.id === categoryId);
        if (updated) queueAwareUpsert(get, set, 'categories', updated);
      },

      renameSubCategory: (categoryId, subCategoryId, name) => {
        const trimmed = name.trim();
        if (!trimmed) return;
        set((s) => ({
          categories: s.categories.map((c) =>
            c.id === categoryId
              ? {
                  ...c,
                  subCategories: c.subCategories.map((sub) =>
                    sub.id === subCategoryId ? { ...sub, name: trimmed } : sub
                  ),
                }
              : c
          ),
        }));
        const updated = get().categories.find((c) => c.id === categoryId);
        if (updated) queueAwareUpsert(get, set, 'categories', updated);
      },

      deleteSubCategory: (categoryId, subCategoryId) => {
        set((s) => ({
          categories: s.categories.map((c) =>
            c.id === categoryId
              ? {
                  ...c,
                  subCategories: c.subCategories.filter((sub) => sub.id !== subCategoryId),
                }
              : c
          ),
        }));
        const updated = get().categories.find((c) => c.id === categoryId);
        if (updated) queueAwareUpsert(get, set, 'categories', updated);
      },

      addBudget: (input) => {
        const budget: Budget = { ...input, id: generateId('b'), createdAt: new Date().toISOString() };
        set((s) => ({
          budgets: [...s.budgets, budget],
        }));
        queueAwareUpsert(get, set, 'budgets', budget);
      },

      updateBudget: (id, patch) => {
        set((s) => ({
          budgets: s.budgets.map((b) => (b.id === id ? { ...b, ...patch } : b)),
        }));
        const updated = get().budgets.find((b) => b.id === id);
        if (updated) queueAwareUpsert(get, set, 'budgets', updated);
      },

      deleteBudget: (id) => {
        set((s) => ({
          budgets: s.budgets.filter((b) => b.id !== id),
        }));
        queueAwareDelete(get, set, 'budgets', id);
      },

      addReminder: (input) => {
        const rem: Reminder = { ...input, id: generateId('rem'), createdAt: new Date().toISOString() };
        set((s) => ({
          reminders: [...s.reminders, rem],
        }));
        queueAwareUpsert(get, set, 'reminders', rem);
      },

      updateReminder: (id, patch) => {
        set((s) => ({
          reminders: s.reminders.map((r) => (r.id === id ? { ...r, ...patch } : r)),
        }));
        const updated = get().reminders.find((r) => r.id === id);
        if (updated) queueAwareUpsert(get, set, 'reminders', updated);
      },

      deleteReminder: (id) => {
        set((s) => ({
          reminders: s.reminders.filter((r) => r.id !== id),
        }));
        queueAwareDelete(get, set, 'reminders', id);
      },

      markReminderDoneThisMonth: (id) => {
        const month = getCurrentMonthKey();
        set((s) => ({
          reminders: s.reminders.map((r) =>
            r.id === id ? { ...r, lastCompletedMonth: month } : r
          ),
        }));
        const updated = get().reminders.find((r) => r.id === id);
        if (updated) queueAwareUpsert(get, set, 'reminders', updated);
      },

      addAlert: (input) =>
        set((s) => {
          const id = input.id ?? generateId('alrt');
          if (s.alerts.some((a) => a.id === id)) return s;
          const item: AlertItem = {
            ...input,
            id,
            read: false,
            createdAt: input.createdAt ?? new Date().toISOString(),
          };
          return {
            alerts: [item, ...s.alerts].slice(0, 30),
          };
        }),

      markAllAlertsRead: () =>
        set((s) => ({
          alerts: s.alerts.map((a) => ({ ...a, read: true })),
        })),

      dismissAlert: (id) =>
        set((s) => ({
          alerts: s.alerts.filter((a) => a.id !== id),
        })),

      setRealtimeState: (realtimeStatus, realtimeMessage = null) =>
        set({ realtimeStatus, realtimeMessage }),

      setAuthEmail: (authEmail) => set({ authEmail }),

      setAuthReady: (authReady) => set({ authReady }),

      setPendingSyncConflict: (pendingSyncConflict) => set({ pendingSyncConflict }),

      bumpSyncReconnect: () => set((s) => ({ syncReconnectNonce: s.syncReconnectNonce + 1 })),

      applyRemoteUpsert: (table, record) =>
        set((s) => {
          const nextLastSync = new Date().toISOString();
          const nextIntegration = { ...s.integration, lastSyncedAt: nextLastSync };
          switch (table) {
            case 'wallets':
              return { wallets: upsertById(s.wallets, record as Wallet), integration: nextIntegration };
            case 'categories':
              return { categories: upsertById(s.categories, record as Category), integration: nextIntegration };
            case 'transactions':
              return {
                transactions: upsertById(s.transactions, record as Transaction, true),
                integration: nextIntegration,
              };
            case 'budgets':
              return { budgets: upsertById(s.budgets, record as Budget), integration: nextIntegration };
            case 'reminders':
              return { reminders: upsertById(s.reminders, record as Reminder), integration: nextIntegration };
          }
        }),

      applyRemoteDelete: (table, id) =>
        set((s) => {
          const nextLastSync = new Date().toISOString();
          const nextIntegration = { ...s.integration, lastSyncedAt: nextLastSync };
          switch (table) {
            case 'wallets':
              return { wallets: s.wallets.filter((x) => x.id !== id), integration: nextIntegration };
            case 'categories':
              return { categories: s.categories.filter((x) => x.id !== id), integration: nextIntegration };
            case 'transactions':
              return {
                transactions: s.transactions.filter((x) => x.id !== id),
                selectedTransactionId: s.selectedTransactionId === id ? null : s.selectedTransactionId,
                integration: nextIntegration,
              };
            case 'budgets':
              return { budgets: s.budgets.filter((x) => x.id !== id), integration: nextIntegration };
            case 'reminders':
              return { reminders: s.reminders.filter((x) => x.id !== id), integration: nextIntegration };
          }
        }),

      updateIntegration: (patch) =>
        set((s) => ({
          integration: { ...s.integration, ...patch },
        })),

      replaceAllData: (data) =>
        set((s) => {
          const nextBudgets = data.budgets ?? s.budgets;
          const validBudgetIds = new Set(nextBudgets.map((b) => b.id));
          const cleanedAlerts = s.alerts.filter(
            (a) =>
              a.id !== 'alert_init_coffee' &&
              a.id !== 'alert_init_food' &&
              (!a.budgetId || validBudgetIds.has(a.budgetId))
          );
          const nextCategories =
            data.categories && data.categories.length > 0 ? data.categories : s.categories;
          return {
            wallets: data.wallets ?? s.wallets,
            categories: nextCategories.length > 0 ? nextCategories : DEFAULT_CATEGORIES,
            transactions: data.transactions ?? s.transactions,
            budgets: nextBudgets,
            reminders: data.reminders ?? s.reminders,
            alerts: cleanedAlerts,
          };
        }),

      loadDemoData: () => {
        const fresh = createDemoSeedData();
        set({
          wallets: fresh.wallets,
          categories: fresh.categories,
          transactions: fresh.transactions,
          budgets: fresh.budgets,
          reminders: fresh.reminders,
          selectedMonth: getCurrentMonthKey(),
        });
      },

      resetEmptyData: () => {
        set({
          wallets: createInitialWallets(),
          categories: DEFAULT_CATEGORIES,
          transactions: [],
          budgets: [],
          reminders: [],
          alerts: [],
          selectedTransactionId: null,
        });
      },
    }),
    {
      name: 'dompetku_local_v1',
      partialize: (state) => ({
        wallets: state.wallets,
        categories: state.categories,
        transactions: state.transactions,
        budgets: state.budgets,
        reminders: state.reminders,
        alerts: state.alerts,
        integration: state.integration,
        theme: state.theme,
        activeTab: state.activeTab,
        selectedMonth: state.selectedMonth,
        monthCutoffDay: state.monthCutoffDay,
      }),
      merge: (persisted, current) => {
        const p = (persisted as Partial<FinanceStore>) ?? {};
        const validTabs: NavTab[] = [
          'dashboard',
          'transactions',
          'wallets',
          'budgets',
          'analytics',
          'categories',
          'reminders',
          'reports',
          'telegram',
          'thermal',
          'business',
        ];
        const resolvedSupabaseUrl = p.integration?.supabaseUrl || envSupabaseUrl;
        const resolvedSupabaseAnon = p.integration?.supabaseAnonKey || envSupabaseAnon;
        const mergedIntegration = {
          ...current.integration,
          ...(p.integration ?? {}),
          supabaseUrl: resolvedSupabaseUrl,
          supabaseAnonKey: resolvedSupabaseAnon,
          // Always keep auto-sync enabled whenever Supabase credentials are configured
          syncEnabled: Boolean(resolvedSupabaseUrl && resolvedSupabaseAnon),
        };
        const mergedCutoff =
          typeof p.monthCutoffDay === 'number' ? clampCutoffDay(p.monthCutoffDay) : current.monthCutoffDay;
        const nextBudgets = Array.isArray(p.budgets) ? p.budgets : current.budgets;
        const validBudgetIds = new Set(nextBudgets.map((b) => b.id));
        const cleanedAlerts = Array.isArray(p.alerts)
          ? p.alerts.filter(
              (a) =>
                a &&
                a.id !== 'alert_init_coffee' &&
                a.id !== 'alert_init_food' &&
                (!a.budgetId || validBudgetIds.has(a.budgetId))
            )
          : [];
        return {
          ...current,
          ...p,
          alerts: cleanedAlerts,
          monthCutoffDay: mergedCutoff,
          activeTab: p.activeTab && validTabs.includes(p.activeTab) ? p.activeTab : current.activeTab,
          selectedMonth:
            typeof p.selectedMonth === 'string' && /^\d{4}-\d{2}$/.test(p.selectedMonth)
              ? p.selectedMonth
              : getCurrentPeriodMonthKey(new Date(), mergedCutoff),
          integration: mergedIntegration,
        };
      },
    }
  )
);

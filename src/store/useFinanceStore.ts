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
import { formatIDR, generateId, getCurrentMonthKey } from '../utils/format';
import { sendTelegramDirectMessage, triggerBrowserNotification } from '../services/supabaseSync';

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
  theme: 'light' | 'dark';
  isMobileLayout: boolean;
  selectedTransactionId: string | null;
  mobileSheetOpen: boolean;

  setActiveTab: (tab: NavTab) => void;
  setSelectedMonth: (month: string) => void;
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
  markAllAlertsRead: () => void;
  dismissAlert: (id: string) => void;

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

const seed = createDemoSeedData();

const DEFAULT_INTEGRATION: IntegrationConfig = {
  supabaseUrl: '',
  supabaseAnonKey: '',
  supabaseUserId: '',
  syncEnabled: false,
  telegramBotToken: '',
  telegramChatId: '',
  telegramWebhookUrl: '',
  telegramAlertOnBudget: true,
  telegramDailyReminder: true,
  geminiApiKey: '',
};

export const useFinanceStore = create<FinanceStore>()(
  persist(
    (set, get) => ({
      wallets: seed.wallets,
      categories: seed.categories,
      transactions: seed.transactions,
      budgets: seed.budgets,
      reminders: seed.reminders,
      alerts: [
        {
          id: 'alert_init_coffee',
          severity: 'danger',
          title: 'Budget Kopi & Jajan Melampaui Batas!',
          message: 'Pengeluaran Kopi & Jajan bulan ini Rp 345.000 (115% dari batas Rp 300.000).',
          createdAt: new Date().toISOString(),
          read: false,
          budgetId: 'b_coffee',
        },
        {
          id: 'alert_init_food',
          severity: 'warning',
          title: 'Budget Makanan & Minuman Mendekati Batas',
          message: 'Sudah terpakai 87% dari batas Rp 2.500.000 bulan ini.',
          createdAt: new Date().toISOString(),
          read: false,
          budgetId: 'b_food',
        },
      ],
      integration: DEFAULT_INTEGRATION,

      activeTab: 'dashboard',
      selectedMonth: getCurrentMonthKey(),
      theme: 'light',
      isMobileLayout: false,
      selectedTransactionId: null,
      mobileSheetOpen: false,

      setActiveTab: (activeTab) => set({ activeTab }),
      setSelectedMonth: (selectedMonth) => set({ selectedMonth }),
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
          const txMonth = tx.date.slice(0, 7);
          const beforeStatuses = computeBudgetStatuses(
            state.budgets,
            state.transactions,
            state.categories,
            txMonth
          );
          const afterStatuses = computeBudgetStatuses(
            state.budgets,
            nextTransactions,
            state.categories,
            txMonth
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
      },

      updateWallet: (id, patch) =>
        set((s) => ({
          wallets: s.wallets.map((w) =>
            w.id === id ? { ...w, ...patch, updatedAt: new Date().toISOString() } : w
          ),
        })),

      deleteWallet: (id) =>
        set((s) => ({
          wallets: s.wallets.filter((w) => w.id !== id),
        })),

      addCategory: (input) =>
        set((s) => ({
          categories: [...s.categories, { ...input, id: generateId('cat') }],
        })),

      updateCategory: (id, patch) =>
        set((s) => ({
          categories: s.categories.map((c) => (c.id === id ? { ...c, ...patch } : c)),
        })),

      deleteCategory: (id) =>
        set((s) => ({
          categories: s.categories.filter((c) => c.id !== id),
        })),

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
      },

      deleteSubCategory: (categoryId, subCategoryId) =>
        set((s) => ({
          categories: s.categories.map((c) =>
            c.id === categoryId
              ? {
                  ...c,
                  subCategories: c.subCategories.filter((sub) => sub.id !== subCategoryId),
                }
              : c
          ),
        })),

      addBudget: (input) =>
        set((s) => ({
          budgets: [
            ...s.budgets,
            { ...input, id: generateId('b'), createdAt: new Date().toISOString() },
          ],
        })),

      updateBudget: (id, patch) =>
        set((s) => ({
          budgets: s.budgets.map((b) => (b.id === id ? { ...b, ...patch } : b)),
        })),

      deleteBudget: (id) =>
        set((s) => ({
          budgets: s.budgets.filter((b) => b.id !== id),
        })),

      addReminder: (input) =>
        set((s) => ({
          reminders: [
            ...s.reminders,
            { ...input, id: generateId('rem'), createdAt: new Date().toISOString() },
          ],
        })),

      updateReminder: (id, patch) =>
        set((s) => ({
          reminders: s.reminders.map((r) => (r.id === id ? { ...r, ...patch } : r)),
        })),

      deleteReminder: (id) =>
        set((s) => ({
          reminders: s.reminders.filter((r) => r.id !== id),
        })),

      markReminderDoneThisMonth: (id) => {
        const month = getCurrentMonthKey();
        set((s) => ({
          reminders: s.reminders.map((r) =>
            r.id === id ? { ...r, lastCompletedMonth: month } : r
          ),
        }));
      },

      markAllAlertsRead: () =>
        set((s) => ({
          alerts: s.alerts.map((a) => ({ ...a, read: true })),
        })),

      dismissAlert: (id) =>
        set((s) => ({
          alerts: s.alerts.filter((a) => a.id !== id),
        })),

      updateIntegration: (patch) =>
        set((s) => ({
          integration: { ...s.integration, ...patch },
        })),

      replaceAllData: (data) =>
        set((s) => ({
          wallets: data.wallets ?? s.wallets,
          categories: data.categories ?? s.categories,
          transactions: data.transactions ?? s.transactions,
          budgets: data.budgets ?? s.budgets,
          reminders: data.reminders ?? s.reminders,
        })),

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
        const iso = new Date().toISOString();
        set({
          wallets: [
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
          ],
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
      }),
    }
  )
);

export type WalletKind = 'asset' | 'liability';

export type WalletSubType =
  | 'cash'
  | 'bank'
  | 'ewallet'
  | 'investment'
  | 'savings'
  | 'credit_card'
  | 'loan'
  | 'installment';

export interface Wallet {
  id: string;
  name: string;
  kind: WalletKind;
  subType: WalletSubType;
  /** Asset wallets may go negative (e.g. over-budget personal Cash). Liabilities store remaining debt >= 0. */
  balance: number;
  /** Whether an asset wallet is included in Total Assets & Net Worth (default: true). */
  includeInNetWorth?: boolean;
  creditLimit?: number;
  dueDay?: number;
  color: string;
  icon: string;
  note?: string;
  archived?: boolean;
  createdAt: string;
  updatedAt: string;
}

export type CategoryType = 'expense' | 'income';

export interface SubCategory {
  id: string;
  name: string;
}

export interface Category {
  id: string;
  name: string;
  type: CategoryType;
  icon: string;
  color: string;
  subCategories: SubCategory[];
}

export type TransactionType = 'expense' | 'income' | 'transfer' | 'debt_payment';

export interface ReceiptItem {
  name: string;
  qty: number;
  price: number;
}

export interface Transaction {
  id: string;
  type: TransactionType;
  amount: number;
  walletId: string;
  toWalletId?: string;
  categoryId?: string;
  subCategoryId?: string;
  /** YYYY-MM-DD */
  date: string;
  /** HH:mm */
  time: string;
  note: string;
  merchant?: string;
  items?: ReceiptItem[];
  source: 'web' | 'telegram' | 'receipt';
  receiptMeta?: {
    fileName?: string;
    mimeType?: string;
    summary?: string;
  };
  createdAt: string;
  updatedAt: string;
}

export interface Budget {
  id: string;
  categoryId: string;
  subCategoryId?: string;
  /** 'monthly' applies to every month, or specific 'YYYY-MM' */
  month: string;
  limit: number;
  /** Percentage threshold to trigger warning alert (default 80) */
  alertThreshold: number;
  notifyTelegram: boolean;
  createdAt: string;
}

export type ReminderType = 'daily_log' | 'bill' | 'debt_due' | 'custom';

export interface Reminder {
  id: string;
  title: string;
  type: ReminderType;
  /** HH:mm */
  time: string;
  /** 1-31 for monthly bills/debts */
  dayOfMonth?: number;
  amount?: number;
  walletId?: string;
  categoryId?: string;
  enabled: boolean;
  notifyBrowser: boolean;
  notifyTelegram: boolean;
  lastCompletedMonth?: string;
  createdAt: string;
}

export interface IntegrationConfig {
  supabaseUrl: string;
  supabaseAnonKey: string;
  supabaseUserId: string;
  /** User UUID that has already completed initial sync reconciliation on this browser. */
  syncedForUserId?: string;
  syncEnabled: boolean;
  lastSyncedAt?: string;
  telegramBotToken: string;
  telegramChatId: string;
  telegramWebhookUrl: string;
  telegramAlertOnBudget: boolean;
  telegramDailyReminder: boolean;
  geminiApiKey: string;
}

export interface AlertItem {
  id: string;
  severity: 'danger' | 'warning' | 'info';
  title: string;
  message: string;
  createdAt: string;
  read: boolean;
  budgetId?: string;
}

export type NavTab =
  | 'dashboard'
  | 'transactions'
  | 'wallets'
  | 'budgets'
  | 'analytics'
  | 'categories'
  | 'reminders'
  | 'reports'
  | 'telegram'
  | 'receivables'
  | 'thermal'
  | 'business';

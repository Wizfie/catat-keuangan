import type { Budget, Category, Reminder, Transaction, Wallet } from '../types/finance';
import { formatShortMonthLabel, isDateInPeriod, shiftMonth } from './format';

const WALLET_SUBTYPE_PRIORITY: Record<string, number> = {
  cash: 0,
  bank: 1,
  ewallet: 2,
  savings: 3,
  investment: 4,
  credit_card: 10,
  installment: 11,
  loan: 12,
};

/**
 * Picks the primary default wallet for quick entry, receipt scan, and parsers.
 * Always prioritizes Cash / Tunai over Bank, E-Wallet, Savings, or Investment.
 */
export function pickDefaultWallet(wallets: Wallet[]): Wallet | undefined {
  const active = wallets.filter((w) => !w.archived);
  if (active.length === 0) return undefined;
  const assets = active.filter((w) => w.kind === 'asset');

  return (
    assets.find((w) => w.subType === 'cash' && w.includeInNetWorth !== false) ??
    assets.find((w) => w.subType === 'cash') ??
    assets.find((w) => w.subType !== 'investment' && /tunai|cash|pribadi/i.test(w.name)) ??
    assets.find(
      (w) => w.includeInNetWorth !== false && w.subType !== 'investment' && w.subType !== 'savings'
    ) ??
    assets.find((w) => w.subType !== 'investment') ??
    assets[0] ??
    active[0]
  );
}

/**
 * Sorts wallets for dropdown selectors so Cash / Tunai appears first among assets,
 * followed by Bank, E-Wallet, Savings, Investment, and Liabilities.
 */
export function sortWalletsForSelect(wallets: Wallet[]): Wallet[] {
  return [...wallets].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'asset' ? -1 : 1;
    const pa = WALLET_SUBTYPE_PRIORITY[a.subType] ?? (a.kind === 'asset' ? 5 : 15);
    const pb = WALLET_SUBTYPE_PRIORITY[b.subType] ?? (b.kind === 'asset' ? 5 : 15);
    if (pa !== pb) return pa - pb;
    const aInc = a.includeInNetWorth !== false ? 0 : 1;
    const bInc = b.includeInNetWorth !== false ? 0 : 1;
    if (aInc !== bInc) return aInc - bInc;
    return 0;
  });
}

export interface NetWorthSummary {
  totalAssets: number;
  excludedAssets: number;
  totalLiabilities: number;
  netWorth: number;
  debtToAssetRatio: number;
  assetWallets: Wallet[];
  includedAssetWallets: Wallet[];
  excludedAssetWallets: Wallet[];
  liabilityWallets: Wallet[];
}

export function computeNetWorth(wallets: Wallet[]): NetWorthSummary {
  const active = wallets.filter((w) => !w.archived);
  const assetWallets = active.filter((w) => w.kind === 'asset');
  const includedAssetWallets = assetWallets.filter((w) => w.includeInNetWorth !== false);
  const excludedAssetWallets = assetWallets.filter((w) => w.includeInNetWorth === false);
  const liabilityWallets = active.filter((w) => w.kind === 'liability');

  const totalAssets = includedAssetWallets.reduce((sum, w) => sum + w.balance, 0);
  const excludedAssets = excludedAssetWallets.reduce((sum, w) => sum + w.balance, 0);
  const totalLiabilities = liabilityWallets.reduce((sum, w) => sum + Math.max(0, w.balance), 0);
  const netWorth = totalAssets - totalLiabilities;
  const debtToAssetRatio = totalAssets > 0 ? Math.round((totalLiabilities / totalAssets) * 100) : 0;

  return {
    totalAssets,
    excludedAssets,
    totalLiabilities,
    netWorth,
    debtToAssetRatio,
    assetWallets,
    includedAssetWallets,
    excludedAssetWallets,
    liabilityWallets,
  };
}

export interface MonthlySummary {
  month: string;
  income: number;
  expense: number;
  netCashflow: number;
  savingsRate: number;
  transactionCount: number;
}

export function computeMonthlySummary(
  transactions: Transaction[],
  monthKey: string,
  cutoffDay = 1
): MonthlySummary {
  let income = 0;
  let expense = 0;
  let count = 0;

  for (const tx of transactions) {
    if (!isDateInPeriod(tx.date, monthKey, cutoffDay)) continue;
    count++;
    if (tx.type === 'income') income += tx.amount;
    if (tx.type === 'expense') expense += tx.amount;
  }

  const netCashflow = income - expense;
  const savingsRate = income > 0 ? Math.round(((income - expense) / income) * 100) : 0;

  return {
    month: monthKey,
    income,
    expense,
    netCashflow,
    savingsRate,
    transactionCount: count,
  };
}

export interface BudgetStatus {
  budget: Budget;
  categoryName: string;
  subCategoryName?: string;
  color: string;
  icon: string;
  spent: number;
  remaining: number;
  percent: number;
  status: 'safe' | 'warning' | 'exceeded';
}

export function computeBudgetStatuses(
  budgets: Budget[],
  transactions: Transaction[],
  categories: Category[],
  monthKey: string,
  cutoffDay = 1
): BudgetStatus[] {
  const applicable = budgets.filter((b) => b.month === 'monthly' || b.month === monthKey);
  const monthExpenses = transactions.filter(
    (t) => t.type === 'expense' && isDateInPeriod(t.date, monthKey, cutoffDay)
  );

  return applicable.map((budget) => {
    const cat = categories.find((c) => c.id === budget.categoryId);
    const sub = cat?.subCategories.find((s) => s.id === budget.subCategoryId);

    const spent = monthExpenses
      .filter((t) => {
        if (budget.categoryId === 'ALL') return true;
        if (t.categoryId !== budget.categoryId) return false;
        if (budget.subCategoryId && t.subCategoryId !== budget.subCategoryId) return false;
        return true;
      })
      .reduce((sum, t) => sum + t.amount, 0);

    const percent = budget.limit > 0 ? Math.round((spent / budget.limit) * 100) : 0;
    const remaining = budget.limit - spent;
    const status: BudgetStatus['status'] =
      percent >= 100 ? 'exceeded' : percent >= budget.alertThreshold ? 'warning' : 'safe';

    return {
      budget,
      categoryName: budget.categoryId === 'ALL' ? 'Semua Pengeluaran' : cat?.name ?? 'Kategori',
      subCategoryName: sub?.name,
      color: cat?.color ?? '#2563eb',
      icon: cat?.icon ?? 'Wallet',
      spent,
      remaining,
      percent,
      status,
    };
  });
}

export interface CashflowPoint {
  month: string;
  label: string;
  income: number;
  expense: number;
  net: number;
}

export function computeCashflowSeries(
  transactions: Transaction[],
  endMonthKey: string,
  monthsCount = 6,
  cutoffDay = 1
): CashflowPoint[] {
  const result: CashflowPoint[] = [];
  for (let i = monthsCount - 1; i >= 0; i--) {
    const mKey = shiftMonth(endMonthKey, -i);
    const summary = computeMonthlySummary(transactions, mKey, cutoffDay);
    result.push({
      month: mKey,
      label: formatShortMonthLabel(mKey),
      income: summary.income,
      expense: summary.expense,
      net: summary.netCashflow,
    });
  }
  return result;
}

export interface CategorySlice {
  categoryId: string;
  name: string;
  color: string;
  amount: number;
  percent: number;
  subBreakdown: { subCategoryId: string; name: string; amount: number }[];
}

export function computeCategoryBreakdown(
  transactions: Transaction[],
  categories: Category[],
  monthKey: string,
  type: 'expense' | 'income' = 'expense',
  cutoffDay = 1
): CategorySlice[] {
  const filtered = transactions.filter(
    (t) => t.type === type && isDateInPeriod(t.date, monthKey, cutoffDay)
  );
  const total = filtered.reduce((s, t) => s + t.amount, 0);
  if (total === 0) return [];

  const map = new Map<
    string,
    { amount: number; subs: Map<string, number> }
  >();

  for (const tx of filtered) {
    const catId = tx.categoryId ?? 'uncategorized';
    if (!map.has(catId)) {
      map.set(catId, { amount: 0, subs: new Map() });
    }
    const entry = map.get(catId)!;
    entry.amount += tx.amount;

    const subId = tx.subCategoryId ?? '_none';
    entry.subs.set(subId, (entry.subs.get(subId) ?? 0) + tx.amount);
  }

  const slices: CategorySlice[] = [];
  for (const [catId, data] of map.entries()) {
    const cat = categories.find((c) => c.id === catId);
    const subBreakdown = Array.from(data.subs.entries())
      .map(([subId, amount]) => {
        const subName =
          subId === '_none'
            ? 'Umum'
            : cat?.subCategories.find((s) => s.id === subId)?.name ?? 'Lainnya';
        return { subCategoryId: subId, name: subName, amount };
      })
      .sort((a, b) => b.amount - a.amount);

    slices.push({
      categoryId: catId,
      name: cat?.name ?? 'Lainnya',
      color: cat?.color ?? '#64748b',
      amount: data.amount,
      percent: Math.round((data.amount / total) * 100),
      subBreakdown,
    });
  }

  return slices.sort((a, b) => b.amount - a.amount);
}

export interface NetWorthPoint {
  month: string;
  label: string;
  assets: number;
  liabilities: number;
  netWorth: number;
}

/**
 * Reconstructs historical Net Worth trend backwards from current wallet balances
 * using recorded transactions for each month.
 */
export function computeNetWorthHistory(
  wallets: Wallet[],
  transactions: Transaction[],
  endMonthKey: string,
  monthsCount = 6,
  cutoffDay = 1
): NetWorthPoint[] {
  const walletMap = new Map(wallets.map((w) => [w.id, w]));
  const current = computeNetWorth(wallets);

  let runningAssets = current.totalAssets;
  let runningLiabilities = current.totalLiabilities;

  const points: NetWorthPoint[] = [];

  for (let i = 0; i < monthsCount; i++) {
    const mKey = shiftMonth(endMonthKey, -i);
    points.unshift({
      month: mKey,
      label: formatShortMonthLabel(mKey),
      assets: Math.max(0, Math.round(runningAssets)),
      liabilities: Math.max(0, Math.round(runningLiabilities)),
      netWorth: Math.round(runningAssets - runningLiabilities),
    });

    // Undo this month's transactions to estimate previous month-end balances
    const monthTxs = transactions.filter((t) => isDateInPeriod(t.date, mKey, cutoffDay));
    const isIncludedAsset = (w?: Wallet) => Boolean(w && w.kind === 'asset' && w.includeInNetWorth !== false);

    for (const tx of monthTxs) {
      const fromWallet = walletMap.get(tx.walletId);
      const toWallet = tx.toWalletId ? walletMap.get(tx.toWalletId) : undefined;

      if (tx.type === 'income') {
        if (fromWallet?.kind === 'liability') {
          runningLiabilities += tx.amount;
        } else if (isIncludedAsset(fromWallet)) {
          runningAssets -= tx.amount;
        }
      } else if (tx.type === 'expense') {
        if (fromWallet?.kind === 'liability') {
          runningLiabilities -= tx.amount;
        } else if (isIncludedAsset(fromWallet)) {
          runningAssets += tx.amount;
        }
      } else if (tx.type === 'debt_payment') {
        // Paid from asset to liability -> undo means asset goes back up, liability goes back up
        if (isIncludedAsset(fromWallet)) runningAssets += tx.amount;
        runningLiabilities += tx.amount;
      } else if (tx.type === 'transfer' && fromWallet && toWallet) {
        if (isIncludedAsset(fromWallet) && toWallet.kind === 'liability') {
          runningAssets += tx.amount;
          runningLiabilities += tx.amount;
        } else if (fromWallet.kind === 'liability' && isIncludedAsset(toWallet)) {
          runningAssets -= tx.amount;
          runningLiabilities -= tx.amount;
        } else if (isIncludedAsset(fromWallet) && !isIncludedAsset(toWallet) && toWallet.kind === 'asset') {
          runningAssets += tx.amount;
        } else if (!isIncludedAsset(fromWallet) && fromWallet.kind === 'asset' && isIncludedAsset(toWallet)) {
          runningAssets -= tx.amount;
        }
      }
    }
  }

  return points;
}

export interface WeeklySpendingSummary {
  weekStart: string;
  weekEnd: string;
  thisWeekTotal: number;
  lastWeekTotal: number;
  deltaPercent: number | null;
  txCount: number;
  daily: Array<{ dayLabel: string; date: string; amount: number; isToday: boolean }>;
}

function toIsoDateLocal(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Computes Monday–Sunday weekly expense summary (Indonesian week standard)
 * plus comparison against the previous 7-day week.
 */
export function computeWeeklySpending(
  transactions: Transaction[],
  now = new Date()
): WeeklySpendingSummary {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const dayOfWeek = today.getDay(); // 0=Sun, 1=Mon, ...
  const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;

  const monday = new Date(today);
  monday.setDate(today.getDate() + diffToMonday);

  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);

  const prevMonday = new Date(monday);
  prevMonday.setDate(monday.getDate() - 7);

  const prevSunday = new Date(monday);
  prevSunday.setDate(monday.getDate() - 1);

  const weekStart = toIsoDateLocal(monday);
  const weekEnd = toIsoDateLocal(sunday);
  const prevStart = toIsoDateLocal(prevMonday);
  const prevEnd = toIsoDateLocal(prevSunday);
  const todayStr = toIsoDateLocal(today);

  const dayLabels = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'];
  const dailyMap = new Map<string, number>();
  const dailyDates: string[] = [];

  for (let i = 0; i < 7; i++) {
    const cur = new Date(monday);
    cur.setDate(monday.getDate() + i);
    const iso = toIsoDateLocal(cur);
    dailyDates.push(iso);
    dailyMap.set(iso, 0);
  }

  let thisWeekTotal = 0;
  let lastWeekTotal = 0;
  let txCount = 0;

  for (const tx of transactions) {
    if (tx.type !== 'expense') continue;
    if (tx.date >= weekStart && tx.date <= weekEnd) {
      thisWeekTotal += tx.amount;
      txCount++;
      dailyMap.set(tx.date, (dailyMap.get(tx.date) ?? 0) + tx.amount);
    } else if (tx.date >= prevStart && tx.date <= prevEnd) {
      lastWeekTotal += tx.amount;
    }
  }

  const deltaPercent =
    lastWeekTotal > 0 ? Math.round(((thisWeekTotal - lastWeekTotal) / lastWeekTotal) * 100) : null;

  return {
    weekStart,
    weekEnd,
    thisWeekTotal,
    lastWeekTotal,
    deltaPercent,
    txCount,
    daily: dailyDates.map((date, idx) => ({
      dayLabel: dayLabels[idx],
      date,
      amount: dailyMap.get(date) ?? 0,
      isToday: date === todayStr,
    })),
  };
}

export interface DueReminder {
  reminder: Reminder;
  daysUntilDue: number;
  status: 'overdue' | 'today' | 'upcoming';
}

export function getActiveReminders(reminders: Reminder[], now = new Date()): DueReminder[] {
  const todayDay = now.getDate();
  const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const due: DueReminder[] = [];

  for (const r of reminders) {
    if (!r.enabled) continue;
    if (r.type === 'daily_log') {
      due.push({ reminder: r, daysUntilDue: 0, status: 'today' });
      continue;
    }

    if (r.dayOfMonth) {
      if (r.lastCompletedMonth === currentMonth) continue;
      const diff = r.dayOfMonth - todayDay;
      if (diff < 0) {
        due.push({ reminder: r, daysUntilDue: diff, status: 'overdue' });
      } else if (diff === 0) {
        due.push({ reminder: r, daysUntilDue: 0, status: 'today' });
      } else if (diff <= 5) {
        due.push({ reminder: r, daysUntilDue: diff, status: 'upcoming' });
      }
    }
  }

  return due.sort((a, b) => a.daysUntilDue - b.daysUntilDue);
}

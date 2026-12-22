import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  BellRing,
  Bot,
  Camera,
  ChevronRight,
  CreditCard,
  Plus,
  ShieldAlert,
  TrendingUp,
} from 'lucide-react';
import { useMemo } from 'react';
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis } from 'recharts';
import { IconBadge } from '../components/IconBadge';
import { InfoTooltip } from '../components/InfoTooltip';
import { SwipeableRow } from '../components/SwipeableRow';
import { useFinanceStore } from '../store/useFinanceStore';
import {
  computeBudgetStatuses,
  computeCashflowSeries,
  computeMonthlySummary,
  computeNetWorth,
  computeWeeklySpending,
  getActiveReminders,
} from '../utils/financeCalc';
import { formatCompactIDR, formatDateID, formatIDR, formatMonthLabel } from '../utils/format';

export function DashboardView() {
  const {
    wallets,
    categories,
    transactions,
    budgets,
    reminders,
    selectedMonth,
    isMobileLayout,
    setActiveTab,
    setSelectedTransactionId,
    setMobileSheetOpen,
    deleteTransaction,
    markReminderDoneThisMonth,
  } = useFinanceStore();

  const nw = useMemo(() => computeNetWorth(wallets), [wallets]);
  const summary = useMemo(
    () => computeMonthlySummary(transactions, selectedMonth),
    [transactions, selectedMonth]
  );
  const budgetStatuses = useMemo(
    () => computeBudgetStatuses(budgets, transactions, categories, selectedMonth),
    [budgets, transactions, categories, selectedMonth]
  );
  const cashflowSeries = useMemo(
    () => computeCashflowSeries(transactions, selectedMonth, 6),
    [transactions, selectedMonth]
  );
  const weekly = useMemo(() => computeWeeklySpending(transactions), [transactions]);
  const weeklyMax = useMemo(
    () => Math.max(...weekly.daily.map((d) => d.amount), 1),
    [weekly]
  );
  const dueReminders = useMemo(() => getActiveReminders(reminders), [reminders]);

  const warningBudgets = budgetStatuses.filter((b) => b.status === 'exceeded' || b.status === 'warning');
  const recentTxs = useMemo(
    () =>
      [...transactions]
        .sort((a, b) => `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`))
        .slice(0, 8),
    [transactions]
  );

  const walletMap = useMemo(() => new Map(wallets.map((w) => [w.id, w])), [wallets]);
  const catMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  return (
    <div className="space-y-4">
      {/* Minimalist shadcn Net Worth Card */}
      <section className="rounded-xl border border-zinc-200 bg-white p-5 shadow-2xs">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-1.5">
              <p className="text-xs font-medium text-zinc-500">Net Worth</p>
              <InfoTooltip
                align="left"
                text="Kekayaan bersih dihitung otomatis dari Total Aset dikurangi Total Liabilitas (utang & cicilan)."
              />
              <span className="rounded-md border border-blue-200 bg-blue-50 px-1.5 py-0.5 text-[10px] font-medium text-blue-700">
                Utang {nw.debtToAssetRatio}%
              </span>
            </div>
            <h2 className="mt-1.5 text-3xl font-semibold tracking-tight text-zinc-950 tabular-nums sm:text-4xl">
              {formatIDR(nw.netWorth)}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => setActiveTab('wallets')}
            className="inline-flex h-8 items-center gap-1 rounded-md border border-zinc-200 bg-white px-2.5 text-xs font-medium text-zinc-700 shadow-2xs transition hover:bg-zinc-50 hover:text-zinc-950"
          >
            {wallets.filter((w) => !w.archived).length} Dompet <ChevronRight size={13} />
          </button>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 border-t border-zinc-100 pt-4 sm:grid-cols-3">
          <div>
            <p className="text-[11px] font-medium text-zinc-500">Total Aset</p>
            <p className="mt-0.5 text-sm font-semibold tabular-nums text-zinc-900 sm:text-base">
              {formatIDR(nw.totalAssets)}
            </p>
          </div>
          <div>
            <p className="text-[11px] font-medium text-zinc-500">Total Liabilitas</p>
            <p className="mt-0.5 text-sm font-semibold tabular-nums text-rose-600 sm:text-base">
              -{formatIDR(nw.totalLiabilities)}
            </p>
          </div>
          <div className="col-span-2 sm:col-span-1">
            <p className="text-[11px] font-medium text-zinc-500">Kesehatan Utang</p>
            <p className="mt-0.5 text-sm font-semibold text-blue-600 sm:text-base">
              {nw.debtToAssetRatio <= 30 ? 'Sehat' : nw.debtToAssetRatio <= 50 ? 'Waspada' : 'Perlu Perhatian'}
            </p>
          </div>
        </div>
      </section>

      {/* Budget Alert Banners (shadcn Alert style) */}
      {warningBudgets.length > 0 && (
        <section className="space-y-2">
          {warningBudgets.map((b) => (
            <div
              key={b.budget.id}
              onClick={() => setActiveTab('budgets')}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => e.key === 'Enter' && setActiveTab('budgets')}
              className={`flex cursor-pointer items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 transition hover:bg-opacity-90 ${
                b.status === 'exceeded'
                  ? 'border-rose-200 bg-rose-50/70 text-rose-900'
                  : 'border-amber-200 bg-amber-50/70 text-amber-900'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                {b.status === 'exceeded' ? (
                  <ShieldAlert size={16} className="shrink-0 text-rose-600" />
                ) : (
                  <AlertTriangle size={16} className="shrink-0 text-amber-600" />
                )}
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold">
                    {b.status === 'exceeded' ? 'Melampaui batas budget:' : 'Mendekati batas:'}{' '}
                    {b.categoryName}
                    {b.subCategoryName ? ` / ${b.subCategoryName}` : ''}
                  </p>
                  <p className="truncate text-[11px] opacity-80 tabular-nums">
                    {formatIDR(b.spent)} dari {formatIDR(b.budget.limit)}
                  </p>
                </div>
              </div>
              <span
                className={`shrink-0 rounded-md px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                  b.status === 'exceeded'
                    ? 'bg-rose-600 text-white'
                    : 'bg-amber-600 text-white'
                }`}
              >
                {b.percent}%
              </span>
            </div>
          ))}
        </section>
      )}

      {/* Monthly Cashflow KPIs */}
      <section className="grid grid-cols-3 gap-2.5">
        <div className="rounded-xl border border-zinc-200 bg-white p-3.5 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-zinc-500">
            <span className="truncate font-medium">Pemasukan</span>
            <ArrowUpRight size={14} className="shrink-0 text-emerald-600" />
          </div>
          <p className="mt-2 text-sm font-semibold tracking-tight text-zinc-950 tabular-nums sm:text-lg">
            {formatCompactIDR(summary.income)}
          </p>
          <p className="mt-0.5 truncate text-[11px] text-zinc-400">{formatMonthLabel(selectedMonth)}</p>
        </div>

        <div className="rounded-xl border border-zinc-200 bg-white p-3.5 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-zinc-500">
            <span className="truncate font-medium">Pengeluaran</span>
            <ArrowDownRight size={14} className="shrink-0 text-rose-600" />
          </div>
          <p className="mt-2 text-sm font-semibold tracking-tight text-zinc-950 tabular-nums sm:text-lg">
            {formatCompactIDR(summary.expense)}
          </p>
          <p className="mt-0.5 truncate text-[11px] text-zinc-400">{summary.transactionCount} catatan</p>
        </div>

        <div className="rounded-xl border border-zinc-200 bg-white p-3.5 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-zinc-500">
            <span className="truncate font-medium">Arus Kas</span>
            <TrendingUp size={14} className="shrink-0 text-blue-600" />
          </div>
          <p
            className={`mt-2 text-sm font-semibold tracking-tight tabular-nums sm:text-lg ${
              summary.netCashflow >= 0 ? 'text-blue-600' : 'text-rose-600'
            }`}
          >
            {formatCompactIDR(summary.netCashflow)}
          </p>
          <p className="mt-0.5 truncate text-[11px] text-zinc-400">Tabungan {summary.savingsRate}%</p>
        </div>
      </section>

      {/* Weekly Spending Monitor (matches iOS Widget) */}
      <section className="rounded-xl border border-zinc-200 bg-white p-4 shadow-2xs">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-1.5">
              <p className="text-xs font-medium text-zinc-500">Pengeluaran Minggu Ini</p>
              <InfoTooltip
                align="left"
                text={`Total pengeluaran Senin–Minggu (${weekly.weekStart} s/d ${weekly.weekEnd}). Data ini juga dipakai oleh iOS Home Screen Widget.`}
              />
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <p className="text-xl font-semibold tracking-tight text-zinc-950 tabular-nums">
                {formatIDR(weekly.thisWeekTotal)}
              </p>
              {weekly.deltaPercent !== null && (
                <span
                  className={`rounded-md border px-1.5 py-0.5 text-[10px] font-medium tabular-nums ${
                    weekly.deltaPercent > 0
                      ? 'border-rose-200 bg-rose-50 text-rose-700'
                      : 'border-emerald-200 bg-emerald-50 text-emerald-700'
                  }`}
                >
                  {weekly.deltaPercent > 0 ? '+' : ''}
                  {weekly.deltaPercent}% vs mgg lalu
                </span>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={() => setMobileSheetOpen(true)}
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md bg-blue-600 px-2.5 text-xs font-medium text-white shadow-2xs transition hover:bg-blue-700 lg:hidden"
          >
            <Plus size={13} /> Catat
          </button>
        </div>

        <div className="mt-3 grid grid-cols-7 items-end gap-1.5 pt-1">
          {weekly.daily.map((d) => {
            const pct = d.amount > 0 ? Math.max(14, Math.round((d.amount / weeklyMax) * 100)) : 8;
            const barLabel =
              d.amount === 0
                ? ''
                : d.amount >= 1_000_000
                  ? `${(d.amount / 1_000_000).toFixed(1).replace('.0', '')}jt`
                  : d.amount >= 1_000
                    ? `${Math.round(d.amount / 1_000)}k`
                    : String(Math.round(d.amount));
            return (
              <div key={d.date} className="flex flex-col items-center gap-1" title={`${d.dayLabel}: ${formatIDR(d.amount)}`}>
                <div className="flex h-14 w-full flex-col items-center justify-end gap-1">
                  {barLabel && (
                    <span
                      className={`text-[9px] leading-none tabular-nums ${
                        d.isToday ? 'font-semibold text-blue-600' : 'text-zinc-500'
                      }`}
                    >
                      {barLabel}
                    </span>
                  )}
                  <div
                    className={`w-full max-w-[20px] rounded-sm transition-all ${
                      d.isToday
                        ? 'bg-blue-600'
                        : d.amount > 0
                          ? 'bg-blue-200'
                          : 'bg-zinc-100'
                    }`}
                    style={{ height: `${Math.round(pct * 0.72)}%` }}
                  />
                </div>
                <span className={`text-[10px] font-medium ${d.isToday ? 'text-blue-600 font-semibold' : 'text-zinc-400'}`}>
                  {d.dayLabel}
                </span>
              </div>
            );
          })}
        </div>
      </section>

      {/* Active Reminders */}
      {dueReminders.length > 0 && (
        <section className="rounded-xl border border-zinc-200 bg-white p-4 shadow-2xs">
          <div className="mb-2.5 flex items-center justify-between">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold text-zinc-900">
              <BellRing size={14} className="text-blue-600" /> Pengingat Aktif ({dueReminders.length})
            </h3>
            <button
              type="button"
              onClick={() => setActiveTab('reminders')}
              className="text-xs font-medium text-blue-600 hover:underline"
            >
              Kelola
            </button>
          </div>
          <div className="divide-y divide-zinc-100">
            {dueReminders.slice(0, 3).map(({ reminder, status, daysUntilDue }) => (
              <div key={reminder.id} className="flex items-center justify-between gap-2 py-2 first:pt-0 last:pb-0 text-xs">
                <div className="min-w-0">
                  <p className="truncate font-medium text-zinc-900">{reminder.title}</p>
                  <p className="text-[11px] text-zinc-500">
                    {reminder.type === 'daily_log'
                      ? `Harian · ${reminder.time}`
                      : status === 'overdue'
                        ? `Terlewat ${Math.abs(daysUntilDue)} hari (Tgl ${reminder.dayOfMonth})`
                        : status === 'today'
                          ? `Jatuh tempo hari ini · ${reminder.time}`
                          : `Dalam ${daysUntilDue} hari (Tgl ${reminder.dayOfMonth})`}
                    {reminder.amount ? ` · ${formatIDR(reminder.amount)}` : ''}
                  </p>
                </div>
                {reminder.type === 'daily_log' ? (
                  <button
                    type="button"
                    onClick={() => setMobileSheetOpen(true)}
                    className="h-7 shrink-0 rounded-md bg-blue-600 px-2.5 text-[11px] font-medium text-white hover:bg-blue-700"
                  >
                    Catat
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => markReminderDoneThisMonth(reminder.id)}
                    className="h-7 shrink-0 rounded-md border border-zinc-200 bg-white px-2.5 text-[11px] font-medium text-zinc-700 hover:bg-zinc-50"
                  >
                    Selesai
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Multi-Dompet Strip */}
      <section>
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-sm font-semibold tracking-tight text-zinc-900">Dompet & Liabilitas</h3>
          <button
            type="button"
            onClick={() => setActiveTab('wallets')}
            className="text-xs font-medium text-blue-600 hover:underline"
          >
            Lihat Semua
          </button>
        </div>
        <div className="flex gap-2.5 overflow-x-auto pb-1">
          {wallets
            .filter((w) => !w.archived)
            .map((w) => (
              <button
                key={w.id}
                type="button"
                onClick={() => setActiveTab('wallets')}
                className="flex min-w-[164px] shrink-0 flex-col justify-between rounded-xl border border-zinc-200 bg-white p-3 text-left shadow-2xs transition hover:border-blue-300"
              >
                <div className="flex items-center justify-between gap-2">
                  <IconBadge name={w.icon} color={w.color} size="sm" />
                  <span
                    className={`rounded-md border px-1.5 py-0.5 text-[10px] font-medium ${
                      w.kind === 'liability'
                        ? 'border-rose-200 bg-rose-50/70 text-rose-700'
                        : 'border-zinc-200 bg-zinc-50 text-zinc-600'
                    }`}
                  >
                    {w.kind === 'liability' ? 'Liabilitas' : 'Aset'}
                  </span>
                </div>
                <div className="mt-2.5">
                  <p className="truncate text-xs text-zinc-500">{w.name}</p>
                  <p
                    className={`mt-0.5 text-sm font-semibold tabular-nums ${
                      w.kind === 'liability' ? 'text-rose-600' : 'text-zinc-950'
                    }`}
                  >
                    {w.kind === 'liability' ? '-' : ''}
                    {formatIDR(w.balance)}
                  </p>
                </div>
              </button>
            ))}
        </div>
      </section>

      {/* Cashflow Chart */}
      <section className="rounded-xl border border-zinc-200 bg-white p-4 shadow-2xs">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <h3 className="text-sm font-semibold tracking-tight text-zinc-900">Arus Kas 6 Bulan</h3>
            <InfoTooltip align="left" text="Perbandingan tren pemasukan dan pengeluaran selama 6 bulan terakhir." />
          </div>
          <button
            type="button"
            onClick={() => setActiveTab('analytics')}
            className="text-xs font-medium text-blue-600 hover:underline"
          >
            Analitik
          </button>
        </div>
        <div className="h-44 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={cashflowSeries} margin={{ top: 5, right: 6, left: 6, bottom: 0 }}>
              <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#71717a' }} axisLine={false} tickLine={false} />
              <Tooltip
                formatter={(value) => formatIDR(Number(value))}
                contentStyle={{ borderRadius: '8px', border: '1px solid #e4e4e7', fontSize: '12px', boxShadow: '0 4px 12px rgba(0,0,0,0.06)' }}
              />
              <Area
                type="monotone"
                dataKey="income"
                name="Pemasukan"
                stroke="#2563eb"
                strokeWidth={2}
                fill="#2563eb"
                fillOpacity={0.08}
              />
              <Area
                type="monotone"
                dataKey="expense"
                name="Pengeluaran"
                stroke="#f43f5e"
                strokeWidth={2}
                fill="#f43f5e"
                fillOpacity={0.07}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </section>

      {/* Recent Transactions */}
      <section className="rounded-xl border border-zinc-200 bg-white p-4 shadow-2xs">
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <h3 className="text-sm font-semibold tracking-tight text-zinc-900">Transaksi Terbaru</h3>
            {isMobileLayout && (
              <InfoTooltip align="left" text="Geser kiri atau tekan lama transaksi untuk menghapus." />
            )}
          </div>
          <button
            type="button"
            onClick={() => setActiveTab('transactions')}
            className="text-xs font-medium text-blue-600 hover:underline"
          >
            Semua ({transactions.length})
          </button>
        </div>

        {recentTxs.length === 0 ? (
          <div className="py-8 text-center text-xs text-zinc-400">
            Belum ada transaksi.
          </div>
        ) : (
          <div className="divide-y divide-zinc-100">
            {recentTxs.map((tx) => {
              const cat = tx.categoryId ? catMap.get(tx.categoryId) : undefined;
              const sub = cat?.subCategories.find((s) => s.id === tx.subCategoryId);
              const wallet = walletMap.get(tx.walletId);
              const toWallet = tx.toWalletId ? walletMap.get(tx.toWalletId) : undefined;
              const label = tx.merchant || tx.note || cat?.name || 'Transaksi';

              return (
                <SwipeableRow
                  key={tx.id}
                  enabled={isMobileLayout}
                  itemLabel={`${label} (${formatIDR(tx.amount)})`}
                  onDelete={() => deleteTransaction(tx.id)}
                  onTap={() => setSelectedTransactionId(tx.id)}
                  roundedClass="rounded-none"
                >
                  <div className="flex w-full cursor-pointer items-center justify-between gap-3 py-2.5 text-left transition hover:bg-zinc-50/70">
                    <div className="flex items-center gap-3 min-w-0">
                      <IconBadge
                        name={cat?.icon ?? (tx.type === 'debt_payment' ? 'CreditCard' : 'Wallet')}
                        color={cat?.color ?? '#2563eb'}
                        size="md"
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <p className="truncate text-sm font-medium text-zinc-900">{label}</p>
                          {tx.source === 'telegram' && <Bot size={12} className="shrink-0 text-blue-600" />}
                          {tx.source === 'receipt' && <Camera size={12} className="shrink-0 text-blue-600" />}
                        </div>
                        <p className="truncate text-xs text-zinc-500">
                          {cat ? `${cat.name}${sub ? ` / ${sub.name}` : ''}` : tx.type === 'debt_payment' ? 'Bayar Utang' : 'Transfer'}{' '}
                          · {wallet?.name}
                          {toWallet ? ` → ${toWallet.name}` : ''}
                        </p>
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <p
                        className={`text-sm font-semibold tabular-nums ${
                          tx.type === 'income'
                            ? 'text-emerald-600'
                            : tx.type === 'expense'
                              ? 'text-zinc-950'
                              : 'text-blue-600'
                        }`}
                      >
                        {tx.type === 'expense' ? '-' : tx.type === 'income' ? '+' : ''}
                        {formatIDR(tx.amount)}
                      </p>
                      <p className="text-[11px] text-zinc-400">{formatDateID(tx.date)}</p>
                    </div>
                  </div>
                </SwipeableRow>
              );
            })}
          </div>
        )}

        <button
          type="button"
          onClick={() => setMobileSheetOpen(true)}
          className="mt-3 flex h-9 w-full items-center justify-center gap-1.5 rounded-md border border-zinc-200 bg-white text-xs font-medium text-zinc-800 shadow-2xs hover:bg-zinc-50 lg:hidden"
        >
          <Plus size={14} /> Catat Transaksi / Scan Struk
        </button>
      </section>

      {/* Quick Shortcuts */}
      <section className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        {[
          { tab: 'telegram' as const, label: 'Bot Telegram', icon: Bot },
          { tab: 'budgets' as const, label: 'Budget & Alert', icon: ShieldAlert },
          { tab: 'wallets' as const, label: 'Liabilitas', icon: CreditCard },
          { tab: 'reports' as const, label: 'Export Report', icon: TrendingUp },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.tab}
              type="button"
              onClick={() => setActiveTab(item.tab)}
              className="flex items-center gap-2.5 rounded-xl border border-zinc-200 bg-white p-3 text-left shadow-2xs transition hover:border-blue-300"
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-zinc-200 bg-zinc-50 text-blue-600">
                <Icon size={15} />
              </span>
              <p className="truncate text-xs font-semibold text-zinc-900">{item.label}</p>
            </button>
          );
        })}
      </section>
    </div>
  );
}

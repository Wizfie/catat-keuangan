import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Bot,
  Camera,
  ChevronRight,
  CreditCard,
  ShieldAlert,
  TrendingUp,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { IconBadge } from '../components/IconBadge';
import { InfoTooltip } from '../components/InfoTooltip';
import { SwipeableRow } from '../components/SwipeableRow';
import { useFinanceStore } from '../store/useFinanceStore';
import {
  computeBudgetStatuses,
  computeCategoryBreakdown,
  computeMonthlySummary,
  computeNetWorth,
  computeWeeklySpending,
  getActiveReminders,
} from '../utils/financeCalc';
import { formatCompactIDR, formatDateID, formatIDR, formatPeriodRangeLabel } from '../utils/format';

export function DashboardView() {
  const {
    wallets,
    categories,
    transactions,
    budgets,
    reminders,
    selectedMonth,
    monthCutoffDay,
    isMobileLayout,
    setActiveTab,
    setSelectedTransactionId,
    setMobileSheetOpen,
    deleteTransaction,
    markReminderDoneThisMonth,
  } = useFinanceStore();

  const [panelTab, setPanelTab] = useState<'category' | 'budget' | 'reminder'>('category');

  const nw = useMemo(() => computeNetWorth(wallets), [wallets]);
  const summary = useMemo(
    () => computeMonthlySummary(transactions, selectedMonth, monthCutoffDay),
    [transactions, selectedMonth, monthCutoffDay]
  );
  const budgetStatuses = useMemo(
    () =>
      [...computeBudgetStatuses(budgets, transactions, categories, selectedMonth, monthCutoffDay)].sort(
        (a, b) => b.percent - a.percent
      ),
    [budgets, transactions, categories, selectedMonth, monthCutoffDay]
  );
  const categoryBreakdown = useMemo(
    () => computeCategoryBreakdown(transactions, categories, selectedMonth, 'expense', monthCutoffDay),
    [transactions, categories, selectedMonth, monthCutoffDay]
  );
  const weekly = useMemo(() => computeWeeklySpending(transactions), [transactions]);
  const weeklyMax = useMemo(
    () => Math.max(...weekly.daily.map((d) => d.amount), 1),
    [weekly]
  );
  const dueReminders = useMemo(() => getActiveReminders(reminders), [reminders]);
  const enabledReminders = useMemo(() => reminders.filter((r) => r.enabled), [reminders]);

  const warningBudgets = budgetStatuses.filter((b) => b.status === 'exceeded' || b.status === 'warning');
  const recentTxs = useMemo(
    () =>
      [...transactions]
        .sort((a, b) => `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`))
        .slice(0, isMobileLayout ? 5 : 8),
    [transactions, isMobileLayout]
  );

  const walletMap = useMemo(() => new Map(wallets.map((w) => [w.id, w])), [wallets]);
  const catMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  return (
    <div className="space-y-3 sm:space-y-4">
      {/* Minimalist shadcn Net Worth Card */}
      <section className="rounded-xl border border-border bg-card p-3.5 shadow-2xs sm:p-5">
        <div className="flex items-start justify-between gap-2.5 sm:gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <p className="text-xs font-medium text-muted-foreground">Net Worth</p>
              <InfoTooltip
                align="left"
                text="Kekayaan bersih dihitung otomatis dari Total Aset dikurangi Total Liabilitas (utang & cicilan)."
              />
              <span className="rounded-md border border-primary-soft-border bg-primary-soft px-1.5 py-0.5 text-[10px] font-medium text-primary-soft-foreground">
                Utang {nw.debtToAssetRatio}%
              </span>
            </div>
            <h2 className="mt-1 text-2xl font-semibold tracking-tight text-foreground tabular-nums sm:mt-1.5 sm:text-4xl">
              {formatIDR(nw.netWorth)}
            </h2>
          </div>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-3 border-t border-border-subtle pt-3 sm:mt-4 sm:grid-cols-3 sm:pt-4">
          <div>
            <p className="text-[11px] font-medium text-muted-foreground">Total Aset</p>
            <p className="mt-0.5 text-sm font-semibold tabular-nums text-foreground sm:text-base">
              {formatIDR(nw.totalAssets)}
            </p>
          </div>
          <div>
            <p className="text-[11px] font-medium text-muted-foreground">Total Liabilitas</p>
            <p className="mt-0.5 text-sm font-semibold tabular-nums text-expense sm:text-base">
              -{formatIDR(nw.totalLiabilities)}
            </p>
          </div>
          <div className="hidden sm:block">
            <p className="text-[11px] font-medium text-muted-foreground">Kesehatan Utang</p>
            <p className="mt-0.5 text-base font-semibold text-primary">
              {nw.debtToAssetRatio <= 30 ? 'Sehat' : nw.debtToAssetRatio <= 50 ? 'Waspada' : 'Perlu Perhatian'}
            </p>
          </div>
        </div>
      </section>

      {/* Budget Alert Banners (compact single summary bar on mobile) */}
      {warningBudgets.length > 0 && (
        isMobileLayout && warningBudgets.length > 1 ? (
          <button
            type="button"
            onClick={() => setActiveTab('budgets')}
            className={`flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left transition ${
              warningBudgets.some((b) => b.status === 'exceeded')
                ? 'border-expense-border bg-expense-soft text-expense'
                : 'border-warning-border bg-warning-soft text-warning'
            }`}
          >
            <div className="flex min-w-0 items-center gap-2">
              {warningBudgets.some((b) => b.status === 'exceeded') ? (
                <ShieldAlert size={15} className="shrink-0 text-expense" />
              ) : (
                <AlertTriangle size={15} className="shrink-0 text-warning" />
              )}
              <p className="truncate text-xs font-semibold">
                {warningBudgets.length} budget perlu perhatian
              </p>
            </div>
            <span className="inline-flex shrink-0 items-center gap-0.5 text-[11px] font-medium opacity-80">
              Cek <ChevronRight size={13} />
            </span>
          </button>
        ) : (
          <section className="space-y-2">
            {warningBudgets.map((b) => (
              <div
                key={b.budget.id}
                onClick={() => setActiveTab('budgets')}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => e.key === 'Enter' && setActiveTab('budgets')}
                className={`flex cursor-pointer items-center justify-between gap-3 rounded-lg border px-3 py-2 transition hover:bg-opacity-90 sm:px-3.5 sm:py-2.5 ${
                  b.status === 'exceeded'
                    ? 'border-expense-border bg-expense-soft text-expense'
                    : 'border-warning-border bg-warning-soft text-warning'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  {b.status === 'exceeded' ? (
                    <ShieldAlert size={16} className="shrink-0 text-expense" />
                  ) : (
                    <AlertTriangle size={16} className="shrink-0 text-warning" />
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
                      ? 'bg-expense-strong text-expense-foreground'
                      : 'bg-warning text-warning-foreground'
                  }`}
                >
                  {b.percent}%
                </span>
              </div>
            ))}
          </section>
        )
      )}

      {/* Monthly Cashflow KPIs */}
      <section className="grid grid-cols-3 gap-2 sm:gap-2.5">
        <div className="rounded-xl border border-border bg-card p-2.5 shadow-2xs sm:p-3.5">
          <div className="flex items-center justify-between text-[11px] text-muted-foreground sm:text-xs">
            <span className="truncate font-medium">Masuk</span>
            <ArrowUpRight size={13} className="shrink-0 text-income" />
          </div>
          <p
            title={formatIDR(summary.income)}
            className="mt-1 text-[13px] font-semibold tracking-tight text-foreground tabular-nums sm:mt-2 sm:text-base lg:text-lg"
          >
            <span className="sm:hidden">{formatCompactIDR(summary.income)}</span>
            <span className="hidden sm:inline">{formatIDR(summary.income)}</span>
          </p>
          <p className="mt-0.5 hidden truncate text-[11px] text-subtle-foreground sm:block">
            {formatPeriodRangeLabel(selectedMonth, monthCutoffDay)}
          </p>
        </div>

        <div className="rounded-xl border border-border bg-card p-2.5 shadow-2xs sm:p-3.5">
          <div className="flex items-center justify-between text-[11px] text-muted-foreground sm:text-xs">
            <span className="truncate font-medium">Keluar</span>
            <ArrowDownRight size={13} className="shrink-0 text-expense" />
          </div>
          <p
            title={formatIDR(summary.expense)}
            className="mt-1 text-[13px] font-semibold tracking-tight text-foreground tabular-nums sm:mt-2 sm:text-base lg:text-lg"
          >
            <span className="sm:hidden">{formatCompactIDR(summary.expense)}</span>
            <span className="hidden sm:inline">{formatIDR(summary.expense)}</span>
          </p>
          <p className="mt-0.5 hidden truncate text-[11px] text-subtle-foreground sm:block">{summary.transactionCount} catatan</p>
        </div>

        <div className="rounded-xl border border-border bg-card p-2.5 shadow-2xs sm:p-3.5">
          <div className="flex items-center justify-between text-[11px] text-muted-foreground sm:text-xs">
            <span className="truncate font-medium">Arus Kas</span>
            <TrendingUp size={13} className="shrink-0 text-primary" />
          </div>
          <p
            title={formatIDR(summary.netCashflow)}
            className={`mt-1 text-[13px] font-semibold tracking-tight tabular-nums sm:mt-2 sm:text-base lg:text-lg ${
              summary.netCashflow >= 0 ? 'text-primary' : 'text-expense'
            }`}
          >
            <span className="sm:hidden">{formatCompactIDR(summary.netCashflow)}</span>
            <span className="hidden sm:inline">{formatIDR(summary.netCashflow)}</span>
          </p>
          <p className="mt-0.5 hidden truncate text-[11px] text-subtle-foreground sm:block">Tabungan {summary.savingsRate}%</p>
        </div>
      </section>

      {/* Weekly Spending Monitor (matches iOS Widget) */}
      <section className="rounded-xl border border-border bg-card p-3.5 shadow-2xs sm:p-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-1.5">
              <p className="text-xs font-medium text-muted-foreground">Pengeluaran Minggu Ini</p>
              <InfoTooltip
                align="left"
                text={`Total pengeluaran Senin–Minggu (${weekly.weekStart} s/d ${weekly.weekEnd}). Data ini juga dipakai oleh iOS Home Screen Widget.`}
              />
            </div>
            <div className="mt-0.5 flex flex-wrap items-baseline gap-2 sm:mt-1">
              <p className="text-lg font-semibold tracking-tight text-foreground tabular-nums sm:text-xl">
                {formatIDR(weekly.thisWeekTotal)}
              </p>
              {weekly.deltaPercent !== null && (
                <span
                  className={`rounded-md border px-1.5 py-0.5 text-[10px] font-medium tabular-nums ${
                    weekly.deltaPercent > 0
                      ? 'border-expense-border bg-expense-soft text-expense'
                      : 'border-income-border bg-income-soft text-income'
                  }`}
                >
                  {weekly.deltaPercent > 0 ? '+' : ''}
                  {weekly.deltaPercent}% vs mgg lalu
                </span>
              )}
            </div>
          </div>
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
            const dayPct =
              weekly.thisWeekTotal > 0 ? Math.round((d.amount / weekly.thisWeekTotal) * 100) : 0;
            return (
              <div
                key={d.date}
                className="flex flex-col items-center gap-1"
                title={`${d.dayLabel}: ${formatIDR(d.amount)}${d.amount > 0 ? ` (${dayPct}%)` : ''}`}
              >
                <div className="flex h-16 w-full flex-col items-center justify-end gap-0.5">
                  {barLabel && (
                    <span
                      className={`text-[9px] leading-none tabular-nums ${
                        d.isToday ? 'font-semibold text-primary' : 'text-muted-foreground'
                      }`}
                    >
                      {barLabel}
                    </span>
                  )}
                  {d.amount > 0 && (
                    <span className="text-[8px] leading-none text-subtle-foreground tabular-nums">
                      {dayPct}%
                    </span>
                  )}
                  <div
                    className={`w-full max-w-[20px] rounded-sm transition-all ${
                      d.isToday
                        ? 'bg-primary'
                        : d.amount > 0
                          ? 'bg-primary/30'
                          : 'bg-muted'
                    }`}
                    style={{ height: `${Math.round(pct * 0.72)}%` }}
                  />
                </div>
                <span className={`text-[10px] font-medium ${d.isToday ? 'text-primary font-semibold' : 'text-subtle-foreground'}`}>
                  {d.dayLabel}
                </span>
              </div>
            );
          })}
        </div>
      </section>

      {/* Switchable Summary Card: Kategori | Budget | Pengingat */}
      <section className="rounded-xl border border-border bg-card p-3.5 shadow-2xs sm:p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <h3 className="text-sm font-semibold tracking-tight text-foreground">
              {panelTab === 'category'
                ? 'Pengeluaran per Kategori'
                : panelTab === 'budget'
                  ? 'Progres Budget'
                  : 'Pengingat'}
            </h3>
            <InfoTooltip
              align="left"
              text={
                panelTab === 'category'
                  ? `Top kategori pengeluaran untuk periode ${formatPeriodRangeLabel(selectedMonth, monthCutoffDay)}.`
                  : panelTab === 'budget'
                    ? `Pantau pemakaian batas budget untuk periode ${formatPeriodRangeLabel(selectedMonth, monthCutoffDay)}.`
                    : 'Pengingat pencatatan harian dan tagihan rutin yang aktif.'
              }
            />
          </div>

          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-md bg-muted p-0.5 text-[11px] font-medium">
              {[
                { id: 'category' as const, label: 'Kategori', count: 0, danger: false },
                {
                  id: 'budget' as const,
                  label: 'Budget',
                  count: warningBudgets.length,
                  danger: warningBudgets.some((b) => b.status === 'exceeded'),
                },
                {
                  id: 'reminder' as const,
                  label: 'Pengingat',
                  count: dueReminders.length,
                  danger: dueReminders.some((r) => r.status === 'overdue'),
                },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setPanelTab(t.id)}
                  className={`inline-flex items-center gap-1 rounded-sm px-2 py-1 transition ${
                    panelTab === t.id
                      ? 'bg-card text-foreground shadow-2xs'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  <span>{t.label}</span>
                  {t.count > 0 && (
                    <span
                      className={`inline-flex h-3.5 min-w-3.5 items-center justify-center rounded-full px-1 text-[9px] font-semibold text-primary-foreground tabular-nums ${
                        t.danger ? 'bg-expense-strong text-expense-foreground' : 'bg-primary'
                      }`}
                    >
                      {t.count}
                    </span>
                  )}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() =>
                setActiveTab(
                  panelTab === 'category'
                    ? 'analytics'
                    : panelTab === 'budget'
                      ? 'budgets'
                      : 'reminders'
                )
              }
              className="hidden text-xs font-medium text-primary hover:underline sm:inline"
            >
              {panelTab === 'category' ? 'Analitik' : 'Kelola'}
            </button>
          </div>
        </div>

        {panelTab === 'category' ? (
          categoryBreakdown.length === 0 ? (
            <div className="py-8 text-center text-xs text-subtle-foreground">
              Belum ada pengeluaran tercatat di periode ini.
            </div>
          ) : (
            <div className="space-y-2.5">
              {categoryBreakdown.slice(0, 5).map((slice) => (
                <button
                  key={slice.categoryId}
                  type="button"
                  onClick={() => setActiveTab('analytics')}
                  className="group block w-full text-left"
                >
                  <div className="mb-1 flex items-center justify-between gap-2 text-xs">
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: slice.color }}
                      />
                      <span className="truncate font-medium text-foreground group-hover:text-primary">
                        {slice.name}
                      </span>
                      <span className="shrink-0 text-[10px] font-medium text-subtle-foreground tabular-nums">
                        {slice.percent}%
                      </span>
                    </div>
                    <span className="shrink-0 font-semibold text-foreground tabular-nums">
                      {formatIDR(slice.amount)}
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full transition-all"
                      style={{
                        width: `${Math.max(4, slice.percent)}%`,
                        backgroundColor: slice.color,
                      }}
                    />
                  </div>
                </button>
              ))}
              {categoryBreakdown.length > 5 && (
                <button
                  type="button"
                  onClick={() => setActiveTab('analytics')}
                  className="pt-0.5 text-[11px] font-medium text-primary hover:underline"
                >
                  +{categoryBreakdown.length - 5} kategori lainnya di Analitik →
                </button>
              )}
            </div>
          )
        ) : panelTab === 'budget' ? (
          budgetStatuses.length === 0 ? (
            <div className="space-y-2 py-7 text-center">
              <p className="text-xs text-subtle-foreground">Belum ada budget diatur untuk periode ini.</p>
              <button
                type="button"
                onClick={() => setActiveTab('budgets')}
                className="inline-flex h-7 items-center rounded-md border border-primary-soft-border bg-primary-soft px-3 text-[11px] font-medium text-primary-soft-foreground hover:bg-primary-soft/80"
              >
                Atur Budget
              </button>
            </div>
          ) : (
            <div className="space-y-2.5">
              {budgetStatuses.slice(0, 5).map((b) => {
                const barCls =
                  b.status === 'exceeded'
                    ? 'bg-expense-strong'
                    : b.status === 'warning'
                      ? 'bg-warning'
                      : 'bg-primary';
                const pctCls =
                  b.status === 'exceeded'
                    ? 'text-expense'
                    : b.status === 'warning'
                      ? 'text-warning'
                      : 'text-muted-foreground';
                return (
                  <button
                    key={b.budget.id}
                    type="button"
                    onClick={() => setActiveTab('budgets')}
                    className="group block w-full text-left"
                  >
                    <div className="mb-1 flex items-center justify-between gap-2 text-xs">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate font-medium text-foreground group-hover:text-primary">
                          {b.categoryName}
                          {b.subCategoryName ? ` / ${b.subCategoryName}` : ''}
                        </span>
                        <span className={`shrink-0 text-[10px] font-semibold tabular-nums ${pctCls}`}>
                          {b.percent}%
                        </span>
                      </div>
                      <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                        <strong className="font-semibold text-foreground">{formatCompactIDR(b.spent)}</strong>
                        {' / '}
                        {formatCompactIDR(b.budget.limit)}
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className={`h-full rounded-full transition-all ${barCls}`}
                        style={{ width: `${Math.min(100, Math.max(4, b.percent))}%` }}
                      />
                    </div>
                  </button>
                );
              })}
              {budgetStatuses.length > 5 && (
                <button
                  type="button"
                  onClick={() => setActiveTab('budgets')}
                  className="pt-0.5 text-[11px] font-medium text-primary hover:underline"
                >
                  +{budgetStatuses.length - 5} budget lainnya →
                </button>
              )}
            </div>
          )
        ) : dueReminders.length > 0 ? (
          <div className="divide-y divide-border-subtle">
            {dueReminders.slice(0, 4).map(({ reminder, status, daysUntilDue }) => (
              <div
                key={reminder.id}
                className="flex items-center justify-between gap-2 py-2 text-xs first:pt-0 last:pb-0"
              >
                <div className="min-w-0">
                  <p className="truncate font-medium text-foreground">{reminder.title}</p>
                  <p className="text-[11px] text-muted-foreground">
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
                    className="h-7 shrink-0 rounded-md bg-primary px-2.5 text-[11px] font-medium text-primary-foreground hover:bg-primary-hover"
                  >
                    Catat
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => markReminderDoneThisMonth(reminder.id)}
                    className="h-7 shrink-0 rounded-md border border-border bg-card px-2.5 text-[11px] font-medium text-card-foreground hover:bg-muted"
                  >
                    Selesai
                  </button>
                )}
              </div>
            ))}
          </div>
        ) : enabledReminders.length > 0 ? (
          <div className="divide-y divide-border-subtle">
            {enabledReminders.slice(0, 4).map((reminder) => (
              <div
                key={reminder.id}
                className="flex items-center justify-between gap-2 py-2 text-xs first:pt-0 last:pb-0"
              >
                <div className="min-w-0">
                  <p className="truncate font-medium text-foreground">{reminder.title}</p>
                  <p className="text-[11px] text-muted-foreground">
                    {reminder.dayOfMonth ? `Setiap tgl ${reminder.dayOfMonth}` : `Harian · ${reminder.time}`}
                    {reminder.amount ? ` · ${formatIDR(reminder.amount)}` : ''}
                  </p>
                </div>
                <span className="shrink-0 rounded-md border border-border bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                  Terjadwal
                </span>
              </div>
            ))}
          </div>
        ) : (
          <div className="space-y-2 py-7 text-center">
            <p className="text-xs text-subtle-foreground">Belum ada pengingat aktif.</p>
            <button
              type="button"
              onClick={() => setActiveTab('reminders')}
              className="inline-flex h-7 items-center rounded-md border border-primary-soft-border bg-primary-soft px-3 text-[11px] font-medium text-primary-soft-foreground hover:bg-primary-soft/80"
            >
              Atur Pengingat
            </button>
          </div>
        )}
      </section>

      {/* Recent Transactions */}
      <section className="rounded-xl border border-border bg-card p-4 shadow-2xs">
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <h3 className="text-sm font-semibold tracking-tight text-foreground">Transaksi Terbaru</h3>
            {isMobileLayout && (
              <InfoTooltip align="left" text="Geser kiri atau tekan lama transaksi untuk menghapus." />
            )}
          </div>
          <button
            type="button"
            onClick={() => setActiveTab('transactions')}
            className="text-xs font-medium text-primary hover:underline"
          >
            Semua ({transactions.length})
          </button>
        </div>

        {recentTxs.length === 0 ? (
          <div className="py-8 text-center text-xs text-subtle-foreground">
            Belum ada transaksi.
          </div>
        ) : (
          <div className="divide-y divide-border-subtle">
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
                  <div className="flex w-full cursor-pointer items-center justify-between gap-3 py-2.5 text-left transition hover:bg-muted/70">
                    <div className="flex items-center gap-3 min-w-0">
                      <IconBadge
                        name={cat?.icon ?? (tx.type === 'debt_payment' ? 'CreditCard' : 'Wallet')}
                        color={cat?.color ?? '#2563eb'}
                        size="md"
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <p className="truncate text-sm font-medium text-foreground">{label}</p>
                          {tx.source === 'telegram' && <Bot size={12} className="shrink-0 text-primary" />}
                          {tx.source === 'receipt' && <Camera size={12} className="shrink-0 text-primary" />}
                        </div>
                        <p className="truncate text-xs text-muted-foreground">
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
                            ? 'text-income'
                            : tx.type === 'expense'
                              ? 'text-foreground'
                              : 'text-primary'
                        }`}
                      >
                        {tx.type === 'expense' ? '-' : tx.type === 'income' ? '+' : ''}
                        {formatIDR(tx.amount)}
                      </p>
                      <p className="text-[11px] text-subtle-foreground">{formatDateID(tx.date)}</p>
                    </div>
                  </div>
                </SwipeableRow>
              );
            })}
          </div>
        )}

      </section>

      {/* Quick Shortcuts (desktop only — mobile uses bottom nav + menu sheet) */}
      {!isMobileLayout && (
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
              className="flex items-center gap-2.5 rounded-xl border border-border bg-card p-3 text-left shadow-2xs transition hover:border-primary/50"
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-border bg-muted text-primary">
                <Icon size={15} />
              </span>
              <p className="truncate text-xs font-semibold text-foreground">{item.label}</p>
            </button>
          );
        })}
      </section>
      )}
    </div>
  );
}

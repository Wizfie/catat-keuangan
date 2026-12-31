import { AlertTriangle, Bot, CheckCircle2, Plus, ShieldAlert, Trash2, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { CurrencyInput } from '../components/CurrencyInput';
import { IconBadge } from '../components/IconBadge';
import { InfoTooltip } from '../components/InfoTooltip';
import { Select, type SelectOption } from '../components/Select';
import { SwipeableRow } from '../components/SwipeableRow';
import { useFinanceStore } from '../store/useFinanceStore';
import { computeBudgetStatuses } from '../utils/financeCalc';
import { formatIDR, formatPeriodRangeLabel, getPeriodRange, getTodayDateStr } from '../utils/format';

export function BudgetsView({ embedded = false }: { embedded?: boolean }) {
  const {
    budgets,
    transactions,
    categories,
    selectedMonth,
    monthCutoffDay,
    isMobileLayout,
    addBudget,
    updateBudget,
    deleteBudget,
  } = useFinanceStore();

  const statuses = useMemo(
    () => computeBudgetStatuses(budgets, transactions, categories, selectedMonth, monthCutoffDay),
    [budgets, transactions, categories, selectedMonth, monthCutoffDay]
  );

  const expenseCategories = useMemo(
    () => categories.filter((c) => c.type === 'expense'),
    [categories]
  );

  const [showForm, setShowForm] = useState(false);
  const [categoryId, setCategoryId] = useState(expenseCategories[0]?.id ?? 'ALL');
  const [subCategoryId, setSubCategoryId] = useState('');
  const [limit, setLimit] = useState('');
  const [threshold, setThreshold] = useState('80');
  const [notifyTelegram, setNotifyTelegram] = useState(true);

  const chosenCat = expenseCategories.find((c) => c.id === categoryId);

  const categoryOptions = useMemo<SelectOption[]>(
    () => [
      {
        value: 'ALL',
        label: 'Semua Pengeluaran',
        description: 'Total pengeluaran bulanan',
        icon: <IconBadge name="Wallet" color="#2563eb" size="xs" />,
      },
      ...expenseCategories.map((c) => ({
        value: c.id,
        label: c.name,
        description: `${c.subCategories.length} sub-kategori`,
        icon: <IconBadge name={c.icon} color={c.color} size="xs" />,
        group: 'Per Kategori',
      })),
    ],
    [expenseCategories]
  );

  const subCategoryOptions = useMemo<SelectOption[]>(
    () =>
      chosenCat
        ? [
            {
              value: '',
              label: 'Semua Sub-Kategori',
              description: `Mencakup seluruh ${chosenCat.name}`,
            },
            ...chosenCat.subCategories.map((sub) => ({
              value: sub.id,
              label: sub.name,
            })),
          ]
        : [],
    [chosenCat]
  );

  const exceededCount = statuses.filter((s) => s.status === 'exceeded').length;
  const warningCount = statuses.filter((s) => s.status === 'warning').length;
  const safeCount = statuses.filter((s) => s.status === 'safe').length;

  const budgetOverview = useMemo(() => {
    const allRule = statuses.filter((s) => s.budget.categoryId === 'ALL');
    const parentCatIds = new Set(
      statuses
        .filter((s) => s.budget.categoryId !== 'ALL' && !s.budget.subCategoryId)
        .map((s) => s.budget.categoryId)
    );
    const effective =
      allRule.length > 0
        ? allRule
        : statuses.filter(
            (s) => !s.budget.subCategoryId || !parentCatIds.has(s.budget.categoryId)
          );
    const totalLimit = effective.reduce((sum, s) => sum + s.budget.limit, 0);
    const totalSpent = effective.reduce((sum, s) => sum + s.spent, 0);
    const remaining = totalLimit - totalSpent;

    const { start, end } = getPeriodRange(selectedMonth, monthCutoffDay);
    const today = getTodayDateStr();
    const parseUTC = (iso: string) => {
      const [y, m, d] = iso.split('-').map(Number);
      return Date.UTC(y, m - 1, d);
    };
    const dayMs = 86_400_000;
    const isPast = today > end;
    const isFuture = today < start;
    const daysLeft = isPast
      ? 0
      : isFuture
        ? Math.max(1, Math.round((parseUTC(end) - parseUTC(start)) / dayMs) + 1)
        : Math.max(1, Math.round((parseUTC(end) - parseUTC(today)) / dayMs) + 1);
    const safePerDay = remaining > 0 && daysLeft > 0 ? Math.floor(remaining / daysLeft) : 0;

    return {
      totalLimit,
      totalSpent,
      remaining,
      daysLeft,
      isPast,
      isFuture,
      safePerDay,
    };
  }, [statuses, selectedMonth, monthCutoffDay]);

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const numLimit = Math.round(Number(limit) || 0);
    if (numLimit <= 0) return;

    addBudget({
      categoryId,
      subCategoryId: subCategoryId || undefined,
      month: 'monthly',
      limit: numLimit,
      alertThreshold: Math.min(99, Math.max(50, Number(threshold) || 80)),
      notifyTelegram,
    });
    setLimit('');
    setSubCategoryId('');
    setShowForm(false);
  };

  const inputCls =
    'h-9 w-full rounded-md border border-input bg-card px-3 text-xs font-medium text-foreground shadow-2xs outline-none focus:border-primary focus:ring-2 focus:ring-ring/15';

  return (
    <div className="space-y-3 sm:space-y-4">
      <section className="rounded-xl border border-border bg-card p-3.5 shadow-2xs sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
          <div className="flex items-center gap-1.5">
            {!embedded ? (
              <h2 className="text-base font-semibold tracking-tight text-foreground">Budget & Alert</h2>
            ) : (
              <h3 className="text-sm font-semibold tracking-tight text-foreground">Ringkasan Budget</h3>
            )}
            <InfoTooltip
              align="left"
              text={`Monitoring anggaran periode ${formatPeriodRangeLabel(selectedMonth, monthCutoffDay)}. Peringatan aktif saat mencapai ambang batas dan alert otomatis saat ≥100%.`}
            />
          </div>
          <button
            type="button"
            onClick={() => setShowForm((v) => !v)}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground shadow-2xs transition hover:bg-primary-hover"
          >
            <Plus size={14} /> Budget
          </button>
        </div>

        {statuses.length > 0 && (
          <div className="mt-3 grid grid-cols-1 gap-2 border-t border-border-subtle pt-3 sm:mt-4 sm:grid-cols-3 sm:gap-2.5 sm:pt-4">
            <div className="rounded-lg border border-border bg-muted/50 p-2.5 sm:p-3">
              <p className="text-[10px] font-medium text-muted-foreground sm:text-[11px]">
                Total Terpakai / Limit
              </p>
              <p className="mt-0.5 truncate text-sm font-semibold text-foreground tabular-nums">
                {formatIDR(budgetOverview.totalSpent)}{' '}
                <span className="text-xs font-normal text-muted-foreground">
                  / {formatIDR(budgetOverview.totalLimit)}
                </span>
              </p>
            </div>
            <div className="rounded-lg border border-border bg-muted/50 p-2.5 sm:p-3">
              <p className="text-[10px] font-medium text-muted-foreground sm:text-[11px]">
                {budgetOverview.remaining >= 0 ? 'Sisa Total Budget' : 'Total Melampaui'}
              </p>
              <p
                className={`mt-0.5 text-sm font-semibold tabular-nums ${
                  budgetOverview.remaining >= 0 ? 'text-income' : 'text-expense'
                }`}
              >
                {budgetOverview.remaining >= 0
                  ? formatIDR(budgetOverview.remaining)
                  : `-${formatIDR(Math.abs(budgetOverview.remaining))}`}
              </p>
            </div>
            <div className="rounded-lg border border-border bg-muted/50 p-2.5 sm:p-3">
              <p className="text-[10px] font-medium text-muted-foreground sm:text-[11px]">
                {budgetOverview.isPast
                  ? 'Periode Berakhir'
                  : budgetOverview.isFuture
                    ? `Total ${budgetOverview.daysLeft} Hari`
                    : `Sisa ${budgetOverview.daysLeft} Hari · Jatah / Hari`}
              </p>
              <p className="mt-0.5 text-sm font-semibold text-primary tabular-nums">
                {budgetOverview.isPast
                  ? 'Arsip'
                  : budgetOverview.remaining > 0
                    ? `${formatIDR(budgetOverview.safePerDay)}/hari`
                    : 'Rp 0/hari'}
              </p>
            </div>
          </div>
        )}

        <div className="mt-2.5 grid grid-cols-3 gap-2 sm:gap-2.5">
          <div className="rounded-lg border border-border bg-muted/50 p-2.5 sm:p-3">
            <p className="text-[10px] font-medium text-muted-foreground sm:text-[11px]">Aman</p>
            <p className="mt-0.5 text-lg font-semibold text-income tabular-nums sm:text-xl">{safeCount}</p>
          </div>
          <div className="rounded-lg border border-border bg-muted/50 p-2.5 sm:p-3">
            <p className="text-[10px] font-medium text-muted-foreground sm:text-[11px]">Waspada</p>
            <p className="mt-0.5 text-lg font-semibold text-warning tabular-nums sm:text-xl">{warningCount}</p>
          </div>
          <div className="rounded-lg border border-border bg-muted/50 p-2.5 sm:p-3">
            <p className="text-[10px] font-medium text-muted-foreground sm:text-[11px]">Melampaui</p>
            <p className="mt-0.5 text-lg font-semibold text-expense tabular-nums sm:text-xl">{exceededCount}</p>
          </div>
        </div>
      </section>

      {showForm && (
        <form onSubmit={handleAdd} className="rounded-xl border border-border bg-card p-4 shadow-2xs space-y-3">
          <div className="flex items-center justify-between border-b border-border-subtle pb-2">
            <h3 className="text-sm font-semibold text-foreground">Aturan Budget Baru</h3>
            <button type="button" onClick={() => setShowForm(false)} className="text-subtle-foreground hover:text-foreground">
              <X size={15} />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-muted-foreground">Kategori</label>
              <Select
                value={categoryId}
                onChange={(val) => {
                  setCategoryId(val);
                  setSubCategoryId('');
                }}
                options={categoryOptions}
                ariaLabel="Kategori budget"
                menuMinWidth={240}
              />
            </div>

            {chosenCat && (
              <div>
                <label className="mb-1 block text-[11px] font-medium text-muted-foreground">Sub-Kategori (Opsional)</label>
                <Select
                  value={subCategoryId}
                  onChange={setSubCategoryId}
                  options={subCategoryOptions}
                  ariaLabel="Sub-kategori budget"
                  menuMinWidth={220}
                />
              </div>
            )}

            <div>
              <label className="mb-1 block text-[11px] font-medium text-muted-foreground">Batas Maksimal / Bulan (Rp)</label>
              <CurrencyInput
                required
                value={limit}
                onChangeDigits={setLimit}
                placeholder="1.500.000"
                className={`${inputCls} tabular-nums`}
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-muted-foreground">Peringatan Dini (%)</label>
              <input
                type="number"
                min={50}
                max={99}
                value={threshold}
                onChange={(e) => setThreshold(e.target.value)}
                className={`${inputCls} tabular-nums`}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
              <input
                type="checkbox"
                checked={notifyTelegram}
                onChange={(e) => setNotifyTelegram(e.target.checked)}
                className="rounded border-input text-primary"
              />
              Alert otomatis ke Bot Telegram
            </label>
            <button
              type="submit"
              className="h-8 rounded-md bg-primary px-4 text-xs font-medium text-primary-foreground hover:bg-primary-hover"
            >
              Simpan Budget
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-1 sm:gap-2.5 lg:grid-cols-2">
        {statuses.map((item) => {
          const barWidth = Math.min(100, item.percent);
          const barColor =
            item.status === 'exceeded'
              ? 'bg-expense-strong'
              : item.status === 'warning'
                ? 'bg-warning'
                : 'bg-primary';

          const label = item.subCategoryName
            ? `${item.categoryName} / ${item.subCategoryName}`
            : item.categoryName;
          const shortTitle = item.subCategoryName || item.categoryName;

          return (
            <SwipeableRow
              key={item.budget.id}
              enabled={isMobileLayout}
              itemLabel={`Budget ${label}`}
              onDelete={() => deleteBudget(item.budget.id)}
              className={`border shadow-2xs ${
                item.status === 'exceeded'
                  ? 'border-expense-border'
                  : item.status === 'warning'
                    ? 'border-warning-border'
                    : 'border-border'
              }`}
            >
              <div className="group flex h-full flex-col justify-between bg-card p-3 sm:p-4">
                <div className="flex items-start justify-between gap-1.5 sm:gap-3">
                  <div className="flex min-w-0 items-center gap-2 sm:gap-3">
                    <IconBadge name={item.icon} color={item.color} size={isMobileLayout ? 'sm' : 'md'} />
                    <div className="min-w-0">
                      <h3 className="truncate text-xs font-semibold text-foreground sm:text-sm">
                        {isMobileLayout ? shortTitle : label}
                      </h3>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1">
                        {item.status === 'exceeded' ? (
                          <span className="inline-flex items-center gap-0.5 rounded-md border border-expense-border bg-expense-soft px-1.5 py-0.5 text-[9px] font-medium text-expense-soft-foreground sm:text-[10px]">
                            <ShieldAlert size={9} /> Lebih
                          </span>
                        ) : item.status === 'warning' ? (
                          <span className="inline-flex items-center gap-0.5 rounded-md border border-warning-border bg-warning-soft px-1.5 py-0.5 text-[9px] font-medium text-warning-soft-foreground sm:text-[10px]">
                            <AlertTriangle size={9} /> Waspada
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-0.5 rounded-md border border-income-border bg-income-soft px-1.5 py-0.5 text-[9px] font-medium text-income-soft-foreground sm:text-[10px]">
                            <CheckCircle2 size={9} /> Aman
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {!isMobileLayout && (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          updateBudget(item.budget.id, { notifyTelegram: !item.budget.notifyTelegram });
                        }}
                        title="Toggle notifikasi Telegram"
                        className={`rounded-md border p-1.5 transition ${
                          item.budget.notifyTelegram
                            ? 'border-primary-soft-border bg-primary-soft text-primary'
                            : 'border-border bg-card text-subtle-foreground'
                        }`}
                      >
                        <Bot size={13} />
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteBudget(item.budget.id)}
                        className="rounded-md p-1.5 text-subtle-foreground opacity-0 transition group-hover:opacity-100 hover:bg-expense-soft hover:text-expense"
                        aria-label="Hapus budget"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  )}
                </div>

                <div className="mt-2.5 sm:mt-3">
                  <p className="mb-1.5 truncate text-[11px] font-medium text-foreground tabular-nums sm:text-xs">
                    {formatIDR(item.spent)}{' '}
                    <span className="font-normal text-subtle-foreground">/ {formatIDR(item.budget.limit)}</span>
                  </p>
                  <div className="relative h-1.5 overflow-hidden rounded-full bg-muted sm:h-2">
                    <div className={`h-full rounded-full transition-all ${barColor}`} style={{ width: `${barWidth}%` }} />
                    <div
                      className="absolute top-0 bottom-0 w-px bg-subtle-foreground"
                      style={{ left: `${item.budget.alertThreshold}%` }}
                    />
                  </div>
                  <div className="mt-1.5 flex items-center justify-between gap-1 text-[10px] tabular-nums sm:text-xs">
                    <span className="font-semibold text-foreground">{item.percent}%</span>
                    <span className={`truncate ${item.remaining < 0 ? 'font-medium text-expense' : 'text-muted-foreground'}`}>
                      {item.remaining < 0
                        ? `Lebih ${formatIDR(Math.abs(item.remaining))}`
                        : `Sisa ${formatIDR(item.remaining)}`}
                    </span>
                  </div>
                </div>
              </div>
            </SwipeableRow>
          );
        })}
      </div>
    </div>
  );
}

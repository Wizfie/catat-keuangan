import { AlertTriangle, Bot, CheckCircle2, Plus, ShieldAlert, Trash2, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { IconBadge } from '../components/IconBadge';
import { InfoTooltip } from '../components/InfoTooltip';
import { SwipeableRow } from '../components/SwipeableRow';
import { useFinanceStore } from '../store/useFinanceStore';
import { computeBudgetStatuses } from '../utils/financeCalc';
import { formatIDR, formatMonthLabel } from '../utils/format';

export function BudgetsView() {
  const { budgets, transactions, categories, selectedMonth, isMobileLayout, addBudget, updateBudget, deleteBudget } =
    useFinanceStore();

  const statuses = useMemo(
    () => computeBudgetStatuses(budgets, transactions, categories, selectedMonth),
    [budgets, transactions, categories, selectedMonth]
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
  const exceededCount = statuses.filter((s) => s.status === 'exceeded').length;
  const warningCount = statuses.filter((s) => s.status === 'warning').length;
  const safeCount = statuses.filter((s) => s.status === 'safe').length;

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
    'h-9 w-full rounded-md border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-900 shadow-2xs outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15';

  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-zinc-200 bg-white p-5 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1.5">
            <h2 className="text-base font-semibold tracking-tight text-zinc-950">Budget & Alert</h2>
            <InfoTooltip
              align="left"
              text={`Monitoring anggaran periode ${formatMonthLabel(selectedMonth)}. Peringatan aktif saat mencapai ambang batas dan alert otomatis saat ≥100%.`}
            />
          </div>
          <button
            type="button"
            onClick={() => setShowForm((v) => !v)}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-3 text-xs font-medium text-white shadow-2xs transition hover:bg-blue-700"
          >
            <Plus size={14} /> Tambah Budget
          </button>
        </div>

        <div className="mt-4 grid grid-cols-3 gap-2.5 border-t border-zinc-100 pt-4">
          <div className="rounded-lg border border-zinc-200 bg-zinc-50/50 p-3">
            <p className="text-[11px] font-medium text-zinc-500">Aman</p>
            <p className="mt-0.5 text-xl font-semibold text-emerald-600 tabular-nums">{safeCount}</p>
          </div>
          <div className="rounded-lg border border-zinc-200 bg-zinc-50/50 p-3">
            <p className="text-[11px] font-medium text-zinc-500">Waspada</p>
            <p className="mt-0.5 text-xl font-semibold text-amber-600 tabular-nums">{warningCount}</p>
          </div>
          <div className="rounded-lg border border-zinc-200 bg-zinc-50/50 p-3">
            <p className="text-[11px] font-medium text-zinc-500">Melampaui</p>
            <p className="mt-0.5 text-xl font-semibold text-rose-600 tabular-nums">{exceededCount}</p>
          </div>
        </div>
      </section>

      {showForm && (
        <form onSubmit={handleAdd} className="rounded-xl border border-zinc-200 bg-white p-4 shadow-2xs space-y-3">
          <div className="flex items-center justify-between border-b border-zinc-100 pb-2">
            <h3 className="text-sm font-semibold text-zinc-900">Aturan Budget Baru</h3>
            <button type="button" onClick={() => setShowForm(false)} className="text-zinc-400 hover:text-zinc-700">
              <X size={15} />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-zinc-500">Kategori</label>
              <select
                value={categoryId}
                onChange={(e) => {
                  setCategoryId(e.target.value);
                  setSubCategoryId('');
                }}
                className={inputCls}
              >
                <option value="ALL">Semua Pengeluaran (Total Bulanan)</option>
                {expenseCategories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            {chosenCat && (
              <div>
                <label className="mb-1 block text-[11px] font-medium text-zinc-500">Sub-Kategori (Opsional)</label>
                <select value={subCategoryId} onChange={(e) => setSubCategoryId(e.target.value)} className={inputCls}>
                  <option value="">Semua Sub-Kategori di {chosenCat.name}</option>
                  {chosenCat.subCategories.map((sub) => (
                    <option key={sub.id} value={sub.id}>
                      {sub.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="mb-1 block text-[11px] font-medium text-zinc-500">Batas Maksimal / Bulan (Rp)</label>
              <input
                required
                type="number"
                min={1000}
                value={limit}
                onChange={(e) => setLimit(e.target.value)}
                placeholder="1500000"
                className={`${inputCls} tabular-nums`}
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-zinc-500">Peringatan Dini (%)</label>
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
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-zinc-600">
              <input
                type="checkbox"
                checked={notifyTelegram}
                onChange={(e) => setNotifyTelegram(e.target.checked)}
                className="rounded border-zinc-300 text-blue-600"
              />
              Alert otomatis ke Bot Telegram
            </label>
            <button
              type="submit"
              className="h-8 rounded-md bg-blue-600 px-4 text-xs font-medium text-white hover:bg-blue-700"
            >
              Simpan Budget
            </button>
          </div>
        </form>
      )}

      <div className="space-y-2.5">
        {statuses.map((item) => {
          const barWidth = Math.min(100, item.percent);
          const barColor =
            item.status === 'exceeded'
              ? 'bg-rose-600'
              : item.status === 'warning'
                ? 'bg-amber-500'
                : 'bg-blue-600';

          const label = item.subCategoryName
            ? `${item.categoryName} / ${item.subCategoryName}`
            : item.categoryName;

          return (
            <SwipeableRow
              key={item.budget.id}
              enabled={isMobileLayout}
              itemLabel={`Budget ${label}`}
              onDelete={() => deleteBudget(item.budget.id)}
              className={`border shadow-2xs ${
                item.status === 'exceeded'
                  ? 'border-rose-200'
                  : item.status === 'warning'
                    ? 'border-amber-200'
                    : 'border-zinc-200'
              }`}
            >
              <div className="group bg-white p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <IconBadge name={item.icon} color={item.color} size="md" />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <h3 className="truncate text-sm font-semibold text-zinc-900">{label}</h3>
                        {item.status === 'exceeded' ? (
                          <span className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-1.5 py-0.5 text-[10px] font-medium text-rose-700">
                            <ShieldAlert size={10} /> Melampaui
                          </span>
                        ) : item.status === 'warning' ? (
                          <span className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                            <AlertTriangle size={10} /> Waspada
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700">
                            <CheckCircle2 size={10} /> Aman
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-xs text-zinc-500 tabular-nums">
                        Terpakai <strong className="text-zinc-900">{formatIDR(item.spent)}</strong> /{' '}
                        {formatIDR(item.budget.limit)}
                      </p>
                    </div>
                  </div>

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
                          ? 'border-blue-200 bg-blue-50 text-blue-600'
                          : 'border-zinc-200 bg-white text-zinc-400'
                      }`}
                    >
                      <Bot size={13} />
                    </button>
                    {!isMobileLayout && (
                      <button
                        type="button"
                        onClick={() => deleteBudget(item.budget.id)}
                        className="rounded-md p-1.5 text-zinc-400 opacity-0 transition group-hover:opacity-100 hover:bg-rose-50 hover:text-rose-600"
                        aria-label="Hapus budget"
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                </div>

                <div className="mt-3">
                  <div className="relative h-2 overflow-hidden rounded-full bg-zinc-100">
                    <div className={`h-full rounded-full transition-all ${barColor}`} style={{ width: `${barWidth}%` }} />
                    <div
                      className="absolute top-0 bottom-0 w-px bg-zinc-400"
                      style={{ left: `${item.budget.alertThreshold}%` }}
                    />
                  </div>
                  <div className="mt-1.5 flex items-center justify-between text-xs tabular-nums">
                    <span className="font-medium text-zinc-700">{item.percent}% terpakai</span>
                    <span className={item.remaining < 0 ? 'font-medium text-rose-600' : 'text-zinc-500'}>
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

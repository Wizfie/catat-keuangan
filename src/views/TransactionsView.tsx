import {
  ArrowLeftRight,
  Bot,
  Camera,
  CreditCard,
  Filter,
  Layers,
  Monitor,
  Search,
  Trash2,
  TrendingDown,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { IconBadge } from '../components/IconBadge';
import { InfoTooltip } from '../components/InfoTooltip';
import { Select, type SelectOption } from '../components/Select';
import { SwipeableRow } from '../components/SwipeableRow';
import { useFinanceStore } from '../store/useFinanceStore';
import type { Transaction, TransactionType } from '../types/finance';
import { formatDateID, formatIDR, formatPeriodRangeLabel, isDateInPeriod } from '../utils/format';

export function TransactionsView() {
  const {
    transactions,
    wallets,
    categories,
    selectedMonth,
    monthCutoffDay,
    isMobileLayout,
    selectedTransactionId,
    setSelectedTransactionId,
    deleteTransaction,
  } = useFinanceStore();

  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | TransactionType>('all');
  const [walletFilter, setWalletFilter] = useState('all');
  const [sourceFilter, setSourceFilter] = useState<'all' | 'web' | 'telegram' | 'receipt'>('all');
  const [showAllMonths, setShowAllMonths] = useState(false);

  const walletMap = useMemo(() => new Map(wallets.map((w) => [w.id, w])), [wallets]);
  const catMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return transactions
      .filter((tx) => {
        if (!showAllMonths && !isDateInPeriod(tx.date, selectedMonth, monthCutoffDay)) return false;
        if (typeFilter !== 'all' && tx.type !== typeFilter) return false;
        if (walletFilter !== 'all' && tx.walletId !== walletFilter && tx.toWalletId !== walletFilter) {
          return false;
        }
        if (sourceFilter !== 'all' && tx.source !== sourceFilter) return false;
        if (q) {
          const cat = tx.categoryId ? catMap.get(tx.categoryId) : undefined;
          const sub = cat?.subCategories.find((s) => s.id === tx.subCategoryId);
          const hay = `${tx.note} ${tx.merchant ?? ''} ${cat?.name ?? ''} ${sub?.name ?? ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`));
  }, [transactions, selectedMonth, monthCutoffDay, showAllMonths, typeFilter, walletFilter, sourceFilter, query, catMap]);

  const groupedByDate = useMemo(() => {
    const groups = new Map<string, Transaction[]>();
    for (const tx of filtered) {
      const list = groups.get(tx.date) ?? [];
      list.push(tx);
      groups.set(tx.date, list);
    }
    return Array.from(groups.entries());
  }, [filtered]);

  const totals = useMemo(() => {
    let inc = 0;
    let exp = 0;
    for (const tx of filtered) {
      if (tx.type === 'income') inc += tx.amount;
      if (tx.type === 'expense') exp += tx.amount;
    }
    return { inc, exp };
  }, [filtered]);

  const typeOptions: SelectOption<'all' | TransactionType>[] = [
    { value: 'all', label: 'Semua Tipe', icon: <Layers size={13} className="text-zinc-500" /> },
    { value: 'expense', label: 'Pengeluaran', icon: <TrendingDown size={13} className="text-rose-600" /> },
    { value: 'income', label: 'Pemasukan', icon: <TrendingUp size={13} className="text-emerald-600" /> },
    { value: 'transfer', label: 'Transfer', icon: <ArrowLeftRight size={13} className="text-blue-600" /> },
    { value: 'debt_payment', label: 'Bayar Utang', icon: <CreditCard size={13} className="text-amber-600" /> },
  ];

  const walletOptions = useMemo<SelectOption[]>(() => {
    const ordered = [...wallets].sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'asset' ? -1 : 1));
    return [
      { value: 'all', label: 'Semua Dompet', icon: <Wallet size={13} className="text-zinc-500" /> },
      ...ordered.map((w) => ({
        value: w.id,
        label: w.name,
        trailing: (
          <span className={w.kind === 'liability' ? 'text-rose-600' : 'text-zinc-500'}>
            {w.kind === 'liability' ? '-' : ''}
            {formatIDR(w.balance)}
          </span>
        ),
        icon: <IconBadge name={w.icon} color={w.color} size="xs" />,
        group: w.kind === 'asset' ? 'Aset' : 'Liabilitas',
      })),
    ];
  }, [wallets]);

  const sourceOptions: SelectOption<'all' | 'web' | 'telegram' | 'receipt'>[] = [
    { value: 'all', label: 'Semua Sumber', icon: <Filter size={13} className="text-zinc-500" /> },
    { value: 'web', label: 'Web / Mobile', icon: <Monitor size={13} className="text-zinc-600" /> },
    { value: 'telegram', label: 'Bot Telegram', icon: <Bot size={13} className="text-blue-600" /> },
    { value: 'receipt', label: 'Scan Struk', icon: <Camera size={13} className="text-blue-600" /> },
  ];

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-zinc-200 bg-white p-4 shadow-2xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-1.5">
              <h2 className="text-base font-semibold tracking-tight text-zinc-950">Riwayat Transaksi</h2>
              {isMobileLayout && (
                <InfoTooltip align="left" text="Geser kiri atau tekan lama baris transaksi untuk menghapus." />
              )}
            </div>
            <p className="text-xs text-zinc-500">
              {showAllMonths ? 'Semua periode' : formatPeriodRangeLabel(selectedMonth, monthCutoffDay)} · {filtered.length} catatan
            </p>
          </div>
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-zinc-600">
            <input
              type="checkbox"
              checked={showAllMonths}
              onChange={(e) => setShowAllMonths(e.target.checked)}
              className="rounded border-zinc-300 text-blue-600 focus:ring-blue-600"
            />
            Semua Bulan
          </label>
        </div>

        <div className="relative">
          <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Cari catatan, merchant, kategori, atau sub-kategori..."
            className="h-9 w-full rounded-md border border-zinc-200 bg-white pl-9 pr-3 text-xs shadow-2xs outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 text-xs font-medium text-zinc-500">
            <Filter size={12} /> Filter:
          </span>
          <Select
            size="sm"
            fullWidth={false}
            minWidthClass="min-w-[132px]"
            menuMinWidth={176}
            value={typeFilter}
            onChange={setTypeFilter}
            options={typeOptions}
            ariaLabel="Filter tipe transaksi"
          />

          <Select
            size="sm"
            fullWidth={false}
            minWidthClass="min-w-[144px]"
            menuMinWidth={240}
            value={walletFilter}
            onChange={setWalletFilter}
            options={walletOptions}
            ariaLabel="Filter dompet"
          />

          <Select
            size="sm"
            fullWidth={false}
            minWidthClass="min-w-[138px]"
            menuMinWidth={184}
            value={sourceFilter}
            onChange={setSourceFilter}
            options={sourceOptions}
            ariaLabel="Filter sumber transaksi"
          />
        </div>

        <div className="flex items-center justify-between rounded-lg border border-zinc-100 bg-zinc-50/70 px-3 py-2 text-xs text-zinc-600">
          <span>
            Masuk: <strong className="text-emerald-600 tabular-nums">{formatIDR(totals.inc)}</strong>
          </span>
          <span>
            Keluar: <strong className="text-rose-600 tabular-nums">{formatIDR(totals.exp)}</strong>
          </span>
          <span>
            Selisih:{' '}
            <strong className={`tabular-nums ${totals.inc - totals.exp >= 0 ? 'text-blue-600' : 'text-rose-600'}`}>
              {formatIDR(totals.inc - totals.exp, true)}
            </strong>
          </span>
        </div>
      </div>

      {groupedByDate.length === 0 ? (
        <div className="rounded-xl border border-dashed border-zinc-200 bg-white py-12 text-center text-xs text-zinc-400">
          Tidak ada transaksi yang cocok.
        </div>
      ) : (
        <div className="space-y-3">
          {groupedByDate.map(([dateStr, list]) => {
            const dayExp = list.filter((t) => t.type === 'expense').reduce((s, t) => s + t.amount, 0);
            const dayInc = list.filter((t) => t.type === 'income').reduce((s, t) => s + t.amount, 0);
            return (
              <div key={dateStr} className="overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-2xs">
                <div className="flex items-center justify-between border-b border-zinc-100 bg-zinc-50/70 px-4 py-2 text-xs font-medium text-zinc-600">
                  <span>{formatDateID(dateStr)}</span>
                  <span className="flex gap-3 tabular-nums">
                    {dayInc > 0 && <span className="text-emerald-600">+{formatIDR(dayInc)}</span>}
                    {dayExp > 0 && <span className="text-rose-600">-{formatIDR(dayExp)}</span>}
                  </span>
                </div>
                <div className="divide-y divide-zinc-100">
                  {list.map((tx) => {
                    const cat = tx.categoryId ? catMap.get(tx.categoryId) : undefined;
                    const sub = cat?.subCategories.find((s) => s.id === tx.subCategoryId);
                    const wallet = walletMap.get(tx.walletId);
                    const toWallet = tx.toWalletId ? walletMap.get(tx.toWalletId) : undefined;
                    const selected = selectedTransactionId === tx.id;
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
                        <div
                          className={`group flex cursor-pointer items-center justify-between gap-3 px-4 py-2.5 transition ${
                            selected ? 'bg-blue-50/60' : 'hover:bg-zinc-50/80'
                          }`}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <IconBadge
                              name={cat?.icon ?? (tx.type === 'debt_payment' ? 'CreditCard' : 'Wallet')}
                              color={cat?.color ?? '#2563eb'}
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
                                {toWallet ? ` → ${toWallet.name}` : ''} · {tx.time}
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <span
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
                            </span>
                            {!isMobileLayout && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  deleteTransaction(tx.id);
                                }}
                                className="rounded-md p-1.5 text-zinc-300 opacity-0 transition group-hover:opacity-100 hover:bg-rose-50 hover:text-rose-600"
                                aria-label="Hapus transaksi"
                              >
                                <Trash2 size={14} />
                              </button>
                            )}
                          </div>
                        </div>
                      </SwipeableRow>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

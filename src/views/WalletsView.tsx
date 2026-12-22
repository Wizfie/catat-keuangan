import { CreditCard, Pencil, Plus, ShieldAlert, Trash2, Wallet as WalletIcon, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { IconBadge } from '../components/IconBadge';
import { InfoTooltip } from '../components/InfoTooltip';
import { Select } from '../components/Select';
import { SwipeableRow } from '../components/SwipeableRow';
import { useFinanceStore } from '../store/useFinanceStore';
import type { Wallet, WalletKind, WalletSubType } from '../types/finance';
import { computeBudgetStatuses, computeNetWorth } from '../utils/financeCalc';
import { formatIDR } from '../utils/format';
import { BudgetsView } from './BudgetsView';

const SUBTYPES: Array<{ value: WalletSubType; label: string; kind: WalletKind; icon: string }> = [
  { value: 'cash', label: 'Tunai', kind: 'asset', icon: 'Banknote' },
  { value: 'bank', label: 'Rekening Bank', kind: 'asset', icon: 'Landmark' },
  { value: 'ewallet', label: 'E-Wallet', kind: 'asset', icon: 'Smartphone' },
  { value: 'savings', label: 'Tabungan', kind: 'asset', icon: 'PiggyBank' },
  { value: 'investment', label: 'Investasi', kind: 'asset', icon: 'TrendingUp' },
  { value: 'credit_card', label: 'Kartu Kredit', kind: 'liability', icon: 'CreditCard' },
  { value: 'loan', label: 'Pinjaman / Utang', kind: 'liability', icon: 'Receipt' },
  { value: 'installment', label: 'Cicilan / PayLater', kind: 'liability', icon: 'Receipt' },
];

const COLORS = ['#2563eb', '#0284c7', '#3b82f6', '#6366f1', '#10b981', '#f97316', '#e11d48', '#8b5cf6'];

export function WalletsView({ initialSection = 'wallets' }: { initialSection?: 'wallets' | 'budgets' }) {
  const {
    wallets,
    budgets,
    transactions,
    categories,
    selectedMonth,
    monthCutoffDay,
    isMobileLayout,
    setActiveTab,
    addWallet,
    updateWallet,
    deleteWallet,
  } = useFinanceStore();
  const [section, setSection] = useState<'wallets' | 'budgets'>(initialSection);
  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  const nw = useMemo(() => computeNetWorth(wallets), [wallets]);
  const alertBudgetCount = useMemo(
    () =>
      computeBudgetStatuses(budgets, transactions, categories, selectedMonth, monthCutoffDay).filter(
        (b) => b.status === 'exceeded' || b.status === 'warning'
      ).length,
    [budgets, transactions, categories, selectedMonth, monthCutoffDay]
  );

  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<WalletKind>('asset');
  const [subType, setSubType] = useState<WalletSubType>('bank');
  const [balance, setBalance] = useState('');
  const [creditLimit, setCreditLimit] = useState('');
  const [dueDay, setDueDay] = useState('');
  const [color, setColor] = useState('#2563eb');
  const [note, setNote] = useState('');

  const openCreate = (defaultKind: WalletKind) => {
    setEditingId(null);
    setName('');
    setKind(defaultKind);
    setSubType(defaultKind === 'asset' ? 'bank' : 'credit_card');
    setBalance('');
    setCreditLimit('');
    setDueDay('');
    setColor(defaultKind === 'asset' ? '#2563eb' : '#e11d48');
    setNote('');
    setShowForm(true);
  };

  const openEdit = (w: Wallet) => {
    setEditingId(w.id);
    setName(w.name);
    setKind(w.kind);
    setSubType(w.subType);
    setBalance(String(w.balance));
    setCreditLimit(w.creditLimit ? String(w.creditLimit) : '');
    setDueDay(w.dueDay ? String(w.dueDay) : '');
    setColor(w.color);
    setNote(w.note ?? '');
    setShowForm(true);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const chosenSub = SUBTYPES.find((s) => s.value === subType);
    const payload = {
      name: name.trim(),
      kind,
      subType,
      balance: Math.max(0, Math.round(Number(balance) || 0)),
      creditLimit: creditLimit ? Math.max(0, Math.round(Number(creditLimit))) : undefined,
      dueDay: dueDay ? Math.min(31, Math.max(1, Number(dueDay))) : undefined,
      color,
      icon: chosenSub?.icon ?? (kind === 'asset' ? 'Wallet' : 'CreditCard'),
      note: note.trim() || undefined,
    };

    if (editingId) {
      updateWallet(editingId, payload);
    } else {
      addWallet(payload);
    }
    setShowForm(false);
  };

  const totalGross = nw.totalAssets + nw.totalLiabilities;
  const assetPct = totalGross > 0 ? Math.round((nw.totalAssets / totalGross) * 100) : 100;
  const inputCls =
    'h-9 w-full rounded-md border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-900 shadow-2xs outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15';

  return (
    <div className="space-y-3 sm:space-y-4">
      {/* Sub-tab switch: Dompet | Budget */}
      <div className="grid grid-cols-2 gap-1 rounded-lg bg-zinc-100 p-1 text-xs font-medium">
        <button
          type="button"
          onClick={() => {
            setSection('wallets');
            setActiveTab('wallets');
          }}
          className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 transition ${
            section === 'wallets'
              ? 'bg-white text-zinc-950 font-semibold shadow-2xs'
              : 'text-zinc-500 hover:text-zinc-900'
          }`}
        >
          <WalletIcon size={13} />
          <span>Dompet & Liabilitas</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setSection('budgets');
            setActiveTab('budgets');
          }}
          className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 transition ${
            section === 'budgets'
              ? 'bg-white text-zinc-950 font-semibold shadow-2xs'
              : 'text-zinc-500 hover:text-zinc-900'
          }`}
        >
          <ShieldAlert size={13} />
          <span>Budget & Alert</span>
          {alertBudgetCount > 0 && (
            <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-semibold text-white">
              {alertBudgetCount}
            </span>
          )}
        </button>
      </div>

      {section === 'budgets' ? (
        <BudgetsView embedded />
      ) : (
        <>
      <section className="rounded-xl border border-zinc-200 bg-white p-4 shadow-2xs sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-1.5">
              <p className="text-xs font-medium text-zinc-500">Net Worth</p>
              <InfoTooltip
                align="left"
                text="Kekayaan bersih = Total Aset (Tunai, Bank, E-Wallet, Investasi) dikurangi Total Liabilitas (Kartu Kredit, Pinjaman, Cicilan)."
              />
            </div>
            <h2 className="mt-1 text-3xl font-semibold tracking-tight text-zinc-950 tabular-nums">
              {formatIDR(nw.netWorth)}
            </h2>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => openCreate('asset')}
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-3 text-xs font-medium text-white shadow-2xs transition hover:bg-blue-700"
            >
              <Plus size={14} /> Dompet Aset
            </button>
            <button
              type="button"
              onClick={() => openCreate('liability')}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-3 text-xs font-medium text-rose-600 shadow-2xs transition hover:bg-rose-50"
            >
              <Plus size={14} /> Liabilitas
            </button>
          </div>
        </div>

        <div className="mt-4">
          <div className="mb-1.5 flex justify-between text-xs font-medium">
            <span className="text-zinc-700">
              Aset: <strong className="text-blue-600 tabular-nums">{formatIDR(nw.totalAssets)}</strong> ({assetPct}%)
            </span>
            <span className="text-zinc-700">
              Liabilitas: <strong className="text-rose-600 tabular-nums">{formatIDR(nw.totalLiabilities)}</strong> ({100 - assetPct}%)
            </span>
          </div>
          <div className="flex h-2 overflow-hidden rounded-full bg-zinc-100">
            <div className="bg-blue-600 transition-all" style={{ width: `${assetPct}%` }} />
            <div className="bg-rose-500 transition-all" style={{ width: `${100 - assetPct}%` }} />
          </div>
        </div>
      </section>

      {showForm && (
        <form
          onSubmit={handleSave}
          className="rounded-xl border border-zinc-200 bg-white p-4 shadow-2xs space-y-3"
        >
          <div className="flex items-center justify-between border-b border-zinc-100 pb-2">
            <h3 className="text-sm font-semibold text-zinc-900">
              {editingId ? 'Edit Dompet / Liabilitas' : kind === 'asset' ? 'Tambah Dompet Aset' : 'Tambah Liabilitas'}
            </h3>
            <button type="button" onClick={() => setShowForm(false)} className="text-zinc-400 hover:text-zinc-700">
              <X size={15} />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-zinc-500">Nama</label>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={kind === 'asset' ? 'Bank Mandiri / OVO' : 'CC BCA / KPR'}
                className={inputCls}
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-zinc-500">Jenis</label>
              <Select
                value={subType}
                onChange={(v) => {
                  setSubType(v);
                  const found = SUBTYPES.find((s) => s.value === v);
                  if (found) setKind(found.kind);
                }}
                ariaLabel="Jenis dompet atau liabilitas"
                menuMinWidth={230}
                options={SUBTYPES.map((s) => ({
                  value: s.value,
                  label: s.label,
                  group: s.kind === 'asset' ? 'Aset' : 'Liabilitas',
                  icon: (
                    <IconBadge
                      name={s.icon}
                      color={s.kind === 'asset' ? '#2563eb' : '#e11d48'}
                      size="xs"
                    />
                  ),
                }))}
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-zinc-500">
                {kind === 'asset' ? 'Saldo Saat Ini (Rp)' : 'Sisa Utang / Tagihan (Rp)'}
              </label>
              <input
                type="number"
                min={0}
                value={balance}
                onChange={(e) => setBalance(e.target.value)}
                placeholder="0"
                className={`${inputCls} tabular-nums`}
              />
            </div>

            {kind === 'liability' && (
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-zinc-500">Limit (Opsional)</label>
                  <input
                    type="number"
                    min={0}
                    value={creditLimit}
                    onChange={(e) => setCreditLimit(e.target.value)}
                    placeholder="15000000"
                    className={`${inputCls} tabular-nums`}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-zinc-500">Jatuh Tempo (Tgl)</label>
                  <input
                    type="number"
                    min={1}
                    max={31}
                    value={dueDay}
                    onChange={(e) => setDueDay(e.target.value)}
                    placeholder="25"
                    className={`${inputCls} tabular-nums`}
                  />
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex items-center gap-1.5">
              {COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setColor(c)}
                  className={`h-5 w-5 rounded-full transition ${color === c ? 'ring-2 ring-zinc-900 ring-offset-2' : ''}`}
                  style={{ backgroundColor: c }}
                />
              ))}
            </div>
            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Catatan (opsional)"
              className="h-8 flex-1 min-w-[160px] rounded-md border border-zinc-200 bg-white px-2.5 text-xs outline-none focus:border-blue-600"
            />
            <button
              type="submit"
              className="h-8 rounded-md bg-blue-600 px-4 text-xs font-medium text-white hover:bg-blue-700"
            >
              Simpan
            </button>
          </div>
        </form>
      )}

      {/* Assets */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-zinc-900">
            <WalletIcon size={15} className="text-blue-600" /> Aset & Multi Dompet ({nw.assetWallets.length})
          </h3>
          <span className="text-sm font-semibold text-zinc-900 tabular-nums">
            {formatIDR(nw.totalAssets)}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2 sm:gap-2.5">
          {nw.assetWallets.map((w) => (
            <SwipeableRow
              key={w.id}
              enabled={isMobileLayout}
              itemLabel={w.name}
              onEdit={() => openEdit(w)}
              onDelete={() => deleteWallet(w.id)}
              onTap={isMobileLayout ? () => openEdit(w) : undefined}
              className="border border-zinc-200 shadow-2xs"
            >
              <div className="group flex h-full flex-col justify-between bg-white p-3 sm:p-4">
                <div className="flex items-start justify-between gap-1.5 sm:gap-2">
                  <div className="flex min-w-0 items-center gap-2 sm:gap-3">
                    <IconBadge name={w.icon} color={w.color} size={isMobileLayout ? 'sm' : 'lg'} />
                    <div className="min-w-0">
                      <h4 className="truncate text-xs font-semibold text-zinc-900 sm:text-sm">{w.name}</h4>
                      <p className="truncate text-[10px] text-zinc-500 sm:text-xs">
                        {SUBTYPES.find((s) => s.value === w.subType)?.label ?? w.subType}
                      </p>
                    </div>
                  </div>
                  {!isMobileLayout && (
                    <div className="flex gap-1 opacity-0 transition group-hover:opacity-100">
                      <button
                        type="button"
                        onClick={() => openEdit(w)}
                        className="rounded-md p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
                        aria-label="Edit dompet"
                      >
                        <Pencil size={13} />
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteWallet(w.id)}
                        className="rounded-md p-1.5 text-zinc-400 hover:bg-rose-50 hover:text-rose-600"
                        aria-label="Hapus dompet"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  )}
                </div>
                <div className="mt-2.5 flex items-end justify-between gap-1 border-t border-zinc-100 pt-2 sm:mt-3 sm:pt-2.5">
                  <span className="hidden truncate text-xs text-zinc-400 sm:inline">{w.note || 'Saldo aktif'}</span>
                  <span className="truncate text-[13px] font-semibold text-zinc-950 tabular-nums sm:text-base">
                    {formatIDR(w.balance)}
                  </span>
                </div>
              </div>
            </SwipeableRow>
          ))}
        </div>
      </section>

      {/* Liabilities */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-zinc-900">
            <CreditCard size={15} className="text-rose-600" /> Liabilitas & Cicilan ({nw.liabilityWallets.length})
          </h3>
          <span className="text-sm font-semibold text-rose-600 tabular-nums">
            -{formatIDR(nw.totalLiabilities)}
          </span>
        </div>

        {nw.liabilityWallets.length === 0 ? (
          <div className="rounded-xl border border-dashed border-zinc-200 bg-white py-8 text-center text-xs text-zinc-400">
            Tidak ada liabilitas tercatat.
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2 sm:gap-2.5">
            {nw.liabilityWallets.map((w) => {
              const utilPct =
                w.creditLimit && w.creditLimit > 0
                  ? Math.min(100, Math.round((w.balance / w.creditLimit) * 100))
                  : null;
              return (
                <SwipeableRow
                  key={w.id}
                  enabled={isMobileLayout}
                  itemLabel={w.name}
                  onEdit={() => openEdit(w)}
                  onDelete={() => deleteWallet(w.id)}
                  onTap={isMobileLayout ? () => openEdit(w) : undefined}
                  className="border border-zinc-200 shadow-2xs"
                >
                  <div className="group flex h-full flex-col justify-between bg-white p-3 sm:p-4">
                    <div className="flex items-start justify-between gap-1.5 sm:gap-2">
                      <div className="flex min-w-0 items-center gap-2 sm:gap-3">
                        <IconBadge name={w.icon} color={w.color} size={isMobileLayout ? 'sm' : 'lg'} />
                        <div className="min-w-0">
                          <h4 className="truncate text-xs font-semibold text-zinc-900 sm:text-sm">{w.name}</h4>
                          <p className="truncate text-[10px] text-zinc-500 sm:text-xs">
                            {w.dueDay ? `Tgl ${w.dueDay}` : SUBTYPES.find((s) => s.value === w.subType)?.label}
                          </p>
                        </div>
                      </div>
                      {!isMobileLayout && (
                        <div className="flex gap-1 opacity-0 transition group-hover:opacity-100">
                          <button
                            type="button"
                            onClick={() => openEdit(w)}
                            className="rounded-md p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
                          >
                            <Pencil size={13} />
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteWallet(w.id)}
                            className="rounded-md p-1.5 text-zinc-400 hover:bg-rose-50 hover:text-rose-600"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="mt-2.5 flex items-end justify-between gap-1 border-t border-zinc-100 pt-2 sm:mt-3 sm:pt-2.5">
                      <span className="hidden truncate text-xs text-zinc-400 sm:inline">{w.note || 'Sisa kewajiban'}</span>
                      <span className="truncate text-[13px] font-semibold text-rose-600 tabular-nums sm:text-base">
                        -{formatIDR(w.balance)}
                      </span>
                    </div>

                    {utilPct !== null && w.creditLimit && (
                      <div className="mt-2">
                        <div className="mb-1 flex justify-between text-[10px] text-zinc-500 sm:text-[11px]">
                          <span>Limit {utilPct}%</span>
                          <span className="hidden tabular-nums sm:inline">Limit {formatIDR(w.creditLimit)}</span>
                        </div>
                        <div className="h-1.5 overflow-hidden rounded-full bg-zinc-100">
                          <div
                            className={`h-full rounded-full ${utilPct >= 80 ? 'bg-rose-600' : 'bg-amber-500'}`}
                            style={{ width: `${utilPct}%` }}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                </SwipeableRow>
              );
            })}
          </div>
        )}
      </section>
        </>
      )}
    </div>
  );
}

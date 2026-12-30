import {
  ArrowLeftRight,
  Cloud,
  CreditCard,
  Eye,
  EyeOff,
  HandCoins,
  History,
  Loader2,
  Pencil,
  Plus,
  ReceiptText,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Wallet as WalletIcon,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { CurrencyInput } from '../components/CurrencyInput';
import { IconBadge } from '../components/IconBadge';
import { InfoTooltip } from '../components/InfoTooltip';
import { Select } from '../components/Select';
import { SwipeableRow } from '../components/SwipeableRow';
import {
  computeReceivablesSummary,
  loadReceivables,
} from '../services/receivablesSync';
import {
  clearWalletBalanceLogsForWalletFromCloud,
  deleteWalletBalanceLogFromCloud,
  loadWalletBalanceLogs,
  recordWalletBalanceLog,
  saveWalletBalanceLogs,
  syncWalletBalanceLogsWithCloud,
  type WalletBalanceLog,
} from '../services/walletBalanceLogSync';
import { useFinanceStore } from '../store/useFinanceStore';
import type { Transaction, Wallet, WalletKind, WalletSubType } from '../types/finance';
import { computeBudgetStatuses, computeNetWorth } from '../utils/financeCalc';
import { formatDateID, formatIDR, formatShortMonthLabel, isDateInPeriod } from '../utils/format';
import { BudgetsView } from './BudgetsView';
import { ReceivablesView } from './ReceivablesView';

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

export function WalletsView({
  initialSection = 'wallets',
}: {
  initialSection?: 'wallets' | 'budgets' | 'receivables';
}) {
  const {
    wallets,
    budgets,
    transactions,
    categories,
    selectedMonth,
    monthCutoffDay,
    isMobileLayout,
    setActiveTab,
    setSelectedTransactionId,
    addWallet,
    updateWallet,
    deleteWallet,
  } = useFinanceStore();
  const [section, setSection] = useState<'wallets' | 'budgets' | 'receivables'>(initialSection);
  const [openReceivablesCount, setOpenReceivablesCount] = useState<number>(
    () => computeReceivablesSummary(loadReceivables()).openCount
  );
  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  useEffect(() => {
    const refreshRcvCount = () => {
      setOpenReceivablesCount(computeReceivablesSummary(loadReceivables()).openCount);
    };
    window.addEventListener('dompetku:receivables-synced', refreshRcvCount);
    return () => window.removeEventListener('dompetku:receivables-synced', refreshRcvCount);
  }, []);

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
  const [includeInNetWorth, setIncludeInNetWorth] = useState(true);

  // Balance adjustment audit log + per-wallet Detail Modal
  const [balanceLogs, setBalanceLogs] = useState<WalletBalanceLog[]>(() => loadWalletBalanceLogs());
  const [logsBusy, setLogsBusy] = useState(false);
  const [logsCloudOk, setLogsCloudOk] = useState(false);
  const [detailWalletId, setDetailWalletId] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<'transactions' | 'balance_logs'>('transactions');
  const [detailTxScope, setDetailTxScope] = useState<'all' | 'period'>('all');

  const handleSyncBalanceLogs = useCallback(async (current?: WalletBalanceLog[]) => {
    setLogsBusy(true);
    const res = await syncWalletBalanceLogsWithCloud(current ?? loadWalletBalanceLogs());
    setBalanceLogs(res.logs);
    setLogsCloudOk(res.ok);
    setLogsBusy(false);
  }, []);

  useEffect(() => {
    void handleSyncBalanceLogs();
  }, [handleSyncBalanceLogs]);

  const detailWallet = useMemo(
    () => (detailWalletId ? wallets.find((w) => w.id === detailWalletId) ?? null : null),
    [detailWalletId, wallets]
  );

  const detailAllTransactions = useMemo(() => {
    if (!detailWalletId) return [] as Transaction[];
    return transactions
      .filter((tx) => tx.walletId === detailWalletId || tx.toWalletId === detailWalletId)
      .sort((a, b) => `${b.date} ${b.time ?? ''}`.localeCompare(`${a.date} ${a.time ?? ''}`));
  }, [detailWalletId, transactions]);

  const detailPeriodTransactions = useMemo(
    () =>
      detailAllTransactions.filter((tx) => isDateInPeriod(tx.date, selectedMonth, monthCutoffDay)),
    [detailAllTransactions, selectedMonth, monthCutoffDay]
  );

  const detailVisibleTransactions =
    detailTxScope === 'period' ? detailPeriodTransactions : detailAllTransactions;

  const detailWalletLogs = useMemo(() => {
    if (!detailWalletId) return [] as WalletBalanceLog[];
    return balanceLogs.filter((l) => l.walletId === detailWalletId);
  }, [balanceLogs, detailWalletId]);

  const detailPeriodStats = useMemo(() => {
    if (!detailWallet) return { primary: 0, secondary: 0 };
    let inflow = 0;
    let outflow = 0;
    for (const tx of detailPeriodTransactions) {
      if (detailWallet.kind === 'asset') {
        if (tx.type === 'income' && tx.walletId === detailWallet.id) {
          inflow += tx.amount;
        } else if (tx.type === 'expense' && tx.walletId === detailWallet.id) {
          outflow += tx.amount;
        } else if (tx.type === 'transfer') {
          if (tx.toWalletId === detailWallet.id) inflow += tx.amount;
          if (tx.walletId === detailWallet.id) outflow += tx.amount;
        } else if (tx.type === 'debt_payment' && tx.walletId === detailWallet.id) {
          outflow += tx.amount;
        }
      } else {
        // Liability: primary = Pemakaian (utang naik), secondary = Terbayar (utang turun)
        if (tx.type === 'expense' && tx.walletId === detailWallet.id) {
          inflow += tx.amount;
        } else if (tx.type === 'income' && tx.walletId === detailWallet.id) {
          outflow += tx.amount;
        } else if (tx.type === 'debt_payment' && tx.toWalletId === detailWallet.id) {
          outflow += tx.amount;
        } else if (tx.type === 'transfer') {
          if (tx.walletId === detailWallet.id) inflow += tx.amount;
          if (tx.toWalletId === detailWallet.id) outflow += tx.amount;
        }
      }
    }
    return { primary: inflow, secondary: outflow };
  }, [detailWallet, detailPeriodTransactions]);

  const openDetail = (w: Wallet) => {
    const latestLogs = loadWalletBalanceLogs();
    setBalanceLogs(latestLogs);
    setDetailWalletId(w.id);
    setDetailTxScope('all');
    const hasTx = transactions.some((tx) => tx.walletId === w.id || tx.toWalletId === w.id);
    const hasLogs = latestLogs.some((l) => l.walletId === w.id);
    setDetailTab(!hasTx && hasLogs ? 'balance_logs' : 'transactions');
  };

  const handleDeleteLog = (id: string) => {
    setBalanceLogs(saveWalletBalanceLogs(balanceLogs.filter((l) => l.id !== id)));
    void deleteWalletBalanceLogFromCloud(id);
  };

  const handleClearWalletLogs = (wallet: Wallet) => {
    if (
      !window.confirm(
        `Hapus semua riwayat perubahan saldo untuk "${wallet.name}" (lokal & Supabase)?`
      )
    ) {
      return;
    }
    setBalanceLogs(saveWalletBalanceLogs(balanceLogs.filter((l) => l.walletId !== wallet.id)));
    void clearWalletBalanceLogsForWalletFromCloud(wallet.id);
  };

  const handleDeleteWalletConfirm = (wallet: Wallet) => {
    if (!window.confirm(`Hapus dompet "${wallet.name}"?`)) return;
    if (detailWalletId === wallet.id) setDetailWalletId(null);
    deleteWallet(wallet.id);
  };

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
    setIncludeInNetWorth(true);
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
    setIncludeInNetWorth(w.includeInNetWorth !== false);
    setShowForm(true);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const chosenSub = SUBTYPES.find((s) => s.value === subType);
    const parsedBal = Math.round(Number(balance) || 0);
    const payload = {
      name: name.trim(),
      kind,
      subType,
      balance: kind === 'asset' ? parsedBal : Math.max(0, parsedBal),
      includeInNetWorth: kind === 'asset' ? includeInNetWorth : true,
      creditLimit: creditLimit ? Math.max(0, Math.round(Number(creditLimit))) : undefined,
      dueDay: dueDay ? Math.min(31, Math.max(1, Number(dueDay))) : undefined,
      color,
      icon: chosenSub?.icon ?? (kind === 'asset' ? 'Wallet' : 'CreditCard'),
      note: note.trim() || undefined,
    };

    if (editingId) {
      const prevWallet = wallets.find((w) => w.id === editingId);
      updateWallet(editingId, payload);
      if (prevWallet && prevWallet.balance !== payload.balance) {
        setBalanceLogs(
          recordWalletBalanceLog({
            walletId: editingId,
            walletName: payload.name,
            previousBalance: prevWallet.balance,
            newBalance: payload.balance,
            source: 'manual_edit',
            note: payload.note,
          })
        );
      }
    } else {
      addWallet(payload);
    }
    setShowForm(false);
  };

  const posAssets = Math.max(0, nw.totalAssets);
  const totalGross = posAssets + nw.totalLiabilities;
  const assetPct = totalGross > 0 ? Math.max(0, Math.min(100, Math.round((posAssets / totalGross) * 100))) : 100;
  const inputCls =
    'h-9 w-full rounded-md border border-input bg-card px-3 text-xs font-medium text-foreground shadow-2xs outline-none focus:border-primary focus:ring-2 focus:ring-ring/15';

  return (
    <div className="space-y-3 sm:space-y-4">
      {/* Sub-tab switch: Dompet | Budget | Piutang */}
      <div className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1 text-xs font-medium">
        <button
          type="button"
          onClick={() => {
            setSection('wallets');
            setActiveTab('wallets');
          }}
          className={`flex items-center justify-center gap-1 rounded-md py-1.5 transition sm:gap-1.5 ${
            section === 'wallets'
              ? 'bg-card text-foreground font-semibold shadow-2xs'
              : 'text-muted-foreground hover:text-foreground'
          }`}
        >
          <WalletIcon size={13} className="shrink-0" />
          <span className="truncate">Dompet</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setSection('budgets');
            setActiveTab('budgets');
          }}
          className={`flex items-center justify-center gap-1 rounded-md py-1.5 transition sm:gap-1.5 ${
            section === 'budgets'
              ? 'bg-card text-foreground font-semibold shadow-2xs'
              : 'text-muted-foreground hover:text-foreground'
          }`}
        >
          <ShieldAlert size={13} className="shrink-0" />
          <span className="truncate">Budget</span>
          {alertBudgetCount > 0 && (
            <span className="inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-expense-strong px-1 text-[10px] font-semibold text-expense-foreground">
              {alertBudgetCount}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => setSection('receivables')}
          className={`flex items-center justify-center gap-1 rounded-md py-1.5 transition sm:gap-1.5 ${
            section === 'receivables'
              ? 'bg-card text-foreground font-semibold shadow-2xs'
              : 'text-muted-foreground hover:text-foreground'
          }`}
        >
          <HandCoins size={13} className="shrink-0" />
          <span className="truncate">Piutang</span>
          {openReceivablesCount > 0 && (
            <span className="inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold text-primary-foreground">
              {openReceivablesCount}
            </span>
          )}
        </button>
      </div>

      {section === 'budgets' ? (
        <BudgetsView embedded />
      ) : section === 'receivables' ? (
        <ReceivablesView onOpenCountChange={setOpenReceivablesCount} />
      ) : (
        <>
      <section className="rounded-xl border border-border bg-card p-4 shadow-2xs sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-1.5">
              <p className="text-xs font-medium text-muted-foreground">Net Worth</p>
              <InfoTooltip
                align="left"
                text="Kekayaan bersih = Total Aset (Tunai, Bank, E-Wallet, Investasi) dikurangi Total Liabilitas (Kartu Kredit, Pinjaman, Cicilan)."
              />
            </div>
            <h2 className="mt-1 text-3xl font-semibold tracking-tight text-foreground tabular-nums">
              {formatIDR(nw.netWorth)}
            </h2>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => openCreate('asset')}
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground shadow-2xs transition hover:bg-primary-hover"
            >
              <Plus size={14} /> Dompet Aset
            </button>
            <button
              type="button"
              onClick={() => openCreate('liability')}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-card px-3 text-xs font-medium text-expense shadow-2xs transition hover:bg-expense-soft"
            >
              <Plus size={14} /> Liabilitas
            </button>
          </div>
        </div>

        <div className="mt-4">
          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-xs font-medium">
            <span className="text-card-foreground">
              Aset: <strong className="text-primary tabular-nums">{formatIDR(nw.totalAssets)}</strong> ({assetPct}%)
              {nw.excludedAssetWallets.length > 0 && (
                <span className="ml-1.5 text-[11px] font-normal text-subtle-foreground tabular-nums">
                  · {formatIDR(nw.excludedAssets)} disembunyikan
                </span>
              )}
            </span>
            <span className="text-card-foreground">
              Liabilitas: <strong className="text-expense tabular-nums">{formatIDR(nw.totalLiabilities)}</strong> ({100 - assetPct}%)
            </span>
          </div>
          <div className="flex h-2 overflow-hidden rounded-full bg-muted">
            <div className="bg-primary transition-all" style={{ width: `${assetPct}%` }} />
            <div className="bg-expense transition-all" style={{ width: `${100 - assetPct}%` }} />
          </div>
        </div>
      </section>

      {showForm && (
        <form
          onSubmit={handleSave}
          className="rounded-xl border border-border bg-card p-4 shadow-2xs space-y-3"
        >
          <div className="flex items-center justify-between border-b border-border-subtle pb-2">
            <h3 className="text-sm font-semibold text-foreground">
              {editingId ? 'Edit Dompet / Liabilitas' : kind === 'asset' ? 'Tambah Dompet Aset' : 'Tambah Liabilitas'}
            </h3>
            <button type="button" onClick={() => setShowForm(false)} className="text-subtle-foreground hover:text-card-foreground">
              <X size={15} />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-muted-foreground">Nama</label>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={kind === 'asset' ? 'Bank Mandiri / OVO' : 'CC BCA / KPR'}
                className={inputCls}
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-muted-foreground">Jenis</label>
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
              <div className="mb-1 flex items-center gap-1">
                <label className="text-[11px] font-medium text-muted-foreground">
                  {kind === 'asset' ? 'Saldo Saat Ini (Rp)' : 'Sisa Utang / Tagihan (Rp)'}
                </label>
                {kind === 'asset' && (
                  <InfoTooltip
                    align="left"
                    text="Dompet aset boleh bernilai minus (contoh: dompet Cash pribadi melebihi jatah bulanan) agar saldo tetap continue."
                  />
                )}
              </div>
              <CurrencyInput
                value={balance}
                onChangeDigits={setBalance}
                allowNegative={kind === 'asset'}
                placeholder="0"
                className={`${inputCls} tabular-nums`}
              />
            </div>

            {kind === 'asset' && (
              <div className="flex items-end">
                <label className="flex h-9 w-full cursor-pointer items-center gap-2 rounded-md border border-border bg-muted/70 px-3 text-xs font-medium text-card-foreground">
                  <input
                    type="checkbox"
                    checked={includeInNetWorth}
                    onChange={(e) => setIncludeInNetWorth(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-input text-primary focus:ring-ring"
                  />
                  <span className="truncate">Hitung di Total Aset</span>
                  <InfoTooltip
                    align="right"
                    text="Matikan untuk menyembunyikan dompet ini (misal Tabungan / Dana Darurat) dari perhitungan Total Aset, Net Worth, dan Rekap Usaha."
                  />
                </label>
              </div>
            )}

            {kind === 'liability' && (
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-muted-foreground">Limit (Opsional)</label>
                  <CurrencyInput
                    value={creditLimit}
                    onChangeDigits={setCreditLimit}
                    placeholder="15.000.000"
                    className={`${inputCls} tabular-nums`}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-muted-foreground">Jatuh Tempo (Tgl)</label>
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
                  className={`h-5 w-5 rounded-full transition ${color === c ? 'ring-2 ring-foreground ring-offset-2 ring-offset-card' : ''}`}
                  style={{ backgroundColor: c }}
                />
              ))}
            </div>
            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Catatan (opsional)"
              className="h-8 flex-1 min-w-[160px] rounded-md border border-input bg-card px-2.5 text-xs text-foreground outline-none focus:border-primary"
            />
            <button
              type="submit"
              className="h-8 rounded-md bg-primary px-4 text-xs font-medium text-primary-foreground hover:bg-primary-hover"
            >
              Simpan
            </button>
          </div>
        </form>
      )}

      {/* Assets */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
            <WalletIcon size={15} className="text-primary" /> Aset & Multi Dompet ({nw.includedAssetWallets.length}/{nw.assetWallets.length})
            <InfoTooltip
              align="left"
              text="Gunakan checklist di kartu dompet untuk memasukkan atau menyembunyikan dompet (misal Tabungan) dari Total Aset."
            />
          </h3>
          <span className="text-sm font-semibold text-foreground tabular-nums">
            {formatIDR(nw.totalAssets)}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2 sm:gap-2.5">
          {nw.assetWallets.map((w) => {
            const included = w.includeInNetWorth !== false;
            return (
              <SwipeableRow
                key={w.id}
                enabled={isMobileLayout}
                itemLabel={w.name}
                onEdit={() => openEdit(w)}
                onDelete={() => handleDeleteWalletConfirm(w)}
                onTap={isMobileLayout ? () => openDetail(w) : undefined}
                className={`border shadow-2xs transition ${
                  included
                    ? 'border-border hover:border-primary/50'
                    : 'border-dashed border-input opacity-80 hover:border-muted-foreground'
                }`}
              >
                <div
                  onClick={!isMobileLayout ? () => openDetail(w) : undefined}
                  className="group flex h-full cursor-pointer flex-col justify-between bg-card p-3 sm:p-4"
                >
                  <div className="flex items-start justify-between gap-1.5 sm:gap-2">
                    <div className="flex min-w-0 items-center gap-2 sm:gap-3">
                      <IconBadge name={w.icon} color={w.color} size={isMobileLayout ? 'sm' : 'lg'} />
                      <div className="min-w-0">
                        <h4 className="truncate text-xs font-semibold text-foreground sm:text-sm">{w.name}</h4>
                        <p className="truncate text-[10px] text-muted-foreground sm:text-xs">
                          {SUBTYPES.find((s) => s.value === w.subType)?.label ?? w.subType}
                        </p>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          updateWallet(w.id, { includeInNetWorth: !included });
                        }}
                        title={
                          included
                            ? 'Termasuk Total Aset — klik untuk sembunyikan'
                            : 'Disembunyikan dari Total Aset — klik untuk masukkan'
                        }
                        aria-label={
                          included
                            ? `Sembunyikan ${w.name} dari Total Aset`
                            : `Masukkan ${w.name} ke Total Aset`
                        }
                        className={`inline-flex h-6 items-center gap-1 rounded-md border px-1.5 text-[10px] font-medium transition ${
                          included
                            ? 'border-primary-soft-border bg-primary-soft text-primary-soft-foreground hover:bg-primary-soft/80'
                            : 'border-border bg-muted text-muted-foreground hover:bg-muted/80'
                        }`}
                      >
                        {included ? <Eye size={11} /> : <EyeOff size={11} />}
                        <span className="hidden sm:inline">{included ? 'Aset' : 'Sembunyi'}</span>
                      </button>
                      {!isMobileLayout && (
                        <div className="flex gap-0.5 opacity-0 transition group-hover:opacity-100">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openEdit(w);
                            }}
                            className="rounded-md p-1.5 text-subtle-foreground hover:bg-muted hover:text-foreground"
                            aria-label="Edit dompet"
                          >
                            <Pencil size={13} />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteWalletConfirm(w);
                            }}
                            className="rounded-md p-1.5 text-subtle-foreground hover:bg-expense-soft hover:text-expense"
                            aria-label="Hapus dompet"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="mt-2.5 flex items-end justify-between gap-1 border-t border-border-subtle pt-2 sm:mt-3 sm:pt-2.5">
                    <span className="truncate text-[10px] text-subtle-foreground sm:text-xs">
                      {!included ? 'Di luar Total Aset' : w.note || 'Saldo aktif'}
                    </span>
                    <span
                      className={`truncate text-[13px] font-semibold tabular-nums sm:text-base ${
                        w.balance < 0 ? 'text-expense' : 'text-foreground'
                      }`}
                    >
                      {formatIDR(w.balance)}
                    </span>
                  </div>
                </div>
              </SwipeableRow>
            );
          })}
        </div>
      </section>

      {/* Liabilities */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
            <CreditCard size={15} className="text-expense" /> Liabilitas & Cicilan ({nw.liabilityWallets.length})
          </h3>
          <span className="text-sm font-semibold text-expense tabular-nums">
            -{formatIDR(nw.totalLiabilities)}
          </span>
        </div>

        {nw.liabilityWallets.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border bg-card py-8 text-center text-xs text-subtle-foreground">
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
                  onDelete={() => handleDeleteWalletConfirm(w)}
                  onTap={isMobileLayout ? () => openDetail(w) : undefined}
                  className="border border-border shadow-2xs transition hover:border-expense-border"
                >
                  <div
                    onClick={!isMobileLayout ? () => openDetail(w) : undefined}
                    className="group flex h-full cursor-pointer flex-col justify-between bg-card p-3 sm:p-4"
                  >
                    <div className="flex items-start justify-between gap-1.5 sm:gap-2">
                      <div className="flex min-w-0 items-center gap-2 sm:gap-3">
                        <IconBadge name={w.icon} color={w.color} size={isMobileLayout ? 'sm' : 'lg'} />
                        <div className="min-w-0">
                          <h4 className="truncate text-xs font-semibold text-foreground sm:text-sm">{w.name}</h4>
                          <p className="truncate text-[10px] text-muted-foreground sm:text-xs">
                            {w.dueDay ? `Tgl ${w.dueDay}` : SUBTYPES.find((s) => s.value === w.subType)?.label}
                          </p>
                        </div>
                      </div>
                      {!isMobileLayout && (
                        <div className="flex gap-1 opacity-0 transition group-hover:opacity-100">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openEdit(w);
                            }}
                            className="rounded-md p-1.5 text-subtle-foreground hover:bg-muted hover:text-foreground"
                            aria-label="Edit liabilitas"
                          >
                            <Pencil size={13} />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteWalletConfirm(w);
                            }}
                            className="rounded-md p-1.5 text-subtle-foreground hover:bg-expense-soft hover:text-expense"
                            aria-label="Hapus liabilitas"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="mt-2.5 flex items-end justify-between gap-1 border-t border-border-subtle pt-2 sm:mt-3 sm:pt-2.5">
                      <span className="hidden truncate text-xs text-subtle-foreground sm:inline">{w.note || 'Sisa kewajiban'}</span>
                      <span className="truncate text-[13px] font-semibold text-expense tabular-nums sm:text-base">
                        -{formatIDR(w.balance)}
                      </span>
                    </div>

                    {utilPct !== null && w.creditLimit && (
                      <div className="mt-2">
                        <div className="mb-1 flex justify-between text-[10px] text-muted-foreground sm:text-[11px]">
                          <span>Limit {utilPct}%</span>
                          <span className="hidden tabular-nums sm:inline">Limit {formatIDR(w.creditLimit)}</span>
                        </div>
                        <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                          <div
                            className={`h-full rounded-full ${utilPct >= 80 ? 'bg-expense-strong' : 'bg-warning'}`}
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

      {/* Per-Wallet Detail & History Modal / Bottom Sheet */}
      {detailWallet && (() => {
        const subLabel = SUBTYPES.find((s) => s.value === detailWallet.subType)?.label ?? detailWallet.subType;
        const included = detailWallet.includeInNetWorth !== false;
        const utilPct =
          detailWallet.kind === 'liability' && detailWallet.creditLimit && detailWallet.creditLimit > 0
            ? Math.min(100, Math.round((detailWallet.balance / detailWallet.creditLimit) * 100))
            : null;
        const periodLabel = formatShortMonthLabel(selectedMonth);

        return (
          <div
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 backdrop-blur-[1px] sm:items-center sm:p-4"
            onClick={() => setDetailWalletId(null)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="flex max-h-[88vh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl border border-border bg-card shadow-xl sm:rounded-xl"
            >
              <div className="px-4 pt-3 pb-3 sm:px-5 sm:pt-4 space-y-3 border-b border-border-subtle">
                <div className="mx-auto h-1 w-10 rounded-full bg-border sm:hidden" />

                {/* Modal Header */}
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <IconBadge name={detailWallet.icon} color={detailWallet.color} size="md" />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <h3 className="truncate text-base font-semibold text-foreground">
                          {detailWallet.name}
                        </h3>
                        <span className="rounded-md border border-border bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                          {subLabel}
                        </span>
                        {detailWallet.kind === 'asset' && !included && (
                          <span className="rounded-md border border-border bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                            Di luar Aset
                          </span>
                        )}
                        {detailWallet.kind === 'liability' && detailWallet.dueDay && (
                          <span className="rounded-md border border-expense-border bg-expense-soft px-1.5 py-0.5 text-[10px] font-medium text-expense">
                            Tempo Tgl {detailWallet.dueDay}
                          </span>
                        )}
                      </div>
                      {detailWallet.note && (
                        <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                          {detailWallet.note}
                        </p>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDetailWalletId(null)}
                    className="rounded-md p-1 text-subtle-foreground hover:bg-muted hover:text-foreground"
                    aria-label="Tutup detail dompet"
                  >
                    <X size={16} />
                  </button>
                </div>

                {/* Summary Strip */}
                <div className="grid grid-cols-3 gap-2 rounded-lg border border-border bg-muted/70 p-3">
                  <div className="min-w-0">
                    <p className="truncate text-[10px] font-medium text-muted-foreground">
                      {detailWallet.kind === 'asset' ? 'Saldo Saat Ini' : 'Sisa Tagihan'}
                    </p>
                    <p
                      className={`mt-0.5 truncate text-xs font-bold tabular-nums sm:text-sm ${
                        detailWallet.kind === 'liability' || detailWallet.balance < 0
                          ? 'text-expense'
                          : 'text-foreground'
                      }`}
                    >
                      {detailWallet.kind === 'liability' ? '-' : ''}
                      {formatIDR(detailWallet.balance)}
                    </p>
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-[10px] font-medium text-muted-foreground">
                      {detailWallet.kind === 'asset'
                        ? `Masuk (${periodLabel})`
                        : `Pemakaian (${periodLabel})`}
                    </p>
                    <p
                      className={`mt-0.5 truncate text-xs font-semibold tabular-nums sm:text-sm ${
                        detailWallet.kind === 'asset' ? 'text-income' : 'text-expense'
                      }`}
                    >
                      +{formatIDR(detailPeriodStats.primary)}
                    </p>
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-[10px] font-medium text-muted-foreground">
                      {detailWallet.kind === 'asset'
                        ? `Keluar (${periodLabel})`
                        : `Terbayar (${periodLabel})`}
                    </p>
                    <p
                      className={`mt-0.5 truncate text-xs font-semibold tabular-nums sm:text-sm ${
                        detailWallet.kind === 'asset' ? 'text-expense' : 'text-income'
                      }`}
                    >
                      -{formatIDR(detailPeriodStats.secondary)}
                    </p>
                  </div>
                </div>

                {utilPct !== null && detailWallet.creditLimit && (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                      <span>Terpakai {utilPct}%</span>
                      <span className="tabular-nums">Limit {formatIDR(detailWallet.creditLimit)}</span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                      <div
                        className={`h-full rounded-full ${utilPct >= 80 ? 'bg-expense-strong' : 'bg-warning'}`}
                        style={{ width: `${utilPct}%` }}
                      />
                    </div>
                  </div>
                )}

                {/* History Tabs: Transaksi | Perubahan Saldo */}
                <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1 text-xs font-medium">
                  <button
                    type="button"
                    onClick={() => setDetailTab('transactions')}
                    className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 transition ${
                      detailTab === 'transactions'
                        ? 'bg-card font-semibold text-foreground shadow-2xs'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    <ReceiptText size={13} />
                    <span>Transaksi</span>
                    <span className="rounded-full bg-muted px-1.5 py-0.2 text-[10px] font-semibold text-muted-foreground tabular-nums">
                      {detailAllTransactions.length}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDetailTab('balance_logs')}
                    className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 transition ${
                      detailTab === 'balance_logs'
                        ? 'bg-card font-semibold text-foreground shadow-2xs'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    <History size={13} />
                    <span>Ubah Saldo</span>
                    <span className="rounded-full bg-muted px-1.5 py-0.2 text-[10px] font-semibold text-muted-foreground tabular-nums">
                      {detailWalletLogs.length}
                    </span>
                  </button>
                </div>
              </div>

              {/* Scrollable Tab Body */}
              <div className="flex-1 overflow-y-auto px-4 py-3 sm:px-5 space-y-2.5">
                {detailTab === 'transactions' ? (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-muted-foreground">
                        {detailVisibleTransactions.length} transaksi ditampilkan
                      </span>
                      <div className="inline-flex rounded-md border border-border bg-muted p-0.5 text-[11px] font-medium">
                        <button
                          type="button"
                          onClick={() => setDetailTxScope('all')}
                          className={`rounded px-2 py-0.5 transition ${
                            detailTxScope === 'all'
                              ? 'bg-card font-semibold text-foreground shadow-2xs'
                              : 'text-muted-foreground hover:text-foreground'
                          }`}
                        >
                          Semua ({detailAllTransactions.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setDetailTxScope('period')}
                          className={`rounded px-2 py-0.5 transition ${
                            detailTxScope === 'period'
                              ? 'bg-card font-semibold text-foreground shadow-2xs'
                              : 'text-muted-foreground hover:text-foreground'
                          }`}
                        >
                          {periodLabel} ({detailPeriodTransactions.length})
                        </button>
                      </div>
                    </div>

                    {detailVisibleTransactions.length === 0 ? (
                      <p className="py-8 text-center text-xs text-subtle-foreground">
                        Belum ada transaksi tercatat di dompet ini
                        {detailTxScope === 'period' ? ` pada periode ${periodLabel}` : ''}.
                      </p>
                    ) : (
                      <div className="divide-y divide-border-subtle rounded-lg border border-border bg-card">
                        {detailVisibleTransactions.map((tx) => {
                          const cat = categories.find((c) => c.id === tx.categoryId);
                          const sub = cat?.subCategories.find((s) => s.id === tx.subCategoryId);
                          const fromW = wallets.find((w) => w.id === tx.walletId);
                          const toW = tx.toWalletId ? wallets.find((w) => w.id === tx.toWalletId) : undefined;

                          let title = cat ? `${cat.name}${sub ? ` / ${sub.name}` : ''}` : 'Transaksi';
                          if (tx.type === 'transfer') {
                            title =
                              tx.walletId === detailWallet.id
                                ? `Transfer → ${toW?.name ?? 'Dompet'}`
                                : `Transfer ← ${fromW?.name ?? 'Dompet'}`;
                          } else if (tx.type === 'debt_payment') {
                            title =
                              tx.walletId === detailWallet.id
                                ? `Bayar Utang → ${toW?.name ?? 'Liabilitas'}`
                                : `Pembayaran ← ${fromW?.name ?? 'Dompet'}`;
                          }

                          let sign: '+' | '-' = '-';
                          let amountColor = 'text-expense';
                          if (detailWallet.kind === 'asset') {
                            const isIn =
                              (tx.type === 'income' && tx.walletId === detailWallet.id) ||
                              (tx.type === 'transfer' && tx.toWalletId === detailWallet.id);
                            sign = isIn ? '+' : '-';
                            amountColor = isIn
                              ? 'text-income'
                              : tx.type === 'transfer'
                                ? 'text-card-foreground'
                                : 'text-expense';
                          } else {
                            // Liability: reducing debt is green (-), adding debt is rose (+)
                            const reducesDebt =
                              (tx.type === 'debt_payment' && tx.toWalletId === detailWallet.id) ||
                              (tx.type === 'transfer' && tx.toWalletId === detailWallet.id) ||
                              (tx.type === 'income' && tx.walletId === detailWallet.id);
                            sign = reducesDebt ? '-' : '+';
                            amountColor = reducesDebt ? 'text-income' : 'text-expense';
                          }

                          const subtitleParts = [
                            formatDateID(tx.date),
                            tx.time ? tx.time.slice(0, 5) : null,
                            tx.merchant || tx.note || null,
                          ].filter(Boolean);

                          return (
                            <button
                              key={tx.id}
                              type="button"
                              onClick={() => {
                                setDetailWalletId(null);
                                setSelectedTransactionId(tx.id);
                              }}
                              className="flex w-full items-center justify-between gap-2.5 px-3 py-2.5 text-left transition hover:bg-muted"
                            >
                              <div className="flex min-w-0 items-center gap-2.5">
                                {tx.type === 'transfer' ? (
                                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-info-soft text-info">
                                    <ArrowLeftRight size={13} />
                                  </div>
                                ) : (
                                  <IconBadge
                                    name={
                                      cat?.icon ??
                                      (tx.type === 'debt_payment' ? 'CreditCard' : 'Wallet')
                                    }
                                    color={
                                      cat?.color ??
                                      (tx.type === 'debt_payment' ? '#e11d48' : '#2563eb')
                                    }
                                    size="sm"
                                  />
                                )}
                                <div className="min-w-0">
                                  <p className="truncate text-xs font-semibold text-foreground">
                                    {title}
                                  </p>
                                  <p className="truncate text-[10.5px] text-muted-foreground">
                                    {subtitleParts.join(' · ')}
                                  </p>
                                </div>
                              </div>
                              <div className="shrink-0 text-right">
                                <p className={`text-xs font-semibold tabular-nums ${amountColor}`}>
                                  {sign}
                                  {formatIDR(tx.amount)}
                                </p>
                                {detailWallet.kind === 'liability' && (
                                  <p className="text-[9.5px] text-subtle-foreground">
                                    {sign === '-' ? 'Tagihan turun' : 'Tagihan naik'}
                                  </p>
                                )}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[10px] font-medium ${
                            logsCloudOk
                              ? 'border-income-border bg-income-soft text-income'
                              : 'border-border bg-muted text-muted-foreground'
                          }`}
                        >
                          <Cloud size={11} /> {logsCloudOk ? 'Cloud Sync' : 'Lokal'}
                        </span>
                        <button
                          type="button"
                          disabled={logsBusy}
                          onClick={() => void handleSyncBalanceLogs(balanceLogs)}
                          className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-card px-2 text-[11px] font-medium text-card-foreground hover:bg-muted disabled:opacity-50"
                        >
                          {logsBusy ? (
                            <Loader2 size={11} className="animate-spin" />
                          ) : (
                            <RefreshCw size={11} />
                          )}
                          Sync
                        </button>
                      </div>
                      {detailWalletLogs.length > 0 && (
                        <button
                          type="button"
                          onClick={() => handleClearWalletLogs(detailWallet)}
                          className="inline-flex h-7 items-center gap-1 rounded-md border border-expense-border bg-card px-2 text-[11px] font-medium text-expense hover:bg-expense-soft"
                        >
                          <Trash2 size={11} /> Hapus Semua
                        </button>
                      )}
                    </div>

                    {detailWalletLogs.length === 0 ? (
                      <p className="py-8 text-center text-xs text-subtle-foreground">
                        Belum ada riwayat perubahan saldo manual / Tutup Buku untuk dompet ini.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {detailWalletLogs.map((log) => (
                          <div
                            key={log.id}
                            className="flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/60 px-3 py-2 text-xs"
                          >
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className={`rounded border px-1.5 py-0.5 text-[9.5px] font-medium ${
                                    log.source === 'business_closing'
                                      ? 'border-info-border bg-info-soft text-info'
                                      : 'border-border bg-card text-muted-foreground'
                                  }`}
                                >
                                  {log.source === 'business_closing' ? 'Tutup Buku' : 'Edit Manual'}
                                </span>
                                <span className="text-[10.5px] text-muted-foreground">
                                  {new Date(log.createdAt).toLocaleString('id-ID', {
                                    day: '2-digit',
                                    month: 'short',
                                    year: 'numeric',
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })}
                                </span>
                              </div>
                              <p className="text-[11px] text-muted-foreground tabular-nums">
                                {formatIDR(log.previousBalance)} →{' '}
                                <strong className="text-foreground">{formatIDR(log.newBalance)}</strong>
                              </p>
                              {log.note && (
                                <p className="truncate text-[10.5px] text-muted-foreground">{log.note}</p>
                              )}
                            </div>

                            <div className="flex shrink-0 items-center gap-1.5">
                              <span
                                className={`text-xs font-semibold tabular-nums ${
                                  log.delta >= 0 ? 'text-income' : 'text-expense'
                                }`}
                              >
                                {log.delta >= 0 ? '+' : ''}
                                {formatIDR(log.delta)}
                              </span>
                              <button
                                type="button"
                                onClick={() => handleDeleteLog(log.id)}
                                aria-label="Hapus log"
                                className="rounded p-1 text-subtle-foreground hover:bg-expense-soft hover:text-expense"
                              >
                                <Trash2 size={12} />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* Modal Footer */}
              <div className="flex items-center justify-between gap-2 border-t border-border-subtle px-4 py-3 sm:px-5">
                <button
                  type="button"
                  onClick={() => {
                    setDetailWalletId(null);
                    openEdit(detailWallet);
                  }}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-card px-3 text-xs font-medium text-card-foreground hover:bg-muted"
                >
                  <Pencil size={12} /> Edit Dompet
                </button>
                <button
                  type="button"
                  onClick={() => handleDeleteWalletConfirm(detailWallet)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-expense-border bg-card px-3 text-xs font-medium text-expense hover:bg-expense-soft"
                >
                  <Trash2 size={12} /> Hapus Dompet
                </button>
              </div>
            </div>
          </div>
        );
      })()}
        </>
      )}
    </div>
  );
}

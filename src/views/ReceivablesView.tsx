import {
  AlertTriangle,
  ArrowLeft,
  Briefcase,
  CheckCircle2,
  ChevronRight,
  Cloud,
  HandCoins,
  History,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Send,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { CurrencyInput } from '../components/CurrencyInput';
import { InfoTooltip } from '../components/InfoTooltip';
import { Select } from '../components/Select';
import { SwipeableRow } from '../components/SwipeableRow';
import {
  computeReceivablesSummary,
  computeReceivableStatus,
  deleteReceivableFromCloud,
  getReceivableRemaining,
  isReceivableOverdue,
  loadReceivables,
  saveReceivables,
  sendReceivablesTelegramAlert,
  syncReceivablesWithCloud,
  upsertReceivableToCloud,
  type ReceivableItem,
  type ReceivableKind,
  type ReceivablePayment,
} from '../services/receivablesSync';
import { recordWalletBalanceLog } from '../services/walletBalanceLogSync';
import { useFinanceStore } from '../store/useFinanceStore';
import {
  formatDateID,
  formatIDR,
  generateId,
  getTodayDateStr,
  parseThousandDots,
} from '../utils/format';

function daysUntil(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  const target = new Date(y, m - 1, d);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((target.getTime() - today.getTime()) / 86_400_000);
}

function appendDescription(prev: string, extra: string): string {
  const p = prev.trim();
  const e = extra.trim();
  if (!e) return p;
  if (!p) return e;
  if (p.toLowerCase().includes(e.toLowerCase())) return p;
  return `${p} · ${e}`.slice(0, 220);
}

export function ReceivablesView({
  onOpenCountChange,
}: {
  onOpenCountChange?: (count: number) => void;
}) {
  const { wallets, updateWallet, isMobileLayout } = useFinanceStore();
  const assetWallets = useMemo(
    () => wallets.filter((w) => w.kind === 'asset' && !w.archived),
    [wallets]
  );
  const defaultPersonalWalletId = useMemo(() => {
    const pers =
      assetWallets.find((w) => w.subType === 'cash' || /tunai|cash|pribadi/i.test(w.name)) ??
      assetWallets.find((w) => !/bisnis|bussines|business|usaha|tabungan/i.test(w.name)) ??
      assetWallets[0];
    return pers?.id ?? '';
  }, [assetWallets]);

  const [items, setItems] = useState<ReceivableItem[]>(() => loadReceivables());
  const [filterKind, setFilterKind] = useState<'ALL' | ReceivableKind>('ALL');
  // Mobile sub-page navigation: null = 3 summary cards, value = list sub-page
  const [mobileSubView, setMobileSubView] = useState<'ALL' | ReceivableKind | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [showSettled, setShowSettled] = useState(false);
  const [syncBusy, setSyncBusy] = useState(false);
  const [alertBusyId, setAlertBusyId] = useState<string | null>(null);
  const [cloudOk, setCloudOk] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Add / Edit form (default: Usaha / Pelanggan)
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [kind, setKind] = useState<ReceivableKind>('business');
  const [counterparty, setCounterparty] = useState('');
  const [description, setDescription] = useState('');
  const [amountDigits, setAmountDigits] = useState('');
  const [startDate, setStartDate] = useState(getTodayDateStr());
  const [dueDate, setDueDate] = useState('');
  const [affectWalletOnCreate, setAffectWalletOnCreate] = useState(false);
  const [createWalletId, setCreateWalletId] = useState('');
  const [mergeWithMatch, setMergeWithMatch] = useState(true);

  // Inline Payment dialog
  const [payingId, setPayingId] = useState<string | null>(null);
  const [payAmountDigits, setPayAmountDigits] = useState('');
  const [payDate, setPayDate] = useState(getTodayDateStr());
  const [payNote, setPayNote] = useState('');
  const [affectWalletOnPay, setAffectWalletOnPay] = useState(false);
  const [payWalletId, setPayWalletId] = useState('');

  // Inline Add-Debt dialog (adds to existing customer without creating duplicate)
  const [addingDebtId, setAddingDebtId] = useState<string | null>(null);
  const [addDebtDigits, setAddDebtDigits] = useState('');
  const [addDebtNote, setAddDebtNote] = useState('');
  const [addDebtDueDate, setAddDebtDueDate] = useState('');
  const [affectWalletOnAddDebt, setAffectWalletOnAddDebt] = useState(false);
  const [addDebtWalletId, setAddDebtWalletId] = useState('');

  // Detail modal & inline actions inside detail
  const [detailItemId, setDetailItemId] = useState<string | null>(null);
  const detailItem = useMemo(
    () => items.find((x) => x.id === detailItemId) ?? null,
    [items, detailItemId]
  );

  const summary = useMemo(() => computeReceivablesSummary(items), [items]);
  const activeKind = isMobileLayout ? (mobileSubView ?? 'ALL') : filterKind;

  useEffect(() => {
    onOpenCountChange?.(summary.openCount);
  }, [summary.openCount, onOpenCountChange]);

  useEffect(() => {
    if (!createWalletId && defaultPersonalWalletId) setCreateWalletId(defaultPersonalWalletId);
    if (!payWalletId && defaultPersonalWalletId) setPayWalletId(defaultPersonalWalletId);
    if (!addDebtWalletId && defaultPersonalWalletId) setAddDebtWalletId(defaultPersonalWalletId);
  }, [defaultPersonalWalletId, createWalletId, payWalletId, addDebtWalletId]);

  const handleSync = useCallback(async (current?: ReceivableItem[]) => {
    setSyncBusy(true);
    const res = await syncReceivablesWithCloud(current ?? loadReceivables());
    setItems(res.items);
    setCloudOk(res.ok);
    setSyncBusy(false);
  }, []);

  useEffect(() => {
    void handleSync();
  }, [handleSync]);

  // Existing record match while typing counterparty in Add New form
  const duplicateCandidate = useMemo(() => {
    if (editingId) return null;
    const norm = counterparty.trim().toLowerCase();
    if (norm.length < 2) return null;
    const exactSameKind = items.filter(
      (x) => x.kind === kind && x.counterparty.trim().toLowerCase() === norm
    );
    if (exactSameKind.length === 0) return null;
    return exactSameKind.find((x) => x.status !== 'settled') ?? exactSameKind[0];
  }, [editingId, counterparty, kind, items]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (activeKind !== 'ALL' && item.kind !== activeKind) return false;
      if (!showSettled && item.status === 'settled' && !q) return false;
      if (q) {
        const hay = `${item.counterparty} ${item.description}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, activeKind, showSettled, searchQuery]);

  const flashMsg = (msg: string) => {
    setFeedback(msg);
    window.setTimeout(() => setFeedback((cur) => (cur === msg ? null : cur)), 3500);
  };

  const handleSendTelegramAlert = async (receivableId?: string) => {
    setAlertBusyId(receivableId ?? '__ALL__');
    const res = await sendReceivablesTelegramAlert(receivableId);
    setAlertBusyId(null);
    flashMsg(res.message);
  };

  const openCardCategory = (target: 'ALL' | ReceivableKind) => {
    setFilterKind(target);
    if (isMobileLayout) {
      setMobileSubView(target);
      setShowForm(false);
    }
  };

  const openAdd = () => {
    setEditingId(null);
    setKind(activeKind === 'personal' ? 'personal' : 'business');
    setCounterparty('');
    setDescription('');
    setAmountDigits('');
    setStartDate(getTodayDateStr());
    setDueDate('');
    setAffectWalletOnCreate(false);
    setCreateWalletId(defaultPersonalWalletId);
    setMergeWithMatch(true);
    setShowForm(true);
  };

  const openDetail = (item: ReceivableItem) => {
    setDetailItemId(item.id);
    setPayingId(null);
    setAddingDebtId(null);
  };

  const handleQuickSettle = (item: ReceivableItem) => {
    const remaining = getReceivableRemaining(item);
    if (remaining <= 0) return;
    if (
      !window.confirm(
        `Tandai piutang "${item.counterparty}" sebesar ${formatIDR(remaining)} sebagai LUNAS?`
      )
    ) {
      return;
    }

    const nowIso = new Date().toISOString();
    const payment: ReceivablePayment = {
      id: generateId('rpay'),
      date: getTodayDateStr(),
      amount: remaining,
      note: 'Pelunasan penuh',
    };
    const nextPayments = [payment, ...item.payments];
    const nextPaid = nextPayments.reduce((s, p) => s + p.amount, 0);
    const updated: ReceivableItem = {
      ...item,
      paidAmount: nextPaid,
      payments: nextPayments,
      status: computeReceivableStatus(item.amount, nextPaid),
      updatedAt: nowIso,
    };

    const next = saveReceivables(items.map((x) => (x.id === item.id ? updated : x)));
    setItems(next);
    void upsertReceivableToCloud(updated);
    setPayingId(null);
    flashMsg(`Piutang "${item.counterparty}" ditandai LUNAS!`);
  };

  const openEdit = (item: ReceivableItem) => {
    setDetailItemId(null);
    setEditingId(item.id);
    setKind(item.kind);
    setCounterparty(item.counterparty);
    setDescription(item.description);
    setAmountDigits(String(item.amount));
    setStartDate(item.startDate);
    setDueDate(item.dueDate ?? '');
    setAffectWalletOnCreate(false);
    setCreateWalletId(item.walletId ?? defaultPersonalWalletId);
    setShowForm(true);
  };

  const applyWalletDeduction = (walletId: string | undefined, amount: number, noteText: string) => {
    if (!walletId) return undefined;
    const w = assetWallets.find((x) => x.id === walletId);
    if (!w) return undefined;
    const nextBal = w.balance - amount;
    updateWallet(w.id, { balance: nextBal });
    recordWalletBalanceLog({
      walletId: w.id,
      walletName: w.name,
      previousBalance: w.balance,
      newBalance: nextBal,
      source: 'manual_edit',
      note: noteText,
    });
    return w.id;
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = counterparty.trim();
    const amount = parseThousandDots(amountDigits);
    if (!cleanName || amount <= 0) return;
    const nowIso = new Date().toISOString();

    if (editingId) {
      const target = items.find((x) => x.id === editingId);
      if (!target) return;
      const updated: ReceivableItem = {
        ...target,
        kind,
        counterparty: cleanName,
        description: description.trim(),
        amount,
        status: computeReceivableStatus(amount, target.paidAmount),
        startDate: startDate || target.startDate,
        dueDate: dueDate || undefined,
        updatedAt: nowIso,
      };
      const next = saveReceivables(items.map((x) => (x.id === editingId ? updated : x)));
      setItems(next);
      void upsertReceivableToCloud(updated);
      flashMsg(`Piutang "${cleanName}" diperbarui.`);
      setShowForm(false);
      return;
    }

    // Merge into existing customer record when matched and user keeps merge enabled
    if (duplicateCandidate && mergeWithMatch) {
      const usedWalletId =
        duplicateCandidate.kind === 'personal' && affectWalletOnCreate
          ? applyWalletDeduction(
              createWalletId,
              amount,
              `Tambah piutang (Pribadi): ${duplicateCandidate.counterparty}`
            )
          : undefined;

      const nextAmount = duplicateCandidate.amount + amount;
      const updated: ReceivableItem = {
        ...duplicateCandidate,
        amount: nextAmount,
        description: appendDescription(duplicateCandidate.description, description),
        dueDate: dueDate || duplicateCandidate.dueDate,
        walletId: usedWalletId ?? duplicateCandidate.walletId,
        status: computeReceivableStatus(nextAmount, duplicateCandidate.paidAmount),
        updatedAt: nowIso,
      };
      const next = saveReceivables(items.map((x) => (x.id === duplicateCandidate.id ? updated : x)));
      setItems(next);
      void upsertReceivableToCloud(updated);
      setShowForm(false);
      flashMsg(
        `Piutang "${updated.counterparty}" ditambah +${formatIDR(amount)} (sisa kini ${formatIDR(getReceivableRemaining(updated))}).`
      );
      if (isMobileLayout && mobileSubView === null) {
        setMobileSubView(updated.kind);
      }
      return;
    }

    const chosenWalletId =
      kind === 'personal' && affectWalletOnCreate
        ? applyWalletDeduction(
            createWalletId,
            amount,
            `Beri piutang (Pribadi): ${cleanName}`
          )
        : undefined;

    const created: ReceivableItem = {
      id: generateId('rcv'),
      kind,
      counterparty: cleanName,
      description: description.trim(),
      amount,
      paidAmount: 0,
      payments: [],
      status: 'open',
      startDate: startDate || getTodayDateStr(),
      dueDate: dueDate || undefined,
      walletId: chosenWalletId,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    const next = saveReceivables([created, ...items]);
    setItems(next);
    void upsertReceivableToCloud(created);
    setShowForm(false);
    flashMsg(
      chosenWalletId
        ? `Piutang "${cleanName}" (${formatIDR(amount)}) tersimpan & saldo dompet diperbarui.`
        : `Piutang "${cleanName}" (${formatIDR(amount)}) tersimpan.`
    );
    if (isMobileLayout && mobileSubView === null) {
      setMobileSubView(kind);
    }
  };

  const openAddDebtDialog = (item: ReceivableItem) => {
    setPayingId(null);
    setAddingDebtId(item.id);
    setAddDebtDigits('');
    setAddDebtNote('');
    setAddDebtDueDate(item.dueDate ?? '');
    setAffectWalletOnAddDebt(false);
    setAddDebtWalletId(item.walletId ?? defaultPersonalWalletId);
  };

  const handleConfirmAddDebt = (e: React.FormEvent, item: ReceivableItem) => {
    e.preventDefault();
    const extraAmt = parseThousandDots(addDebtDigits);
    if (extraAmt <= 0) return;

    const usedWalletId =
      item.kind === 'personal' && affectWalletOnAddDebt
        ? applyWalletDeduction(
            addDebtWalletId,
            extraAmt,
            `Tambah piutang (Pribadi): ${item.counterparty}`
          )
        : undefined;

    const nextAmount = item.amount + extraAmt;
    const updated: ReceivableItem = {
      ...item,
      amount: nextAmount,
      description: appendDescription(item.description, addDebtNote),
      dueDate: addDebtDueDate || item.dueDate,
      walletId: usedWalletId ?? item.walletId,
      status: computeReceivableStatus(nextAmount, item.paidAmount),
      updatedAt: new Date().toISOString(),
    };
    const next = saveReceivables(items.map((x) => (x.id === item.id ? updated : x)));
    setItems(next);
    void upsertReceivableToCloud(updated);
    setAddingDebtId(null);
    flashMsg(
      `Utang "${item.counterparty}" ditambah +${formatIDR(extraAmt)} (sisa ${formatIDR(getReceivableRemaining(updated))}).`
    );
  };

  const openPayDialog = (item: ReceivableItem) => {
    const remaining = getReceivableRemaining(item);
    setAddingDebtId(null);
    setPayingId(item.id);
    setPayAmountDigits(String(remaining));
    setPayDate(getTodayDateStr());
    setPayNote('');
    setAffectWalletOnPay(false);
    setPayWalletId(item.walletId ?? defaultPersonalWalletId);
  };

  const handleConfirmPayment = (e: React.FormEvent, item: ReceivableItem) => {
    e.preventDefault();
    const remaining = getReceivableRemaining(item);
    const payAmt = parseThousandDots(payAmountDigits);
    if (payAmt <= 0) return;

    const appliedAmt = Math.min(payAmt, remaining);
    const nowIso = new Date().toISOString();
    let walletId: string | undefined;
    let walletName: string | undefined;

    if (item.kind === 'personal' && affectWalletOnPay && payWalletId) {
      const w = assetWallets.find((x) => x.id === payWalletId);
      if (w) {
        walletId = w.id;
        walletName = w.name;
        const nextBal = w.balance + appliedAmt;
        updateWallet(w.id, { balance: nextBal });
        recordWalletBalanceLog({
          walletId: w.id,
          walletName: w.name,
          previousBalance: w.balance,
          newBalance: nextBal,
          source: 'manual_edit',
          note: `Pelunasan piutang: ${item.counterparty}`,
        });
      }
    }

    const payment: ReceivablePayment = {
      id: generateId('rpay'),
      date: payDate || getTodayDateStr(),
      amount: appliedAmt,
      walletId,
      walletName,
      note: payNote.trim() || undefined,
    };

    const nextPayments = [payment, ...item.payments];
    const nextPaid = nextPayments.reduce((s, p) => s + p.amount, 0);
    const nextStatus = computeReceivableStatus(item.amount, nextPaid);
    const updated: ReceivableItem = {
      ...item,
      paidAmount: nextPaid,
      payments: nextPayments,
      status: nextStatus,
      updatedAt: nowIso,
    };

    const next = saveReceivables(items.map((x) => (x.id === item.id ? updated : x)));
    setItems(next);
    void upsertReceivableToCloud(updated);
    setPayingId(null);
    flashMsg(
      nextStatus === 'settled'
        ? `Piutang "${item.counterparty}" ditandai LUNAS${walletName ? ` (+${formatIDR(appliedAmt)} ke ${walletName})` : ''}!`
        : `Cicilan ${formatIDR(appliedAmt)} dicatat${walletName ? ` (+ ke ${walletName})` : ''}.`
    );
  };

  const handleDeletePayment = (item: ReceivableItem, paymentId: string) => {
    if (!window.confirm('Hapus riwayat pembayaran ini? (Saldo dompet tidak diubah otomatis.)')) return;
    const nextPayments = item.payments.filter((p) => p.id !== paymentId);
    const nextPaid = nextPayments.reduce((s, p) => s + p.amount, 0);
    const updated: ReceivableItem = {
      ...item,
      paidAmount: nextPaid,
      payments: nextPayments,
      status: computeReceivableStatus(item.amount, nextPaid),
      updatedAt: new Date().toISOString(),
    };
    const next = saveReceivables(items.map((x) => (x.id === item.id ? updated : x)));
    setItems(next);
    void upsertReceivableToCloud(updated);
  };

  const handleDelete = (item: ReceivableItem) => {
    if (!window.confirm(`Hapus catatan piutang "${item.counterparty}"?`)) return;
    const next = saveReceivables(items.filter((x) => x.id !== item.id));
    setItems(next);
    if (detailItemId === item.id) setDetailItemId(null);
    void deleteReceivableFromCloud(item.id);
    flashMsg(`Piutang "${item.counterparty}" dihapus.`);
  };

  const inputCls =
    'h-9 w-full rounded-md border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-900 shadow-2xs outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15';

  const walletOptions = assetWallets.map((w) => ({
    value: w.id,
    label: w.name,
    description: formatIDR(w.balance),
  }));

  const subPageTitle =
    activeKind === 'business'
      ? 'Piutang Usaha'
      : activeKind === 'personal'
        ? 'Piutang Pribadi'
        : 'Semua Piutang';

  const subPageTotal =
    activeKind === 'business'
      ? summary.businessOpen
      : activeKind === 'personal'
        ? summary.personalOpen
        : summary.totalOpen;

  const showListSection = !isMobileLayout || mobileSubView !== null;

  const existingNamesHint = useMemo(() => {
    const names = Array.from(new Set(items.map((x) => x.counterparty.trim()).filter(Boolean)));
    return names.slice(0, 30);
  }, [items]);

  return (
    <div className="space-y-3 sm:space-y-4">
      {/* Header + 3 Summary Cards (hidden on mobile when inside a sub-page) */}
      {(!isMobileLayout || mobileSubView === null) && (
        <section className="rounded-xl border border-zinc-200 bg-white p-3.5 shadow-2xs sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-1.5">
              <HandCoins size={16} className="text-blue-600" />
              <h2 className="text-sm font-semibold text-zinc-950">Piutang</h2>
              <InfoTooltip
                align="left"
                text="Terpisah dari saldo dompet secara default. Ketuk salah satu kartu untuk melihat daftar pelanggan. Jika nama sama, gunakan tombol + Tambah Utang atau opsi gabung otomatis agar tidak menjadi data ganda."
              />
            </div>

            <div className="flex items-center gap-1.5">
              {summary.openCount > 0 && (
                <button
                  type="button"
                  onClick={() => void handleSendTelegramAlert()}
                  disabled={alertBusyId !== null}
                  title="Kirim ringkasan semua piutang belum lunas ke Bot Telegram"
                  className="inline-flex h-8 items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2.5 text-[11px] font-medium text-blue-700 transition hover:bg-blue-100 disabled:opacity-60"
                >
                  {alertBusyId === '__ALL__' ? (
                    <Loader2 size={12} className="animate-spin" />
                  ) : (
                    <Send size={12} />
                  )}
                  <span className="hidden sm:inline">Alert TG</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleSync()}
                disabled={syncBusy}
                title={cloudOk ? 'Tersinkron ke Supabase' : 'Klik untuk sync dengan Supabase'}
                className={`inline-flex h-8 items-center gap-1 rounded-md border px-2.5 text-[11px] font-medium transition ${
                  cloudOk
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                    : 'border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50'
                }`}
              >
                {syncBusy ? (
                  <Loader2 size={12} className="animate-spin" />
                ) : cloudOk ? (
                  <Cloud size={12} />
                ) : (
                  <RefreshCw size={12} />
                )}
                <span className="hidden sm:inline">Sync</span>
              </button>
              <button
                type="button"
                onClick={openAdd}
                className="inline-flex h-8 items-center gap-1 rounded-md bg-blue-600 px-3 text-xs font-medium text-white hover:bg-blue-700"
              >
                <Plus size={14} /> Tambah
              </button>
            </div>
          </div>

          {/* 3 Tappable Summary Cards */}
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
            <button
              type="button"
              onClick={() => openCardCategory('ALL')}
              className={`group flex items-center justify-between rounded-lg border p-3.5 text-left transition sm:block sm:p-3 ${
                !isMobileLayout && filterKind === 'ALL'
                  ? 'border-zinc-900 bg-zinc-50 ring-1 ring-zinc-900/10'
                  : 'border-zinc-200 bg-zinc-50/60 hover:border-zinc-300 hover:bg-zinc-50'
              }`}
            >
              <div>
                <p className="text-[11px] font-medium text-zinc-500">Total Belum Lunas</p>
                <p className="mt-1 text-lg font-bold text-zinc-950 tabular-nums sm:text-base">
                  {formatIDR(summary.totalOpen)}
                </p>
                <p className="mt-0.5 text-[10px] text-zinc-500">
                  {summary.openCount} aktif
                  {summary.overdueCount > 0 && (
                    <span className="ml-1.5 font-semibold text-rose-600">
                      · {summary.overdueCount} lewat tempo
                    </span>
                  )}
                </p>
              </div>
              <ChevronRight size={18} className="shrink-0 text-zinc-400 transition group-hover:translate-x-0.5 sm:hidden" />
            </button>

            <button
              type="button"
              onClick={() => openCardCategory('business')}
              className={`group flex items-center justify-between rounded-lg border p-3.5 text-left transition sm:block sm:p-3 ${
                !isMobileLayout && filterKind === 'business'
                  ? 'border-blue-600 bg-blue-50 ring-1 ring-blue-600/20'
                  : 'border-blue-200 bg-blue-50/50 hover:border-blue-300 hover:bg-blue-50'
              }`}
            >
              <div>
                <p className="flex items-center gap-1 text-[11px] font-medium text-blue-700">
                  <Briefcase size={11} /> Piutang Usaha
                </p>
                <p className="mt-1 text-lg font-bold text-blue-700 tabular-nums sm:text-base">
                  {formatIDR(summary.businessOpen)}
                </p>
                <p className="mt-0.5 text-[10px] text-blue-700/80">
                  {summary.businessOpenCount} pelanggan · terhubung ke Rekap Usaha
                </p>
              </div>
              <ChevronRight size={18} className="shrink-0 text-blue-400 transition group-hover:translate-x-0.5 sm:hidden" />
            </button>

            <button
              type="button"
              onClick={() => openCardCategory('personal')}
              className={`group flex items-center justify-between rounded-lg border p-3.5 text-left transition sm:block sm:p-3 ${
                !isMobileLayout && filterKind === 'personal'
                  ? 'border-zinc-900 bg-zinc-50 ring-1 ring-zinc-900/10'
                  : 'border-zinc-200 bg-zinc-50/60 hover:border-zinc-300 hover:bg-zinc-50'
              }`}
            >
              <div>
                <p className="flex items-center gap-1 text-[11px] font-medium text-zinc-600">
                  <User size={11} /> Piutang Pribadi
                </p>
                <p className="mt-1 text-lg font-bold text-zinc-900 tabular-nums sm:text-base">
                  {formatIDR(summary.personalOpen)}
                </p>
                <p className="mt-0.5 text-[10px] text-zinc-500">
                  {summary.personalOpenCount} orang
                  {summary.settledCount > 0 ? ` · ${summary.settledCount} lunas` : ''}
                </p>
              </div>
              <ChevronRight size={18} className="shrink-0 text-zinc-400 transition group-hover:translate-x-0.5 sm:hidden" />
            </button>
          </div>

          {feedback && (
            <p className="mt-3 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-[11px] font-medium text-emerald-800">
              {feedback}
            </p>
          )}
        </section>
      )}

      {/* Mobile Sub-page Header */}
      {isMobileLayout && mobileSubView !== null && (
        <section className="rounded-xl border border-zinc-200 bg-white p-3.5 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                setMobileSubView(null);
                setShowForm(false);
                setSearchQuery('');
              }}
              className="inline-flex h-8 items-center gap-1 rounded-md border border-zinc-200 bg-white px-2.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
            >
              <ArrowLeft size={14} /> Kembali
            </button>
            <div className="flex items-center gap-1.5">
              {summary.openCount > 0 && (
                <button
                  type="button"
                  onClick={() => void handleSendTelegramAlert()}
                  disabled={alertBusyId !== null}
                  title="Kirim pengingat piutang ke Telegram"
                  className="inline-flex h-8 items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2.5 text-[11px] font-medium text-blue-700 disabled:opacity-60"
                >
                  {alertBusyId === '__ALL__' ? (
                    <Loader2 size={12} className="animate-spin" />
                  ) : (
                    <Send size={12} />
                  )}
                </button>
              )}
              <button
                type="button"
                onClick={openAdd}
                className="inline-flex h-8 items-center gap-1 rounded-md bg-blue-600 px-3 text-xs font-medium text-white hover:bg-blue-700"
              >
                <Plus size={14} /> Tambah
              </button>
            </div>
          </div>

          <div className="mt-2.5 flex items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold text-zinc-950">{subPageTitle}</h2>
            <span className="text-sm font-bold text-blue-600 tabular-nums">
              {formatIDR(subPageTotal)}
            </span>
          </div>

          {feedback && (
            <p className="mt-2.5 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-[11px] font-medium text-emerald-800">
              {feedback}
            </p>
          )}
        </section>
      )}

      {/* Add / Edit Form */}
      {showForm && (
        <form
          onSubmit={handleSave}
          className="rounded-xl border border-blue-200 bg-white p-4 shadow-2xs space-y-3"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-zinc-900">
              {editingId ? 'Edit Piutang' : 'Tambah Catatan Piutang'}
            </h3>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
              aria-label="Tutup form"
            >
              <X size={14} />
            </button>
          </div>

          <div className="grid grid-cols-2 gap-1 rounded-lg bg-zinc-100 p-1 text-xs font-medium">
            <button
              type="button"
              onClick={() => {
                setKind('business');
                setAffectWalletOnCreate(false);
              }}
              className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 transition ${
                kind === 'business' ? 'bg-white text-blue-700 font-semibold shadow-2xs' : 'text-zinc-500'
              }`}
            >
              <Briefcase size={13} /> Usaha / Pelanggan
            </button>
            <button
              type="button"
              onClick={() => setKind('personal')}
              className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 transition ${
                kind === 'personal' ? 'bg-white text-zinc-950 font-semibold shadow-2xs' : 'text-zinc-500'
              }`}
            >
              <User size={13} /> Pribadi
            </button>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-zinc-500">
                {kind === 'business' ? 'Nama Pelanggan / Toko' : 'Nama Orang'}
              </label>
              <input
                required
                list="receivable-names-list"
                value={counterparty}
                onChange={(e) => setCounterparty(e.target.value)}
                placeholder={kind === 'business' ? 'Mis. Pak Budi / Warung A' : 'Mis. Andi'}
                className={inputCls}
              />
              <datalist id="receivable-names-list">
                {existingNamesHint.map((n) => (
                  <option key={n} value={n} />
                ))}
              </datalist>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-zinc-500">
                {duplicateCandidate && mergeWithMatch ? 'Tambahan Nominal (Rp)' : 'Nominal Piutang (Rp)'}
              </label>
              <CurrencyInput
                required
                value={amountDigits}
                onChangeDigits={setAmountDigits}
                placeholder="500.000"
                className={`${inputCls} tabular-nums`}
              />
            </div>
          </div>

          {/* Duplicate-name smart merge notice */}
          {duplicateCandidate && (
            <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-2.5 text-[11px] text-amber-900 space-y-1.5">
              <p>
                Catatan atas nama <strong>{duplicateCandidate.counterparty}</strong> sudah ada (
                {duplicateCandidate.status === 'settled'
                  ? 'sebelumnya lunas'
                  : `sisa ${formatIDR(getReceivableRemaining(duplicateCandidate))}`}
                ).
              </p>
              <div className="flex flex-wrap gap-3 pt-0.5 font-medium">
                <label className="inline-flex cursor-pointer items-center gap-1.5">
                  <input
                    type="radio"
                    name="mergeMode"
                    checked={mergeWithMatch}
                    onChange={() => setMergeWithMatch(true)}
                  />
                  Tambahkan ke catatan yang ada
                </label>
                <label className="inline-flex cursor-pointer items-center gap-1.5">
                  <input
                    type="radio"
                    name="mergeMode"
                    checked={!mergeWithMatch}
                    onChange={() => setMergeWithMatch(false)}
                  />
                  Buat catatan baru
                </label>
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2.5">
            <div className="min-w-0">
              <label className="mb-1 block text-[11px] font-medium text-zinc-500">Tanggal</label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className={`${inputCls} min-w-0 max-w-full appearance-none`}
              />
            </div>
            <div className="min-w-0">
              <label className="mb-1 block text-[11px] font-medium text-zinc-500">Jatuh Tempo (Opsional)</label>
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className={`${inputCls} min-w-0 max-w-full appearance-none`}
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-medium text-zinc-500">Keterangan / Keperluan (Opsional)</label>
            <input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={kind === 'business' ? 'Mis. Belum bayar token PLN / barang' : 'Mis. Pinjam uang makan'}
              className={inputCls}
            />
          </div>

          {!editingId && kind === 'personal' && assetWallets.length > 0 && (
            <div className="space-y-2 rounded-lg border border-zinc-200 bg-zinc-50/60 p-2.5">
              <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-zinc-700">
                <input
                  type="checkbox"
                  checked={affectWalletOnCreate}
                  onChange={(e) => setAffectWalletOnCreate(e.target.checked)}
                  className="rounded border-zinc-300 text-blue-600 focus:ring-blue-600"
                />
                Catat ke Dompet Pribadi (kurangi saldo dompet)
              </label>
              {affectWalletOnCreate && (
                <Select
                  value={createWalletId}
                  onChange={setCreateWalletId}
                  options={walletOptions}
                  ariaLabel="Pilih dompet asal piutang"
                />
              )}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="h-8 rounded-md border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
            >
              Batal
            </button>
            <button
              type="submit"
              className="h-8 rounded-md bg-blue-600 px-4 text-xs font-medium text-white hover:bg-blue-700"
            >
              {editingId
                ? 'Simpan Perubahan'
                : duplicateCandidate && mergeWithMatch
                  ? 'Tambahkan ke Piutang Ada'
                  : 'Simpan Piutang'}
            </button>
          </div>
        </form>
      )}

      {/* Search & List (Always shown on desktop; shown on mobile only inside sub-page) */}
      {showListSection && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="relative min-w-0 flex-1 sm:max-w-xs">
              <Search
                size={14}
                className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-400"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari nama pelanggan..."
                className="h-9 w-full rounded-lg border border-zinc-200 bg-white pl-8 pr-8 text-xs font-medium text-zinc-900 shadow-2xs outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Hapus pencarian"
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-zinc-400 hover:text-zinc-700"
                >
                  <X size={13} />
                </button>
              )}
            </div>

            <label className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 text-[11px] font-medium text-zinc-600">
              <input
                type="checkbox"
                checked={showSettled}
                onChange={(e) => setShowSettled(e.target.checked)}
                className="rounded border-zinc-300 text-blue-600"
              />
              Tampilkan lunas ({summary.settledCount})
            </label>
          </div>

          {filteredItems.length === 0 ? (
            <div className="rounded-xl border border-dashed border-zinc-200 bg-white px-4 py-10 text-center">
              <HandCoins size={26} className="mx-auto text-zinc-300" />
              <p className="mt-2 text-xs font-medium text-zinc-600">
                {searchQuery.trim()
                  ? `Tidak ada pelanggan yang cocok dengan "${searchQuery.trim()}".`
                  : 'Belum ada piutang yang ditampilkan.'}
              </p>
              <p className="mt-0.5 text-[11px] text-zinc-400">
                Klik <strong>+ Tambah</strong> untuk mencatat tagihan pelanggan atau uang yang dipinjamkan.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredItems.map((item) => {
                const remaining = getReceivableRemaining(item);
                const pct =
                  item.amount > 0 ? Math.min(100, Math.round((item.paidAmount / item.amount) * 100)) : 0;
                const overdue = isReceivableOverdue(item);
                const dueDelta = item.dueDate ? daysUntil(item.dueDate) : null;

                return (
                  <SwipeableRow
                    key={item.id}
                    enabled={isMobileLayout}
                    itemLabel={`${item.counterparty} (${formatIDR(item.status === 'settled' ? item.amount : remaining)})`}
                    onTap={() => openDetail(item)}
                    onEdit={() => openEdit(item)}
                    onDelete={() => handleDelete(item)}
                    secondaryAction={
                      item.status !== 'settled'
                        ? {
                            label: 'Lunas',
                            icon: <CheckCircle2 size={15} />,
                            onClick: () => handleQuickSettle(item),
                            className: 'bg-emerald-600 active:bg-emerald-700',
                          }
                        : undefined
                    }
                    className={`rounded-xl border shadow-2xs transition ${
                      overdue
                        ? 'border-rose-200'
                        : item.status === 'settled'
                          ? 'border-emerald-200/80'
                          : 'border-zinc-200 hover:border-blue-300'
                    }`}
                  >
                    <div className="group cursor-pointer bg-white p-3.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <h4 className="truncate text-sm font-semibold text-zinc-950">
                              {item.counterparty}
                            </h4>
                            <span
                              className={`rounded-md border px-1.5 py-0.5 text-[10px] font-medium ${
                                item.kind === 'business'
                                  ? 'border-blue-200 bg-blue-50 text-blue-700'
                                  : 'border-zinc-200 bg-zinc-50 text-zinc-600'
                              }`}
                            >
                              {item.kind === 'business' ? 'Usaha' : 'Pribadi'}
                            </span>
                            {item.status === 'settled' ? (
                              <span className="inline-flex items-center gap-0.5 rounded-md border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
                                <CheckCircle2 size={10} /> Lunas
                              </span>
                            ) : overdue ? (
                              <span className="rounded-md border border-rose-200 bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700">
                                Lewat {Math.abs(dueDelta ?? 0)} hr
                              </span>
                            ) : item.status === 'partial' ? (
                              <span className="rounded-md border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700">
                                Sebagian
                              </span>
                            ) : null}
                          </div>
                          {item.description && (
                            <p className="mt-0.5 truncate text-xs text-zinc-500">{item.description}</p>
                          )}
                          <p className="mt-1 text-[11px] text-zinc-400">
                            {formatDateID(item.startDate)}
                            {item.dueDate && item.status !== 'settled' && (
                              <>
                                {' · '}
                                <span className={overdue ? 'font-medium text-rose-600' : ''}>
                                  Tempo {formatDateID(item.dueDate)}
                                  {dueDelta !== null && !overdue
                                    ? dueDelta === 0
                                      ? ' (hari ini)'
                                      : ` (${dueDelta} hr)`
                                    : ''}
                                </span>
                              </>
                            )}
                            {item.payments.length > 0 && (
                              <>
                                {' · '}
                                <span className="text-zinc-500">{item.payments.length} riwayat</span>
                              </>
                            )}
                          </p>
                        </div>

                        <div className="flex shrink-0 items-start gap-2">
                          {!isMobileLayout && (
                            <div className="flex items-center gap-1 opacity-0 transition group-hover:opacity-100">
                              {item.status !== 'settled' && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleQuickSettle(item);
                                  }}
                                  title="Tandai Lunas"
                                  className="inline-flex h-7 items-center gap-1 rounded-md bg-emerald-600 px-2 text-[11px] font-medium text-white hover:bg-emerald-700"
                                >
                                  <CheckCircle2 size={12} /> Lunas
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openEdit(item);
                                }}
                                title="Edit piutang"
                                className="rounded-md p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
                                aria-label="Edit piutang"
                              >
                                <Pencil size={13} />
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleDelete(item);
                                }}
                                title="Hapus piutang"
                                className="rounded-md p-1.5 text-zinc-400 hover:bg-rose-50 hover:text-rose-600"
                                aria-label="Hapus piutang"
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          )}

                          <div className="text-right">
                            <p className="text-[10px] font-medium text-zinc-400">
                              {item.status === 'settled' ? 'Lunas' : 'Sisa'}
                            </p>
                            <p
                              className={`text-sm font-bold tabular-nums ${
                                item.status === 'settled'
                                  ? 'text-emerald-600'
                                  : overdue
                                    ? 'text-rose-600'
                                    : 'text-zinc-950'
                              }`}
                            >
                              {formatIDR(item.status === 'settled' ? item.amount : remaining)}
                            </p>
                          </div>
                        </div>
                      </div>

                      {/* Progress bar */}
                      <div className="mt-2.5">
                        <div className="mb-1 flex items-center justify-between text-[10px] text-zinc-500 tabular-nums">
                          <span>
                            Terbayar {formatIDR(item.paidAmount)} / {formatIDR(item.amount)}
                          </span>
                          <span>{pct}%</span>
                        </div>
                        <div className="h-1.5 overflow-hidden rounded-full bg-zinc-100">
                          <div
                            className={`h-full rounded-full transition-all ${
                              item.status === 'settled' ? 'bg-emerald-500' : 'bg-blue-600'
                            }`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    </div>
                  </SwipeableRow>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* Receivable Detail & Historical Full-Screen Page */}
      {detailItem && (() => {
        const remaining = getReceivableRemaining(detailItem);
        const pct =
          detailItem.amount > 0
            ? Math.min(100, Math.round((detailItem.paidAmount / detailItem.amount) * 100))
            : 0;
        const overdue = isReceivableOverdue(detailItem);
        const dueDelta = detailItem.dueDate ? daysUntil(detailItem.dueDate) : null;
        const isDueToday = detailItem.status !== 'settled' && !overdue && dueDelta === 0;
        const showDueWarning = detailItem.status !== 'settled' && (overdue || isDueToday);
        const isPaying = payingId === detailItem.id;
        const isAddingDebt = addingDebtId === detailItem.id;

        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Detail piutang ${detailItem.counterparty}`}
            className="fixed inset-0 z-50 flex flex-col bg-white overflow-hidden"
          >
            {/* Sticky Top Header */}
            <header className="sticky top-0 z-10 shrink-0 border-b border-zinc-200 bg-white pt-[var(--safe-top)]">
              <div className="mx-auto flex w-full max-w-3xl items-start gap-3 px-4 py-3 sm:px-6 sm:py-4">
                <button
                  type="button"
                  onClick={() => setDetailItemId(null)}
                  className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-2.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
                >
                  <ArrowLeft size={15} />
                  <span>Kembali</span>
                </button>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <h3 className="truncate text-base font-semibold text-zinc-950">
                      {detailItem.counterparty}
                    </h3>
                    <span
                      className={`rounded-md border px-1.5 py-0.5 text-[10px] font-medium ${
                        detailItem.kind === 'business'
                          ? 'border-blue-200 bg-blue-50 text-blue-700'
                          : 'border-zinc-200 bg-zinc-50 text-zinc-600'
                      }`}
                    >
                      {detailItem.kind === 'business' ? 'Usaha' : 'Pribadi'}
                    </span>
                    {detailItem.status === 'settled' ? (
                      <span className="inline-flex items-center gap-0.5 rounded-md border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
                        <CheckCircle2 size={10} /> Lunas
                      </span>
                    ) : overdue ? (
                      <span className="rounded-md border border-rose-200 bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700">
                        Lewat {Math.abs(dueDelta ?? 0)} hr
                      </span>
                    ) : isDueToday ? (
                      <span className="rounded-md border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                        Jatuh tempo hari ini
                      </span>
                    ) : detailItem.status === 'partial' ? (
                      <span className="rounded-md border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700">
                        Sebagian
                      </span>
                    ) : null}
                  </div>
                  {detailItem.description && (
                    <p className="mt-1 line-clamp-2 text-xs text-zinc-500">
                      {detailItem.description}
                    </p>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setDetailItemId(null)}
                  className="shrink-0 rounded-md p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
                  aria-label="Tutup detail"
                >
                  <X size={18} />
                </button>
              </div>
            </header>

            {/* Scrollable Body */}
            <div className="flex-1 overflow-y-auto">
              <div className="mx-auto w-full max-w-3xl p-4 pb-[calc(2rem+var(--safe-bottom))] sm:p-6 sm:pb-10 space-y-5">
                {/* Auto Overdue / Due-Today Warning Banner */}
                {showDueWarning && (
                  <div
                    role="alert"
                    className={`flex flex-col gap-3 rounded-xl border p-3.5 sm:flex-row sm:items-center sm:justify-between ${
                      overdue
                        ? 'border-rose-200 bg-rose-50 text-rose-900'
                        : 'border-amber-200 bg-amber-50 text-amber-900'
                    }`}
                  >
                    <div className="flex items-start gap-2.5">
                      <AlertTriangle
                        size={18}
                        className={`mt-0.5 shrink-0 ${overdue ? 'text-rose-700' : 'text-amber-700'}`}
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-semibold">
                          {overdue
                            ? `Piutang melewati jatuh tempo ${Math.abs(dueDelta ?? 0)} hari`
                            : 'Jatuh tempo hari ini!'}
                        </p>
                        <p className={`mt-0.5 text-[11px] ${overdue ? 'text-rose-800' : 'text-amber-800'}`}>
                          {detailItem.dueDate ? `Tempo ${formatDateID(detailItem.dueDate)} · ` : ''}
                          Sisa tagihan <span className="font-semibold tabular-nums">{formatIDR(remaining)}</span>.
                          Kirim pengingat ke Telegram untuk menindaklanjuti.
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleSendTelegramAlert(detailItem.id)}
                      disabled={alertBusyId !== null}
                      className={`inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-md border px-3 text-xs font-semibold transition disabled:opacity-60 ${
                        overdue
                          ? 'border-rose-200 bg-white text-rose-700 hover:bg-zinc-50'
                          : 'border-amber-200 bg-white text-amber-800 hover:bg-zinc-50'
                      }`}
                    >
                      {alertBusyId === detailItem.id ? (
                        <Loader2 size={13} className="animate-spin" />
                      ) : (
                        <Send size={13} />
                      )}
                      <span>Kirim Alert TG</span>
                    </button>
                  </div>
                )}

                {feedback && (
                  <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">
                    {feedback}
                  </p>
                )}

                {/* Amount Summary Strip */}
                <div className="grid grid-cols-3 gap-2.5 rounded-xl border border-zinc-200 bg-zinc-50/70 p-3.5 sm:p-4">
                  <div>
                    <p className="text-[11px] font-medium text-zinc-500">Total</p>
                    <p className="mt-1 text-sm font-semibold text-zinc-900 tabular-nums sm:text-base">
                      {formatIDR(detailItem.amount)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] font-medium text-zinc-500">Terbayar</p>
                    <p className="mt-1 text-sm font-semibold text-emerald-600 tabular-nums sm:text-base">
                      {formatIDR(detailItem.paidAmount)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] font-medium text-zinc-500">Sisa</p>
                    <p
                      className={`mt-1 text-sm font-bold tabular-nums sm:text-base ${
                        detailItem.status === 'settled'
                          ? 'text-emerald-600'
                          : overdue
                            ? 'text-rose-600'
                            : 'text-blue-600'
                      }`}
                    >
                      {formatIDR(remaining)}
                    </p>
                  </div>
                </div>

                {/* Progress & Dates */}
                <div className="space-y-2 rounded-xl border border-zinc-200 bg-white p-3.5 sm:p-4">
                  <div className="flex items-center justify-between text-xs text-zinc-500">
                    <span>
                      Mulai {formatDateID(detailItem.startDate)}
                      {detailItem.dueDate && (
                        <>
                          {' · '}
                          <span
                            className={
                              overdue
                                ? 'font-medium text-rose-600'
                                : isDueToday
                                  ? 'font-medium text-amber-700'
                                  : ''
                            }
                          >
                            Tempo {formatDateID(detailItem.dueDate)}
                          </span>
                        </>
                      )}
                    </span>
                    <span className="font-semibold tabular-nums text-zinc-700">{pct}%</span>
                  </div>
                  <div className="h-2.5 overflow-hidden rounded-full bg-zinc-100">
                    <div
                      className={`h-full rounded-full transition-all ${
                        detailItem.status === 'settled' ? 'bg-emerald-500' : 'bg-blue-600'
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>

                {/* Quick Actions inside Detail */}
                <div className="flex flex-wrap items-center gap-2">
                  {detailItem.status !== 'settled' && (
                    <>
                      <button
                        type="button"
                        onClick={() => handleQuickSettle(detailItem)}
                        className="inline-flex h-9 flex-1 min-w-[160px] items-center justify-center gap-1.5 rounded-md bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-700"
                      >
                        <CheckCircle2 size={14} /> Lunasi ({formatIDR(remaining)})
                      </button>
                      <button
                        type="button"
                        onClick={() => (isPaying ? setPayingId(null) : openPayDialog(detailItem))}
                        className={`inline-flex h-9 items-center gap-1 rounded-md border px-3.5 text-xs font-medium transition ${
                          isPaying
                            ? 'border-blue-300 bg-blue-50 text-blue-700'
                            : 'border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50'
                        }`}
                      >
                        Cicil
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => (isAddingDebt ? setAddingDebtId(null) : openAddDebtDialog(detailItem))}
                    className={`inline-flex h-9 items-center gap-1 rounded-md border px-3.5 text-xs font-medium transition ${
                      isAddingDebt
                        ? 'border-amber-300 bg-amber-50 text-amber-800'
                        : 'border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50'
                    }`}
                  >
                    <Plus size={13} /> Utang
                  </button>
                  {detailItem.status !== 'settled' && (
                    <button
                      type="button"
                      onClick={() => void handleSendTelegramAlert(detailItem.id)}
                      disabled={alertBusyId !== null}
                      title="Kirim pengingat tagihan ke Telegram"
                      className="inline-flex h-9 items-center justify-center gap-1.5 rounded-md border border-zinc-200 bg-white px-3 text-xs font-medium text-blue-600 hover:bg-blue-50 disabled:opacity-50"
                      aria-label="Kirim pengingat Telegram"
                    >
                      {alertBusyId === detailItem.id ? (
                        <Loader2 size={13} className="animate-spin" />
                      ) : (
                        <Send size={13} />
                      )}
                      <span className="hidden sm:inline">Alert TG</span>
                    </button>
                  )}
                </div>

                {/* Inline Cicil (Partial Payment) Form inside Detail */}
                {isPaying && (
                  <form
                    onSubmit={(e) => handleConfirmPayment(e, detailItem)}
                    className="space-y-3 rounded-xl border border-blue-200 bg-blue-50/50 p-4"
                  >
                    <p className="text-xs font-semibold text-blue-950">Catat Cicilan / Bayar Sebagian</p>
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <div className="min-w-0">
                        <label className="mb-1 block text-[11px] font-medium text-zinc-600">
                          Nominal Cicil (Rp)
                        </label>
                        <CurrencyInput
                          required
                          value={payAmountDigits}
                          onChangeDigits={setPayAmountDigits}
                          placeholder={String(remaining)}
                          className={`${inputCls} tabular-nums`}
                        />
                      </div>
                      <div className="min-w-0">
                        <label className="mb-1 block text-[11px] font-medium text-zinc-600">
                          Tanggal Bayar
                        </label>
                        <input
                          type="date"
                          value={payDate}
                          onChange={(e) => setPayDate(e.target.value)}
                          className={`${inputCls} min-w-0 max-w-full appearance-none`}
                        />
                      </div>
                    </div>
                    <input
                      value={payNote}
                      onChange={(e) => setPayNote(e.target.value)}
                      placeholder="Catatan cicilan (opsional)"
                      className={inputCls}
                    />
                    {detailItem.kind === 'personal' && assetWallets.length > 0 && (
                      <div className="space-y-2">
                        <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-zinc-700">
                          <input
                            type="checkbox"
                            checked={affectWalletOnPay}
                            onChange={(e) => setAffectWalletOnPay(e.target.checked)}
                            className="rounded border-zinc-300 text-blue-600"
                          />
                          Catat ke Dompet Pribadi (tambah saldo dompet)
                        </label>
                        {affectWalletOnPay && (
                          <Select
                            value={payWalletId}
                            onChange={setPayWalletId}
                            options={walletOptions}
                            ariaLabel="Pilih dompet penerima pelunasan"
                          />
                        )}
                      </div>
                    )}
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setPayingId(null)}
                        className="h-8 rounded-md border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
                      >
                        Batal
                      </button>
                      <button
                        type="submit"
                        className="h-8 rounded-md bg-blue-600 px-3.5 text-xs font-medium text-white hover:bg-blue-700"
                      >
                        Simpan Cicilan
                      </button>
                    </div>
                  </form>
                )}

                {/* Inline Add-Debt Form inside Detail */}
                {isAddingDebt && (
                  <form
                    onSubmit={(e) => handleConfirmAddDebt(e, detailItem)}
                    className="space-y-3 rounded-xl border border-amber-200 bg-amber-50/50 p-4"
                  >
                    <p className="text-xs font-semibold text-amber-900">
                      Tambah Utang untuk {detailItem.counterparty}
                    </p>
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <div className="min-w-0">
                        <label className="mb-1 block text-[11px] font-medium text-zinc-600">
                          Tambahan (Rp)
                        </label>
                        <CurrencyInput
                          required
                          value={addDebtDigits}
                          onChangeDigits={setAddDebtDigits}
                          placeholder="100.000"
                          className={`${inputCls} tabular-nums`}
                        />
                      </div>
                      <div className="min-w-0">
                        <label className="mb-1 block text-[11px] font-medium text-zinc-600">
                          Jatuh Tempo (Opsional)
                        </label>
                        <input
                          type="date"
                          value={addDebtDueDate}
                          onChange={(e) => setAddDebtDueDate(e.target.value)}
                          className={`${inputCls} min-w-0 max-w-full appearance-none`}
                        />
                      </div>
                    </div>
                    <input
                      value={addDebtNote}
                      onChange={(e) => setAddDebtNote(e.target.value)}
                      placeholder="Keperluan tambahan (mis. Token PLN 50k)"
                      className={inputCls}
                    />
                    {detailItem.kind === 'personal' && assetWallets.length > 0 && (
                      <div className="space-y-2">
                        <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-zinc-700">
                          <input
                            type="checkbox"
                            checked={affectWalletOnAddDebt}
                            onChange={(e) => setAffectWalletOnAddDebt(e.target.checked)}
                            className="rounded border-zinc-300 text-blue-600"
                          />
                          Catat ke Dompet Pribadi (kurangi saldo dompet)
                        </label>
                        {affectWalletOnAddDebt && (
                          <Select
                            value={addDebtWalletId}
                            onChange={setAddDebtWalletId}
                            options={walletOptions}
                            ariaLabel="Pilih dompet asal tambahan piutang"
                          />
                        )}
                      </div>
                    )}
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setAddingDebtId(null)}
                        className="h-8 rounded-md border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
                      >
                        Batal
                      </button>
                      <button
                        type="submit"
                        className="h-8 rounded-md bg-blue-600 px-3.5 text-xs font-medium text-white hover:bg-blue-700"
                      >
                        Tambahkan
                      </button>
                    </div>
                  </form>
                )}

                {/* Historical Timeline */}
                <div className="space-y-2.5 border-t border-zinc-100 pt-4">
                  <div className="flex items-center justify-between">
                    <h4 className="flex items-center gap-1.5 text-xs font-semibold text-zinc-900">
                      <History size={14} className="text-blue-600" /> Riwayat & Historical
                    </h4>
                    <span className="text-[11px] text-zinc-400">
                      {detailItem.payments.length} pembayaran
                    </span>
                  </div>

                  <div className="divide-y divide-zinc-100 rounded-xl border border-zinc-200 bg-zinc-50/50 px-3.5 py-1">
                    {detailItem.payments.map((p) => (
                      <div
                        key={p.id}
                        className="flex items-center justify-between gap-2 py-2.5 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold text-emerald-700 tabular-nums">
                              +{formatIDR(p.amount)}
                            </span>
                            <span className="text-zinc-500">{formatDateID(p.date)}</span>
                            {p.walletName && (
                              <span className="rounded border border-zinc-200 bg-white px-1.5 py-0.5 text-[10px] text-zinc-600">
                                → {p.walletName}
                              </span>
                            )}
                          </div>
                          {p.note && <p className="mt-0.5 text-[11px] text-zinc-500">{p.note}</p>}
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDeletePayment(detailItem, p.id)}
                          className="shrink-0 rounded p-1.5 text-zinc-400 hover:bg-rose-50 hover:text-rose-600"
                          aria-label="Hapus riwayat pembayaran"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    ))}

                    {/* Baseline creation entry */}
                    <div className="flex items-center justify-between gap-2 py-2.5 text-xs text-zinc-500">
                      <div className="min-w-0">
                        <span className="font-medium text-zinc-700">Piutang dicatat</span>
                        <span className="ml-1.5">{formatDateID(detailItem.startDate)}</span>
                        {detailItem.description && (
                          <p className="mt-0.5 text-[11px] text-zinc-400">
                            {detailItem.description}
                          </p>
                        )}
                      </div>
                      <span className="shrink-0 font-semibold text-zinc-800 tabular-nums">
                        {formatIDR(detailItem.amount)}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Footer Edit & Delete */}
                <div className="flex items-center justify-between gap-2 border-t border-zinc-100 pt-4">
                  <button
                    type="button"
                    onClick={() => openEdit(detailItem)}
                    className="inline-flex h-9 items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-3.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
                  >
                    <Pencil size={13} /> Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(detailItem)}
                    className="inline-flex h-9 items-center gap-1.5 rounded-md border border-rose-200 bg-white px-3.5 text-xs font-medium text-rose-600 hover:bg-rose-50"
                  >
                    <Trash2 size={13} /> Hapus Piutang
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}

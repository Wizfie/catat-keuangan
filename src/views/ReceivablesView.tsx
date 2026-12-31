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
    'h-9 w-full rounded-md border border-input bg-card px-3 text-xs font-medium text-foreground shadow-2xs outline-none focus:border-primary focus:ring-2 focus:ring-ring/15';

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
        <section className="rounded-xl border border-border bg-card p-3.5 shadow-2xs sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-1.5">
              <HandCoins size={16} className="text-primary" />
              <h2 className="text-sm font-semibold text-foreground">Piutang</h2>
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
                  className="inline-flex h-8 items-center gap-1 rounded-md border border-primary-soft-border bg-primary-soft px-2.5 text-[11px] font-medium text-primary-soft-foreground transition hover:bg-primary-soft/80 disabled:opacity-60"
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
                    ? 'border-income-border bg-income-soft text-income-soft-foreground'
                    : 'border-border bg-card text-muted-foreground hover:bg-muted'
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
                className="inline-flex h-8 items-center gap-1 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary-hover"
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
                  ? 'border-foreground bg-muted ring-1 ring-foreground/10'
                  : 'border-border bg-muted/60 hover:border-input hover:bg-muted'
              }`}
            >
              <div>
                <p className="text-[11px] font-medium text-muted-foreground">Total Belum Lunas</p>
                <p className="mt-1 text-lg font-bold text-foreground tabular-nums sm:text-base">
                  {formatIDR(summary.totalOpen)}
                </p>
                <p className="mt-0.5 text-[10px] text-muted-foreground">
                  {summary.openCount} aktif
                  {summary.overdueCount > 0 && (
                    <span className="ml-1.5 font-semibold text-expense">
                      · {summary.overdueCount} lewat tempo
                    </span>
                  )}
                </p>
              </div>
              <ChevronRight size={18} className="shrink-0 text-subtle-foreground transition group-hover:translate-x-0.5 sm:hidden" />
            </button>

            <button
              type="button"
              onClick={() => openCardCategory('business')}
              className={`group flex items-center justify-between rounded-lg border p-3.5 text-left transition sm:block sm:p-3 ${
                !isMobileLayout && filterKind === 'business'
                  ? 'border-info bg-info-soft ring-1 ring-info/20'
                  : 'border-info-border bg-info-soft/50 hover:border-info/50 hover:bg-info-soft'
              }`}
            >
              <div>
                <p className="flex items-center gap-1 text-[11px] font-medium text-info">
                  <Briefcase size={11} /> Piutang Usaha
                </p>
                <p className="mt-1 text-lg font-bold text-info tabular-nums sm:text-base">
                  {formatIDR(summary.businessOpen)}
                </p>
                <p className="mt-0.5 text-[10px] text-info/80">
                  {summary.businessOpenCount} pelanggan · terhubung ke Rekap Usaha
                </p>
              </div>
              <ChevronRight size={18} className="shrink-0 text-info/70 transition group-hover:translate-x-0.5 sm:hidden" />
            </button>

            <button
              type="button"
              onClick={() => openCardCategory('personal')}
              className={`group flex items-center justify-between rounded-lg border p-3.5 text-left transition sm:block sm:p-3 ${
                !isMobileLayout && filterKind === 'personal'
                  ? 'border-foreground bg-muted ring-1 ring-foreground/10'
                  : 'border-border bg-muted/60 hover:border-input hover:bg-muted'
              }`}
            >
              <div>
                <p className="flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
                  <User size={11} /> Piutang Pribadi
                </p>
                <p className="mt-1 text-lg font-bold text-foreground tabular-nums sm:text-base">
                  {formatIDR(summary.personalOpen)}
                </p>
                <p className="mt-0.5 text-[10px] text-muted-foreground">
                  {summary.personalOpenCount} orang
                  {summary.settledCount > 0 ? ` · ${summary.settledCount} lunas` : ''}
                </p>
              </div>
              <ChevronRight size={18} className="shrink-0 text-subtle-foreground transition group-hover:translate-x-0.5 sm:hidden" />
            </button>
          </div>

          {feedback && (
            <p className="mt-3 rounded-md border border-income-border bg-income-soft px-3 py-1.5 text-[11px] font-medium text-income-soft-foreground">
              {feedback}
            </p>
          )}
        </section>
      )}

      {/* Mobile Sub-page Header */}
      {isMobileLayout && mobileSubView !== null && (
        <section className="rounded-xl border border-border bg-card p-3.5 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                setMobileSubView(null);
                setShowForm(false);
                setSearchQuery('');
              }}
              className="inline-flex h-8 items-center gap-1 rounded-md border border-border bg-card px-2.5 text-xs font-medium text-card-foreground hover:bg-muted"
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
                  className="inline-flex h-8 items-center gap-1 rounded-md border border-primary-soft-border bg-primary-soft px-2.5 text-[11px] font-medium text-primary-soft-foreground disabled:opacity-60"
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
                className="inline-flex h-8 items-center gap-1 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary-hover"
              >
                <Plus size={14} /> Tambah
              </button>
            </div>
          </div>

          <div className="mt-2.5 flex items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold text-foreground">{subPageTitle}</h2>
            <span className="text-sm font-bold text-primary tabular-nums">
              {formatIDR(subPageTotal)}
            </span>
          </div>

          {feedback && (
            <p className="mt-2.5 rounded-md border border-income-border bg-income-soft px-3 py-1.5 text-[11px] font-medium text-income-soft-foreground">
              {feedback}
            </p>
          )}
        </section>
      )}

      {/* Add / Edit Form */}
      {showForm && (
        <form
          onSubmit={handleSave}
          className="rounded-xl border border-primary-soft-border bg-card p-4 shadow-2xs space-y-3"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-foreground">
              {editingId ? 'Edit Piutang' : 'Tambah Catatan Piutang'}
            </h3>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="rounded p-1 text-subtle-foreground hover:bg-muted hover:text-foreground"
              aria-label="Tutup form"
            >
              <X size={14} />
            </button>
          </div>

          <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1 text-xs font-medium">
            <button
              type="button"
              onClick={() => {
                setKind('business');
                setAffectWalletOnCreate(false);
              }}
              className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 transition ${
                kind === 'business' ? 'bg-card text-info font-semibold shadow-2xs' : 'text-muted-foreground'
              }`}
            >
              <Briefcase size={13} /> Usaha / Pelanggan
            </button>
            <button
              type="button"
              onClick={() => setKind('personal')}
              className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 transition ${
                kind === 'personal' ? 'bg-card text-foreground font-semibold shadow-2xs' : 'text-muted-foreground'
              }`}
            >
              <User size={13} /> Pribadi
            </button>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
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
              <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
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
            <div className="rounded-lg border border-warning-border bg-warning-soft p-2.5 text-[11px] text-warning-soft-foreground space-y-1.5">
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
              <label className="mb-1 block text-[11px] font-medium text-muted-foreground">Tanggal</label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className={`${inputCls} min-w-0 max-w-full appearance-none`}
              />
            </div>
            <div className="min-w-0">
              <label className="mb-1 block text-[11px] font-medium text-muted-foreground">Jatuh Tempo (Opsional)</label>
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className={`${inputCls} min-w-0 max-w-full appearance-none`}
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-medium text-muted-foreground">Keterangan / Keperluan (Opsional)</label>
            <input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={kind === 'business' ? 'Mis. Belum bayar token PLN / barang' : 'Mis. Pinjam uang makan'}
              className={inputCls}
            />
          </div>

          {!editingId && kind === 'personal' && assetWallets.length > 0 && (
            <div className="space-y-2 rounded-lg border border-border bg-muted/60 p-2.5">
              <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-card-foreground">
                <input
                  type="checkbox"
                  checked={affectWalletOnCreate}
                  onChange={(e) => setAffectWalletOnCreate(e.target.checked)}
                  className="rounded border-input text-primary focus:ring-ring"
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
              className="h-8 rounded-md border border-border bg-card px-3 text-xs font-medium text-card-foreground hover:bg-muted"
            >
              Batal
            </button>
            <button
              type="submit"
              className="h-8 rounded-md bg-primary px-4 text-xs font-medium text-primary-foreground hover:bg-primary-hover"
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
                className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-subtle-foreground"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari nama pelanggan..."
                className="h-9 w-full rounded-lg border border-input bg-card pl-8 pr-8 text-xs font-medium text-foreground shadow-2xs outline-none focus:border-primary focus:ring-2 focus:ring-ring/15"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Hapus pencarian"
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-subtle-foreground hover:text-foreground"
                >
                  <X size={13} />
                </button>
              )}
            </div>

            <label className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
              <input
                type="checkbox"
                checked={showSettled}
                onChange={(e) => setShowSettled(e.target.checked)}
                className="rounded border-input text-primary"
              />
              Tampilkan lunas ({summary.settledCount})
            </label>
          </div>

          {filteredItems.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border bg-card px-4 py-10 text-center">
              <HandCoins size={26} className="mx-auto text-subtle-foreground/60" />
              <p className="mt-2 text-xs font-medium text-muted-foreground">
                {searchQuery.trim()
                  ? `Tidak ada pelanggan yang cocok dengan "${searchQuery.trim()}".`
                  : 'Belum ada piutang yang ditampilkan.'}
              </p>
              <p className="mt-0.5 text-[11px] text-subtle-foreground">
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
                            className: 'bg-income-strong active:opacity-90',
                          }
                        : undefined
                    }
                    className={`rounded-xl border shadow-2xs transition ${
                      overdue
                        ? 'border-expense-border'
                        : item.status === 'settled'
                          ? 'border-income-border/80'
                          : 'border-border hover:border-primary/50'
                    }`}
                  >
                    <div className="group cursor-pointer bg-card p-3.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <h4 className="truncate text-sm font-semibold text-foreground">
                              {item.counterparty}
                            </h4>
                            <span
                              className={`rounded-md border px-1.5 py-0.5 text-[10px] font-medium ${
                                item.kind === 'business'
                                  ? 'border-info-border bg-info-soft text-info-soft-foreground'
                                  : 'border-border bg-muted text-muted-foreground'
                              }`}
                            >
                              {item.kind === 'business' ? 'Usaha' : 'Pribadi'}
                            </span>
                            {item.status === 'settled' ? (
                              <span className="inline-flex items-center gap-0.5 rounded-md border border-income-border bg-income-soft px-1.5 py-0.5 text-[10px] font-semibold text-income-soft-foreground">
                                <CheckCircle2 size={10} /> Lunas
                              </span>
                            ) : overdue ? (
                              <span className="rounded-md border border-expense-border bg-expense-soft px-1.5 py-0.5 text-[10px] font-semibold text-expense-soft-foreground">
                                Lewat {Math.abs(dueDelta ?? 0)} hr
                              </span>
                            ) : item.status === 'partial' ? (
                              <span className="rounded-md border border-warning-border bg-warning-soft px-1.5 py-0.5 text-[10px] font-medium text-warning-soft-foreground">
                                Sebagian
                              </span>
                            ) : null}
                          </div>
                          {item.description && (
                            <p className="mt-0.5 truncate text-xs text-muted-foreground">{item.description}</p>
                          )}
                          <p className="mt-1 text-[11px] text-subtle-foreground">
                            {formatDateID(item.startDate)}
                            {item.dueDate && item.status !== 'settled' && (
                              <>
                                {' · '}
                                <span className={overdue ? 'font-medium text-expense' : ''}>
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
                                <span className="text-muted-foreground">{item.payments.length} riwayat</span>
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
                                  className="inline-flex h-7 items-center gap-1 rounded-md bg-income-strong px-2 text-[11px] font-medium text-income-foreground hover:opacity-90"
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
                                className="rounded-md p-1.5 text-subtle-foreground hover:bg-muted hover:text-foreground"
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
                                className="rounded-md p-1.5 text-subtle-foreground hover:bg-expense-soft hover:text-expense"
                                aria-label="Hapus piutang"
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          )}

                          <div className="text-right">
                            <p className="text-[10px] font-medium text-subtle-foreground">
                              {item.status === 'settled' ? 'Lunas' : 'Sisa'}
                            </p>
                            <p
                              className={`text-sm font-bold tabular-nums ${
                                item.status === 'settled'
                                  ? 'text-income'
                                  : overdue
                                    ? 'text-expense'
                                    : 'text-foreground'
                              }`}
                            >
                              {formatIDR(item.status === 'settled' ? item.amount : remaining)}
                            </p>
                          </div>
                        </div>
                      </div>

                      {/* Progress bar */}
                      <div className="mt-2.5">
                        <div className="mb-1 flex items-center justify-between text-[10px] text-muted-foreground tabular-nums">
                          <span>
                            Terbayar {formatIDR(item.paidAmount)} / {formatIDR(item.amount)}
                          </span>
                          <span>{pct}%</span>
                        </div>
                        <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                          <div
                            className={`h-full rounded-full transition-all ${
                              item.status === 'settled' ? 'bg-income' : 'bg-primary'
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
            className="fixed inset-0 z-50 flex flex-col bg-card overflow-hidden"
          >
            {/* Sticky Top Header */}
            <header className="sticky top-0 z-10 shrink-0 border-b border-border bg-card pt-[var(--safe-top)]">
              <div className="mx-auto flex w-full max-w-3xl items-start gap-3 px-4 py-3 sm:px-6 sm:py-4">
                <button
                  type="button"
                  onClick={() => setDetailItemId(null)}
                  className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md border border-border bg-card px-2.5 text-xs font-medium text-card-foreground hover:bg-muted"
                >
                  <ArrowLeft size={15} />
                  <span>Kembali</span>
                </button>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <h3 className="truncate text-base font-semibold text-foreground">
                      {detailItem.counterparty}
                    </h3>
                    <span
                      className={`rounded-md border px-1.5 py-0.5 text-[10px] font-medium ${
                        detailItem.kind === 'business'
                          ? 'border-info-border bg-info-soft text-info-soft-foreground'
                          : 'border-border bg-muted text-muted-foreground'
                      }`}
                    >
                      {detailItem.kind === 'business' ? 'Usaha' : 'Pribadi'}
                    </span>
                    {detailItem.status === 'settled' ? (
                      <span className="inline-flex items-center gap-0.5 rounded-md border border-income-border bg-income-soft px-1.5 py-0.5 text-[10px] font-semibold text-income-soft-foreground">
                        <CheckCircle2 size={10} /> Lunas
                      </span>
                    ) : overdue ? (
                      <span className="rounded-md border border-expense-border bg-expense-soft px-1.5 py-0.5 text-[10px] font-semibold text-expense-soft-foreground">
                        Lewat {Math.abs(dueDelta ?? 0)} hr
                      </span>
                    ) : isDueToday ? (
                      <span className="rounded-md border border-warning-border bg-warning-soft px-1.5 py-0.5 text-[10px] font-semibold text-warning-soft-foreground">
                        Jatuh tempo hari ini
                      </span>
                    ) : detailItem.status === 'partial' ? (
                      <span className="rounded-md border border-warning-border bg-warning-soft px-1.5 py-0.5 text-[10px] font-medium text-warning-soft-foreground">
                        Sebagian
                      </span>
                    ) : null}
                  </div>
                  {detailItem.description && (
                    <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">
                      {detailItem.description}
                    </p>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setDetailItemId(null)}
                  className="shrink-0 rounded-md p-1.5 text-subtle-foreground hover:bg-muted hover:text-foreground"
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
                        ? 'border-expense-border bg-expense-soft text-expense-soft-foreground'
                        : 'border-warning-border bg-warning-soft text-warning-soft-foreground'
                    }`}
                  >
                    <div className="flex items-start gap-2.5">
                      <AlertTriangle
                        size={18}
                        className={`mt-0.5 shrink-0 ${overdue ? 'text-expense' : 'text-warning'}`}
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-semibold">
                          {overdue
                            ? `Piutang melewati jatuh tempo ${Math.abs(dueDelta ?? 0)} hari`
                            : 'Jatuh tempo hari ini!'}
                        </p>
                        <p className="mt-0.5 text-[11px]">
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
                          ? 'border-expense-border bg-card text-expense hover:bg-muted'
                          : 'border-warning-border bg-card text-warning hover:bg-muted'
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
                  <p className="rounded-lg border border-income-border bg-income-soft px-3 py-2 text-xs font-medium text-income-soft-foreground">
                    {feedback}
                  </p>
                )}

                {/* Amount Summary Strip */}
                <div className="grid grid-cols-3 gap-2.5 rounded-xl border border-border bg-muted/70 p-3.5 sm:p-4">
                  <div>
                    <p className="text-[11px] font-medium text-muted-foreground">Total</p>
                    <p className="mt-1 text-sm font-semibold text-foreground tabular-nums sm:text-base">
                      {formatIDR(detailItem.amount)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] font-medium text-muted-foreground">Terbayar</p>
                    <p className="mt-1 text-sm font-semibold text-income tabular-nums sm:text-base">
                      {formatIDR(detailItem.paidAmount)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] font-medium text-muted-foreground">Sisa</p>
                    <p
                      className={`mt-1 text-sm font-bold tabular-nums sm:text-base ${
                        detailItem.status === 'settled'
                          ? 'text-income'
                          : overdue
                            ? 'text-expense'
                            : 'text-primary'
                      }`}
                    >
                      {formatIDR(remaining)}
                    </p>
                  </div>
                </div>

                {/* Progress & Dates */}
                <div className="space-y-2 rounded-xl border border-border bg-card p-3.5 sm:p-4">
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>
                      Mulai {formatDateID(detailItem.startDate)}
                      {detailItem.dueDate && (
                        <>
                          {' · '}
                          <span
                            className={
                              overdue
                                ? 'font-medium text-expense'
                                : isDueToday
                                  ? 'font-medium text-warning'
                                  : ''
                            }
                          >
                            Tempo {formatDateID(detailItem.dueDate)}
                          </span>
                        </>
                      )}
                    </span>
                    <span className="font-semibold tabular-nums text-card-foreground">{pct}%</span>
                  </div>
                  <div className="h-2.5 overflow-hidden rounded-full bg-muted">
                    <div
                      className={`h-full rounded-full transition-all ${
                        detailItem.status === 'settled' ? 'bg-income' : 'bg-primary'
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
                        className="inline-flex h-9 flex-1 min-w-[160px] items-center justify-center gap-1.5 rounded-md bg-primary px-3 text-xs font-semibold text-primary-foreground hover:bg-primary-hover"
                      >
                        <CheckCircle2 size={14} /> Lunasi ({formatIDR(remaining)})
                      </button>
                      <button
                        type="button"
                        onClick={() => (isPaying ? setPayingId(null) : openPayDialog(detailItem))}
                        className={`inline-flex h-9 items-center gap-1 rounded-md border px-3.5 text-xs font-medium transition ${
                          isPaying
                            ? 'border-primary-soft-border bg-primary-soft text-primary-soft-foreground'
                            : 'border-border bg-card text-card-foreground hover:bg-muted'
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
                        ? 'border-warning-border bg-warning-soft text-warning-soft-foreground'
                        : 'border-border bg-card text-card-foreground hover:bg-muted'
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
                      className="inline-flex h-9 items-center justify-center gap-1.5 rounded-md border border-border bg-card px-3 text-xs font-medium text-primary hover:bg-primary-soft disabled:opacity-50"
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
                    className="space-y-3 rounded-xl border border-primary-soft-border bg-primary-soft/50 p-4"
                  >
                    <p className="text-xs font-semibold text-primary-soft-foreground">Catat Cicilan / Bayar Sebagian</p>
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <div className="min-w-0">
                        <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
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
                        <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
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
                        <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-card-foreground">
                          <input
                            type="checkbox"
                            checked={affectWalletOnPay}
                            onChange={(e) => setAffectWalletOnPay(e.target.checked)}
                            className="rounded border-input text-primary"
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
                        className="h-8 rounded-md border border-border bg-card px-3 text-xs font-medium text-card-foreground hover:bg-muted"
                      >
                        Batal
                      </button>
                      <button
                        type="submit"
                        className="h-8 rounded-md bg-primary px-3.5 text-xs font-medium text-primary-foreground hover:bg-primary-hover"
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
                    className="space-y-3 rounded-xl border border-warning-border bg-warning-soft/50 p-4"
                  >
                    <p className="text-xs font-semibold text-warning">
                      Tambah Utang untuk {detailItem.counterparty}
                    </p>
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <div className="min-w-0">
                        <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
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
                        <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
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
                        <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-card-foreground">
                          <input
                            type="checkbox"
                            checked={affectWalletOnAddDebt}
                            onChange={(e) => setAffectWalletOnAddDebt(e.target.checked)}
                            className="rounded border-input text-primary"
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
                        className="h-8 rounded-md border border-border bg-card px-3 text-xs font-medium text-card-foreground hover:bg-muted"
                      >
                        Batal
                      </button>
                      <button
                        type="submit"
                        className="h-8 rounded-md bg-primary px-3.5 text-xs font-medium text-primary-foreground hover:bg-primary-hover"
                      >
                        Tambahkan
                      </button>
                    </div>
                  </form>
                )}

                {/* Historical Timeline */}
                <div className="space-y-2.5 border-t border-border-subtle pt-4">
                  <div className="flex items-center justify-between">
                    <h4 className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                      <History size={14} className="text-primary" /> Riwayat & Historical
                    </h4>
                    <span className="text-[11px] text-subtle-foreground">
                      {detailItem.payments.length} pembayaran
                    </span>
                  </div>

                  <div className="divide-y divide-border-subtle rounded-xl border border-border bg-muted/50 px-3.5 py-1">
                    {detailItem.payments.map((p) => (
                      <div
                        key={p.id}
                        className="flex items-center justify-between gap-2 py-2.5 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold text-income tabular-nums">
                              +{formatIDR(p.amount)}
                            </span>
                            <span className="text-muted-foreground">{formatDateID(p.date)}</span>
                            {p.walletName && (
                              <span className="rounded border border-border bg-card px-1.5 py-0.5 text-[10px] text-muted-foreground">
                                → {p.walletName}
                              </span>
                            )}
                          </div>
                          {p.note && <p className="mt-0.5 text-[11px] text-muted-foreground">{p.note}</p>}
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDeletePayment(detailItem, p.id)}
                          className="shrink-0 rounded p-1.5 text-subtle-foreground hover:bg-expense-soft hover:text-expense"
                          aria-label="Hapus riwayat pembayaran"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    ))}

                    {/* Baseline creation entry */}
                    <div className="flex items-center justify-between gap-2 py-2.5 text-xs text-muted-foreground">
                      <div className="min-w-0">
                        <span className="font-medium text-card-foreground">Piutang dicatat</span>
                        <span className="ml-1.5">{formatDateID(detailItem.startDate)}</span>
                        {detailItem.description && (
                          <p className="mt-0.5 text-[11px] text-subtle-foreground">
                            {detailItem.description}
                          </p>
                        )}
                      </div>
                      <span className="shrink-0 font-semibold text-foreground tabular-nums">
                        {formatIDR(detailItem.amount)}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Footer Edit & Delete */}
                <div className="flex items-center justify-between gap-2 border-t border-border-subtle pt-4">
                  <button
                    type="button"
                    onClick={() => openEdit(detailItem)}
                    className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-card px-3.5 text-xs font-medium text-card-foreground hover:bg-muted"
                  >
                    <Pencil size={13} /> Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(detailItem)}
                    className="inline-flex h-9 items-center gap-1.5 rounded-md border border-expense-border bg-card px-3.5 text-xs font-medium text-expense hover:bg-expense-soft"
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

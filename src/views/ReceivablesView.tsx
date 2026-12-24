import {
  Briefcase,
  CheckCircle2,
  ChevronDown,
  Cloud,
  HandCoins,
  History,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Send,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { CurrencyInput } from '../components/CurrencyInput';
import { InfoTooltip } from '../components/InfoTooltip';
import { Select } from '../components/Select';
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

export function ReceivablesView({
  onOpenCountChange,
}: {
  onOpenCountChange?: (count: number) => void;
}) {
  const { wallets, updateWallet } = useFinanceStore();
  const assetWallets = useMemo(
    () => wallets.filter((w) => w.kind === 'asset' && !w.archived),
    [wallets]
  );

  const [items, setItems] = useState<ReceivableItem[]>(() => loadReceivables());
  const [filterKind, setFilterKind] = useState<'ALL' | ReceivableKind>('ALL');
  const [showSettled, setShowSettled] = useState(false);
  const [syncBusy, setSyncBusy] = useState(false);
  const [alertBusyId, setAlertBusyId] = useState<string | null>(null);
  const [cloudOk, setCloudOk] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Add / Edit form
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [kind, setKind] = useState<ReceivableKind>('personal');
  const [counterparty, setCounterparty] = useState('');
  const [description, setDescription] = useState('');
  const [amountDigits, setAmountDigits] = useState('');
  const [startDate, setStartDate] = useState(getTodayDateStr());
  const [dueDate, setDueDate] = useState('');
  const [affectWalletOnCreate, setAffectWalletOnCreate] = useState(false);
  const [createWalletId, setCreateWalletId] = useState(assetWallets[0]?.id ?? '');

  // Payment inline dialog
  const [payingId, setPayingId] = useState<string | null>(null);
  const [payAmountDigits, setPayAmountDigits] = useState('');
  const [payDate, setPayDate] = useState(getTodayDateStr());
  const [payNote, setPayNote] = useState('');
  const [affectWalletOnPay, setAffectWalletOnPay] = useState(false);
  const [payWalletId, setPayWalletId] = useState(assetWallets[0]?.id ?? '');

  // Expanded payment history
  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null);

  const summary = useMemo(() => computeReceivablesSummary(items), [items]);

  useEffect(() => {
    onOpenCountChange?.(summary.openCount);
  }, [summary.openCount, onOpenCountChange]);

  useEffect(() => {
    if (!createWalletId && assetWallets[0]?.id) setCreateWalletId(assetWallets[0].id);
    if (!payWalletId && assetWallets[0]?.id) setPayWalletId(assetWallets[0].id);
  }, [assetWallets, createWalletId, payWalletId]);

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

  const filteredItems = useMemo(() => {
    return items.filter((item) => {
      if (filterKind !== 'ALL' && item.kind !== filterKind) return false;
      if (!showSettled && item.status === 'settled') return false;
      return true;
    });
  }, [items, filterKind, showSettled]);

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

  const openAdd = () => {
    setEditingId(null);
    setKind(filterKind === 'business' ? 'business' : 'personal');
    setCounterparty('');
    setDescription('');
    setAmountDigits('');
    setStartDate(getTodayDateStr());
    setDueDate('');
    setAffectWalletOnCreate(false);
    setCreateWalletId(assetWallets[0]?.id ?? '');
    setShowForm(true);
  };

  const openEdit = (item: ReceivableItem) => {
    setEditingId(item.id);
    setKind(item.kind);
    setCounterparty(item.counterparty);
    setDescription(item.description);
    setAmountDigits(String(item.amount));
    setStartDate(item.startDate);
    setDueDate(item.dueDate ?? '');
    setAffectWalletOnCreate(false);
    setCreateWalletId(item.walletId ?? assetWallets[0]?.id ?? '');
    setShowForm(true);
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
    } else {
      let chosenWalletId: string | undefined;
      if (affectWalletOnCreate && createWalletId) {
        const w = assetWallets.find((x) => x.id === createWalletId);
        if (w) {
          chosenWalletId = w.id;
          const nextBal = w.balance - amount;
          updateWallet(w.id, { balance: nextBal });
          recordWalletBalanceLog({
            walletId: w.id,
            walletName: w.name,
            previousBalance: w.balance,
            newBalance: nextBal,
            source: 'manual_edit',
            note: `Beri piutang (${kind === 'business' ? 'Usaha' : 'Pribadi'}): ${cleanName}`,
          });
        }
      }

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
      flashMsg(
        chosenWalletId
          ? `Piutang "${cleanName}" (${formatIDR(amount)}) tersimpan & saldo dompet diperbarui.`
          : `Piutang "${cleanName}" (${formatIDR(amount)}) tersimpan.`
      );
    }

    setShowForm(false);
  };

  const openPayDialog = (item: ReceivableItem) => {
    const remaining = getReceivableRemaining(item);
    setPayingId(item.id);
    setPayAmountDigits(String(remaining));
    setPayDate(getTodayDateStr());
    setPayNote('');
    setAffectWalletOnPay(false);
    setPayWalletId(item.walletId ?? assetWallets[0]?.id ?? '');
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

    if (affectWalletOnPay && payWalletId) {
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

  return (
    <div className="space-y-3 sm:space-y-4">
      {/* Summary Header Card */}
      <section className="rounded-xl border border-zinc-200 bg-white p-3.5 shadow-2xs sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-1.5">
            <HandCoins size={16} className="text-blue-600" />
            <h2 className="text-sm font-semibold text-zinc-950">Piutang (Tagihan ke Orang / Pelanggan)</h2>
            <InfoTooltip
              align="left"
              text="Terpisah dari saldo dompet secara default agar laporan pengeluaran tidak tercampur. Centang 'Catat ke Dompet' saat memberi atau menerima pelunasan jika ingin saldo dompet ikut berubah. Total Piutang Usaha bisa ditarik ke menu Rekap Usaha."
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
              <span>{cloudOk ? 'Sync' : 'Sync'}</span>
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

        <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
          <div className="rounded-lg border border-zinc-200 bg-zinc-50/60 p-3">
            <p className="text-[11px] font-medium text-zinc-500">Total Belum Lunas</p>
            <p className="mt-1 text-base font-bold text-zinc-950 tabular-nums">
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
          <div className="rounded-lg border border-blue-200 bg-blue-50/50 p-3">
            <p className="flex items-center gap-1 text-[11px] font-medium text-blue-700">
              <Briefcase size={11} /> Piutang Usaha
            </p>
            <p className="mt-1 text-base font-bold text-blue-700 tabular-nums">
              {formatIDR(summary.businessOpen)}
            </p>
            <p className="mt-0.5 text-[10px] text-blue-700/80">
              {summary.businessOpenCount} pelanggan · siap ditarik ke Rekap Usaha
            </p>
          </div>
          <div className="rounded-lg border border-zinc-200 bg-zinc-50/60 p-3">
            <p className="flex items-center gap-1 text-[11px] font-medium text-zinc-600">
              <User size={11} /> Piutang Pribadi
            </p>
            <p className="mt-1 text-base font-bold text-zinc-900 tabular-nums">
              {formatIDR(summary.personalOpen)}
            </p>
            <p className="mt-0.5 text-[10px] text-zinc-500">
              {summary.personalOpenCount} orang
              {summary.settledCount > 0 ? ` · ${summary.settledCount} lunas` : ''}
            </p>
          </div>
        </div>

        {feedback && (
          <p className="mt-3 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-[11px] font-medium text-emerald-800">
            {feedback}
          </p>
        )}
      </section>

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
              onClick={() => setKind('personal')}
              className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 transition ${
                kind === 'personal' ? 'bg-white text-zinc-950 font-semibold shadow-2xs' : 'text-zinc-500'
              }`}
            >
              <User size={13} /> Pribadi
            </button>
            <button
              type="button"
              onClick={() => setKind('business')}
              className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 transition ${
                kind === 'business' ? 'bg-white text-blue-700 font-semibold shadow-2xs' : 'text-zinc-500'
              }`}
            >
              <Briefcase size={13} /> Usaha / Pelanggan
            </button>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-zinc-500">
                {kind === 'business' ? 'Nama Pelanggan / Toko' : 'Nama Orang'}
              </label>
              <input
                required
                value={counterparty}
                onChange={(e) => setCounterparty(e.target.value)}
                placeholder={kind === 'business' ? 'Mis. Pak Budi / Warung A' : 'Mis. Andi'}
                className={inputCls}
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-zinc-500">Nominal Piutang (Rp)</label>
              <CurrencyInput
                required
                value={amountDigits}
                onChangeDigits={setAmountDigits}
                placeholder="500.000"
                className={`${inputCls} tabular-nums`}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div className="min-w-0">
              <label className="mb-1 block text-[11px] font-medium text-zinc-500">Tanggal Beri</label>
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

          {!editingId && assetWallets.length > 0 && (
            <div className="space-y-2 rounded-lg border border-zinc-200 bg-zinc-50/60 p-2.5">
              <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-zinc-700">
                <input
                  type="checkbox"
                  checked={affectWalletOnCreate}
                  onChange={(e) => setAffectWalletOnCreate(e.target.checked)}
                  className="rounded border-zinc-300 text-blue-600 focus:ring-blue-600"
                />
                Catat ke Dompet (kurangi saldo & simpan di riwayat saldo)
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
              {editingId ? 'Simpan Perubahan' : 'Simpan Piutang'}
            </button>
          </div>
        </form>
      )}

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-lg border border-zinc-200 bg-white p-0.5 text-[11px] font-medium">
          {(
            [
              { id: 'ALL', label: 'Semua' },
              { id: 'business', label: 'Usaha' },
              { id: 'personal', label: 'Pribadi' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilterKind(tab.id)}
              className={`rounded-md px-2.5 py-1 transition ${
                filterKind === tab.id
                  ? 'bg-blue-600 text-white shadow-2xs'
                  : 'text-zinc-600 hover:text-zinc-950'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-zinc-600">
          <input
            type="checkbox"
            checked={showSettled}
            onChange={(e) => setShowSettled(e.target.checked)}
            className="rounded border-zinc-300 text-blue-600"
          />
          Tampilkan yang lunas ({summary.settledCount})
        </label>
      </div>

      {/* Receivables List */}
      {filteredItems.length === 0 ? (
        <div className="rounded-xl border border-dashed border-zinc-200 bg-white px-4 py-10 text-center">
          <HandCoins size={26} className="mx-auto text-zinc-300" />
          <p className="mt-2 text-xs font-medium text-zinc-600">Belum ada piutang yang ditampilkan.</p>
          <p className="mt-0.5 text-[11px] text-zinc-400">
            Klik <strong>+ Tambah</strong> untuk mencatat uang yang dipinjamkan atau tagihan pelanggan belum lunas.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredItems.map((item) => {
            const remaining = getReceivableRemaining(item);
            const pct = item.amount > 0 ? Math.min(100, Math.round((item.paidAmount / item.amount) * 100)) : 0;
            const overdue = isReceivableOverdue(item);
            const dueDelta = item.dueDate ? daysUntil(item.dueDate) : null;
            const isPaying = payingId === item.id;
            const isExpanded = expandedHistoryId === item.id;

            return (
              <div
                key={item.id}
                className={`rounded-xl border bg-white p-3.5 shadow-2xs transition ${
                  overdue ? 'border-rose-200' : item.status === 'settled' ? 'border-emerald-200/80' : 'border-zinc-200'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <h4 className="truncate text-sm font-semibold text-zinc-950">{item.counterparty}</h4>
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
                          Lewat {Math.abs(dueDelta ?? 0)} hari
                        </span>
                      ) : item.status === 'partial' ? (
                        <span className="rounded-md border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700">
                          Sebagian
                        </span>
                      ) : null}
                    </div>
                    {item.description && (
                      <p className="mt-0.5 text-xs text-zinc-500">{item.description}</p>
                    )}
                    <p className="mt-1 text-[11px] text-zinc-400">
                      Mulai {formatDateID(item.startDate)}
                      {item.dueDate && item.status !== 'settled' && (
                        <>
                          {' · '}
                          <span className={overdue ? 'font-medium text-rose-600' : ''}>
                            Jatuh tempo {formatDateID(item.dueDate)}
                            {dueDelta !== null && !overdue
                              ? dueDelta === 0
                                ? ' (hari ini)'
                                : ` (${dueDelta} hari lagi)`
                              : ''}
                          </span>
                        </>
                      )}
                    </p>
                  </div>

                  <div className="shrink-0 text-right">
                    <p className="text-[10px] font-medium text-zinc-400">
                      {item.status === 'settled' ? 'Total Lunas' : 'Sisa Piutang'}
                    </p>
                    <p
                      className={`text-sm font-bold tabular-nums ${
                        item.status === 'settled' ? 'text-emerald-600' : overdue ? 'text-rose-600' : 'text-zinc-950'
                      }`}
                    >
                      {formatIDR(item.status === 'settled' ? item.amount : remaining)}
                    </p>
                  </div>
                </div>

                {/* Progress bar */}
                <div className="mt-2.5">
                  <div className="mb-1 flex items-center justify-between text-[10px] text-zinc-500 tabular-nums">
                    <span>Terbayar: {formatIDR(item.paidAmount)} / {formatIDR(item.amount)}</span>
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

                {/* Actions */}
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-zinc-100 pt-2.5">
                  <div className="flex items-center gap-1.5">
                    {item.status !== 'settled' && (
                      <button
                        type="button"
                        onClick={() => (isPaying ? setPayingId(null) : openPayDialog(item))}
                        className="inline-flex h-7 items-center gap-1 rounded-md bg-blue-600 px-2.5 text-[11px] font-medium text-white hover:bg-blue-700"
                      >
                        <CheckCircle2 size={12} /> {isPaying ? 'Tutup' : 'Bayar / Lunas'}
                      </button>
                    )}
                    {item.payments.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setExpandedHistoryId(isExpanded ? null : item.id)}
                        className="inline-flex h-7 items-center gap-1 rounded-md border border-zinc-200 bg-white px-2 text-[11px] font-medium text-zinc-600 hover:bg-zinc-50"
                      >
                        <History size={11} />
                        {item.payments.length} bayar
                        <ChevronDown size={11} className={`transition ${isExpanded ? 'rotate-180' : ''}`} />
                      </button>
                    )}
                  </div>

                  <div className="flex items-center gap-1">
                    {item.status !== 'settled' && (
                      <button
                        type="button"
                        onClick={() => void handleSendTelegramAlert(item.id)}
                        disabled={alertBusyId !== null}
                        title="Kirim pengingat tagihan ini ke Telegram"
                        className="rounded-md p-1.5 text-blue-500 hover:bg-blue-50 hover:text-blue-700 disabled:opacity-50"
                        aria-label="Kirim alert Telegram"
                      >
                        {alertBusyId === item.id ? (
                          <Loader2 size={13} className="animate-spin" />
                        ) : (
                          <Send size={13} />
                        )}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => openEdit(item)}
                      className="rounded-md p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
                      aria-label="Edit piutang"
                    >
                      <Pencil size={13} />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(item)}
                      className="rounded-md p-1.5 text-zinc-400 hover:bg-rose-50 hover:text-rose-600"
                      aria-label="Hapus piutang"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>

                {/* Inline Payment Form */}
                {isPaying && (
                  <form
                    onSubmit={(e) => handleConfirmPayment(e, item)}
                    className="mt-2.5 space-y-2.5 rounded-lg border border-blue-200 bg-blue-50/40 p-3"
                  >
                    <div className="grid grid-cols-2 gap-2">
                      <div className="min-w-0">
                        <label className="mb-1 block text-[10px] font-medium text-zinc-600">Nominal Bayar (Rp)</label>
                        <CurrencyInput
                          required
                          value={payAmountDigits}
                          onChangeDigits={setPayAmountDigits}
                          placeholder={String(remaining)}
                          className={`${inputCls} tabular-nums`}
                        />
                      </div>
                      <div className="min-w-0">
                        <label className="mb-1 block text-[10px] font-medium text-zinc-600">Tanggal Bayar</label>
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
                      placeholder="Catatan pembayaran (opsional)"
                      className={inputCls}
                    />
                    {assetWallets.length > 0 && (
                      <div className="space-y-2">
                        <label className="flex cursor-pointer items-center gap-2 text-[11px] font-medium text-zinc-700">
                          <input
                            type="checkbox"
                            checked={affectWalletOnPay}
                            onChange={(e) => setAffectWalletOnPay(e.target.checked)}
                            className="rounded border-zinc-300 text-blue-600"
                          />
                          Catat ke Dompet (tambah saldo & simpan di riwayat saldo)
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
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setPayAmountDigits(String(remaining))}
                        className="text-[11px] font-medium text-blue-600 hover:underline"
                      >
                        Isi lunas ({formatIDR(remaining)})
                      </button>
                      <button
                        type="submit"
                        className="h-8 rounded-md bg-blue-600 px-3.5 text-xs font-medium text-white hover:bg-blue-700"
                      >
                        Simpan Pembayaran
                      </button>
                    </div>
                  </form>
                )}

                {/* Payment History */}
                {isExpanded && item.payments.length > 0 && (
                  <div className="mt-2.5 divide-y divide-zinc-100 rounded-lg border border-zinc-200 bg-zinc-50/50 px-3 py-1">
                    {item.payments.map((p) => (
                      <div key={p.id} className="flex items-center justify-between gap-2 py-1.5 text-[11px]">
                        <div className="min-w-0">
                          <span className="font-semibold text-emerald-700 tabular-nums">
                            +{formatIDR(p.amount)}
                          </span>
                          <span className="ml-1.5 text-zinc-500">{formatDateID(p.date)}</span>
                          {p.walletName && (
                            <span className="ml-1.5 rounded border border-zinc-200 bg-white px-1.5 py-0.5 text-[10px] text-zinc-600">
                              → {p.walletName}
                            </span>
                          )}
                          {p.note && <span className="ml-1.5 text-zinc-500">· {p.note}</span>}
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDeletePayment(item, p.id)}
                          className="shrink-0 rounded p-1 text-zinc-400 hover:bg-rose-50 hover:text-rose-600"
                          aria-label="Hapus pembayaran"
                        >
                          <Trash2 size={11} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

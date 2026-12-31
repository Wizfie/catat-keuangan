import {
  AlertTriangle,
  ArrowLeftRight,
  Camera,
  CheckCircle2,
  CreditCard,
  FileText,
  Loader2,
  Receipt,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useFinanceStore } from '../store/useFinanceStore';
import type { ReceiptItem, TransactionType } from '../types/finance';
import { evaluateNumericExpression } from '../utils/calculator';
import { computeBudgetStatuses, pickDefaultWallet, sortWalletsForSelect } from '../utils/financeCalc';
import { formatIDR, getCurrentTimeStr, getTodayDateStr } from '../utils/format';
import { parseReceiptFile } from '../utils/receiptParser';
import { CalculatedAmountInput } from './CalculatedAmountInput';
import { IconBadge } from './IconBadge';
import { InfoTooltip } from './InfoTooltip';
import { Select, type SelectOption } from './Select';

const WALLET_SUBTYPE_LABEL: Record<string, string> = {
  cash: 'Tunai',
  bank: 'Rekening Bank',
  ewallet: 'E-Wallet',
  savings: 'Tabungan',
  investment: 'Investasi',
  credit_card: 'Kartu Kredit',
  loan: 'Pinjaman',
  installment: 'Cicilan / PayLater',
};

interface QuickEntryPanelProps {
  onSuccess?: () => void;
  compact?: boolean;
}

export function QuickEntryPanel({ onSuccess, compact = false }: QuickEntryPanelProps) {
  const {
    wallets,
    categories,
    budgets,
    transactions,
    integration,
    addTransaction,
    addSubCategory,
    setActiveTab,
    setMobileSheetOpen,
  } = useFinanceStore();

  const activeWallets = useMemo(() => sortWalletsForSelect(wallets.filter((w) => !w.archived)), [wallets]);
  const assetWallets = useMemo(() => activeWallets.filter((w) => w.kind === 'asset'), [activeWallets]);
  const liabilityWallets = useMemo(() => activeWallets.filter((w) => w.kind === 'liability'), [activeWallets]);
  const defaultWallet = useMemo(() => pickDefaultWallet(activeWallets), [activeWallets]);

  const [txType, setTxType] = useState<TransactionType>('expense');
  const [expr, setExpr] = useState('');
  const [walletId, setWalletId] = useState(() => defaultWallet?.id ?? '');
  const [toWalletId, setToWalletId] = useState(() => {
    const defId = defaultWallet?.id;
    return (
      liabilityWallets[0]?.id ??
      activeWallets.find((w) => w.id !== defId)?.id ??
      defId ??
      ''
    );
  });

  // Keep selected wallet valid and default to Cash/Tunai after initial cloud sync
  useEffect(() => {
    if (!defaultWallet) return;
    if (!walletId || !activeWallets.some((w) => w.id === walletId)) {
      setWalletId(defaultWallet.id);
    }
  }, [activeWallets, defaultWallet, walletId]);

  useEffect(() => {
    const pool = txType === 'debt_payment' && liabilityWallets.length ? liabilityWallets : activeWallets;
    if (pool.length === 0) return;
    if (!toWalletId || !pool.some((w) => w.id === toWalletId)) {
      const fallback = pool.find((w) => w.id !== walletId) ?? pool[0];
      if (fallback) setToWalletId(fallback.id);
    }
  }, [activeWallets, liabilityWallets, toWalletId, txType, walletId]);

  const buildWalletOptions = (pool: typeof activeWallets): SelectOption[] => {
    const ordered = sortWalletsForSelect(pool);
    const hasBoth = ordered.some((w) => w.kind === 'asset') && ordered.some((w) => w.kind === 'liability');
    return ordered.map((w) => ({
      value: w.id,
      label: w.name,
      description: WALLET_SUBTYPE_LABEL[w.subType] ?? w.subType,
      trailing: (
        <span className={w.kind === 'liability' ? 'text-expense' : 'text-muted-foreground'}>
          {w.kind === 'liability' ? '-' : ''}
          {formatIDR(w.balance)}
        </span>
      ),
      icon: <IconBadge name={w.icon} color={w.color} size="xs" />,
      group: hasBoth ? (w.kind === 'asset' ? 'Aset' : 'Liabilitas') : undefined,
    }));
  };

  const walletOptions = useMemo(() => buildWalletOptions(activeWallets), [activeWallets]);
  const toWalletOptions = useMemo(
    () => buildWalletOptions(txType === 'debt_payment' && liabilityWallets.length ? liabilityWallets : activeWallets),
    [activeWallets, liabilityWallets, txType]
  );

  const filteredCategories = useMemo(
    () => categories.filter((c) => c.type === (txType === 'income' ? 'income' : 'expense')),
    [categories, txType]
  );

  const [categoryId, setCategoryId] = useState(filteredCategories[0]?.id ?? '');
  const [subCategoryId, setSubCategoryId] = useState(filteredCategories[0]?.subCategories[0]?.id ?? '');
  const [date, setDate] = useState(getTodayDateStr());
  const [time, setTime] = useState(getCurrentTimeStr());
  const [note, setNote] = useState('');
  const [merchant, setMerchant] = useState('');
  const [items, setItems] = useState<ReceiptItem[]>([]);
  const [receiptMeta, setReceiptMeta] = useState<{ fileName?: string; mimeType?: string; summary?: string }>();
  const [source, setSource] = useState<'web' | 'receipt'>('web');

  const [scanning, setScanning] = useState(false);
  const [scanStatus, setScanStatus] = useState<string>('');
  const [quickSubName, setQuickSubName] = useState('');
  const [showQuickSub, setShowQuickSub] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err' | 'warn'; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const selectedCategory = useMemo(
    () => filteredCategories.find((c) => c.id === categoryId) ?? filteredCategories[0],
    [filteredCategories, categoryId]
  );

  const evalAmount = evaluateNumericExpression(expr);
  const numericAmount = evalAmount.valid ? evalAmount.value : 0;

  const liveBudgetWarning = useMemo(() => {
    if (txType !== 'expense' || numericAmount <= 0 || !selectedCategory) return null;
    const monthKey = date.slice(0, 7);
    const statuses = computeBudgetStatuses(budgets, transactions, categories, monthKey);
    const relevant = statuses.filter(
      (s) =>
        s.budget.categoryId === 'ALL' ||
        (s.budget.categoryId === selectedCategory.id &&
          (!s.budget.subCategoryId || s.budget.subCategoryId === subCategoryId))
    );
    for (const st of relevant) {
      const nextSpent = st.spent + numericAmount;
      const nextPct = st.budget.limit > 0 ? Math.round((nextSpent / st.budget.limit) * 100) : 0;
      if (nextPct >= 100) {
        return {
          level: 'danger' as const,
          label: st.subCategoryName ? `${st.categoryName} / ${st.subCategoryName}` : st.categoryName,
          nextPct,
          limit: st.budget.limit,
          nextSpent,
        };
      }
      if (nextPct >= st.budget.alertThreshold) {
        return {
          level: 'warning' as const,
          label: st.subCategoryName ? `${st.categoryName} / ${st.subCategoryName}` : st.categoryName,
          nextPct,
          limit: st.budget.limit,
          nextSpent,
        };
      }
    }
    return null;
  }, [txType, numericAmount, selectedCategory, subCategoryId, date, budgets, transactions, categories]);

  const switchType = (next: TransactionType) => {
    setTxType(next);
    setFeedback(null);
    if (next === 'income' || next === 'expense') {
      const pool = categories.filter((c) => c.type === next);
      if (pool[0]) {
        setCategoryId(pool[0].id);
        setSubCategoryId(pool[0].subCategories[0]?.id ?? '');
      }
    }
    if (next === 'debt_payment') {
      const from = defaultWallet ?? assetWallets[0];
      if (from) setWalletId(from.id);
      if (liabilityWallets[0]) setToWalletId(liabilityWallets[0].id);
    } else if (next === 'transfer') {
      const from = defaultWallet ?? activeWallets[0];
      if (from) setWalletId(from.id);
      const other = activeWallets.find((w) => w.id !== from?.id);
      if (other) setToWalletId(other.id);
    }
  };

  const handleReceiptUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setScanning(true);
    setScanStatus('Menyiapkan...');
    setFeedback(null);

    try {
      const parsed = await parseReceiptFile(file, {
        geminiApiKey: integration.geminiApiKey,
        integration,
        wallets: activeWallets,
        categories,
        onProgress: (pct, status) => setScanStatus(pct > 0 ? `${status} ${pct}%` : status),
      });

      setTxType(parsed.type);
      if (parsed.totalAmount > 0) setExpr(String(parsed.totalAmount));
      if (parsed.walletId) setWalletId(parsed.walletId);
      if (parsed.categoryId) setCategoryId(parsed.categoryId);
      if (parsed.subCategoryId) setSubCategoryId(parsed.subCategoryId);
      setDate(parsed.date);
      setTime(parsed.time);
      setMerchant(parsed.merchant);
      setNote(parsed.note);
      setItems(parsed.items);
      setSource('receipt');
      setReceiptMeta({
        fileName: parsed.fileName,
        mimeType: parsed.mimeType,
        summary: `${parsed.merchant} (${parsed.items.length} item)`,
      });

      const engineLabel =
        parsed.engineLabel ??
        (parsed.engine === 'gemini'
          ? 'AI Gemini'
          : parsed.engine === 'deepseek'
            ? 'AI DeepSeek'
            : parsed.engine === 'tesseract-ocr'
              ? 'OCR Lokal (Tesseract.js)'
              : 'Parser Lokal');

      setFeedback({
        kind: parsed.totalAmount > 0 ? 'ok' : 'warn',
        text:
          parsed.totalAmount > 0
            ? `Screenshot dibaca via ${engineLabel} (${parsed.merchant} • ${formatIDR(parsed.totalAmount)}). Silakan cek & simpan.`
            : `Screenshot diproses via ${engineLabel}, namun nominal belum terbaca jelas. Silakan isi manual.`,
      });
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Gagal membaca gambar screenshot.',
      });
    } finally {
      setScanning(false);
      setScanStatus('');
      e.target.value = '';
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!evalAmount.valid || evalAmount.value <= 0) {
      setFeedback({ kind: 'err', text: 'Masukkan nominal yang valid lebih dari 0.' });
      return;
    }
    const effectiveWalletId = walletId || defaultWallet?.id || activeWallets[0]?.id;
    if (!effectiveWalletId) {
      setFeedback({ kind: 'err', text: 'Buat minimal 1 dompet terlebih dahulu.' });
      return;
    }

    if ((txType === 'transfer' || txType === 'debt_payment') && (!toWalletId || toWalletId === effectiveWalletId)) {
      setFeedback({ kind: 'err', text: 'Pilih dompet tujuan yang berbeda dari dompet asal.' });
      return;
    }

    const { triggeredAlerts } = addTransaction({
      type: txType,
      amount: evalAmount.value,
      walletId: effectiveWalletId,
      toWalletId: txType === 'transfer' || txType === 'debt_payment' ? toWalletId : undefined,
      categoryId: txType === 'expense' || txType === 'income' ? selectedCategory?.id : undefined,
      subCategoryId: txType === 'expense' || txType === 'income' ? subCategoryId || undefined : undefined,
      date,
      time,
      note:
        note.trim() ||
        merchant.trim() ||
        (txType === 'transfer'
          ? 'Transfer antar dompet'
          : txType === 'debt_payment'
            ? 'Pembayaran liabilitas'
            : selectedCategory?.name ?? 'Transaksi'),
      merchant: merchant.trim() || undefined,
      items: items.length ? items : undefined,
      source,
      receiptMeta,
    });

    setExpr('');
    setNote('');
    setMerchant('');
    setItems([]);
    setReceiptMeta(undefined);
    setSource('web');
    setTime(getCurrentTimeStr());

    if (triggeredAlerts.length > 0) {
      setFeedback({
        kind: 'warn',
        text: `Tersimpan. ${triggeredAlerts[0].title}: ${triggeredAlerts[0].message}`,
      });
    } else {
      setFeedback({
        kind: 'ok',
        text: `Transaksi ${formatIDR(evalAmount.value)} tersimpan.`,
      });
    }

    onSuccess?.();
  };

  const accentClass =
    txType === 'income'
      ? 'text-income'
      : txType === 'expense'
        ? 'text-expense'
        : 'text-primary';

  const inputCls =
    'h-9 w-full rounded-md border border-input bg-card px-3 text-xs font-medium text-foreground shadow-2xs outline-none transition focus:border-primary focus:ring-2 focus:ring-ring/15';

  return (
    <form onSubmit={handleSubmit} className="min-w-0 max-w-full space-y-3 overflow-x-clip">
      {/* Segmented Tabs (shadcn style) */}
      <div className="grid grid-cols-4 gap-1 rounded-lg bg-muted p-1">
        {(
          [
            { id: 'expense', label: 'Keluar', icon: TrendingDown, active: 'bg-card text-expense shadow-2xs' },
            { id: 'income', label: 'Masuk', icon: TrendingUp, active: 'bg-card text-income shadow-2xs' },
            { id: 'transfer', label: 'Transfer', icon: ArrowLeftRight, active: 'bg-card text-primary shadow-2xs' },
            { id: 'debt_payment', label: 'Utang', icon: CreditCard, active: 'bg-card text-warning shadow-2xs' },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const isActive = txType === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => switchType(tab.id)}
              className={`flex items-center justify-center gap-1 rounded-md py-1.5 text-[11px] font-medium transition ${
                isActive ? tab.active : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <Icon size={13} />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Minimalist Receipt Scanner Row */}
      <div className="flex items-center justify-between gap-2 rounded-lg border border-dashed border-input bg-muted/70 px-3 py-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-info-border bg-info-soft text-info">
            {scanning ? <Loader2 size={14} className="animate-spin" /> : <Camera size={14} />}
          </span>
          <div className="flex items-center gap-1.5 min-w-0">
            <p className="truncate text-xs font-medium text-foreground">Scan Screenshot</p>
            <InfoTooltip
              align="left"
              text="Upload screenshot bukti transfer/pembayaran (PNG/JPG/WebP). Saat login Supabase otomatis memakai AI server (Gemini → DeepSeek), atau OCR lokal gratis Tesseract.js jika offline."
            />
          </div>
        </div>
        <button
          type="button"
          disabled={scanning}
          onClick={() => fileInputRef.current?.click()}
          className="h-7 shrink-0 rounded-md border border-border bg-card px-2.5 text-[11px] font-medium text-card-foreground shadow-2xs transition hover:bg-muted hover:text-foreground disabled:opacity-60"
        >
          {scanning ? scanStatus || 'Membaca...' : 'Pilih Gambar'}
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          onChange={handleReceiptUpload}
          className="hidden"
        />
      </div>

      {/* Calculated Numeric Input */}
      <CalculatedAmountInput
        expression={expr}
        onChangeExpression={setExpr}
        accentClass={accentClass}
        defaultOpenKeypad={!compact}
      />

      {liveBudgetWarning && (
        <div
          className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-xs ${
            liveBudgetWarning.level === 'danger'
              ? 'border-expense-border bg-expense-soft text-expense-soft-foreground'
              : 'border-warning-border bg-warning-soft text-warning-soft-foreground'
          }`}
        >
          <AlertTriangle size={14} className="mt-0.5 shrink-0" />
          <div>
            <span className="font-semibold">
              {liveBudgetWarning.level === 'danger' ? 'Melampaui batas budget:' : 'Mendekati batas:'}
            </span>{' '}
            {liveBudgetWarning.label} ({liveBudgetWarning.nextPct}% · {formatIDR(liveBudgetWarning.nextSpent)} /{' '}
            {formatIDR(liveBudgetWarning.limit)}).
          </div>
        </div>
      )}

      {/* Wallets */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div className={txType === 'transfer' || txType === 'debt_payment' ? '' : 'sm:col-span-2'}>
          <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
            {txType === 'transfer' || txType === 'debt_payment' ? 'Dari Dompet' : 'Dompet'}
          </label>
          <Select
            value={walletId}
            onChange={setWalletId}
            options={walletOptions}
            placeholder="Pilih dompet"
            ariaLabel={txType === 'transfer' || txType === 'debt_payment' ? 'Dari Dompet' : 'Dompet'}
            menuMinWidth={250}
            renderValue={(opt) => (
              <span className="flex min-w-0 flex-1 items-center justify-between gap-2">
                <span className="flex min-w-0 items-center gap-2">
                  {opt.icon}
                  <span className="truncate">{opt.label}</span>
                </span>
                {!(txType === 'transfer' || txType === 'debt_payment') && opt.trailing && (
                  <span className="shrink-0 text-[11px] font-medium tabular-nums">{opt.trailing}</span>
                )}
              </span>
            )}
          />
        </div>

        {(txType === 'transfer' || txType === 'debt_payment') && (
          <div>
            <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
              {txType === 'debt_payment' ? 'Liabilitas Dibayar' : 'Ke Dompet'}
            </label>
            <Select
              value={toWalletId}
              onChange={setToWalletId}
              options={toWalletOptions}
              placeholder="Pilih tujuan"
              ariaLabel={txType === 'debt_payment' ? 'Liabilitas Dibayar' : 'Ke Dompet'}
              menuMinWidth={250}
              align="end"
            />
          </div>
        )}
      </div>

      {/* Category & Sub-Category */}
      {(txType === 'expense' || txType === 'income') && (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label className="text-[11px] font-medium text-muted-foreground">Kategori</label>
            <button
              type="button"
              onClick={() => {
                setMobileSheetOpen(false);
                setActiveTab('categories');
              }}
              className="text-[11px] font-medium text-primary hover:underline"
            >
              Kelola Kategori
            </button>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {filteredCategories.map((cat) => {
              const active = selectedCategory?.id === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => {
                    setCategoryId(cat.id);
                    setSubCategoryId(cat.subCategories[0]?.id ?? '');
                  }}
                  className={`flex items-center gap-2 rounded-lg border px-2 py-1.5 text-left text-xs font-medium transition ${
                    active
                      ? 'border-primary bg-primary-soft/50 text-primary-soft-foreground'
                      : 'border-border bg-card text-card-foreground hover:bg-muted'
                  }`}
                >
                  <IconBadge name={cat.icon} color={cat.color} size="sm" />
                  <span className="truncate">{cat.name}</span>
                </button>
              );
            })}
          </div>

          {selectedCategory && (
            <div>
              <div className="mb-1 flex items-center justify-between">
                <label className="text-[11px] font-medium text-muted-foreground">Sub-Kategori</label>
                <button
                  type="button"
                  onClick={() => setShowQuickSub((v) => !v)}
                  className="text-[11px] font-medium text-primary hover:underline"
                >
                  {showQuickSub ? 'Batal' : '+ Tambah Sub'}
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {selectedCategory.subCategories.map((sub) => {
                  const active = subCategoryId === sub.id;
                  return (
                    <button
                      key={sub.id}
                      type="button"
                      onClick={() => setSubCategoryId(sub.id)}
                      className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition ${
                        active
                          ? 'border-primary bg-primary text-primary-foreground'
                          : 'border-border bg-card text-card-foreground hover:bg-muted'
                      }`}
                    >
                      {sub.name}
                    </button>
                  );
                })}
              </div>
              {showQuickSub && (
                <div className="mt-2 flex gap-1.5">
                  <input
                    type="text"
                    value={quickSubName}
                    onChange={(e) => setQuickSubName(e.target.value)}
                    placeholder={`Sub baru untuk ${selectedCategory.name}...`}
                    className={inputCls}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!quickSubName.trim()) return;
                      addSubCategory(selectedCategory.id, quickSubName);
                      setQuickSubName('');
                      setShowQuickSub(false);
                    }}
                    className="h-9 shrink-0 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary-hover"
                  >
                    Tambah
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Date, Time & Note */}
      <div className="grid grid-cols-2 gap-2">
        <div className="min-w-0">
          <label className="mb-1 block text-[11px] font-medium text-muted-foreground">Tanggal</label>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={`${inputCls} min-w-0 max-w-full appearance-none`} />
        </div>
        <div className="min-w-0">
          <label className="mb-1 block text-[11px] font-medium text-muted-foreground">Jam</label>
          <input type="time" value={time} onChange={(e) => setTime(e.target.value)} className={`${inputCls} min-w-0 max-w-full appearance-none`} />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <input
          type="text"
          value={merchant}
          onChange={(e) => setMerchant(e.target.value)}
          placeholder="Merchant / Toko (opsional)"
          className={inputCls}
        />
        <input
          type="text"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Catatan..."
          className={inputCls}
        />
      </div>

      {items.length > 0 && (
        <div className="rounded-lg border border-border bg-muted/70 p-2.5 text-xs">
          <div className="mb-1.5 flex items-center justify-between font-medium text-card-foreground">
            <span className="inline-flex items-center gap-1">
              <Receipt size={13} /> Item Struk ({items.length})
            </span>
            <button type="button" onClick={() => setItems([])} className="text-[11px] text-expense hover:underline">
              Hapus
            </button>
          </div>
          <ul className="space-y-1 text-muted-foreground">
            {items.map((it, idx) => (
              <li key={idx} className="flex justify-between gap-2">
                <span className="truncate">
                  {it.qty}× {it.name}
                </span>
                <span className="font-medium tabular-nums">{formatIDR(it.price)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {feedback && (
        <div
          className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-xs ${
            feedback.kind === 'ok'
              ? 'border-income-border bg-income-soft text-income-soft-foreground'
              : feedback.kind === 'warn'
                ? 'border-warning-border bg-warning-soft text-warning-soft-foreground'
                : 'border-expense-border bg-expense-soft text-expense-soft-foreground'
          }`}
        >
          {feedback.kind === 'ok' ? (
            <CheckCircle2 size={14} className="mt-0.5 shrink-0" />
          ) : feedback.kind === 'warn' ? (
            <FileText size={14} className="mt-0.5 shrink-0" />
          ) : (
            <AlertTriangle size={14} className="mt-0.5 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      <div className="sticky bottom-0 z-10 -mx-1 border-t border-border-subtle bg-card/95 px-1 pb-1 pt-2.5 backdrop-blur-xs">
        <button
          type="submit"
          className="h-10 w-full rounded-md bg-primary text-xs font-semibold text-primary-foreground shadow-2xs transition hover:bg-primary-hover active:scale-[0.99]"
        >
          Simpan Transaksi {numericAmount > 0 ? `· ${formatIDR(numericAmount)}` : ''}
        </button>
      </div>
    </form>
  );
}

import {
  AlertTriangle,
  ArrowRight,
  BriefcaseBusiness,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Cloud,
  Loader2,
  Lock,
  RefreshCw,
  RotateCcw,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { InfoTooltip } from '../components/InfoTooltip';
import { Select } from '../components/Select';
import {
  computeReceivablesSummary,
  loadReceivables,
  syncReceivablesWithCloud,
} from '../services/receivablesSync';
import {
  deleteBusinessClosingFromCloud,
  syncBusinessClosingsWithCloud,
  upsertBusinessClosingToCloud,
} from '../services/businessReviewSync';
import {
  USER_SETTINGS_UPDATED_EVENT,
  upsertUserSettingsToCloud,
  type CloudUserSettings,
} from '../services/userSettingsSync';
import { recordWalletBalanceLog } from '../services/walletBalanceLogSync';
import { useFinanceStore } from '../store/useFinanceStore';
import {
  buildClosingRecord,
  computeBusinessReview,
  createEmptyBusinessDraft,
  formatPeriodFullID,
  formatPeriodShortID,
  loadBusinessClosings,
  loadBusinessDraft,
  loadBusinessReviewSettings,
  saveBusinessClosings,
  saveBusinessDraft,
  saveBusinessReviewSettings,
  shiftPeriodKey,
  type BusinessClosingRecord,
  type BusinessReviewDraft,
  type BusinessReviewSettings,
} from '../utils/businessReview';
import { formatCompactIDR, formatIDR, getCurrentPeriodMonthKey } from '../utils/format';

function parseNullableAmount(raw: string, allowNegative = false): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const isNeg = allowNegative && trimmed.startsWith('-');
  const digits = trimmed.replace(/\D/g, '');
  if (!digits) return isNeg ? null : null;
  const val = Number(digits);
  if (!Number.isFinite(val)) return null;
  const rounded = Math.round(val);
  return isNeg && rounded !== 0 ? -rounded : rounded;
}

function MoneyInput({
  label,
  tooltip,
  badge,
  value,
  onChange,
  placeholder = '0',
  allowNegative = false,
  highlightEmpty = false,
  quickAction,
}: {
  label: string;
  tooltip?: string;
  badge?: string;
  value: number | null;
  onChange: (next: number | null) => void;
  placeholder?: string;
  allowNegative?: boolean;
  highlightEmpty?: boolean;
  quickAction?: { label: string; onClick: () => void };
}) {
  const [negPrefix, setNegPrefix] = useState(false);
  const isEmpty = value === null;
  const isNegative = (value ?? 0) < 0;

  const displayText =
    negPrefix && value === null
      ? '-'
      : value === null
        ? ''
        : value < 0
          ? `-${Math.abs(value).toLocaleString('id-ID')}`
          : value.toLocaleString('id-ID');

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1">
          <label className="truncate text-[11px] font-medium text-foreground">{label}</label>
          {tooltip && <InfoTooltip align="left" text={tooltip} />}
          {badge && (
            <span className="shrink-0 rounded border border-primary-soft-border bg-primary-soft px-1.5 py-0.2 text-[9.5px] font-medium text-primary-soft-foreground">
              {badge}
            </span>
          )}
        </div>
        {quickAction && (
          <button
            type="button"
            onClick={() => {
              setNegPrefix(false);
              quickAction.onClick();
            }}
            className="shrink-0 text-[10px] font-medium text-primary hover:underline"
          >
            {quickAction.label}
          </button>
        )}
      </div>
      <div className="relative">
        <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[11px] font-medium text-subtle-foreground">
          Rp
        </span>
        <input
          type="text"
          inputMode={allowNegative ? 'text' : 'numeric'}
          value={displayText}
          onChange={(e) => {
            const raw = e.target.value;
            if (allowNegative && raw.trim() === '-') {
              setNegPrefix(true);
              onChange(null);
              return;
            }
            setNegPrefix(false);
            onChange(parseNullableAmount(raw, allowNegative));
          }}
          placeholder={placeholder}
          className={`h-9 w-full rounded-md border pl-8 pr-2.5 text-right text-xs font-semibold tabular-nums outline-none transition focus:border-primary focus:ring-2 focus:ring-ring/15 ${
            highlightEmpty && isEmpty
              ? 'border-warning-border bg-warning-soft/50 text-foreground placeholder:text-subtle-foreground'
              : isNegative
                ? 'border-expense-border bg-expense-soft/40 text-expense'
                : 'border-input bg-card text-foreground'
          }`}
        />
      </div>
    </div>
  );
}

export function BusinessReviewView() {
  const { wallets, monthCutoffDay, updateWallet } = useFinanceStore();

  const defaultPeriod = getCurrentPeriodMonthKey(new Date(), monthCutoffDay);
  const [subTab, setSubTab] = useState<'input' | 'trend'>('input');
  const [draft, setDraft] = useState<BusinessReviewDraft>(() => loadBusinessDraft(defaultPeriod));
  const [settings, setSettings] = useState<BusinessReviewSettings>(() =>
    loadBusinessReviewSettings()
  );
  const [closings, setClosings] = useState<BusinessClosingRecord[]>(() => loadBusinessClosings());
  const [cloudBusy, setCloudBusy] = useState(false);
  const [cloudInfo, setCloudInfo] = useState<{ connected: boolean; text: string }>({
    connected: false,
    text: 'Lokal saja',
  });
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirmCloseOpen, setConfirmCloseOpen] = useState(false);

  const [openBizReceivables, setOpenBizReceivables] = useState<{ total: number; count: number }>(
    () => {
      const s = computeReceivablesSummary(loadReceivables());
      return { total: s.businessOpen, count: s.businessOpenCount };
    }
  );

  // Track which fields were manually edited so auto-sync never stomps user edits
  const touchedFieldsRef = useRef<Set<keyof BusinessReviewDraft>>(new Set());
  const didInitialAutoFillRef = useRef(false);

  // Active wallets (assets + liabilities)
  const assetWallets = useMemo(
    () => wallets.filter((w) => w.kind === 'asset' && !w.archived),
    [wallets]
  );
  const includedAssetWallets = useMemo(
    () => assetWallets.filter((w) => w.includeInNetWorth !== false),
    [assetWallets]
  );
  const liabilityWallets = useMemo(
    () => wallets.filter((w) => w.kind === 'liability' && !w.archived),
    [wallets]
  );

  const [syncBusinessOnClose, setSyncBusinessOnClose] = useState(true);
  const [addPendingSalaryToPersonal, setAddPendingSalaryToPersonal] = useState(true);
  const [zeroLiabilitiesOnClose, setZeroLiabilitiesOnClose] = useState(false);

  // Resolve Business & Personal wallet IDs once loaded
  useEffect(() => {
    if (assetWallets.length === 0) return;
    const hasBiz = assetWallets.some((w) => w.id === settings.businessWalletId);
    const hasPers = assetWallets.some((w) => w.id === settings.personalWalletId);
    if (hasBiz && hasPers) return;

    const biz =
      (hasBiz ? assetWallets.find((w) => w.id === settings.businessWalletId) : undefined) ??
      assetWallets.find((w) => /bisnis|bussines|business|usaha/i.test(w.name)) ??
      assetWallets.find((w) => !/tunai|cash|pribadi|tabungan/i.test(w.name)) ??
      assetWallets[0];

    const pers =
      (hasPers ? assetWallets.find((w) => w.id === settings.personalWalletId) : undefined) ??
      assetWallets.find((w) => w.id !== biz.id && /tunai|cash|pribadi/i.test(w.name)) ??
      assetWallets.find((w) => w.id !== biz.id && w.includeInNetWorth !== false) ??
      assetWallets[0];

    const next: BusinessReviewSettings = {
      ...settings,
      businessWalletId: biz.id,
      personalWalletId: pers.id,
    };
    setSettings(next);
    saveBusinessReviewSettings(next);
  }, [assetWallets, settings]);

  // Persist draft & settings locally + listen for remote settings sync
  useEffect(() => {
    saveBusinessDraft(draft);
  }, [draft]);

  useEffect(() => {
    const onRemoteSettings = (ev: Event) => {
      const detail = (ev as CustomEvent<CloudUserSettings>).detail;
      if (detail?.businessSettings) {
        setSettings(detail.businessSettings);
      }
    };
    window.addEventListener(USER_SETTINGS_UPDATED_EVENT, onRemoteSettings);
    return () => window.removeEventListener(USER_SETTINGS_UPDATED_EVENT, onRemoteSettings);
  }, []);

  const updateSettings = (patch: Partial<BusinessReviewSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      saveBusinessReviewSettings(next);
      void upsertUserSettingsToCloud({ businessSettings: next });
      return next;
    });
  };

  // Compute live auto-fill values from Wallets, Liabilities, Receivables, and Prior Closing
  const autoValues = useMemo(() => {
    const bizWallet = assetWallets.find((w) => w.id === settings.businessWalletId);
    const persWallet = assetWallets.find((w) => w.id === settings.personalWalletId);
    const prevClosing = closings.find(
      (c) => c.periodKey === shiftPeriodKey(draft.periodKey, -1)
    );

    const includedTotalCash = Math.round(
      includedAssetWallets.reduce((sum, w) => sum + (Number(w.balance) || 0), 0)
    );
    const ccTotal = Math.round(
      liabilityWallets
        .filter((w) => w.subType === 'credit_card' || w.subType === 'installment')
        .reduce((sum, w) => sum + Math.max(0, Number(w.balance) || 0), 0)
    );
    const loanTotal = Math.round(
      liabilityWallets
        .filter((w) => w.subType === 'loan')
        .reduce((sum, w) => sum + Math.max(0, Number(w.balance) || 0), 0)
    );

    const personalBalance = persWallet ? Math.round(Number(persWallet.balance) || 0) : 0;
    const businessPrior =
      bizWallet && bizWallet.balance !== 0
        ? Math.round(Number(bizWallet.balance) || 0)
        : prevClosing?.netBusinessPosition ?? 0;

    return {
      includedTotalCash,
      personalBalance,
      ccTotal,
      loanTotal,
      receivablesTotal: openBizReceivables.total,
      businessPrior,
    };
  }, [
    assetWallets,
    includedAssetWallets,
    liabilityWallets,
    settings.businessWalletId,
    settings.personalWalletId,
    closings,
    draft.periodKey,
    openBizReceivables.total,
  ]);

  // Auto-populate untouched fields on mount & when receivables/wallets finish loading
  useEffect(() => {
    if (assetWallets.length === 0) return;
    if (!settings.businessWalletId || !settings.personalWalletId) return;

    const touched = touchedFieldsRef.current;
    setDraft((prev) => {
      const next = { ...prev };
      let changed = false;

      const assignIfUntouched = (key: keyof BusinessReviewDraft, val: number) => {
        if (touched.has(key)) return;
        if (!didInitialAutoFillRef.current || next[key] !== val) {
          (next as Record<string, unknown>)[key] = val;
          changed = true;
        }
      };

      assignIfUntouched('remainingPersonalBalance', autoValues.personalBalance);
      assignIfUntouched('ccDue', autoValues.ccTotal);
      assignIfUntouched('businessDebt', autoValues.loanTotal);
      assignIfUntouched('receivables', autoValues.receivablesTotal);
      assignIfUntouched('priorCapital', autoValues.businessPrior);

      didInitialAutoFillRef.current = true;
      return changed ? next : prev;
    });
  }, [assetWallets.length, settings.businessWalletId, settings.personalWalletId, autoValues]);

  // Sync open business receivables from cloud on mount
  useEffect(() => {
    let active = true;
    void syncReceivablesWithCloud(loadReceivables()).then((res) => {
      if (!active) return;
      const s = computeReceivablesSummary(res.items);
      setOpenBizReceivables({ total: s.businessOpen, count: s.businessOpenCount });
    });
    return () => {
      active = false;
    };
  }, []);

  const handleSyncCloud = useCallback(async (local?: BusinessClosingRecord[]) => {
    setCloudBusy(true);
    const res = await syncBusinessClosingsWithCloud(local ?? loadBusinessClosings());
    setClosings(res.records);
    setCloudInfo({
      connected: res.ok,
      text: res.ok ? 'Cloud Sync Aktif' : res.cloudEmail ? 'Gagal sync' : 'Lokal saja',
    });
    setCloudBusy(false);
    return res;
  }, []);

  useEffect(() => {
    void handleSyncCloud();
  }, [handleSyncCloud]);

  const calc = useMemo(() => computeBusinessReview(draft), [draft]);
  const nextPeriodKey = shiftPeriodKey(draft.periodKey, 1);

  const patchDraft = (patch: Partial<BusinessReviewDraft>, markTouched = true) => {
    if (markTouched) {
      for (const k of Object.keys(patch) as Array<keyof BusinessReviewDraft>) {
        if (k !== 'periodKey') touchedFieldsRef.current.add(k);
      }
    }
    setDraft((prev) => ({ ...prev, ...patch }));
  };

  const handleRefreshAutoFields = () => {
    const s = computeReceivablesSummary(loadReceivables());
    setOpenBizReceivables({ total: s.businessOpen, count: s.businessOpenCount });
    touchedFieldsRef.current.clear();
    setDraft((prev) => ({
      ...prev,
      remainingPersonalBalance: autoValues.personalBalance,
      ccDue: autoValues.ccTotal,
      businessDebt: autoValues.loanTotal,
      receivables: s.businessOpen,
      priorCapital: autoValues.businessPrior,
    }));
    setFeedback({
      ok: true,
      text: 'Sisa Dompet Pribadi, CC/PayLater, Hutang, Piutang Usaha, dan Uang Bisnis Sebelumnya diperbarui otomatis.',
    });
  };

  const handleCloseBook = async () => {
    const record = buildClosingRecord(draft);
    const nextClosings = saveBusinessClosings([record, ...closings]);
    setClosings(nextClosings);

    // Remember last used salary amount for 1-click fill next month
    if (calc.pendingSalary > 0) {
      updateSettings({ lastSalaryAmount: calc.pendingSalary });
    }

    const closingNote = `Tutup buku ${formatPeriodFullID(record.periodKey)}`;

    // 1. Update Business Wallet -> Uang Bisnis Baru (Bersih)
    if (syncBusinessOnClose && settings.businessWalletId) {
      const bw = assetWallets.find((w) => w.id === settings.businessWalletId);
      if (bw) {
        const nextBizBal = record.netBusinessPosition;
        updateWallet(bw.id, { balance: nextBizBal });
        recordWalletBalanceLog({
          walletId: bw.id,
          walletName: bw.name,
          previousBalance: bw.balance,
          newBalance: nextBizBal,
          source: 'business_closing',
          note: `${closingNote} (Uang Bisnis Baru)`,
        });
      }
    }

    // 2. If pending tgl 26 salary was deducted, optionally add it to Personal Wallet (continuing from current/minus balance!)
    let nextPersonalBal = autoValues.personalBalance;
    if (addPendingSalaryToPersonal && calc.pendingSalary > 0 && settings.personalWalletId) {
      const pw = assetWallets.find((w) => w.id === settings.personalWalletId);
      if (pw) {
        nextPersonalBal = Math.round(pw.balance) + calc.pendingSalary;
        updateWallet(pw.id, { balance: nextPersonalBal });
        recordWalletBalanceLog({
          walletId: pw.id,
          walletName: pw.name,
          previousBalance: pw.balance,
          newBalance: nextPersonalBal,
          source: 'business_closing',
          note: `${closingNote} (+Gaji Tgl 26)`,
        });
      }
    }

    // 3. Optionally zero out paid CC / PayLater liability wallets
    if (zeroLiabilitiesOnClose) {
      for (const lw of liabilityWallets) {
        if (lw.balance !== 0) {
          updateWallet(lw.id, { balance: 0 });
          recordWalletBalanceLog({
            walletId: lw.id,
            walletName: lw.name,
            previousBalance: lw.balance,
            newBalance: 0,
            source: 'business_closing',
            note: `${closingNote} (lunas CC/PayLater)`,
          });
        }
      }
    }

    const cloudRes = await upsertBusinessClosingToCloud(record);
    if (cloudRes.ok) {
      setCloudInfo({ connected: true, text: 'Cloud Sync Aktif' });
    }

    // Prepare next period cleanly
    touchedFieldsRef.current.clear();
    setDraft({
      ...createEmptyBusinessDraft(nextPeriodKey),
      remainingPersonalBalance: nextPersonalBal,
      receivables: openBizReceivables.total,
      ccDue: zeroLiabilitiesOnClose ? 0 : autoValues.ccTotal,
      businessDebt: zeroLiabilitiesOnClose ? 0 : autoValues.loanTotal,
      priorCapital: record.netBusinessPosition,
    });
    setConfirmCloseOpen(false);
    setFeedback({
      ok: true,
      text: `Tutup buku ${formatPeriodFullID(record.periodKey)} selesai! Uang Bisnis Baru ${formatIDR(record.netBusinessPosition)}, Laba ${formatIDR(record.profit)}. Periode lanjut ke ${formatPeriodFullID(nextPeriodKey)}.${
        !cloudRes.ok && cloudInfo.connected ? ` (Warning cloud: ${cloudRes.message})` : ''
      }`,
    });
  };

  const handleLoadClosingToDraft = (rec: BusinessClosingRecord) => {
    touchedFieldsRef.current = new Set([
      'totalCash',
      'remainingPersonalBalance',
      'pendingSalary',
      'receivables',
      'ccDue',
      'businessDebt',
      'priorCapital',
    ]);
    setDraft({
      periodKey: rec.periodKey,
      totalCash: rec.totalCash,
      remainingPersonalBalance: rec.remainingPersonalBalance,
      pendingSalary: rec.salaryIncome,
      receivables: rec.receivables,
      ccDue: rec.ccDue + rec.ccAfterCutoff,
      businessDebt: rec.businessDebt,
      priorCapital: rec.priorCapital,
    });
    setSubTab('input');
    setFeedback({
      ok: true,
      text: `Arsip tutup buku ${formatPeriodFullID(rec.periodKey)} dimuat ke editor.`,
    });
  };

  const handleDeleteClosing = async (rec: BusinessClosingRecord) => {
    if (!window.confirm(`Hapus riwayat tutup buku ${formatPeriodFullID(rec.periodKey)}?`)) return;
    const next = saveBusinessClosings(closings.filter((c) => c.id !== rec.id));
    setClosings(next);
    await deleteBusinessClosingFromCloud(rec.id);
    setFeedback({
      ok: true,
      text: `Riwayat ${formatPeriodFullID(rec.periodKey)} dihapus.`,
    });
  };

  const chartData = useMemo(() => {
    const ordered = [...closings]
      .sort((a, b) => a.periodKey.localeCompare(b.periodKey))
      .slice(-24);
    return ordered.map((c) => ({
      name: formatPeriodShortID(c.periodKey),
      kasUsaha: c.pureBusinessCash,
      piutang: c.receivables,
      kewajiban: c.totalLiabilities,
      laba: c.profit,
      posisiBersih: c.netBusinessPosition,
    }));
  }, [closings]);

  const businessWallet = assetWallets.find((w) => w.id === settings.businessWalletId);
  const personalWallet = assetWallets.find((w) => w.id === settings.personalWalletId);
  const businessWalletName = businessWallet?.name ?? 'BUSSINES';
  const personalWalletName = personalWallet?.name ?? 'Cash';
  const hasLiabilityBalance = liabilityWallets.some((w) => w.balance > 0);

  return (
    <div className="space-y-4">
      {/* Header & Mode Switcher */}
      <section className="rounded-xl border border-border bg-card p-4 shadow-2xs sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
              <BriefcaseBusiness size={17} />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <h2 className="text-base font-semibold tracking-tight text-foreground">
                  Rekap Usaha Bulanan
                </h2>
                <InfoTooltip
                  align="left"
                  text="Uang Bisnis Baru = Total Uang Semua Tempat − Sisa Dompet Pribadi − Gaji Tgl 26 (jika belum masuk dompet) − CC/PayLater − Hutang Usaha + Piutang Pelanggan. Keuntungan = Uang Bisnis Baru − Uang Bisnis Sebelumnya."
                />
              </div>
              <p className="truncate text-[11px] text-muted-foreground">
                Pisahkan uang bisnis & pribadi · Saldo bisnis diperbarui saat Tutup Buku
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] font-medium ${
                cloudInfo.connected
                  ? 'border-income-border bg-income-soft text-income-soft-foreground'
                  : 'border-border bg-muted text-muted-foreground'
              }`}
            >
              <Cloud size={12} /> {cloudInfo.text}
            </span>
            <button
              type="button"
              disabled={cloudBusy}
              onClick={() =>
                void handleSyncCloud(closings).then((res) =>
                  setFeedback({ ok: res.ok, text: res.message })
                )
              }
              className="inline-flex h-8 items-center gap-1 rounded-md border border-border bg-card px-2.5 text-xs font-medium text-foreground hover:bg-muted disabled:opacity-50"
            >
              {cloudBusy ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
              Sync
            </button>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2.5 border-t border-border-subtle pt-3.5">
          <div className="inline-flex rounded-md bg-muted p-0.5 text-xs font-medium">
            <button
              type="button"
              onClick={() => setSubTab('input')}
              className={`rounded-sm px-3 py-1.5 transition ${
                subTab === 'input'
                  ? 'bg-card text-foreground shadow-2xs'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              Input & Rekap
            </button>
            <button
              type="button"
              onClick={() => setSubTab('trend')}
              className={`rounded-sm px-3 py-1.5 transition ${
                subTab === 'trend'
                  ? 'bg-card text-foreground shadow-2xs'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              Tren & Riwayat ({closings.length})
            </button>
          </div>

          {subTab === 'input' && (
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center rounded-md border border-border bg-card p-0.5 shadow-2xs">
                <button
                  type="button"
                  onClick={() =>
                    patchDraft({ periodKey: shiftPeriodKey(draft.periodKey, -1) }, false)
                  }
                  className="flex h-7 w-7 items-center justify-center rounded-sm text-muted-foreground hover:bg-muted hover:text-foreground"
                  aria-label="Bulan sebelumnya"
                >
                  <ChevronLeft size={14} />
                </button>
                <span className="min-w-[110px] px-2 text-center text-xs font-semibold text-foreground">
                  {formatPeriodFullID(draft.periodKey)}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    patchDraft({ periodKey: shiftPeriodKey(draft.periodKey, 1) }, false)
                  }
                  className="flex h-7 w-7 items-center justify-center rounded-sm text-muted-foreground hover:bg-muted hover:text-foreground"
                  aria-label="Bulan berikutnya"
                >
                  <ChevronRight size={14} />
                </button>
              </div>

              <button
                type="button"
                onClick={handleRefreshAutoFields}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-primary-soft-border bg-primary-soft px-3 text-xs font-medium text-primary-soft-foreground hover:bg-primary-soft/80"
              >
                <RotateCcw size={13} /> Segarkan Otomatis
              </button>
            </div>
          )}
        </div>

        {feedback && (
          <div
            className={`mt-3 rounded-lg border px-3 py-2 text-xs font-medium ${
              feedback.ok
                ? 'border-income-border bg-income-soft text-income-soft-foreground'
                : 'border-expense-border bg-expense-soft text-expense-soft-foreground'
            }`}
          >
            {feedback.text}
          </div>
        )}
      </section>

      {subTab === 'input' ? (
        <>
          {/* 4-KPI Summary Strip */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[
              {
                label: 'Uang Bisnis Baru',
                value: calc.netBusinessPosition,
                sub: 'Posisi bersih bulan berikutnya',
                cls: calc.netBusinessPosition < 0 ? 'text-expense' : 'text-primary',
              },
              {
                label:
                  calc.priorCapital !== 0
                    ? `Keuntungan ${formatPeriodShortID(draft.periodKey)}`
                    : 'Posisi Awal',
                value: calc.profit,
                sub: !calc.isComplete
                  ? 'Isi Total Uang di Semua Tempat'
                  : calc.priorCapital !== 0
                    ? 'Bisnis Baru − Bisnis Sebelumnya'
                    : 'Bulan pertama (acuan awal)',
                cls: !calc.isComplete
                  ? 'text-subtle-foreground'
                  : calc.profit >= 0
                    ? 'text-income'
                    : 'text-expense',
              },
              {
                label: 'Kas Usaha Murni',
                value: calc.pureBusinessCash,
                sub: 'Total Uang − Pribadi − Gaji Baru',
                cls: calc.pureBusinessCash < 0 ? 'text-expense' : 'text-foreground',
              },
              {
                label: 'Total Kewajiban',
                value: calc.totalLiabilities,
                sub: `Piutang +${formatCompactIDR(calc.receivables)}`,
                cls: calc.totalLiabilities > 0 ? 'text-expense' : 'text-foreground',
              },
            ].map((card) => (
              <div
                key={card.label}
                className="rounded-xl border border-border bg-card p-3.5 shadow-2xs"
              >
                <p className="text-[11px] font-medium text-muted-foreground">{card.label}</p>
                <p className={`mt-1 text-lg font-bold tracking-tight tabular-nums ${card.cls}`}>
                  {formatIDR(card.value)}
                </p>
                <p className="mt-0.5 truncate text-[10px] text-subtle-foreground">{card.sub}</p>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_390px]">
            {/* Left: Simplified Inputs */}
            <div className="space-y-4">
              {/* Wallet Mapping Strip */}
              {assetWallets.length > 0 && (
                <section className="rounded-xl border border-border bg-card p-4 shadow-2xs">
                  <div className="mb-2.5 flex items-center gap-1.5">
                    <h3 className="text-xs font-semibold text-foreground">Dompet Acuan</h3>
                    <InfoTooltip
                      align="left"
                      text="Dipakai untuk membaca otomatis Sisa Dompet Pribadi, Uang Bisnis Sebelumnya, dan memperbarui saldo saat Tutup Buku."
                    />
                  </div>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-[10px] font-medium text-muted-foreground">
                        Dompet Usaha (Stuck Bulanan)
                      </label>
                      <Select
                        value={settings.businessWalletId}
                        onChange={(id) => {
                          touchedFieldsRef.current.delete('priorCapital');
                          updateSettings({ businessWalletId: id });
                        }}
                        ariaLabel="Pilih dompet usaha"
                        options={assetWallets.map((w) => ({
                          value: w.id,
                          label: `${w.name} (${formatIDR(w.balance)})`,
                        }))}
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[10px] font-medium text-muted-foreground">
                        Dompet Pribadi (Pengeluaran Harian)
                      </label>
                      <Select
                        value={settings.personalWalletId}
                        onChange={(id) => {
                          touchedFieldsRef.current.delete('remainingPersonalBalance');
                          updateSettings({ personalWalletId: id });
                        }}
                        ariaLabel="Pilih dompet pribadi"
                        options={assetWallets.map((w) => ({
                          value: w.id,
                          label: `${w.name} (${formatIDR(w.balance)})`,
                        }))}
                      />
                    </div>
                  </div>
                </section>
              )}

              {/* Section 1: Cash & Personal Separation */}
              <section className="space-y-3.5 rounded-xl border border-border bg-card p-4 shadow-2xs sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-foreground">
                    1. Hitung Total Uang & Pisahkan Pribadi
                  </h3>
                  <span
                    className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold ${
                      calc.isComplete
                        ? 'border-income-border bg-income-soft text-income-soft-foreground'
                        : 'border-warning-border bg-warning-soft text-warning-soft-foreground'
                    }`}
                  >
                    {calc.isComplete ? 'Siap rekap' : 'Isi Total Uang'}
                  </span>
                </div>

                <MoneyInput
                  label="Total Uang di Semua Tempat"
                  tooltip="Jumlahkan seluruh uang riil di semua rekening bank, e-wallet, dan tunai yang masuk lingkaran usaha + dompet pribadi (di luar dompet tabungan yang disembunyikan)."
                  highlightEmpty
                  value={draft.totalCash}
                  onChange={(v) => patchDraft({ totalCash: v })}
                  placeholder="Masukkan hasil hitung semua rekening..."
                  quickAction={
                    autoValues.includedTotalCash !== 0 && draft.totalCash !== autoValues.includedTotalCash
                      ? {
                          label: `Isi total dompet (${formatCompactIDR(autoValues.includedTotalCash)})`,
                          onClick: () => patchDraft({ totalCash: autoValues.includedTotalCash }),
                        }
                      : undefined
                  }
                />

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <MoneyInput
                    label={`Sisa Dompet Pribadi (${personalWalletName})`}
                    tooltip="Otomatis dari saldo Dompet Pribadi. Boleh minus — jika minus, selisihnya otomatis kembali ke Kas Usaha dan saldo dompet pribadi tetap continue."
                    badge={
                      !touchedFieldsRef.current.has('remainingPersonalBalance') ? 'Auto' : undefined
                    }
                    allowNegative
                    value={draft.remainingPersonalBalance}
                    onChange={(v) => patchDraft({ remainingPersonalBalance: v })}
                  />

                  <MoneyInput
                    label="Gaji Tgl 26 (Belum Masuk Dompet)"
                    tooltip="Isi HANYA jika gaji baru tgl 26 sudah masuk rekening & ikut terhitung di Total Uang, tetapi BELUM ditambahkan ke saldo Dompet Pribadi. Biarkan 0 jika sudah dicatat ke Dompet Pribadi atau belum gajian."
                    value={draft.pendingSalary}
                    onChange={(v) => patchDraft({ pendingSalary: v })}
                    quickAction={
                      (draft.pendingSalary ?? 0) === 0 && settings.lastSalaryAmount > 0
                        ? {
                            label: `Isi ${formatCompactIDR(settings.lastSalaryAmount)}`,
                            onClick: () =>
                              patchDraft({ pendingSalary: settings.lastSalaryAmount }),
                          }
                        : (draft.pendingSalary ?? 0) > 0
                          ? {
                              label: 'Set 0',
                              onClick: () => patchDraft({ pendingSalary: 0 }),
                            }
                          : undefined
                    }
                  />
                </div>

                {calc.personalDeficit > 0 && (
                  <div className="rounded-lg border border-primary-soft-border bg-primary-soft/70 px-3 py-2 text-[11px] text-primary-soft-foreground">
                    Dompet pribadi minus <strong>-{formatIDR(calc.personalDeficit)}</strong> — selisih otomatis dikembalikan ke Kas Usaha agar laba tetap akurat, dan saldo <strong>{personalWalletName}</strong> tetap lanjut continue.
                  </div>
                )}
              </section>

              {/* Section 2: Receivables, Liabilities & Prior Capital */}
              <section className="space-y-3.5 rounded-xl border border-border bg-card p-4 shadow-2xs sm:p-5">
                <h3 className="text-sm font-semibold text-foreground">
                  2. Piutang, Kewajiban & Acuan Bisnis
                </h3>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <MoneyInput
                    label="Tagihan CC / PayLater Belum Dibayar"
                    tooltip="Otomatis dari total dompet Kartu Kredit & Cicilan/PayLater. Isi 0 jika tagihan sudah dibayar sebelum hitung Total Uang."
                    badge={!touchedFieldsRef.current.has('ccDue') ? 'Auto' : undefined}
                    value={draft.ccDue}
                    onChange={(v) => patchDraft({ ccDue: v })}
                    quickAction={
                      (draft.ccDue ?? 0) > 0
                        ? { label: 'Sudah lunas (0)', onClick: () => patchDraft({ ccDue: 0 }) }
                        : undefined
                    }
                  />

                  <MoneyInput
                    label="Hutang Usaha / Supplier"
                    tooltip="Input terpisah untuk hutang barang/supplier yang belum dibayar. Otomatis dari dompet liabilitas tipe Pinjaman/Utang bila ada, atau ketik manual."
                    badge={
                      !touchedFieldsRef.current.has('businessDebt') && autoValues.loanTotal > 0
                        ? 'Auto'
                        : undefined
                    }
                    value={draft.businessDebt}
                    onChange={(v) => patchDraft({ businessDebt: v })}
                    quickAction={
                      (draft.businessDebt ?? 0) > 0
                        ? { label: 'Set 0', onClick: () => patchDraft({ businessDebt: 0 }) }
                        : undefined
                    }
                  />

                  <MoneyInput
                    label="Total Piutang Pelanggan"
                    tooltip="Otomatis dari total Piutang Usaha yang belum lunas di menu Dompet → Piutang."
                    badge={
                      !touchedFieldsRef.current.has('receivables')
                        ? openBizReceivables.count > 0
                          ? `Auto · ${openBizReceivables.count}`
                          : 'Auto'
                        : undefined
                    }
                    value={draft.receivables}
                    onChange={(v) => patchDraft({ receivables: v })}
                  />

                  <MoneyInput
                    label={`Uang Bisnis Sebelumnya (${businessWalletName})`}
                    tooltip="Otomatis dari saldo Dompet Usaha saat ini (atau hasil tutup buku bulan lalu) sebagai patokan menghitung Keuntungan bulan ini."
                    badge={!touchedFieldsRef.current.has('priorCapital') ? 'Auto' : undefined}
                    allowNegative
                    value={draft.priorCapital}
                    onChange={(v) => patchDraft({ priorCapital: v })}
                  />
                </div>
              </section>
            </div>

            {/* Right: Waterfall Summary & Tutup Buku */}
            <aside className="space-y-4">
              <section className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-2xs">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-foreground">
                    Ringkasan ({formatPeriodShortID(draft.periodKey)})
                  </h3>
                  <span
                    className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold ${
                      calc.readyToClose
                        ? 'border-income-border bg-income-soft text-income-soft-foreground'
                        : 'border-warning-border bg-warning-soft text-warning-soft-foreground'
                    }`}
                  >
                    {calc.readyToClose ? 'SIAP TUTUP' : 'CEK INPUT'}
                  </span>
                </div>

                <div className="divide-y divide-border-subtle text-xs">
                  {[
                    { label: 'Total Uang Semua Tempat', val: calc.totalCash },
                    {
                      label:
                        calc.remainingPersonalBalance < 0
                          ? `Sisa ${personalWalletName} (minus → balik ke usaha)`
                          : `Kurangi Sisa ${personalWalletName}`,
                      val: -calc.remainingPersonalBalance,
                    },
                    ...(calc.pendingSalary > 0
                      ? [{ label: 'Kurangi Gaji Tgl 26 (baru)', val: -calc.pendingSalary }]
                      : []),
                    { label: 'Kas Usaha Murni', val: calc.pureBusinessCash, bold: true },
                    { label: 'Kurangi CC / PayLater', val: -calc.ccDue },
                    ...(calc.businessDebt > 0
                      ? [{ label: 'Kurangi Hutang Usaha / Supplier', val: -calc.businessDebt }]
                      : []),
                    { label: 'Tambah Piutang Pelanggan', val: calc.receivables },
                    {
                      label: 'Uang Bisnis Baru (Bersih)',
                      val: calc.netBusinessPosition,
                      bold: true,
                      accent: 'text-primary',
                    },
                    { label: 'Uang Bisnis Sebelumnya', val: calc.priorCapital },
                    {
                      label: 'Keuntungan Bulan Ini',
                      val: calc.profit,
                      bold: true,
                      accent: calc.profit >= 0 ? 'text-income' : 'text-expense',
                    },
                  ].map((row) => (
                    <div key={row.label} className="flex items-center justify-between gap-2 py-1.5">
                      <span className={row.bold ? 'font-semibold text-foreground' : 'text-muted-foreground'}>
                        {row.label}
                      </span>
                      <span
                        className={`tabular-nums ${row.bold ? 'font-bold' : 'font-medium'} ${
                          row.accent ?? 'text-foreground'
                        }`}
                      >
                        {formatIDR(row.val)}
                      </span>
                    </div>
                  ))}
                </div>

                {/* Compact Validation Hints (only show warnings when needed) */}
                {!calc.allChecksOk && (
                  <ul className="space-y-1.5 pt-1 text-[11px]">
                    {calc.checks
                      .filter((c) => !c.ok)
                      .map((ck) => (
                        <li
                          key={ck.id}
                          className="flex items-start gap-1.5 rounded-md border border-warning-border bg-warning-soft px-2.5 py-1.5 text-warning-soft-foreground"
                        >
                          <AlertTriangle size={12} className="mt-0.5 shrink-0 text-warning" />
                          <span>{ck.actionHint}</span>
                        </li>
                      ))}
                  </ul>
                )}
              </section>

              {/* Tutup Buku Card */}
              <section className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-2xs">
                <div className="flex items-center gap-1.5">
                  <Lock size={14} className="text-primary" />
                  <h3 className="text-sm font-semibold text-foreground">
                    Tutup Buku → {formatPeriodShortID(nextPeriodKey)}
                  </h3>
                </div>

                <div className="space-y-2 text-[11px]">
                  <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-border bg-muted/60 p-2.5">
                    <input
                      type="checkbox"
                      checked={syncBusinessOnClose}
                      onChange={(e) => setSyncBusinessOnClose(e.target.checked)}
                      className="mt-0.5 rounded border-input text-primary focus:ring-ring"
                    />
                    <div>
                      <p className="font-semibold text-foreground">
                        Perbarui dompet {businessWalletName}
                      </p>
                      <p className="text-muted-foreground tabular-nums">
                        Saldo jadi <strong>{formatIDR(calc.netBusinessPosition)}</strong> (Uang Bisnis Baru).
                      </p>
                    </div>
                  </label>

                  {calc.pendingSalary > 0 ? (
                    <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-border bg-muted/60 p-2.5">
                      <input
                        type="checkbox"
                        checked={addPendingSalaryToPersonal}
                        onChange={(e) => setAddPendingSalaryToPersonal(e.target.checked)}
                        className="mt-0.5 rounded border-input text-primary focus:ring-ring"
                      />
                      <div>
                        <p className="font-semibold text-foreground">
                          Tambahkan Gaji Tgl 26 ke {personalWalletName}
                        </p>
                        <p className="text-muted-foreground tabular-nums">
                          {formatIDR(autoValues.personalBalance)} + {formatIDR(calc.pendingSalary)} ={' '}
                          <strong>{formatIDR(autoValues.personalBalance + calc.pendingSalary)}</strong>
                        </p>
                      </div>
                    </label>
                  ) : (
                    <div className="flex items-center gap-1.5 rounded-lg border border-border-subtle bg-muted/50 px-2.5 py-2 text-muted-foreground">
                      <CheckCircle2 size={12} className="shrink-0 text-income" />
                      <span>
                        Saldo <strong>{personalWalletName}</strong> tetap continue di{' '}
                        <strong className="tabular-nums text-foreground">
                          {formatIDR(autoValues.personalBalance)}
                        </strong>
                        .
                      </span>
                    </div>
                  )}

                  {hasLiabilityBalance && (
                    <label className="flex cursor-pointer items-center gap-2 px-1 text-muted-foreground">
                      <input
                        type="checkbox"
                        checked={zeroLiabilitiesOnClose}
                        onChange={(e) => setZeroLiabilitiesOnClose(e.target.checked)}
                        className="rounded border-input text-primary focus:ring-ring"
                      />
                      Reset saldo liabilitas (CC/PayLater) ke Rp 0 karena sudah dibayar
                    </label>
                  )}
                </div>

                {!confirmCloseOpen ? (
                  <button
                    type="button"
                    disabled={!calc.isComplete}
                    onClick={() => setConfirmCloseOpen(true)}
                    className="flex h-9 w-full items-center justify-center gap-1.5 rounded-md bg-primary text-xs font-semibold text-primary-foreground shadow-2xs transition hover:bg-primary-hover disabled:opacity-40"
                  >
                    <Lock size={14} /> Tutup Buku {formatPeriodShortID(draft.periodKey)}{' '}
                    <ArrowRight size={13} /> {formatPeriodShortID(nextPeriodKey)}
                  </button>
                ) : (
                  <div className="space-y-2 rounded-lg border border-primary-soft-border bg-primary-soft/70 p-3 text-xs">
                    <p className="font-semibold text-primary-soft-foreground">
                      Konfirmasi Tutup Buku {formatPeriodFullID(draft.periodKey)}?
                    </p>
                    <p className="text-[11px] text-primary-soft-foreground">
                      Arsip disimpan ke Supabase · Uang Bisnis Baru{' '}
                      <strong>{formatIDR(calc.netBusinessPosition)}</strong> · Laba{' '}
                      <strong>{formatIDR(calc.profit)}</strong>.
                    </p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => void handleCloseBook()}
                        className="inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-md bg-primary text-xs font-semibold text-primary-foreground hover:bg-primary-hover"
                      >
                        <Check size={13} /> Ya, Tutup Buku
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmCloseOpen(false)}
                        className="h-8 rounded-md border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-muted"
                      >
                        Batal
                      </button>
                    </div>
                  </div>
                )}
              </section>
            </aside>
          </div>
        </>
      ) : (
        /* Tren & Riwayat Tab */
        <div className="space-y-4">
          <section className="rounded-xl border border-border bg-card p-4 shadow-2xs sm:p-5">
            <div className="mb-3 flex items-center gap-1.5">
              <TrendingUp size={15} className="text-primary" />
              <h3 className="text-sm font-semibold text-foreground">
                Tren Keuangan Usaha (24 Bulan Terakhir)
              </h3>
            </div>
            {chartData.length === 0 ? (
              <p className="py-10 text-center text-xs text-subtle-foreground">
                Belum ada riwayat tutup buku. Setelah Tutup Buku pertama di tab{' '}
                <strong>Input & Rekap</strong>, grafik tren otomatis muncul di sini.
              </p>
            ) : (
              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={chartData} margin={{ top: 10, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                    <XAxis dataKey="name" tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} />
                    <YAxis
                      tickFormatter={(v) => formatCompactIDR(Number(v)).replace('Rp ', '')}
                      tick={{ fontSize: 10, fill: 'var(--muted-foreground)' }}
                      width={52}
                    />
                    <Tooltip
                      contentStyle={{
                        borderRadius: '8px',
                        border: '1px solid var(--border)',
                        backgroundColor: 'var(--popover)',
                        color: 'var(--popover-foreground)',
                        fontSize: '12px',
                      }}
                      formatter={(value: number | string, name: string) => [
                        formatIDR(Number(value) || 0),
                        name,
                      ]}
                    />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar dataKey="kasUsaha" name="Kas Usaha" fill="var(--primary)" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="piutang" name="Piutang" fill="var(--income)" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="kewajiban" name="Kewajiban" fill="var(--expense)" radius={[4, 4, 0, 0]} />
                    <Line
                      type="monotone"
                      dataKey="posisiBersih"
                      name="Uang Bisnis Baru"
                      stroke="var(--foreground)"
                      strokeWidth={2}
                      dot={{ r: 3 }}
                    />
                    <Line
                      type="monotone"
                      dataKey="laba"
                      name="Keuntungan"
                      stroke="var(--warning)"
                      strokeWidth={2}
                      dot={{ r: 3 }}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            )}
          </section>

          <section className="rounded-xl border border-border bg-card p-4 shadow-2xs sm:p-5">
            <h3 className="mb-3 text-sm font-semibold text-foreground">
              Riwayat Tutup Buku ({closings.length})
            </h3>
            {closings.length === 0 ? (
              <p className="py-6 text-center text-xs text-subtle-foreground">
                Belum ada arsip tutup buku tersimpan.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[680px] text-left text-xs">
                  <thead>
                    <tr className="border-b border-border text-[11px] text-muted-foreground">
                      <th className="py-2 pr-3 font-medium">Periode</th>
                      <th className="px-2 py-2 text-right font-medium">Kas Usaha</th>
                      <th className="px-2 py-2 text-right font-medium">Piutang</th>
                      <th className="px-2 py-2 text-right font-medium">Kewajiban</th>
                      <th className="px-2 py-2 text-right font-medium">Uang Bisnis Baru</th>
                      <th className="px-2 py-2 text-right font-medium">Keuntungan</th>
                      <th className="py-2 pl-3 text-right font-medium">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-subtle">
                    {closings.map((r) => (
                      <tr key={r.id} className="hover:bg-muted/60">
                        <td className="py-2.5 pr-3 font-semibold text-foreground">
                          {formatPeriodFullID(r.periodKey)}
                        </td>
                        <td className="px-2 py-2.5 text-right tabular-nums text-foreground">
                          {formatIDR(r.pureBusinessCash)}
                        </td>
                        <td className="px-2 py-2.5 text-right tabular-nums text-foreground">
                          {formatIDR(r.receivables)}
                        </td>
                        <td className="px-2 py-2.5 text-right tabular-nums text-expense">
                          {formatIDR(r.totalLiabilities)}
                        </td>
                        <td className="px-2 py-2.5 text-right font-semibold tabular-nums text-primary">
                          {formatIDR(r.netBusinessPosition)}
                        </td>
                        <td
                          className={`px-2 py-2.5 text-right font-semibold tabular-nums ${
                            r.profit >= 0 ? 'text-income' : 'text-expense'
                          }`}
                        >
                          {formatIDR(r.profit)}
                        </td>
                        <td className="py-2.5 pl-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleLoadClosingToDraft(r)}
                              className="h-7 rounded-md border border-border bg-card px-2 text-[11px] font-medium text-foreground hover:bg-muted"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteClosing(r)}
                              aria-label="Hapus arsip"
                              className="flex h-7 w-7 items-center justify-center rounded-md text-subtle-foreground hover:bg-expense-soft hover:text-expense"
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

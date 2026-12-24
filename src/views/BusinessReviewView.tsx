import {
  AlertTriangle,
  ArrowRight,
  BriefcaseBusiness,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Cloud,
  Download,
  Loader2,
  Lock,
  RefreshCw,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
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
  saveBusinessClosings,
  saveBusinessDraft,
  shiftPeriodKey,
  type BusinessClosingRecord,
  type BusinessReviewDraft,
} from '../utils/businessReview';
import {
  formatCompactIDR,
  formatIDR,
  getCurrentPeriodMonthKey,
  isDateInPeriod,
} from '../utils/format';

function parseNullableAmount(raw: string): number | null {
  const cleaned = raw.replace(/[^0-9-]/g, '');
  if (!cleaned || cleaned === '-') return null;
  const val = Number(cleaned);
  return Number.isFinite(val) ? Math.round(val) : null;
}

function MoneyInput({
  label,
  hint,
  value,
  onChange,
  placeholder = '0',
  allowQuickZero = true,
}: {
  label: string;
  hint?: string;
  value: number | null;
  onChange: (next: number | null) => void;
  placeholder?: string;
  allowQuickZero?: boolean;
}) {
  const isEmpty = value === null;
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <label className="text-[11px] font-medium text-zinc-700">{label}</label>
        {allowQuickZero && isEmpty && (
          <button
            type="button"
            onClick={() => onChange(0)}
            className="text-[10px] font-medium text-blue-600 hover:underline"
          >
            Isi 0
          </button>
        )}
      </div>
      <div className="relative">
        <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[11px] font-medium text-zinc-400">
          Rp
        </span>
        <input
          type="text"
          inputMode="numeric"
          value={value === null ? '' : value.toLocaleString('id-ID')}
          onChange={(e) => onChange(parseNullableAmount(e.target.value))}
          placeholder={placeholder}
          className={`h-9 w-full rounded-md border pl-8 pr-2.5 text-right text-xs font-semibold tabular-nums outline-none transition focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15 ${
            isEmpty
              ? 'border-amber-200 bg-amber-50/50 text-zinc-900 placeholder:text-zinc-400'
              : 'border-zinc-200 bg-white text-zinc-950'
          }`}
        />
      </div>
      {hint && <p className="text-[10px] leading-snug text-zinc-400">{hint}</p>}
    </div>
  );
}

export function BusinessReviewView() {
  const {
    wallets,
    transactions,
    categories,
    monthCutoffDay,
    updateWallet,
  } = useFinanceStore();

  const defaultPeriod = getCurrentPeriodMonthKey(new Date(), monthCutoffDay);
  const [subTab, setSubTab] = useState<'input' | 'trend'>('input');
  const [draft, setDraft] = useState<BusinessReviewDraft>(() =>
    loadBusinessDraft(defaultPeriod)
  );
  const [closings, setClosings] = useState<BusinessClosingRecord[]>(() =>
    loadBusinessClosings()
  );
  const [cloudBusy, setCloudBusy] = useState(false);
  const [cloudInfo, setCloudInfo] = useState<{ connected: boolean; text: string }>({
    connected: false,
    text: 'Lokal saja',
  });
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirmCloseOpen, setConfirmCloseOpen] = useState(false);
  const [openBizReceivables, setOpenBizReceivables] = useState<{ total: number; count: number }>(() => {
    const s = computeReceivablesSummary(loadReceivables());
    return { total: s.businessOpen, count: s.businessOpenCount };
  });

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

  // Wallet sync options during Tutup Buku
  const assetWallets = useMemo(
    () => wallets.filter((w) => w.kind === 'asset' && !w.archived),
    [wallets]
  );
  const liabilityWallets = useMemo(
    () => wallets.filter((w) => w.kind === 'liability' && !w.archived),
    [wallets]
  );

  const [syncWalletsOnClose, setSyncWalletsOnClose] = useState(true);
  const [businessWalletId, setBusinessWalletId] = useState<string>('');
  const [personalWalletId, setPersonalWalletId] = useState<string>('');
  const [zeroLiabilitiesOnClose, setZeroLiabilitiesOnClose] = useState(false);

  // Auto-match default wallets once loaded
  useEffect(() => {
    if (!businessWalletId && assetWallets.length > 0) {
      const biz =
        assetWallets.find((w) => /bisnis|usaha|business/i.test(w.name)) ??
        assetWallets.find((w) => !/tunai|cash/i.test(w.name)) ??
        assetWallets[0];
      setBusinessWalletId(biz.id);
    }
    if (!personalWalletId && assetWallets.length > 0) {
      const pers =
        assetWallets.find((w) => /tunai|cash|pribadi/i.test(w.name)) ??
        assetWallets.find((w) => w.id !== businessWalletId) ??
        assetWallets[0];
      setPersonalWalletId(pers.id);
    }
  }, [assetWallets, businessWalletId, personalWalletId]);

  // Persist draft locally
  useEffect(() => {
    saveBusinessDraft(draft);
  }, [draft]);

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

  const patchDraft = (patch: Partial<BusinessReviewDraft>) => {
    setDraft((prev) => ({ ...prev, ...patch }));
  };

  const handlePullFromWallets = () => {
    const totalCash = Math.round(
      assetWallets.reduce((sum, w) => sum + (Number(w.balance) || 0), 0)
    );
    const ccTotal = Math.round(
      liabilityWallets.reduce((sum, w) => sum + (Number(w.balance) || 0), 0)
    );

    const salaryCatIds = new Set(
      categories
        .filter((c) => c.type === 'income' && /gaji|salary|payroll/i.test(c.name))
        .map((c) => c.id)
    );

    let salaryIncome = 0;
    let personalExpense = 0;
    for (const tx of transactions) {
      if (!isDateInPeriod(tx.date, draft.periodKey, monthCutoffDay)) continue;
      if (tx.type === 'income' && tx.categoryId && salaryCatIds.has(tx.categoryId)) {
        salaryIncome += Math.round(Number(tx.amount) || 0);
      } else if (tx.type === 'expense') {
        personalExpense += Math.round(Number(tx.amount) || 0);
      }
    }

    const prevClosing = closings.find(
      (c) => c.periodKey === shiftPeriodKey(draft.periodKey, -1)
    );

    patchDraft({
      totalCash,
      salaryIncome,
      personalExpense,
      ccDue: ccTotal,
      initialPersonalBalance:
        draft.initialPersonalBalance ?? prevClosing?.remainingPersonalBalance ?? 0,
      priorCapital: draft.priorCapital ?? prevClosing?.netBusinessPosition ?? null,
    });
    setFeedback({
      ok: true,
      text: `Angka awal ditarik dari dompet & periode ${formatPeriodFullID(draft.periodKey)} — silakan sesuaikan dengan nominal aktual.`,
    });
  };

  const handleCloseBook = async () => {
    const record = buildClosingRecord(draft);
    const nextClosings = saveBusinessClosings([record, ...closings]);
    setClosings(nextClosings);

    // Sync wallet balances if enabled (overrides Bisnis & Dompet Tunai!)
    if (syncWalletsOnClose) {
      const closingNote = `Tutup buku ${formatPeriodFullID(record.periodKey)}`;
      if (businessWalletId && businessWalletId !== personalWalletId) {
        const bw = assetWallets.find((w) => w.id === businessWalletId);
        const nextBal = Math.max(0, record.pureBusinessCash);
        if (bw) {
          updateWallet(businessWalletId, { balance: nextBal });
          recordWalletBalanceLog({
            walletId: bw.id,
            walletName: bw.name,
            previousBalance: bw.balance,
            newBalance: nextBal,
            source: 'business_closing',
            note: closingNote,
          });
        }
      }
      if (personalWalletId) {
        const pw = assetWallets.find((w) => w.id === personalWalletId);
        const nextBal = Math.max(0, record.remainingPersonalBalance);
        if (pw) {
          updateWallet(personalWalletId, { balance: nextBal });
          recordWalletBalanceLog({
            walletId: pw.id,
            walletName: pw.name,
            previousBalance: pw.balance,
            newBalance: nextBal,
            source: 'business_closing',
            note: closingNote,
          });
        }
      }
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
              note: `${closingNote} (lunas CC/Paylater)`,
            });
          }
        }
      }
    }

    const cloudRes = await upsertBusinessClosingToCloud(record);
    if (cloudRes.ok) {
      setCloudInfo({ connected: true, text: 'Cloud Sync Aktif' });
    }

    // Prepare next month draft cleanly
    setDraft({
      ...createEmptyBusinessDraft(nextPeriodKey),
      initialPersonalBalance: record.remainingPersonalBalance,
      priorCapital: record.netBusinessPosition,
    });
    setConfirmCloseOpen(false);
    setFeedback({
      ok: true,
      text: `Tutup buku ${formatPeriodFullID(record.periodKey)} selesai! Periode berpindah ke ${formatPeriodFullID(nextPeriodKey)} dengan Modal ${formatIDR(record.netBusinessPosition)} & Saldo Pribadi Awal ${formatIDR(record.remainingPersonalBalance)}.${
        syncWalletsOnClose ? ' Saldo dompet ikut disinkronkan.' : ''
      }${!cloudRes.ok && cloudInfo.connected ? ` (Warning cloud: ${cloudRes.message})` : ''}`,
    });
  };

  const handleLoadClosingToDraft = (rec: BusinessClosingRecord) => {
    setDraft({
      periodKey: rec.periodKey,
      totalCash: rec.totalCash,
      salaryIncome: rec.salaryIncome,
      initialPersonalBalance: rec.initialPersonalBalance,
      personalExpense: rec.personalExpense,
      receivables: rec.receivables,
      businessDebt: rec.businessDebt,
      ccDue: rec.ccDue,
      ccAfterCutoff: rec.ccAfterCutoff,
      priorCapital: rec.priorCapital > 0 ? rec.priorCapital : null,
    });
    setSubTab('input');
    setFeedback({
      ok: true,
      text: `Data tutup buku ${formatPeriodFullID(rec.periodKey)} dimuat ke editor untuk ditinjau/diubah.`,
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

  const businessWalletName = assetWallets.find((w) => w.id === businessWalletId)?.name ?? 'Bisnis';
  const personalWalletName = assetWallets.find((w) => w.id === personalWalletId)?.name ?? 'Dompet Tunai';

  return (
    <div className="space-y-4">
      {/* Header & Mode Switcher */}
      <section className="rounded-xl border border-zinc-200 bg-white p-4 shadow-2xs sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-white">
              <BriefcaseBusiness size={17} />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <h2 className="text-base font-semibold tracking-tight text-zinc-950">
                  Rekap Usaha Bulanan
                </h2>
                <span className="rounded-md border border-zinc-200 bg-zinc-50 px-1.5 py-0.5 text-[10px] font-medium text-zinc-600">
                  Snapshot Tgl 27
                </span>
                <InfoTooltip
                  align="left"
                  text="Memisahkan Kas Usaha Murni dari Sisa Jatah Pribadi, menghitung Posisi Bersih & Laba bulanan tanpa perlu mencatat belanja usaha/CC harian. Sama persis dengan rumus Rekap Keuangan.xlsm."
                />
              </div>
              <p className="truncate text-[11px] text-zinc-500">
                Cutoff CC tgl 25 · Gaji tgl 26 · Hitung posisi & bayar CC tgl 26/27
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] font-medium ${
                cloudInfo.connected
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                  : 'border-zinc-200 bg-zinc-50 text-zinc-500'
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
              className="inline-flex h-8 items-center gap-1 rounded-md border border-zinc-200 bg-white px-2.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50"
            >
              {cloudBusy ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
              Sync
            </button>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2.5 border-t border-zinc-100 pt-3.5">
          <div className="inline-flex rounded-md bg-zinc-100 p-0.5 text-xs font-medium">
            <button
              type="button"
              onClick={() => setSubTab('input')}
              className={`rounded-sm px-3 py-1.5 transition ${
                subTab === 'input' ? 'bg-white text-zinc-950 shadow-2xs' : 'text-zinc-500 hover:text-zinc-900'
              }`}
            >
              Input & Rekap
            </button>
            <button
              type="button"
              onClick={() => setSubTab('trend')}
              className={`rounded-sm px-3 py-1.5 transition ${
                subTab === 'trend' ? 'bg-white text-zinc-950 shadow-2xs' : 'text-zinc-500 hover:text-zinc-900'
              }`}
            >
              Tren & Riwayat ({closings.length})
            </button>
          </div>

          {subTab === 'input' && (
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center rounded-md border border-zinc-200 bg-white p-0.5 shadow-2xs">
                <button
                  type="button"
                  onClick={() => patchDraft({ periodKey: shiftPeriodKey(draft.periodKey, -1) })}
                  className="flex h-7 w-7 items-center justify-center rounded-sm text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900"
                  aria-label="Bulan sebelumnya"
                >
                  <ChevronLeft size={14} />
                </button>
                <span className="min-w-[110px] px-2 text-center text-xs font-semibold text-zinc-900">
                  {formatPeriodFullID(draft.periodKey)}
                </span>
                <button
                  type="button"
                  onClick={() => patchDraft({ periodKey: shiftPeriodKey(draft.periodKey, 1) })}
                  className="flex h-7 w-7 items-center justify-center rounded-sm text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900"
                  aria-label="Bulan berikutnya"
                >
                  <ChevronRight size={14} />
                </button>
              </div>

              <button
                type="button"
                onClick={handlePullFromWallets}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-blue-200 bg-blue-50 px-3 text-xs font-medium text-blue-700 hover:bg-blue-100"
              >
                <Download size={13} /> Tarik dari Dompet
              </button>
            </div>
          )}
        </div>

        {feedback && (
          <div
            className={`mt-3 rounded-lg border px-3 py-2 text-xs font-medium ${
              feedback.ok
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-rose-200 bg-rose-50 text-rose-700'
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
                label: 'Kas Usaha Murni',
                value: calc.pureBusinessCash,
                sub: 'Total Cash − Sisa Pribadi',
                cls: calc.pureBusinessCash < 0 ? 'text-rose-600' : 'text-zinc-950',
              },
              {
                label: 'Total Kewajiban',
                value: calc.totalLiabilities,
                sub: 'Hutang + CC/Paylater',
                cls: calc.totalLiabilities > 0 ? 'text-rose-600' : 'text-zinc-950',
              },
              {
                label: 'Posisi Bersih Usaha',
                value: calc.netBusinessPosition,
                sub: 'Kas + Piutang − Kewajiban',
                cls: 'text-blue-600',
              },
              {
                label: calc.priorCapital > 0 ? `Laba ${formatPeriodShortID(draft.periodKey)}` : 'Posisi Awal',
                value: calc.profit,
                sub: !calc.isComplete
                  ? `Lengkapi ${calc.missingCount} kolom wajib`
                  : calc.priorCapital > 0
                    ? '+Prive − Modal Lalu'
                    : 'Isi modal utk hitung laba',
                cls:
                  !calc.isComplete
                    ? 'text-zinc-400'
                    : calc.profit >= 0
                      ? 'text-emerald-600'
                      : 'text-rose-600',
              },
            ].map((card) => (
              <div
                key={card.label}
                className="rounded-xl border border-zinc-200 bg-white p-3.5 shadow-2xs"
              >
                <p className="text-[11px] font-medium text-zinc-500">{card.label}</p>
                <p className={`mt-1 text-lg font-bold tracking-tight tabular-nums ${card.cls}`}>
                  {formatIDR(card.value)}
                </p>
                <p className="mt-0.5 text-[10px] text-zinc-400">{card.sub}</p>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_400px]">
            {/* Left: Inputs (mirrors sheet Input) */}
            <div className="space-y-4">
              <section className="rounded-xl border border-zinc-200 bg-white p-4 shadow-2xs space-y-3.5 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-zinc-900">
                    1. Saldo Aktual & Jatah Pribadi
                  </h3>
                  <span
                    className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold ${
                      calc.isComplete
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                        : 'border-amber-200 bg-amber-50 text-amber-700'
                    }`}
                  >
                    {calc.isComplete
                      ? 'Input lengkap'
                      : `${calc.missingCount} kolom wajib kosong`}
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <MoneyInput
                    label="Total Cash (Rekening + Dompet/E-Wallet)"
                    hint="Jumlah seluruh uang aktual saat cek posisi tgl 27"
                    value={draft.totalCash}
                    onChange={(v) => patchDraft({ totalCash: v })}
                  />
                  <MoneyInput
                    label="Gaji Masuk tgl 26"
                    hint="Nominal gaji yang masuk periode ini"
                    value={draft.salaryIncome}
                    onChange={(v) => patchDraft({ salaryIncome: v })}
                  />
                  <MoneyInput
                    label="Saldo Pribadi Awal"
                    hint="Sisa jatah pribadi bulan lalu (otomatis terisi saat tutup buku)"
                    value={draft.initialPersonalBalance}
                    onChange={(v) => patchDraft({ initialPersonalBalance: v })}
                  />
                  <MoneyInput
                    label="Pengeluaran Pribadi Terpakai"
                    hint="Total belanja pribadi / harian bulan ini"
                    value={draft.personalExpense}
                    onChange={(v) => patchDraft({ personalExpense: v })}
                  />
                </div>

                {/* Live Budget Pribadi Evaluation */}
                <div
                  className={`rounded-lg border px-3.5 py-2.5 text-xs ${
                    calc.budgetStatus === 'exceeded'
                      ? 'border-rose-200 bg-rose-50/70 text-rose-800'
                      : calc.budgetStatus === 'surplus'
                        ? 'border-emerald-200 bg-emerald-50/70 text-emerald-800'
                        : 'border-zinc-200 bg-zinc-50 text-zinc-500'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold">
                      {calc.budgetStatus === 'exceeded'
                        ? `Melebihi Budget (Prive ${formatIDR(calc.prive)})`
                        : calc.budgetStatus === 'surplus'
                          ? `Surplus Jatah Pribadi: ${formatIDR(calc.remainingPersonalBalance)}`
                          : 'Evaluasi Budget Pribadi (belum ada data)'}
                    </span>
                    <span className="text-[11px] tabular-nums">
                      Jatah: {formatIDR(calc.personalBudgetAvailable)}
                    </span>
                  </div>
                  {calc.prive > 0 && (
                    <p className="mt-1 text-[11px]">
                      Selisih {formatIDR(calc.prive)} otomatis diambil dari kas usaha (dihitung sebagai Prive, bukan beban usaha).
                    </p>
                  )}
                </div>
              </section>

              <section className="rounded-xl border border-zinc-200 bg-white p-4 shadow-2xs space-y-3.5 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-zinc-900">
                    2. Piutang & Kewajiban Usaha
                  </h3>
                  <button
                    type="button"
                    onClick={() => {
                      const s = computeReceivablesSummary(loadReceivables());
                      setOpenBizReceivables({ total: s.businessOpen, count: s.businessOpenCount });
                      patchDraft({ receivables: s.businessOpen });
                      setFeedback({
                        ok: true,
                        text: `Piutang usaha ditarik: ${formatIDR(s.businessOpen)} (${s.businessOpenCount} pelanggan belum lunas).`,
                      });
                    }}
                    className="inline-flex h-7 items-center gap-1.5 rounded-md border border-blue-200 bg-blue-50 px-2.5 text-[11px] font-medium text-blue-700 transition hover:bg-blue-100"
                    title="Ambil total Piutang Usaha yang belum lunas dari tab Dompet → Piutang"
                  >
                    Tarik Piutang Usaha
                    {openBizReceivables.count > 0 && (
                      <span className="font-semibold tabular-nums">
                        ({formatIDR(openBizReceivables.total)})
                      </span>
                    )}
                  </button>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <MoneyInput
                    label="Piutang Pelanggan (Belum Lunas)"
                    hint="Uang pelanggan yang belum masuk; isi 0 jika tidak ada"
                    value={draft.receivables}
                    onChange={(v) => patchDraft({ receivables: v })}
                  />
                  <MoneyInput
                    label="Hutang Usaha (Supplier / Toko)"
                    hint="Opsional; isi 0 jika tidak ada"
                    value={draft.businessDebt}
                    onChange={(v) => patchDraft({ businessDebt: v })}
                  />
                  <MoneyInput
                    label="Tagihan Paylater/CC Jatuh Tempo"
                    hint="Transaksi s/d cutoff 25 (isi 0 bila sudah dibayar tgl 26/27)"
                    value={draft.ccDue}
                    onChange={(v) => patchDraft({ ccDue: v })}
                  />
                  <MoneyInput
                    label="Tagihan Paylater/CC Setelah Cutoff 25"
                    hint="Transaksi tgl 26–27 yang belum masuk tagihan"
                    value={draft.ccAfterCutoff}
                    onChange={(v) => patchDraft({ ccAfterCutoff: v })}
                  />
                </div>
              </section>

              <section className="rounded-xl border border-zinc-200 bg-white p-4 shadow-2xs space-y-3 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-zinc-900">
                    3. Modal Usaha Bulan Lalu (Baseline Laba)
                  </h3>
                  <InfoTooltip
                    align="right"
                    text="Gunakan Posisi Bersih Usaha akhir bulan sebelumnya (bukan hanya saldo kas Bisnis). Terisi otomatis setiap Tutup Buku."
                  />
                </div>
                <MoneyInput
                  label={`Modal Usaha Bulan Lalu (${formatPeriodFullID(shiftPeriodKey(draft.periodKey, -1))})`}
                  hint="Kosongkan/0 jika ini bulan pertama. Untuk bulan ke-2 dst, terisi otomatis dari Posisi Bersih bulan sebelumnya."
                  value={draft.priorCapital}
                  onChange={(v) => patchDraft({ priorCapital: v })}
                />
              </section>
            </div>

            {/* Right: Rekap Table, Consistency Checks & Tutup Buku */}
            <aside className="space-y-4">
              <section className="rounded-xl border border-zinc-200 bg-white p-4 shadow-2xs space-y-3">
                <h3 className="text-sm font-semibold text-zinc-900">
                  Ringkasan Rekap ({formatPeriodShortID(draft.periodKey)})
                </h3>
                <div className="divide-y divide-zinc-100 text-xs">
                  {[
                    { label: 'Total Cash Aktual', val: calc.totalCash },
                    { label: 'Jatah Pribadi (Gaji + Awal)', val: calc.personalBudgetAvailable },
                    { label: 'Pengeluaran Pribadi', val: -calc.personalExpense },
                    { label: 'Sisa Jatah Pribadi → Tunai', val: calc.remainingPersonalBalance, bold: true },
                    { label: 'Kas Usaha Murni → Bisnis', val: calc.pureBusinessCash, bold: true, accent: 'text-blue-600' },
                    { label: 'Piutang Pelanggan', val: calc.receivables },
                    { label: 'Total Kewajiban (Hutang + CC)', val: -calc.totalLiabilities },
                    { label: 'Posisi Bersih Usaha', val: calc.netBusinessPosition, bold: true, accent: 'text-blue-600' },
                    { label: 'Modal Usaha Bulan Lalu', val: calc.priorCapital },
                    { label: 'Prive (di luar jatah)', val: calc.prive },
                    {
                      label: 'Keuntungan / Laba Bulan Ini',
                      val: calc.profit,
                      bold: true,
                      accent: calc.profit >= 0 ? 'text-emerald-600' : 'text-rose-600',
                    },
                  ].map((row) => (
                    <div key={row.label} className="flex items-center justify-between gap-2 py-1.5">
                      <span className={row.bold ? 'font-semibold text-zinc-900' : 'text-zinc-600'}>
                        {row.label}
                      </span>
                      <span
                        className={`tabular-nums ${row.bold ? 'font-bold' : 'font-medium'} ${
                          row.accent ?? 'text-zinc-900'
                        }`}
                      >
                        {formatIDR(row.val)}
                      </span>
                    </div>
                  ))}
                </div>
              </section>

              {/* 6 Consistency Checks */}
              <section className="rounded-xl border border-zinc-200 bg-white p-4 shadow-2xs space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-zinc-900">Cek Otomatis (6 Aturan)</h3>
                  <span
                    className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold ${
                      calc.readyToClose
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                        : 'border-amber-200 bg-amber-50 text-amber-700'
                    }`}
                  >
                    {calc.readyToClose ? 'SEMUA SIAP' : 'PERLU CEK'}
                  </span>
                </div>
                <ul className="space-y-1.5 text-[11px]">
                  {calc.checks.map((ck) => (
                    <li
                      key={ck.id}
                      className="flex items-start justify-between gap-2 rounded-md border border-zinc-100 bg-zinc-50/60 px-2.5 py-1.5"
                    >
                      <div className="min-w-0">
                        <span className="font-medium text-zinc-800">{ck.label}</span>
                        {!ck.ok && <p className="mt-0.5 text-[10px] text-rose-600">{ck.actionHint}</p>}
                      </div>
                      <span
                        className={`inline-flex shrink-0 items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                          ck.ok
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-rose-50 text-rose-700'
                        }`}
                      >
                        {ck.ok ? <CheckCircle2 size={11} /> : <AlertTriangle size={11} />}
                        {ck.ok ? 'OK' : 'CEK'}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>

              {/* Tutup Buku & Wallet Sync */}
              <section className="rounded-xl border border-zinc-200 bg-white p-4 shadow-2xs space-y-3">
                <div className="flex items-center gap-1.5">
                  <Lock size={14} className="text-blue-600" />
                  <h3 className="text-sm font-semibold text-zinc-900">
                    Tutup Buku → {formatPeriodShortID(nextPeriodKey)}
                  </h3>
                </div>

                <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-zinc-200 bg-zinc-50/60 p-2.5 text-[11px]">
                  <input
                    type="checkbox"
                    checked={syncWalletsOnClose}
                    onChange={(e) => setSyncWalletsOnClose(e.target.checked)}
                    className="mt-0.5 rounded border-zinc-300 text-blue-600 focus:ring-blue-600"
                  />
                  <div>
                    <p className="font-semibold text-zinc-900">
                      Override saldo dompet saat Tutup Buku
                    </p>
                    <p className="text-zinc-500">
                      Dompet <strong>{businessWalletName}</strong> = Kas Usaha Murni ({formatIDR(Math.max(0, calc.pureBusinessCash))}),{' '}
                      <strong>{personalWalletName}</strong> = Sisa Jatah ({formatIDR(calc.remainingPersonalBalance)}).
                    </p>
                  </div>
                </label>

                {syncWalletsOnClose && assetWallets.length > 0 && (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-[10px] font-medium text-zinc-500">
                        Dompet Usaha
                      </label>
                      <Select
                        value={businessWalletId}
                        onChange={setBusinessWalletId}
                        ariaLabel="Pilih dompet usaha"
                        options={assetWallets.map((w) => ({ value: w.id, label: w.name }))}
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[10px] font-medium text-zinc-500">
                        Dompet Pribadi (Tunai)
                      </label>
                      <Select
                        value={personalWalletId}
                        onChange={setPersonalWalletId}
                        ariaLabel="Pilih dompet pribadi"
                        options={assetWallets.map((w) => ({ value: w.id, label: w.name }))}
                      />
                    </div>
                  </div>
                )}

                {syncWalletsOnClose && liabilityWallets.length > 0 && (
                  <label className="flex cursor-pointer items-center gap-2 text-[11px] text-zinc-600">
                    <input
                      type="checkbox"
                      checked={zeroLiabilitiesOnClose}
                      onChange={(e) => setZeroLiabilitiesOnClose(e.target.checked)}
                      className="rounded border-zinc-300 text-blue-600 focus:ring-blue-600"
                    />
                    Reset saldo liabilitas (CC/Paylater) ke Rp 0 karena sudah dibayar
                  </label>
                )}

                {!confirmCloseOpen ? (
                  <button
                    type="button"
                    disabled={!calc.isComplete}
                    onClick={() => setConfirmCloseOpen(true)}
                    className="flex h-9 w-full items-center justify-center gap-1.5 rounded-md bg-blue-600 text-xs font-semibold text-white shadow-2xs transition hover:bg-blue-700 disabled:opacity-40"
                  >
                    <Lock size={14} /> Tutup Buku {formatPeriodShortID(draft.periodKey)}{' '}
                    <ArrowRight size={13} /> {formatPeriodShortID(nextPeriodKey)}
                  </button>
                ) : (
                  <div className="space-y-2 rounded-lg border border-blue-200 bg-blue-50/70 p-3 text-xs">
                    <p className="font-semibold text-blue-900">
                      Konfirmasi Tutup Buku {formatPeriodFullID(draft.periodKey)}?
                    </p>
                    <p className="text-[11px] text-blue-800">
                      Riwayat disimpan ke Supabase & bulan baru <strong>{formatPeriodFullID(nextPeriodKey)}</strong> disiapkan dengan baseline Modal{' '}
                      <strong>{formatIDR(calc.netBusinessPosition)}</strong>.
                    </p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => void handleCloseBook()}
                        className="inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-md bg-blue-600 text-xs font-semibold text-white hover:bg-blue-700"
                      >
                        <Check size={13} /> Ya, Tutup Buku
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmCloseOpen(false)}
                        className="h-8 rounded-md border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
                      >
                        Batal
                      </button>
                    </div>
                  </div>
                )}

                {!calc.allChecksOk && calc.isComplete && (
                  <p className="text-[10px] text-amber-700">
                    Ada cek konsistensi berstatus CEK — pastikan angka sudah sesuai sebelum menutup buku.
                  </p>
                )}
              </section>
            </aside>
          </div>
        </>
      ) : (
        /* Tren & Riwayat Tab */
        <div className="space-y-4">
          <section className="rounded-xl border border-zinc-200 bg-white p-4 shadow-2xs sm:p-5">
            <div className="mb-3 flex items-center gap-1.5">
              <TrendingUp size={15} className="text-blue-600" />
              <h3 className="text-sm font-semibold text-zinc-900">
                Tren Keuangan Usaha (24 Bulan Terakhir)
              </h3>
            </div>
            {chartData.length === 0 ? (
              <p className="py-10 text-center text-xs text-zinc-400">
                Belum ada riwayat tutup buku. Setelah melakukan Tutup Buku pertama di tab{' '}
                <strong>Input & Rekap</strong>, grafik tren otomatis muncul di sini.
              </p>
            ) : (
              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={chartData} margin={{ top: 10, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e4e4e7" />
                    <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                    <YAxis
                      tickFormatter={(v) => formatCompactIDR(Number(v)).replace('Rp ', '')}
                      tick={{ fontSize: 10 }}
                      width={52}
                    />
                    <Tooltip
                      formatter={(value: number | string, name: string) => [
                        formatIDR(Number(value) || 0),
                        name,
                      ]}
                    />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar dataKey="kasUsaha" name="Kas Usaha" fill="#2563eb" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="piutang" name="Piutang" fill="#10b981" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="kewajiban" name="Kewajiban" fill="#e11d48" radius={[4, 4, 0, 0]} />
                    <Line
                      type="monotone"
                      dataKey="posisiBersih"
                      name="Posisi Bersih"
                      stroke="#0f172a"
                      strokeWidth={2}
                      dot={{ r: 3 }}
                    />
                    <Line
                      type="monotone"
                      dataKey="laba"
                      name="Laba"
                      stroke="#f59e0b"
                      strokeWidth={2}
                      dot={{ r: 3 }}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            )}
          </section>

          <section className="rounded-xl border border-zinc-200 bg-white p-4 shadow-2xs sm:p-5">
            <h3 className="mb-3 text-sm font-semibold text-zinc-900">
              Riwayat Tutup Buku ({closings.length})
            </h3>
            {closings.length === 0 ? (
              <p className="py-6 text-center text-xs text-zinc-400">
                Belum ada arsip tutup buku tersimpan.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[680px] text-left text-xs">
                  <thead>
                    <tr className="border-b border-zinc-200 text-[11px] text-zinc-500">
                      <th className="py-2 pr-3 font-medium">Periode</th>
                      <th className="py-2 px-2 text-right font-medium">Kas Usaha</th>
                      <th className="py-2 px-2 text-right font-medium">Piutang</th>
                      <th className="py-2 px-2 text-right font-medium">Kewajiban</th>
                      <th className="py-2 px-2 text-right font-medium">Posisi Bersih</th>
                      <th className="py-2 px-2 text-right font-medium">Laba</th>
                      <th className="py-2 pl-3 text-right font-medium">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100">
                    {closings.map((r) => (
                      <tr key={r.id} className="hover:bg-zinc-50/60">
                        <td className="py-2.5 pr-3 font-semibold text-zinc-900">
                          {formatPeriodFullID(r.periodKey)}
                        </td>
                        <td className="py-2.5 px-2 text-right tabular-nums text-zinc-700">
                          {formatIDR(r.pureBusinessCash)}
                        </td>
                        <td className="py-2.5 px-2 text-right tabular-nums text-zinc-700">
                          {formatIDR(r.receivables)}
                        </td>
                        <td className="py-2.5 px-2 text-right tabular-nums text-rose-600">
                          {formatIDR(r.totalLiabilities)}
                        </td>
                        <td className="py-2.5 px-2 text-right font-semibold tabular-nums text-blue-600">
                          {formatIDR(r.netBusinessPosition)}
                        </td>
                        <td
                          className={`py-2.5 px-2 text-right font-semibold tabular-nums ${
                            r.profit >= 0 ? 'text-emerald-600' : 'text-rose-600'
                          }`}
                        >
                          {formatIDR(r.profit)}
                        </td>
                        <td className="py-2.5 pl-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleLoadClosingToDraft(r)}
                              className="h-7 rounded-md border border-zinc-200 bg-white px-2 text-[11px] font-medium text-zinc-700 hover:bg-zinc-50"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteClosing(r)}
                              aria-label="Hapus arsip"
                              className="flex h-7 w-7 items-center justify-center rounded-md text-zinc-400 hover:bg-rose-50 hover:text-rose-600"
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

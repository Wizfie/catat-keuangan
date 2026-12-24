export interface BusinessReviewDraft {
  /** YYYY-MM period being reviewed (e.g. '2026-12') */
  periodKey: string;
  /** All cash across bank accounts + wallets/e-wallets at check time (tgl 27) */
  totalCash: number | null;
  /** Salary income deposited around tgl 26 */
  salaryIncome: number | null;
  /** Leftover personal budget from prior month */
  initialPersonalBalance: number | null;
  /** Total personal / daily spending this period */
  personalExpense: number | null;
  /** Unpaid customer receivables */
  receivables: number | null;
  /** Unpaid supplier / business payables */
  businessDebt: number | null;
  /** Due CC/Paylater bill up to cutoff 25 (0 if already paid on tgl 26/27) */
  ccDue: number | null;
  /** New CC/Paylater transactions after cutoff 25 (tgl 26-27) */
  ccAfterCutoff: number | null;
  /** Prior month's Net Business Position baseline (empty/0 = first month) */
  priorCapital: number | null;
}

export interface BusinessClosingRecord {
  id: string;
  periodKey: string;
  totalCash: number;
  salaryIncome: number;
  initialPersonalBalance: number;
  personalExpense: number;
  personalBudgetAvailable: number;
  remainingPersonalBalance: number;
  pureBusinessCash: number;
  receivables: number;
  businessDebt: number;
  ccDue: number;
  ccAfterCutoff: number;
  totalLiabilities: number;
  netBusinessPosition: number;
  priorCapital: number;
  prive: number;
  profit: number;
  closedAt: string;
}

export interface ConsistencyCheck {
  id: string;
  label: string;
  ok: boolean;
  actionHint: string;
}

export interface BusinessReviewCalc {
  totalCash: number;
  salaryIncome: number;
  initialPersonalBalance: number;
  personalExpense: number;
  receivables: number;
  businessDebt: number;
  ccDue: number;
  ccAfterCutoff: number;
  priorCapital: number;
  personalBudgetAvailable: number;
  remainingPersonalBalance: number;
  pureBusinessCash: number;
  totalLiabilities: number;
  netBusinessPosition: number;
  prive: number;
  profit: number;
  budgetDiff: number;
  budgetStatus: 'empty' | 'surplus' | 'exceeded';
  isComplete: boolean;
  missingCount: number;
  checks: ConsistencyCheck[];
  allChecksOk: boolean;
  readyToClose: boolean;
}

const DRAFT_KEY = 'dompetku_business_review_draft_v1';
const CLOSINGS_KEY = 'dompetku_business_closings_v1';

const MONTH_NAMES_ID = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

export function formatPeriodFullID(periodKey: string): string {
  const match = periodKey.match(/^(\d{4})-(\d{2})$/);
  if (!match) return periodKey;
  const year = Number(match[1]);
  const month = Number(match[2]);
  return `${MONTH_NAMES_ID[month - 1] ?? match[2]} ${year}`;
}

export function formatPeriodShortID(periodKey: string): string {
  const match = periodKey.match(/^(\d{4})-(\d{2})$/);
  if (!match) return periodKey;
  const year = match[1].slice(2);
  const month = Number(match[2]);
  return `${(MONTH_NAMES_ID[month - 1] ?? match[2]).slice(0, 3)} ${year}`;
}

export function shiftPeriodKey(periodKey: string, deltaMonths: number): string {
  const match = periodKey.match(/^(\d{4})-(\d{2})$/);
  const baseYear = match ? Number(match[1]) : new Date().getFullYear();
  const baseMonth = match ? Number(match[2]) - 1 : new Date().getMonth();
  const d = new Date(Date.UTC(baseYear, baseMonth + deltaMonths, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function createEmptyBusinessDraft(periodKey: string): BusinessReviewDraft {
  return {
    periodKey,
    totalCash: null,
    salaryIncome: null,
    initialPersonalBalance: null,
    personalExpense: null,
    receivables: null,
    businessDebt: null,
    ccDue: null,
    ccAfterCutoff: null,
    priorCapital: null,
  };
}

function n(val: number | null | undefined): number {
  if (val === null || val === undefined || !Number.isFinite(val)) return 0;
  return Math.round(val);
}

/**
 * Exact formula parity with dev/Rekap Keuangan.xlsm:
 * - Jatah Pribadi = Gaji + Saldo Pribadi Awal
 * - Sisa Jatah Pribadi = MAX(0, Jatah - Pengeluaran Pribadi)
 * - Kas Usaha Murni = Total Cash - Sisa Jatah Pribadi
 * - Total Kewajiban = Hutang Usaha + CC Jatuh Tempo + CC Setelah Cutoff 25
 * - Posisi Bersih Usaha = Kas Usaha Murni + Piutang - Total Kewajiban
 * - Prive = MAX(0, Pengeluaran Pribadi - Jatah)
 * - Laba = (Posisi Bersih - Modal Bulan Lalu) + Prive (bulan pertama = Posisi Bersih)
 */
export function computeBusinessReview(draft: BusinessReviewDraft): BusinessReviewCalc {
  const totalCash = n(draft.totalCash);
  const salaryIncome = n(draft.salaryIncome);
  const initialPersonalBalance = n(draft.initialPersonalBalance);
  const personalExpense = n(draft.personalExpense);
  const receivables = n(draft.receivables);
  const businessDebt = n(draft.businessDebt);
  const ccDue = n(draft.ccDue);
  const ccAfterCutoff = n(draft.ccAfterCutoff);
  const priorCapital = n(draft.priorCapital);

  const personalBudgetAvailable = salaryIncome + initialPersonalBalance;
  const remainingPersonalBalance = Math.max(0, personalBudgetAvailable - personalExpense);
  const pureBusinessCash = totalCash - remainingPersonalBalance;
  const totalLiabilities = businessDebt + ccDue + ccAfterCutoff;
  const netBusinessPosition = pureBusinessCash + receivables - totalLiabilities;
  const prive = Math.max(0, personalExpense - personalBudgetAvailable);

  const requiredFields = [
    draft.totalCash,
    draft.salaryIncome,
    draft.initialPersonalBalance,
    draft.personalExpense,
    draft.receivables,
    draft.ccDue,
  ];
  const missingCount = requiredFields.filter((v) => v === null || !Number.isFinite(v)).length;
  const isComplete = /^\d{4}-\d{2}$/.test(draft.periodKey) && missingCount === 0;

  const profit = isComplete
    ? priorCapital > 0
      ? netBusinessPosition - priorCapital + prive
      : netBusinessPosition
    : 0;

  const budgetDiff = personalBudgetAvailable - personalExpense;
  const budgetStatus: BusinessReviewCalc['budgetStatus'] =
    personalBudgetAvailable === 0 && personalExpense === 0
      ? 'empty'
      : budgetDiff < 0
        ? 'exceeded'
        : 'surplus';

  const checks: ConsistencyCheck[] = [
    {
      id: 'remaining_lte_cash',
      label: 'Sisa jatah ≤ total cash',
      ok: remainingPersonalBalance <= totalCash,
      actionHint: 'Sisa jatah pribadi melebihi total cash. Cek input Cash/Gaji/Pengeluaran.',
    },
    {
      id: 'capital_or_first',
      label: 'Modal usaha / bulan pertama',
      ok: priorCapital > 0 || profit === netBusinessPosition || !isComplete,
      actionHint: 'Isi Modal Usaha Bulan Lalu (Posisi Bersih bulan lalu) mulai bulan ke-2.',
    },
    {
      id: 'business_cash_non_neg',
      label: 'Kas usaha tidak negatif',
      ok: pureBusinessCash >= 0,
      actionHint: 'Jatah pribadi yang tersisa lebih besar dari total cash aktual.',
    },
    {
      id: 'expense_lte_cash',
      label: 'Pengeluaran ≤ total cash',
      ok: personalExpense <= totalCash || totalCash === 0 && personalExpense === 0,
      actionHint: 'Cek ulang nominal Pengeluaran Pribadi atau Total Cash aktual.',
    },
    {
      id: 'liabilities_match',
      label: 'Total kewajiban = komponen',
      ok: totalLiabilities === businessDebt + ccDue + ccAfterCutoff,
      actionHint: 'Penjumlahan Hutang Usaha + CC Jatuh Tempo + Pasca-Cutoff tidak sesuai.',
    },
    {
      id: 'summary_consistency',
      label: 'Total jatah = gaji + saldo awal',
      ok: personalBudgetAvailable === salaryIncome + initialPersonalBalance,
      actionHint: 'Periksa kembali Gaji & Saldo Pribadi Awal.',
    },
  ];

  const allChecksOk = checks.every((c) => c.ok);
  const readyToClose = isComplete && allChecksOk;

  return {
    totalCash,
    salaryIncome,
    initialPersonalBalance,
    personalExpense,
    receivables,
    businessDebt,
    ccDue,
    ccAfterCutoff,
    priorCapital,
    personalBudgetAvailable,
    remainingPersonalBalance,
    pureBusinessCash,
    totalLiabilities,
    netBusinessPosition,
    prive,
    profit,
    budgetDiff,
    budgetStatus,
    isComplete,
    missingCount,
    checks,
    allChecksOk,
    readyToClose,
  };
}

export function buildClosingRecord(draft: BusinessReviewDraft): BusinessClosingRecord {
  const c = computeBusinessReview(draft);
  return {
    id: `bc_${draft.periodKey.replace('-', '')}`,
    periodKey: draft.periodKey,
    totalCash: c.totalCash,
    salaryIncome: c.salaryIncome,
    initialPersonalBalance: c.initialPersonalBalance,
    personalExpense: c.personalExpense,
    personalBudgetAvailable: c.personalBudgetAvailable,
    remainingPersonalBalance: c.remainingPersonalBalance,
    pureBusinessCash: c.pureBusinessCash,
    receivables: c.receivables,
    businessDebt: c.businessDebt,
    ccDue: c.ccDue,
    ccAfterCutoff: c.ccAfterCutoff,
    totalLiabilities: c.totalLiabilities,
    netBusinessPosition: c.netBusinessPosition,
    priorCapital: c.priorCapital,
    prive: c.prive,
    profit: c.profit,
    closedAt: new Date().toISOString(),
  };
}

export function dedupeClosings(records: BusinessClosingRecord[]): BusinessClosingRecord[] {
  const byPeriod = new Map<string, BusinessClosingRecord>();
  for (const r of records) {
    if (!/^\d{4}-\d{2}$/.test(r.periodKey)) continue;
    const prev = byPeriod.get(r.periodKey);
    if (!prev || (Date.parse(r.closedAt) || 0) >= (Date.parse(prev.closedAt) || 0)) {
      byPeriod.set(r.periodKey, r);
    }
  }
  return Array.from(byPeriod.values()).sort((a, b) => b.periodKey.localeCompare(a.periodKey));
}

export function loadBusinessDraft(fallbackPeriodKey: string): BusinessReviewDraft {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (!raw) return createEmptyBusinessDraft(fallbackPeriodKey);
    const p = JSON.parse(raw) as Partial<BusinessReviewDraft>;
    return {
      ...createEmptyBusinessDraft(fallbackPeriodKey),
      ...p,
      periodKey:
        typeof p.periodKey === 'string' && /^\d{4}-\d{2}$/.test(p.periodKey)
          ? p.periodKey
          : fallbackPeriodKey,
    };
  } catch {
    return createEmptyBusinessDraft(fallbackPeriodKey);
  }
}

export function saveBusinessDraft(draft: BusinessReviewDraft) {
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
  } catch {
    // ignore storage errors
  }
}

export function loadBusinessClosings(): BusinessClosingRecord[] {
  try {
    const raw = localStorage.getItem(CLOSINGS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return dedupeClosings(parsed as BusinessClosingRecord[]);
  } catch {
    return [];
  }
}

export function saveBusinessClosings(records: BusinessClosingRecord[]): BusinessClosingRecord[] {
  const clean = dedupeClosings(records);
  try {
    localStorage.setItem(CLOSINGS_KEY, JSON.stringify(clean));
  } catch {
    // ignore storage errors
  }
  return clean;
}

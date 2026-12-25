export interface BusinessReviewDraft {
  /** YYYY-MM period being reviewed (e.g. '2026-12') */
  periodKey: string;
  /** All actual money across banks + e-wallets + physical cash at month-end review */
  totalCash: number | null;
  /** Current personal wallet remaining balance (auto-read from personal wallet, CAN BE NEGATIVE) */
  remainingPersonalBalance: number | null;
  /** New tgl 26 salary already sitting in bank/totalCash but NOT yet added to personal wallet */
  pendingSalary: number | null;
  /** Unpaid customer receivables (auto-read from business receivables) */
  receivables: number | null;
  /** Unpaid CC / PayLater bills (0 if already paid) */
  ccDue: number | null;
  /** Unpaid supplier / business payables (separate input) */
  businessDebt: number | null;
  /** Prior month's Net Business Position / Business wallet balance */
  priorCapital: number | null;
}

export interface BusinessReviewSettings {
  businessWalletId: string;
  personalWalletId: string;
  lastSalaryAmount: number;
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
  remainingPersonalBalance: number;
  pendingSalary: number;
  receivables: number;
  businessDebt: number;
  ccDue: number;
  priorCapital: number;
  pureBusinessCash: number;
  totalLiabilities: number;
  netBusinessPosition: number;
  /** Positive magnitude when personal wallet is negative (informational only; already preserved by continue-minus math) */
  personalDeficit: number;
  profit: number;
  isComplete: boolean;
  checks: ConsistencyCheck[];
  allChecksOk: boolean;
  readyToClose: boolean;
}

const DRAFT_KEY = 'dompetku_business_review_draft_v2';
const LEGACY_DRAFT_KEY = 'dompetku_business_review_draft_v1';
const SETTINGS_KEY = 'dompetku_business_review_settings_v1';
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
    remainingPersonalBalance: 0,
    pendingSalary: 0,
    receivables: 0,
    ccDue: 0,
    businessDebt: 0,
    priorCapital: 0,
  };
}

function n(val: number | null | undefined): number {
  if (val === null || val === undefined || !Number.isFinite(val)) return 0;
  return Math.round(val);
}

/**
 * Simplified continue-balance business closing formula:
 * - Kas Usaha Murni = Total Uang Semua Tempat - Sisa Dompet Pribadi - Gaji Tgl 26 (belum masuk dompet)
 *   (Note: if Sisa Dompet Pribadi is negative, e.g. -500rb, subtracting it automatically adds +500rb
 *    back to Kas Usaha Murni so business profit stays exact and personal wallet continues negative.)
 * - Total Kewajiban = Tagihan CC/PayLater Belum Dibayar + Hutang Usaha/Supplier
 * - Uang Bisnis Baru (Bersih) = Kas Usaha Murni - Total Kewajiban + Total Piutang Pelanggan
 * - Keuntungan Bulan Ini = Uang Bisnis Baru (Bersih) - Uang Bisnis Sebelumnya
 */
export function computeBusinessReview(draft: BusinessReviewDraft): BusinessReviewCalc {
  const totalCash = n(draft.totalCash);
  const remainingPersonalBalance = n(draft.remainingPersonalBalance);
  const pendingSalary = Math.max(0, n(draft.pendingSalary));
  const receivables = Math.max(0, n(draft.receivables));
  const ccDue = Math.max(0, n(draft.ccDue));
  const businessDebt = Math.max(0, n(draft.businessDebt));
  const priorCapital = n(draft.priorCapital);

  const pureBusinessCash = totalCash - remainingPersonalBalance - pendingSalary;
  const totalLiabilities = ccDue + businessDebt;
  const netBusinessPosition = pureBusinessCash - totalLiabilities + receivables;
  const personalDeficit = remainingPersonalBalance < 0 ? Math.abs(remainingPersonalBalance) : 0;

  const isComplete =
    /^\d{4}-\d{2}$/.test(draft.periodKey) &&
    draft.totalCash !== null &&
    Number.isFinite(draft.totalCash);

  const profit = isComplete
    ? priorCapital !== 0
      ? netBusinessPosition - priorCapital
      : netBusinessPosition
    : 0;

  const checks: ConsistencyCheck[] = [
    {
      id: 'total_cash_filled',
      label: 'Total Uang di Semua Tempat terisi',
      ok: isComplete,
      actionHint: 'Masukkan jumlah uang riil di semua rekening/e-wallet/tunai.',
    },
    {
      id: 'business_cash_non_neg',
      label: 'Kas Usaha Murni tidak negatif',
      ok: !isComplete || pureBusinessCash >= 0,
      actionHint: 'Sisa Dompet Pribadi + Gaji Tgl 26 melebihi Total Uang aktual. Cek ulang nominal.',
    },
    {
      id: 'net_business_non_neg',
      label: 'Uang Bisnis Baru tidak negatif',
      ok: !isComplete || netBusinessPosition >= 0,
      actionHint: 'Total kewajiban melebihi kas usaha + piutang. Pastikan input CC/Hutang sudah benar.',
    },
  ];

  const allChecksOk = checks.every((c) => c.ok);
  const readyToClose = isComplete && allChecksOk;

  return {
    totalCash,
    remainingPersonalBalance,
    pendingSalary,
    receivables,
    businessDebt,
    ccDue,
    priorCapital,
    pureBusinessCash,
    totalLiabilities,
    netBusinessPosition,
    personalDeficit,
    profit,
    isComplete,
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
    salaryIncome: c.pendingSalary,
    initialPersonalBalance: 0,
    personalExpense: 0,
    personalBudgetAvailable: c.remainingPersonalBalance + c.pendingSalary,
    remainingPersonalBalance: c.remainingPersonalBalance,
    pureBusinessCash: c.pureBusinessCash,
    receivables: c.receivables,
    businessDebt: c.businessDebt,
    ccDue: c.ccDue,
    ccAfterCutoff: 0,
    totalLiabilities: c.totalLiabilities,
    netBusinessPosition: c.netBusinessPosition,
    priorCapital: c.priorCapital,
    prive: c.personalDeficit,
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
    if (raw) {
      const p = JSON.parse(raw) as Partial<BusinessReviewDraft>;
      return {
        ...createEmptyBusinessDraft(fallbackPeriodKey),
        ...p,
        periodKey:
          typeof p.periodKey === 'string' && /^\d{4}-\d{2}$/.test(p.periodKey)
            ? p.periodKey
            : fallbackPeriodKey,
      };
    }

    // One-time migration from legacy draft v1 if present
    const legacyRaw = localStorage.getItem(LEGACY_DRAFT_KEY);
    if (legacyRaw) {
      const p = JSON.parse(legacyRaw) as Record<string, unknown>;
      const numOr = (v: unknown, fb: number | null) =>
        typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : fb;
      const ccDueLegacy = (numOr(p.ccDue, 0) ?? 0) + (numOr(p.ccAfterCutoff, 0) ?? 0);
      return {
        periodKey:
          typeof p.periodKey === 'string' && /^\d{4}-\d{2}$/.test(p.periodKey)
            ? p.periodKey
            : fallbackPeriodKey,
        totalCash: numOr(p.totalCash, null),
        remainingPersonalBalance: 0,
        pendingSalary: 0,
        receivables: numOr(p.receivables, 0),
        ccDue: ccDueLegacy,
        businessDebt: numOr(p.businessDebt, 0),
        priorCapital: numOr(p.priorCapital, 0),
      };
    }

    return createEmptyBusinessDraft(fallbackPeriodKey);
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

export function loadBusinessReviewSettings(): BusinessReviewSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { businessWalletId: '', personalWalletId: '', lastSalaryAmount: 5_500_000 };
    const p = JSON.parse(raw) as Partial<BusinessReviewSettings>;
    return {
      businessWalletId: typeof p.businessWalletId === 'string' ? p.businessWalletId : '',
      personalWalletId: typeof p.personalWalletId === 'string' ? p.personalWalletId : '',
      lastSalaryAmount:
        typeof p.lastSalaryAmount === 'number' && Number.isFinite(p.lastSalaryAmount) && p.lastSalaryAmount >= 0
          ? Math.round(p.lastSalaryAmount)
          : 5_500_000,
    };
  } catch {
    return { businessWalletId: '', personalWalletId: '', lastSalaryAmount: 5_500_000 };
  }
}

export function saveBusinessReviewSettings(settings: BusinessReviewSettings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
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

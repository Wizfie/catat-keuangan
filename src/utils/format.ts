const idrFormatter = new Intl.NumberFormat('id-ID', {
  style: 'currency',
  currency: 'IDR',
  maximumFractionDigits: 0,
});

const numberFormatter = new Intl.NumberFormat('id-ID', {
  maximumFractionDigits: 0,
});

export function formatIDR(amount: number, showSign = false): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  const formatted = idrFormatter.format(Math.abs(safe)).replace(/\u00a0/g, ' ');
  if (safe < 0) return `-${formatted}`;
  if (showSign && safe > 0) return `+${formatted}`;
  return formatted;
}

export function formatNumber(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  return numberFormatter.format(safe);
}

/**
 * Formats an integer/digit string with "." thousand separators (e.g. "1500000" -> "1.500.000").
 * Preserves empty string as "" and optional leading "-".
 */
export function formatThousandDots(raw: number | string | null | undefined): string {
  if (raw === null || raw === undefined) return '';
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return '';
    const rounded = Math.round(raw);
    const sign = rounded < 0 ? '-' : '';
    const digits = String(Math.abs(rounded));
    return sign + digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  }
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const sign = trimmed.startsWith('-') ? '-' : '';
  const digits = trimmed.replace(/\D/g, '');
  if (!digits) return '';
  // Avoid leading zeroes like "00500" except single "0"
  const normalized = digits.replace(/^0+(?=\d)/, '');
  return sign + normalized.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/**
 * Parses a dot-formatted money string into a non-negative integer (e.g. "Rp 1.500.000" -> 1500000).
 */
export function parseThousandDots(raw: string): number {
  const digits = raw.replace(/\D/g, '');
  if (!digits) return 0;
  const val = Number(digits);
  return Number.isFinite(val) ? Math.round(val) : 0;
}

/**
 * Formats plain integer runs (>= 4 digits) inside calculator expressions with "." separators,
 * while preserving user-typed decimal shorthands like "1.5jt", "1.25k", or trailing "1.".
 */
export function formatExpressionForDisplay(raw: string): string {
  if (!raw) return '';
  return raw.replace(/\d+(?:\.\d*)?(?:jt|juta|rb|ribu|k)?/gi, (token) => {
    // Keep any token that already contains a decimal dot untouched (e.g. 1.5jt, 1., 10.5)
    if (token.includes('.')) return token;
    const match = token.match(/^(\d+)([a-z]*)$/i);
    if (!match) return token;
    const [, digits, suffix] = match;
    if (digits.length < 4) return token;
    return digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + suffix;
  });
}

/**
 * Reverses display thousand-separator dots back to a raw expression string for calculator evaluation.
 * Preserves literal decimal dots when the user types them (e.g. "1." -> "1.5" -> "1.5jt").
 */
export function parseExpressionFromDisplay(nextDisplay: string, prevRaw: string): string {
  const prevDisplay = formatExpressionForDisplay(prevRaw);

  // If the user just typed a single "." character, keep it as a literal decimal dot.
  if (nextDisplay.length === prevDisplay.length + 1) {
    let diffIdx = -1;
    for (let i = 0; i < nextDisplay.length; i++) {
      if (nextDisplay[i] !== prevDisplay[i]) {
        diffIdx = i;
        break;
      }
    }
    if (diffIdx >= 0 && nextDisplay[diffIdx] === '.') {
      // Remove only dots that belong to previously formatted integer segments around it
      const before = nextDisplay.slice(0, diffIdx);
      const after = nextDisplay.slice(diffIdx + 1);
      // Compare against raw tokens: keep the newly inserted dot, strip auto-dots from other tokens
      const prevRawTokens = prevRaw.match(/\d+(?:\.\d*)?(?:jt|juta|rb|ribu|k)?/gi) ?? [];
      const decimalTokens = new Set(prevRawTokens.filter((t) => t.includes('.')));
      const cleanOther = (part: string) =>
        part.replace(/\d+(?:\.\d+)+/g, (m) => (decimalTokens.has(m) ? m : m.replace(/\./g, '')));
      return cleanOther(before) + '.' + cleanOther(after);
    }
  }

  // Track ALL numeric tokens in prevRaw so non-dotted tokens (like "25k") don't shift indices
  const tokenRegex = /\d+(?:\.\d*)*(?:jt|juta|rb|ribu|k)?/gi;
  const prevTokens = prevRaw.match(tokenRegex) ?? [];
  const nextTokens = nextDisplay.match(tokenRegex) ?? [];
  const aligned = prevTokens.length === nextTokens.length;
  const prevHadDecimalAt = prevTokens.map((t) => t.includes('.'));

  let tokenIdx = 0;
  return nextDisplay.replace(tokenRegex, (tok) => {
    const idx = tokenIdx++;
    if (!tok.includes('.')) return tok;

    const dots = (tok.match(/\./g) ?? []).length;
    // Multiple dots (e.g. "1.500.000" or pasted "1.500.000") are always thousand separators
    if (dots >= 2) {
      return tok.replace(/\./g, '');
    }

    const prevWasDecimal = aligned ? (prevHadDecimalAt[idx] ?? false) : false;

    // Keep user-typed decimal tokens (e.g. "1.", "1.5", "1.25", "1.5jt")
    if (prevWasDecimal) {
      return tok;
    }

    // Preserve shorthand decimal like "1.5jt" or "2.5k" when pasted/edited
    if (/^\d+\.\d{1,2}(?:jt|juta|rb|ribu|k)$/i.test(tok)) {
      return tok;
    }

    // Pasted single-dot Indonesian thousand format (e.g. "50.000" or "5.500")
    const isPasteOrBulk = Math.abs(nextDisplay.length - prevDisplay.length) > 1;
    if (isPasteOrBulk && /^\d{1,3}\.\d{3}$/.test(tok)) {
      return tok.replace(/\./g, '');
    }

    // Previously formatted integer token being edited (e.g. "50.0000" or "50.00")
    if (/^\d{1,3}\.\d{2,4}(?:jt|juta|rb|ribu|k)?$/i.test(tok)) {
      return tok.replace(/\./g, '');
    }

    return tok;
  });
}

export function formatCompactIDR(amount: number): string {
  const abs = Math.abs(amount);
  const sign = amount < 0 ? '-' : '';
  if (abs >= 1_000_000_000) {
    return `${sign}Rp ${(abs / 1_000_000_000).toFixed(1).replace('.', ',')} M`;
  }
  if (abs >= 1_000_000) {
    return `${sign}Rp ${(abs / 1_000_000).toFixed(1).replace('.', ',')} jt`;
  }
  if (abs >= 1_000) {
    return `${sign}Rp ${(abs / 1_000).toFixed(0)} rb`;
  }
  return `${sign}Rp ${Math.round(abs)}`;
}

export function getCurrentMonthKey(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function getTodayDateStr(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getCurrentTimeStr(date = new Date()): string {
  const h = String(date.getHours()).padStart(2, '0');
  const m = String(date.getMinutes()).padStart(2, '0');
  return `${h}:${m}`;
}

export function formatMonthLabel(monthKey: string): string {
  const [y, m] = monthKey.split('-').map(Number);
  if (!y || !m) return monthKey;
  const d = new Date(y, m - 1, 1);
  return d.toLocaleDateString('id-ID', { month: 'long', year: 'numeric' });
}

export function formatShortMonthLabel(monthKey: string): string {
  const [y, m] = monthKey.split('-').map(Number);
  if (!y || !m) return monthKey;
  const d = new Date(y, m - 1, 1);
  return d.toLocaleDateString('id-ID', { month: 'short', year: '2-digit' });
}

export function formatDateID(dateStr: string): string {
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3) return dateStr;
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  return d.toLocaleDateString('id-ID', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function shiftMonth(monthKey: string, delta: number): string {
  const [y, m] = monthKey.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return getCurrentMonthKey(d);
}

export function clampCutoffDay(day: number): number {
  if (!Number.isFinite(day)) return 1;
  return Math.min(28, Math.max(1, Math.round(day)));
}

/**
 * Returns inclusive YYYY-MM-DD start/end bounds for a period key.
 * When cutoffDay === 1, uses normal calendar month (01..lastDay).
 * When cutoffDay is 2..28 (e.g. 25), "2026-12" covers 2026-11-25 .. 2026-12-24.
 */
export function getPeriodRange(monthKey: string, cutoffDay = 1): { start: string; end: string } {
  const [y, m] = monthKey.split('-').map(Number);
  const cutoff = clampCutoffDay(cutoffDay);
  if (cutoff === 1) {
    const lastDay = new Date(y, m, 0).getDate();
    const mm = String(m).padStart(2, '0');
    return {
      start: `${y}-${mm}-01`,
      end: `${y}-${mm}-${String(lastDay).padStart(2, '0')}`,
    };
  }
  const prevKey = shiftMonth(monthKey, -1);
  const ddStart = String(cutoff).padStart(2, '0');
  const ddEnd = String(cutoff - 1).padStart(2, '0');
  return {
    start: `${prevKey}-${ddStart}`,
    end: `${monthKey}-${ddEnd}`,
  };
}

export function getPeriodMonthKey(dateStr: string, cutoffDay = 1): string {
  const cutoff = clampCutoffDay(cutoffDay);
  const monthPart = dateStr.slice(0, 7);
  if (cutoff === 1 || dateStr.length < 10) return monthPart;
  const day = Number(dateStr.slice(8, 10));
  if (Number.isFinite(day) && day >= cutoff) {
    return shiftMonth(monthPart, 1);
  }
  return monthPart;
}

export function getCurrentPeriodMonthKey(date = new Date(), cutoffDay = 1): string {
  return getPeriodMonthKey(getTodayDateStr(date), cutoffDay);
}

export function isDateInPeriod(dateStr: string, monthKey: string, cutoffDay = 1): boolean {
  const cutoff = clampCutoffDay(cutoffDay);
  if (cutoff === 1) return dateStr.startsWith(monthKey);
  const { start, end } = getPeriodRange(monthKey, cutoff);
  return dateStr >= start && dateStr <= end;
}

export function formatPeriodRangeLabel(monthKey: string, cutoffDay = 1): string {
  const cutoff = clampCutoffDay(cutoffDay);
  if (cutoff === 1) return formatMonthLabel(monthKey);
  const { start, end } = getPeriodRange(monthKey, cutoff);
  const [sy, sm, sd] = start.split('-').map(Number);
  const [ey, em, ed] = end.split('-').map(Number);
  const sDate = new Date(sy, sm - 1, sd);
  const eDate = new Date(ey, em - 1, ed);
  if (sy === ey) {
    const sLabel = sDate.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' });
    const eLabel = eDate.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
    return `${sLabel} – ${eLabel}`;
  }
  const sLabel = sDate.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
  const eLabel = eDate.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
  return `${sLabel} – ${eLabel}`;
}

export function generateId(prefix = 'id'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

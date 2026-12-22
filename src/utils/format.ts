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

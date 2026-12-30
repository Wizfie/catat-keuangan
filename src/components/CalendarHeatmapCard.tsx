import { X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useFinanceStore } from '../store/useFinanceStore';
import type { Transaction } from '../types/finance';
import {
  formatCompactIDR,
  formatDateID,
  formatIDR,
  formatPeriodRangeLabel,
  getPeriodRange,
  getTodayDateStr,
} from '../utils/format';
import { IconBadge } from './IconBadge';
import { InfoTooltip } from './InfoTooltip';

const WEEKDAYS = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'];

function shortTileVal(val: number): string {
  if (!Number.isFinite(val) || val <= 0) return '';
  if (val >= 1_000_000_000) return `${(val / 1_000_000_000).toFixed(1).replace(/\.0$/, '').replace('.', ',')}M`;
  if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(1).replace(/\.0$/, '').replace('.', ',')}jt`;
  if (val >= 1_000) return `${Math.round(val / 1_000)}k`;
  return String(Math.round(val));
}

function getLevel(value: number, maxValue: number): 0 | 1 | 2 | 3 | 4 {
  if (value <= 0 || maxValue <= 0) return 0;
  const ratio = value / maxValue;
  if (ratio <= 0.25) return 1;
  if (ratio <= 0.5) return 2;
  if (ratio <= 0.75) return 3;
  return 4;
}

function parseIsoLocal(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

function toIsoLocal(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function CalendarHeatmapCard() {
  const {
    transactions,
    categories,
    wallets,
    selectedMonth,
    monthCutoffDay,
    setSelectedTransactionId,
  } = useFinanceStore();

  const [selectedDate, setSelectedDate] = useState<string | null>(null);

  const todayIso = getTodayDateStr();
  const catMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const walletMap = useMemo(() => new Map(wallets.map((w) => [w.id, w])), [wallets]);

  const { start, end } = useMemo(
    () => getPeriodRange(selectedMonth, monthCutoffDay),
    [selectedMonth, monthCutoffDay]
  );

  const {
    days,
    leadingBlanks,
    maxNegNet,
    maxPosNet,
    activeDays,
    peakIncomeDay,
    peakExpenseDay,
  } = useMemo(() => {
    const startDate = parseIsoLocal(start);
    const endDate = parseIsoLocal(end);
    const blanks = (startDate.getDay() + 6) % 7; // Monday = 0, Sunday = 6

    const byDate = new Map<string, { expense: number; income: number; txs: Transaction[] }>();
    for (const tx of transactions) {
      if (tx.date < start || tx.date > end) continue;
      const entry = byDate.get(tx.date) ?? { expense: 0, income: 0, txs: [] };
      if (tx.type === 'expense') entry.expense += tx.amount;
      if (tx.type === 'income') entry.income += tx.amount;
      entry.txs.push(tx);
      byDate.set(tx.date, entry);
    }

    const list: Array<{
      iso: string;
      dayNum: number;
      monthTag: string | null;
      expense: number;
      income: number;
      net: number;
      txs: Transaction[];
    }> = [];

    const cur = new Date(startDate);
    let idx = 0;
    let active = 0;
    let maxNeg = 0;
    let maxPos = 0;
    let peakInc: { iso: string; value: number } | null = null;
    let peakExp: { iso: string; value: number } | null = null;

    while (cur <= endDate) {
      const iso = toIsoLocal(cur);
      const dayNum = cur.getDate();
      const entry = byDate.get(iso);
      const expense = entry?.expense ?? 0;
      const income = entry?.income ?? 0;
      const net = income - expense;

      if (income > 0 || expense > 0) {
        active++;
      }
      if (net < 0 && Math.abs(net) > maxNeg) maxNeg = Math.abs(net);
      if (net > 0 && net > maxPos) maxPos = net;
      if (income > 0 && (!peakInc || income > peakInc.value)) peakInc = { iso, value: income };
      if (expense > 0 && (!peakExp || expense > peakExp.value)) peakExp = { iso, value: expense };

      const showMonthTag = monthCutoffDay > 1 && (idx === 0 || dayNum === 1);
      const monthTag = showMonthTag
        ? cur.toLocaleDateString('id-ID', { month: 'short' })
        : null;

      list.push({
        iso,
        dayNum,
        monthTag,
        expense,
        income,
        net,
        txs: entry?.txs ?? [],
      });

      cur.setDate(cur.getDate() + 1);
      idx++;
    }

    return {
      days: list,
      leadingBlanks: blanks,
      maxNegNet: maxNeg,
      maxPosNet: maxPos,
      activeDays: active,
      peakIncomeDay: peakInc,
      peakExpenseDay: peakExp,
    };
  }, [start, end, transactions, monthCutoffDay]);

  const activeDayDetail = useMemo(
    () => (selectedDate ? days.find((d) => d.iso === selectedDate) ?? null : null),
    [selectedDate, days]
  );

  return (
    <section className="rounded-xl border border-border bg-card p-4 shadow-2xs sm:p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <h2 className="text-sm font-semibold tracking-tight text-foreground">
            Kalender Harian (Heatmap)
          </h2>
          <InfoTooltip
            align="left"
            text={`Gabungan pemasukan (+) dan pengeluaran (-) per tanggal pada periode ${formatPeriodRangeLabel(selectedMonth, monthCutoffDay)}. Warna biru menandakan surplus harian, merah menandakan defisit harian. Klik tanggal untuk rincian transaksi.`}
          />
        </div>
        <span className="text-[11px] text-muted-foreground tabular-nums">
          {formatPeriodRangeLabel(selectedMonth, monthCutoffDay)}
        </span>
      </div>

      {/* Compact Stats Strip */}
      <div className="mb-3 grid grid-cols-3 gap-2">
        <div className="rounded-lg border border-border bg-muted/60 px-2.5 py-1.5">
          <p className="text-[10px] text-muted-foreground">Hari Aktif</p>
          <p className="text-xs font-semibold text-foreground tabular-nums">
            {activeDays} / {days.length}
          </p>
        </div>
        <div className="rounded-lg border border-border bg-muted/60 px-2.5 py-1.5">
          <p className="truncate text-[10px] text-muted-foreground">
            Masuk Tertinggi
            {peakIncomeDay && (
              <span className="ml-1 hidden text-subtle-foreground sm:inline">
                ({parseIsoLocal(peakIncomeDay.iso).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })})
              </span>
            )}
          </p>
          <p className="truncate text-xs font-semibold text-info tabular-nums">
            {peakIncomeDay ? formatCompactIDR(peakIncomeDay.value) : 'Rp 0'}
          </p>
        </div>
        <div className="rounded-lg border border-border bg-muted/60 px-2.5 py-1.5">
          <p className="truncate text-[10px] text-muted-foreground">
            Keluar Tertinggi
            {peakExpenseDay && (
              <span className="ml-1 hidden text-subtle-foreground sm:inline">
                ({parseIsoLocal(peakExpenseDay.iso).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })})
              </span>
            )}
          </p>
          <p className="truncate text-xs font-semibold text-expense tabular-nums">
            {peakExpenseDay ? formatCompactIDR(peakExpenseDay.value) : 'Rp 0'}
          </p>
        </div>
      </div>

      {/* Weekday Labels */}
      <div className="mb-1 grid grid-cols-7 gap-1 text-center sm:gap-1.5">
        {WEEKDAYS.map((w) => (
          <span key={w} className="text-[10px] font-medium text-subtle-foreground">
            {w}
          </span>
        ))}
      </div>

      {/* Calendar Grid */}
      <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
        {Array.from({ length: leadingBlanks }).map((_, i) => (
          <div key={`blank-${i}`} className="min-h-[48px] sm:min-h-[58px]" />
        ))}

        {days.map((day) => {
          const isNeg = day.net < 0;
          const isPos = day.net > 0;
          const level = isNeg
            ? getLevel(Math.abs(day.net), maxNegNet)
            : isPos
              ? getLevel(day.net, maxPosNet)
              : 0;
          const colorCls =
            level === 0
              ? 'heatmap-empty'
              : isNeg
                ? `heatmap-exp-${level}`
                : `heatmap-inc-${level}`;
          const isDarkText = level <= 2;
          const isToday = day.iso === todayIso;
          const isSelected = selectedDate === day.iso;

          return (
            <button
              key={day.iso}
              type="button"
              onClick={() => setSelectedDate(isSelected ? null : day.iso)}
              title={`${formatDateID(day.iso)} — Masuk: ${formatIDR(day.income)} | Keluar: ${formatIDR(day.expense)}${day.txs.length > 0 ? ` (${day.txs.length} transaksi)` : ''}`}
              className={`flex min-h-[48px] flex-col items-start justify-between rounded-md border p-1 text-left transition sm:min-h-[58px] sm:rounded-lg sm:p-1.5 ${colorCls} ${
                isSelected
                  ? 'ring-2 ring-foreground ring-offset-1'
                  : isToday
                    ? 'ring-2 ring-primary/80'
                    : 'hover:opacity-90'
              }`}
            >
              <span className="flex w-full items-center justify-between gap-0.5 text-[10px] font-semibold leading-none tabular-nums">
                <span>
                  {day.dayNum}
                  {day.monthTag && (
                    <span className="ml-0.5 hidden text-[8px] font-normal opacity-80 sm:inline">
                      {day.monthTag}
                    </span>
                  )}
                </span>
                {day.txs.length > 0 && (
                  <span className="hidden text-[8px] font-medium opacity-75 sm:inline">
                    {day.txs.length}×
                  </span>
                )}
              </span>

              {day.income > 0 || day.expense > 0 ? (
                <div className="flex w-full flex-col items-end gap-0.5 leading-none tabular-nums">
                  {day.income > 0 && (
                    <span
                      className={`max-w-full truncate text-[8px] font-semibold sm:text-[9px] ${
                        isDarkText ? 'heatmap-pos-text' : 'text-white'
                      }`}
                    >
                      +{shortTileVal(day.income)}
                    </span>
                  )}
                  {day.expense > 0 && (
                    <span
                      className={`max-w-full truncate text-[8px] font-semibold sm:text-[9px] ${
                        isDarkText ? 'heatmap-neg-text' : 'text-white'
                      }`}
                    >
                      -{shortTileVal(day.expense)}
                    </span>
                  )}
                </div>
              ) : (
                <span className="text-[9px] leading-none opacity-40">·</span>
              )}
            </button>
          );
        })}
      </div>

      {/* Diverging Color Legend */}
      <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5 text-[10px] text-muted-foreground sm:justify-end">
        <span className="font-medium text-expense">Keluar</span>
        <span className="heatmap-exp-4 h-3 w-3 rounded-[3px] border" />
        <span className="heatmap-exp-3 h-3 w-3 rounded-[3px] border" />
        <span className="heatmap-exp-2 h-3 w-3 rounded-[3px] border" />
        <span className="heatmap-exp-1 h-3 w-3 rounded-[3px] border" />
        <span className="heatmap-empty h-3 w-3 rounded-[3px] border" />
        <span className="heatmap-inc-1 h-3 w-3 rounded-[3px] border" />
        <span className="heatmap-inc-2 h-3 w-3 rounded-[3px] border" />
        <span className="heatmap-inc-3 h-3 w-3 rounded-[3px] border" />
        <span className="heatmap-inc-4 h-3 w-3 rounded-[3px] border" />
        <span className="font-medium text-info">Masuk</span>
      </div>

      {/* Selected Day Transactions */}
      {activeDayDetail && (
        <div className="mt-3 rounded-lg border border-border bg-muted/60 p-3">
          <div className="mb-2 flex items-center justify-between gap-2 border-b border-border/70 pb-2">
            <div>
              <p className="text-xs font-semibold text-foreground">{formatDateID(activeDayDetail.iso)}</p>
              <p className="text-[11px] text-muted-foreground tabular-nums">
                Masuk <span className="font-medium text-info">{formatIDR(activeDayDetail.income)}</span>
                {' · '}
                Keluar <span className="font-medium text-expense">{formatIDR(activeDayDetail.expense)}</span>
                {' · '}
                Selisih{' '}
                <span
                  className={`font-semibold ${
                    activeDayDetail.net >= 0 ? 'text-info' : 'text-expense'
                  }`}
                >
                  {activeDayDetail.net > 0 ? '+' : ''}
                  {formatIDR(activeDayDetail.net)}
                </span>
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSelectedDate(null)}
              className="rounded-sm p-1 text-subtle-foreground hover:bg-muted hover:text-card-foreground"
              aria-label="Tutup detail tanggal"
            >
              <X size={14} />
            </button>
          </div>

          {activeDayDetail.txs.length === 0 ? (
            <p className="py-2 text-center text-xs text-subtle-foreground">Tidak ada transaksi pada tanggal ini.</p>
          ) : (
            <div className="divide-y divide-border-subtle">
              {activeDayDetail.txs.map((tx) => {
                const cat = tx.categoryId ? catMap.get(tx.categoryId) : undefined;
                const wallet = walletMap.get(tx.walletId);
                return (
                  <button
                    key={tx.id}
                    type="button"
                    onClick={() => setSelectedTransactionId(tx.id)}
                    className="flex w-full items-center justify-between gap-2 py-2 text-left transition hover:opacity-80 first:pt-0 last:pb-0"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <IconBadge
                        name={cat?.icon ?? (tx.type === 'transfer' ? 'ArrowLeftRight' : 'Receipt')}
                        color={cat?.color ?? '#64748b'}
                        size="xs"
                      />
                      <div className="min-w-0">
                        <p className="truncate text-xs font-medium text-foreground">
                          {tx.note || tx.merchant || cat?.name || tx.type}
                        </p>
                        <p className="truncate text-[10px] text-muted-foreground">
                          {tx.time} · {wallet?.name ?? '-'}
                        </p>
                      </div>
                    </div>
                    <span
                      className={`shrink-0 text-xs font-semibold tabular-nums ${
                        tx.type === 'income'
                          ? 'text-income'
                          : tx.type === 'expense'
                            ? 'text-expense'
                            : 'text-card-foreground'
                      }`}
                    >
                      {tx.type === 'income' ? '+' : tx.type === 'expense' ? '-' : ''}
                      {formatIDR(tx.amount)}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

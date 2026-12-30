import { ChevronDown } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { CalendarHeatmapCard } from '../components/CalendarHeatmapCard';
import { InfoTooltip } from '../components/InfoTooltip';
import { useFinanceStore } from '../store/useFinanceStore';
import {
  computeCashflowSeries,
  computeCategoryBreakdown,
  computeNetWorthHistory,
} from '../utils/financeCalc';
import { formatCompactIDR, formatIDR, formatPeriodRangeLabel } from '../utils/format';

function shortChartVal(val: number): string {
  if (!Number.isFinite(val) || val === 0) return '';
  const abs = Math.abs(val);
  const sign = val < 0 ? '-' : '';
  if (abs >= 1_000_000_000) return `${sign}${(abs / 1_000_000_000).toFixed(1).replace(/\.0$/, '').replace('.', ',')}M`;
  if (abs >= 1_000_000) return `${sign}${(abs / 1_000_000).toFixed(1).replace(/\.0$/, '').replace('.', ',')}jt`;
  if (abs >= 1_000) return `${sign}${Math.round(abs / 1_000)}rb`;
  return `${sign}${Math.round(abs)}`;
}

export function AnalyticsView() {
  const { wallets, categories, transactions, selectedMonth, monthCutoffDay } = useFinanceStore();
  const [pieType, setPieType] = useState<'expense' | 'income' | 'compare'>('expense');
  const [expandedCatIds, setExpandedCatIds] = useState<Set<string>>(() => new Set());

  const cashflow = useMemo(
    () =>
      computeCashflowSeries(transactions, selectedMonth, 6, monthCutoffDay).map((item) => {
        const ratio = item.income > 0 ? Math.round(((item.income - item.expense) / item.income) * 100) : null;
        return { ...item, savingsPct: ratio };
      }),
    [transactions, selectedMonth, monthCutoffDay]
  );

  const netWorthHistory = useMemo(() => {
    const raw = computeNetWorthHistory(wallets, transactions, selectedMonth, 6, monthCutoffDay);
    return raw.map((item, idx) => {
      const prev = idx > 0 ? raw[idx - 1].netWorth : 0;
      const momPct = idx > 0 && prev !== 0 ? Math.round(((item.netWorth - prev) / Math.abs(prev)) * 100) : null;
      return { ...item, momPct };
    });
  }, [wallets, transactions, selectedMonth, monthCutoffDay]);

  const expenseBreakdown = useMemo(
    () => computeCategoryBreakdown(transactions, categories, selectedMonth, 'expense', monthCutoffDay),
    [transactions, categories, selectedMonth, monthCutoffDay]
  );

  const incomeBreakdown = useMemo(
    () => computeCategoryBreakdown(transactions, categories, selectedMonth, 'income', monthCutoffDay),
    [transactions, categories, selectedMonth, monthCutoffDay]
  );

  const totalExpense = useMemo(
    () => expenseBreakdown.reduce((s, b) => s + b.amount, 0),
    [expenseBreakdown]
  );

  const totalIncome = useMemo(
    () => incomeBreakdown.reduce((s, b) => s + b.amount, 0),
    [incomeBreakdown]
  );

  const compareBreakdown = useMemo(() => {
    const flowTotal = totalIncome + totalExpense;
    if (flowTotal === 0) return [];
    const slices = [];
    const incPct = totalExpense === 0 ? 100 : totalIncome === 0 ? 0 : Math.round((totalIncome / flowTotal) * 100);
    const expPct = totalIncome === 0 ? 100 : totalExpense === 0 ? 0 : 100 - incPct;

    if (totalIncome > 0) {
      slices.push({
        categoryId: '_cmp_income',
        name: 'Pemasukan',
        color: 'var(--primary)',
        amount: totalIncome,
        percent: incPct,
        subBreakdown: incomeBreakdown.map((c) => ({
          subCategoryId: c.categoryId,
          name: c.name,
          amount: c.amount,
        })),
      });
    }
    if (totalExpense > 0) {
      slices.push({
        categoryId: '_cmp_expense',
        name: 'Pengeluaran',
        color: 'var(--expense)',
        amount: totalExpense,
        percent: expPct,
        subBreakdown: expenseBreakdown.map((c) => ({
          subCategoryId: c.categoryId,
          name: c.name,
          amount: c.amount,
        })),
      });
    }
    return slices;
  }, [totalIncome, totalExpense, incomeBreakdown, expenseBreakdown]);

  const breakdown =
    pieType === 'compare'
      ? compareBreakdown
      : pieType === 'income'
        ? incomeBreakdown
        : expenseBreakdown;

  const totalBreakdown = breakdown.reduce((s, b) => s + b.amount, 0);
  const netCompare = totalIncome - totalExpense;
  const savingsRateCompare = totalIncome > 0 ? Math.round((netCompare / totalIncome) * 100) : null;
  const expandableIds = useMemo(
    () => breakdown.filter((s) => s.subBreakdown.length > 0).map((s) => s.categoryId),
    [breakdown]
  );
  const allExpanded = expandableIds.length > 0 && expandableIds.every((id) => expandedCatIds.has(id));

  const toggleCat = (id: string) => {
    setExpandedCatIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAllCats = () => {
    setExpandedCatIds(allExpanded ? new Set() : new Set(expandableIds));
  };

  return (
    <div className="space-y-4">
      <CalendarHeatmapCard />

      <section className="rounded-xl border border-border bg-card p-4 shadow-2xs sm:p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <h2 className="text-sm font-semibold tracking-tight text-foreground">
              {pieType === 'compare' ? 'Perbandingan Masuk vs Keluar' : 'Kategori & Sub-Kategori'}
            </h2>
            <InfoTooltip
              align="left"
              text={
                pieType === 'compare'
                  ? `Perbandingan proporsi total pemasukan dan pengeluaran untuk ${formatPeriodRangeLabel(selectedMonth, monthCutoffDay)}. Selisih: ${formatIDR(netCompare)}.`
                  : `Proporsi per kategori dan rincian sub-kategori untuk ${formatPeriodRangeLabel(selectedMonth, monthCutoffDay)}. Total: ${formatIDR(totalBreakdown)}.`
              }
            />
          </div>
          <div className="inline-flex rounded-md bg-muted p-0.5 text-xs font-medium">
            <button
              type="button"
              onClick={() => {
                setPieType('expense');
                setExpandedCatIds(new Set());
              }}
              className={`rounded-sm px-2.5 py-1 transition sm:px-3 ${
                pieType === 'expense' ? 'bg-card text-foreground shadow-2xs' : 'text-muted-foreground'
              }`}
            >
              Pengeluaran
            </button>
            <button
              type="button"
              onClick={() => {
                setPieType('income');
                setExpandedCatIds(new Set());
              }}
              className={`rounded-sm px-2.5 py-1 transition sm:px-3 ${
                pieType === 'income' ? 'bg-card text-foreground shadow-2xs' : 'text-muted-foreground'
              }`}
            >
              Pemasukan
            </button>
            <button
              type="button"
              onClick={() => {
                setPieType('compare');
                setExpandedCatIds(new Set());
              }}
              className={`rounded-sm px-2.5 py-1 transition sm:px-3 ${
                pieType === 'compare' ? 'bg-card text-foreground shadow-2xs' : 'text-muted-foreground'
              }`}
            >
              Masuk vs Keluar
            </button>
          </div>
        </div>

        {breakdown.length === 0 ? (
          <div className="py-10 text-center text-xs text-subtle-foreground">
            {pieType === 'compare'
              ? 'Belum ada data pemasukan atau pengeluaran di bulan ini.'
              : `Belum ada data ${pieType === 'expense' ? 'pengeluaran' : 'pemasukan'} di bulan ini.`}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 md:items-center">
            <div className="relative h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={breakdown}
                    dataKey="amount"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    innerRadius={52}
                    outerRadius={80}
                    paddingAngle={2}
                    labelLine={false}
                    label={({ cx, cy, midAngle, innerRadius, outerRadius, index, value }) => {
                      const pctVal =
                        typeof index === 'number' && breakdown[index]
                          ? breakdown[index].percent
                          : totalBreakdown > 0
                            ? Math.round(((Number(value) || 0) / totalBreakdown) * 100)
                            : 0;
                      if (pctVal < 6) return null;
                      const rad = Math.PI / 180;
                      const radius = Number(innerRadius) + (Number(outerRadius) - Number(innerRadius)) * 0.5;
                      const x = Number(cx) + radius * Math.cos(-Number(midAngle) * rad);
                      const y = Number(cy) + radius * Math.sin(-Number(midAngle) * rad);
                      return (
                        <text
                          x={x}
                          y={y}
                          fill="var(--primary-foreground)"
                          textAnchor="middle"
                          dominantBaseline="central"
                          fontSize={10}
                          fontWeight={700}
                        >
                          {pctVal}%
                        </text>
                      );
                    }}
                  >
                    {breakdown.map((entry) => (
                      <Cell key={entry.categoryId} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip
                    formatter={(val, name, item) => {
                      const n = Number(val) || 0;
                      const slicePct = (item?.payload as { percent?: number } | undefined)?.percent;
                      const pct =
                        typeof slicePct === 'number'
                          ? slicePct
                          : totalBreakdown > 0
                            ? Math.round((n / totalBreakdown) * 100)
                            : 0;
                      return [`${formatIDR(n)} (${pct}%)`, name];
                    }}
                    contentStyle={{
                      borderRadius: '8px',
                      border: '1px solid var(--border)',
                      backgroundColor: 'var(--popover)',
                      color: 'var(--popover-foreground)',
                      fontSize: '12px',
                    }}
                  />
                </PieChart>
              </ResponsiveContainer>
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
                {pieType === 'compare' ? (
                  <>
                    <span className="text-[10px] font-medium text-subtle-foreground">Selisih</span>
                    <span
                      className={`text-xs font-semibold tabular-nums ${
                        netCompare >= 0 ? 'text-primary' : 'text-expense'
                      }`}
                    >
                      {netCompare > 0 ? '+' : ''}
                      {formatCompactIDR(netCompare)}
                    </span>
                  </>
                ) : (
                  <>
                    <span className="text-[10px] font-medium text-subtle-foreground">Total</span>
                    <span className="text-xs font-semibold text-foreground tabular-nums">
                      {formatCompactIDR(totalBreakdown)}
                    </span>
                  </>
                )}
              </div>
            </div>

            <div className="space-y-2">
              {pieType === 'compare' && (
                <div className="flex items-center justify-between rounded-lg border border-border bg-card px-3 py-2 text-xs">
                  <div>
                    <span className="text-[11px] text-muted-foreground">Arus Kas Bersih</span>
                    <p
                      className={`font-semibold tabular-nums ${
                        netCompare >= 0 ? 'text-primary' : 'text-expense'
                      }`}
                    >
                      {netCompare > 0 ? '+' : ''}
                      {formatIDR(netCompare)}
                    </p>
                  </div>
                  {savingsRateCompare !== null && (
                    <div className="text-right">
                      <span className="text-[11px] text-muted-foreground">Rasio Tabungan</span>
                      <p
                        className={`font-semibold tabular-nums ${
                          savingsRateCompare >= 0 ? 'text-income' : 'text-expense'
                        }`}
                      >
                        {savingsRateCompare}%
                      </p>
                    </div>
                  )}
                </div>
              )}
              {expandableIds.length > 0 && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={toggleAllCats}
                    className="text-[11px] font-medium text-primary hover:underline"
                  >
                    {allExpanded ? 'Tutup semua' : 'Buka semua'}
                  </button>
                </div>
              )}
              {breakdown.map((slice) => {
                const hasSubs = slice.subBreakdown.length > 0;
                const isOpen = hasSubs && expandedCatIds.has(slice.categoryId);
                return (
                  <div
                    key={slice.categoryId}
                    className="rounded-lg border border-border bg-muted/40 p-2.5"
                  >
                    <button
                      type="button"
                      disabled={!hasSubs}
                      aria-expanded={hasSubs ? isOpen : undefined}
                      onClick={() => hasSubs && toggleCat(slice.categoryId)}
                      className={`flex w-full items-center justify-between gap-2 text-left ${
                        hasSubs ? 'cursor-pointer' : 'cursor-default'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        {hasSubs && (
                          <ChevronDown
                            size={14}
                            className={`shrink-0 text-subtle-foreground transition-transform ${
                              isOpen ? 'rotate-0' : '-rotate-90'
                            }`}
                          />
                        )}
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: slice.color }}
                        />
                        <span className="truncate text-xs font-medium text-foreground">{slice.name}</span>
                        <span className="rounded-md border border-border bg-card px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground tabular-nums">
                          {slice.percent}%
                        </span>
                      </div>
                      <span className="shrink-0 text-xs font-semibold text-foreground tabular-nums">
                        {formatIDR(slice.amount)}
                      </span>
                    </button>

                    {isOpen && (
                      <div className="mt-2 space-y-1 border-t border-border-subtle pt-2 pl-4">
                        {slice.subBreakdown.map((sub) => {
                          const baseTotal = pieType === 'compare' ? slice.amount : totalBreakdown;
                          const subPct = baseTotal > 0 ? Math.round((sub.amount / baseTotal) * 100) : 0;
                          return (
                            <div
                              key={sub.subCategoryId}
                              className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground"
                            >
                              <span className="truncate">{sub.name}</span>
                              <span className="shrink-0 font-medium tabular-nums">
                                {formatIDR(sub.amount)}{' '}
                                <span className="text-[10px] text-subtle-foreground">({subPct}%)</span>
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>

      <section className="rounded-xl border border-border bg-card p-4 shadow-2xs sm:p-5">
        <div className="mb-3 flex items-center gap-1.5">
          <h2 className="text-sm font-semibold tracking-tight text-foreground">Arus Kas Bulanan (6 Bulan)</h2>
          <InfoTooltip
            align="left"
            text={`Perbandingan pemasukan vs pengeluaran selama 6 bulan hingga ${formatPeriodRangeLabel(selectedMonth, monthCutoffDay)}.`}
          />
        </div>
        <div className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={cashflow} margin={{ top: 22, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" vertical={false} />
              <XAxis dataKey="label" tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} axisLine={false} tickLine={false} />
              <YAxis
                tickFormatter={(v) => formatCompactIDR(Number(v)).replace('Rp ', '')}
                tick={{ fontSize: 10, fill: 'var(--muted-foreground)' }}
                axisLine={false}
                tickLine={false}
                width={52}
              />
              <Tooltip
                content={({ active, payload, label }) => {
                  if (!active || !payload?.length) return null;
                  const row = payload[0]?.payload as (typeof cashflow)[number] | undefined;
                  return (
                    <div className="rounded-lg border border-border bg-popover p-2.5 text-xs text-popover-foreground shadow-md">
                      <p className="mb-1 font-semibold text-foreground">{label}</p>
                      {payload.map((entry) => {
                        const val = Number(entry.value) || 0;
                        const pct =
                          entry.dataKey === 'expense' && row && row.income > 0
                            ? ` (${Math.round((val / row.income) * 100)}%)`
                            : '';
                        return (
                          <p key={String(entry.dataKey)} className="flex items-center justify-between gap-3 tabular-nums">
                            <span style={{ color: String(entry.color) }}>{entry.name}</span>
                            <span className="font-semibold text-foreground">
                              {formatIDR(val)}
                              <span className="font-normal text-muted-foreground">{pct}</span>
                            </span>
                          </p>
                        );
                      })}
                      {row?.savingsPct !== null && row?.savingsPct !== undefined && (
                        <p className="mt-1 border-t border-border-subtle pt-1 text-[11px] text-primary tabular-nums">
                          Rasio tabungan: <strong>{row.savingsPct}%</strong>
                        </p>
                      )}
                    </div>
                  );
                }}
              />
              <Legend wrapperStyle={{ fontSize: '12px' }} />
              <Bar dataKey="income" name="Pemasukan" fill="var(--primary)" radius={[4, 4, 0, 0]} maxBarSize={24}>
                <LabelList
                  dataKey="income"
                  position="top"
                  formatter={(v: unknown) => shortChartVal(Number(v))}
                  style={{ fontSize: 9, fontWeight: 600, fill: 'var(--primary)' }}
                />
              </Bar>
              <Bar dataKey="expense" name="Pengeluaran" fill="var(--expense)" radius={[4, 4, 0, 0]} maxBarSize={24}>
                <LabelList
                  dataKey="expense"
                  position="top"
                  formatter={(v: unknown) => shortChartVal(Number(v))}
                  style={{ fontSize: 9, fontWeight: 600, fill: 'var(--expense)' }}
                />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>

      <section className="rounded-xl border border-border bg-card p-4 shadow-2xs sm:p-5">
        <div className="mb-3 flex items-center gap-1.5">
          <h2 className="text-sm font-semibold tracking-tight text-foreground">Tren Net Worth</h2>
          <InfoTooltip
            align="left"
            text="Grafik perkembangan Net Worth, Total Aset, dan Total Liabilitas selama 6 bulan terakhir."
          />
        </div>
        <div className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={netWorthHistory} margin={{ top: 24, right: 16, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" vertical={false} />
              <XAxis dataKey="label" tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} axisLine={false} tickLine={false} />
              <YAxis
                tickFormatter={(v) => formatCompactIDR(Number(v)).replace('Rp ', '')}
                tick={{ fontSize: 10, fill: 'var(--muted-foreground)' }}
                axisLine={false}
                tickLine={false}
                width={52}
              />
              <Tooltip
                content={({ active, payload, label }) => {
                  if (!active || !payload?.length) return null;
                  const row = payload[0]?.payload as (typeof netWorthHistory)[number] | undefined;
                  return (
                    <div className="rounded-lg border border-border bg-popover p-2.5 text-xs text-popover-foreground shadow-md">
                      <p className="mb-1 font-semibold text-foreground">{label}</p>
                      {payload.map((entry) => (
                        <p key={String(entry.dataKey)} className="flex items-center justify-between gap-3 tabular-nums">
                          <span style={{ color: String(entry.color) }}>{entry.name}</span>
                          <span className="font-semibold text-foreground">{formatIDR(Number(entry.value) || 0)}</span>
                        </p>
                      ))}
                      {row?.momPct !== null && row?.momPct !== undefined && (
                        <p className="mt-1 border-t border-border-subtle pt-1 text-[11px] tabular-nums">
                          Perubahan MoM:{' '}
                          <strong className={row.momPct >= 0 ? 'text-income' : 'text-expense'}>
                            {row.momPct > 0 ? '+' : ''}
                            {row.momPct}%
                          </strong>
                        </p>
                      )}
                    </div>
                  );
                }}
              />
              <Legend wrapperStyle={{ fontSize: '12px' }} />
              <Area
                type="monotone"
                dataKey="netWorth"
                name="Net Worth"
                stroke="var(--primary)"
                strokeWidth={2}
                dot={{ r: 3, fill: 'var(--primary)' }}
                fill="var(--primary)"
                fillOpacity={0.08}
              >
                <LabelList
                  dataKey="netWorth"
                  position="top"
                  offset={8}
                  formatter={(v: unknown) => shortChartVal(Number(v))}
                  style={{ fontSize: 9, fontWeight: 600, fill: 'var(--primary)' }}
                />
              </Area>
              <Area
                type="monotone"
                dataKey="assets"
                name="Total Aset"
                stroke="var(--income)"
                strokeWidth={1.6}
                dot={{ r: 2, fill: 'var(--income)' }}
                fill="none"
              />
              <Area
                type="monotone"
                dataKey="liabilities"
                name="Total Liabilitas"
                stroke="var(--expense)"
                strokeWidth={1.6}
                dot={{ r: 2, fill: 'var(--expense)' }}
                fill="none"
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </section>
    </div>
  );
}

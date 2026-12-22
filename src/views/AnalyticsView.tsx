import { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { InfoTooltip } from '../components/InfoTooltip';
import { useFinanceStore } from '../store/useFinanceStore';
import {
  computeCashflowSeries,
  computeCategoryBreakdown,
  computeNetWorthHistory,
} from '../utils/financeCalc';
import { formatCompactIDR, formatIDR, formatMonthLabel } from '../utils/format';

export function AnalyticsView() {
  const { wallets, categories, transactions, selectedMonth } = useFinanceStore();
  const [pieType, setPieType] = useState<'expense' | 'income'>('expense');
  const [expandedCatId, setExpandedCatId] = useState<string | null>(null);

  const cashflow = useMemo(
    () => computeCashflowSeries(transactions, selectedMonth, 6),
    [transactions, selectedMonth]
  );

  const netWorthHistory = useMemo(
    () => computeNetWorthHistory(wallets, transactions, selectedMonth, 6),
    [wallets, transactions, selectedMonth]
  );

  const breakdown = useMemo(
    () => computeCategoryBreakdown(transactions, categories, selectedMonth, pieType),
    [transactions, categories, selectedMonth, pieType]
  );

  const totalBreakdown = breakdown.reduce((s, b) => s + b.amount, 0);

  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-zinc-200 bg-white p-4 shadow-2xs sm:p-5">
        <div className="mb-3 flex items-center gap-1.5">
          <h2 className="text-sm font-semibold tracking-tight text-zinc-950">Arus Kas Bulanan (6 Bulan)</h2>
          <InfoTooltip
            align="left"
            text={`Perbandingan pemasukan vs pengeluaran selama 6 bulan hingga ${formatMonthLabel(selectedMonth)}.`}
          />
        </div>
        <div className="h-60 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={cashflow} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#f4f4f5" vertical={false} />
              <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#71717a' }} axisLine={false} tickLine={false} />
              <YAxis
                tickFormatter={(v) => formatCompactIDR(Number(v)).replace('Rp ', '')}
                tick={{ fontSize: 10, fill: '#71717a' }}
                axisLine={false}
                tickLine={false}
                width={52}
              />
              <Tooltip
                formatter={(val) => formatIDR(Number(val))}
                contentStyle={{ borderRadius: '8px', border: '1px solid #e4e4e7', fontSize: '12px', boxShadow: '0 4px 12px rgba(0,0,0,0.06)' }}
              />
              <Legend wrapperStyle={{ fontSize: '12px' }} />
              <Bar dataKey="income" name="Pemasukan" fill="#2563eb" radius={[4, 4, 0, 0]} maxBarSize={24} />
              <Bar dataKey="expense" name="Pengeluaran" fill="#f43f5e" radius={[4, 4, 0, 0]} maxBarSize={24} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>

      <section className="rounded-xl border border-zinc-200 bg-white p-4 shadow-2xs sm:p-5">
        <div className="mb-3 flex items-center gap-1.5">
          <h2 className="text-sm font-semibold tracking-tight text-zinc-950">Tren Net Worth</h2>
          <InfoTooltip
            align="left"
            text="Grafik perkembangan Net Worth, Total Aset, dan Total Liabilitas selama 6 bulan terakhir."
          />
        </div>
        <div className="h-60 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={netWorthHistory} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#f4f4f5" vertical={false} />
              <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#71717a' }} axisLine={false} tickLine={false} />
              <YAxis
                tickFormatter={(v) => formatCompactIDR(Number(v)).replace('Rp ', '')}
                tick={{ fontSize: 10, fill: '#71717a' }}
                axisLine={false}
                tickLine={false}
                width={52}
              />
              <Tooltip
                formatter={(val) => formatIDR(Number(val))}
                contentStyle={{ borderRadius: '8px', border: '1px solid #e4e4e7', fontSize: '12px', boxShadow: '0 4px 12px rgba(0,0,0,0.06)' }}
              />
              <Legend wrapperStyle={{ fontSize: '12px' }} />
              <Area
                type="monotone"
                dataKey="netWorth"
                name="Net Worth"
                stroke="#2563eb"
                strokeWidth={2}
                fill="#2563eb"
                fillOpacity={0.08}
              />
              <Area
                type="monotone"
                dataKey="assets"
                name="Total Aset"
                stroke="#10b981"
                strokeWidth={1.6}
                fill="none"
              />
              <Area
                type="monotone"
                dataKey="liabilities"
                name="Total Liabilitas"
                stroke="#e11d48"
                strokeWidth={1.6}
                fill="none"
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </section>

      <section className="rounded-xl border border-zinc-200 bg-white p-4 shadow-2xs sm:p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <h2 className="text-sm font-semibold tracking-tight text-zinc-950">
              Kategori & Sub-Kategori
            </h2>
            <InfoTooltip
              align="left"
              text={`Proporsi per kategori dan rincian sub-kategori untuk ${formatMonthLabel(selectedMonth)}. Total: ${formatIDR(totalBreakdown)}.`}
            />
          </div>
          <div className="inline-flex rounded-md bg-zinc-100 p-0.5 text-xs font-medium">
            <button
              type="button"
              onClick={() => setPieType('expense')}
              className={`rounded-sm px-3 py-1 transition ${
                pieType === 'expense' ? 'bg-white text-zinc-950 shadow-2xs' : 'text-zinc-500'
              }`}
            >
              Pengeluaran
            </button>
            <button
              type="button"
              onClick={() => setPieType('income')}
              className={`rounded-sm px-3 py-1 transition ${
                pieType === 'income' ? 'bg-white text-zinc-950 shadow-2xs' : 'text-zinc-500'
              }`}
            >
              Pemasukan
            </button>
          </div>
        </div>

        {breakdown.length === 0 ? (
          <div className="py-10 text-center text-xs text-zinc-400">
            Belum ada data {pieType === 'expense' ? 'pengeluaran' : 'pemasukan'} di bulan ini.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 md:items-center">
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={breakdown}
                    dataKey="amount"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    innerRadius={56}
                    outerRadius={86}
                    paddingAngle={2}
                  >
                    {breakdown.map((entry) => (
                      <Cell key={entry.categoryId} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip
                    formatter={(val) => formatIDR(Number(val))}
                    contentStyle={{ borderRadius: '8px', border: '1px solid #e4e4e7', fontSize: '12px' }}
                  />
                </PieChart>
              </ResponsiveContainer>
            </div>

            <div className="space-y-2">
              {breakdown.map((slice) => {
                const isOpen = expandedCatId === slice.categoryId;
                return (
                  <div
                    key={slice.categoryId}
                    className="rounded-lg border border-zinc-200 bg-zinc-50/40 p-2.5"
                  >
                    <button
                      type="button"
                      onClick={() => setExpandedCatId(isOpen ? null : slice.categoryId)}
                      className="flex w-full items-center justify-between gap-2 text-left"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: slice.color }}
                        />
                        <span className="truncate text-xs font-medium text-zinc-900">{slice.name}</span>
                        <span className="rounded-md border border-zinc-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-zinc-500">
                          {slice.percent}%
                        </span>
                      </div>
                      <span className="shrink-0 text-xs font-semibold text-zinc-950 tabular-nums">
                        {formatIDR(slice.amount)}
                      </span>
                    </button>

                    {(isOpen || slice.subBreakdown.length > 0) && (
                      <div className="mt-2 space-y-1 border-t border-zinc-200/70 pt-2 pl-4">
                        {slice.subBreakdown.map((sub) => (
                          <div
                            key={sub.subCategoryId}
                            className="flex items-center justify-between text-[11px] text-zinc-600"
                          >
                            <span>{sub.name}</span>
                            <span className="font-medium tabular-nums">{formatIDR(sub.amount)}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

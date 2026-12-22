import * as XLSX from 'xlsx';
import type { Budget, Category, Reminder, Transaction, Wallet } from '../types/finance';
import { computeBudgetStatuses, computeMonthlySummary, computeNetWorth } from './financeCalc';
import { formatDateID, formatIDR, formatPeriodRangeLabel, isDateInPeriod } from './format';

interface ReportPayload {
  monthKey: string;
  cutoffDay?: number;
  wallets: Wallet[];
  categories: Category[];
  transactions: Transaction[];
  budgets: Budget[];
  reminders?: Reminder[];
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function getTxRows(payload: ReportPayload, allMonths = false) {
  const walletMap = new Map(payload.wallets.map((w) => [w.id, w.name]));
  const catMap = new Map(payload.categories.map((c) => [c.id, c]));

  const cutoffDay = payload.cutoffDay ?? 1;
  const list = allMonths
    ? payload.transactions
    : payload.transactions.filter((t) => isDateInPeriod(t.date, payload.monthKey, cutoffDay));

  return [...list]
    .sort((a, b) => `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`))
    .map((tx) => {
      const cat = tx.categoryId ? catMap.get(tx.categoryId) : undefined;
      const sub = cat?.subCategories.find((s) => s.id === tx.subCategoryId);
      return {
        Tanggal: tx.date,
        Jam: tx.time,
        Tipe:
          tx.type === 'expense'
            ? 'Pengeluaran'
            : tx.type === 'income'
              ? 'Pemasukan'
              : tx.type === 'debt_payment'
                ? 'Bayar Utang'
                : 'Transfer',
        Dompet: walletMap.get(tx.walletId) ?? '-',
        DompetTujuan: tx.toWalletId ? (walletMap.get(tx.toWalletId) ?? '-') : '-',
        Kategori: cat?.name ?? (tx.type === 'transfer' ? 'Transfer' : tx.type === 'debt_payment' ? 'Pelunasan Utang' : '-'),
        SubKategori: sub?.name ?? '-',
        Nominal: tx.amount,
        Merchant: tx.merchant ?? '-',
        Catatan: tx.note,
        Sumber: tx.source,
      };
    });
}

export function exportToCSV(payload: ReportPayload, allMonths = false) {
  const rows = getTxRows(payload, allMonths);
  const headers = [
    'Tanggal',
    'Jam',
    'Tipe',
    'Dompet',
    'DompetTujuan',
    'Kategori',
    'SubKategori',
    'Nominal',
    'Merchant',
    'Catatan',
    'Sumber',
  ] as const;

  const escapeCsv = (val: unknown) => {
    let s = String(val ?? '');
    if (typeof val === 'string' && /^[=+\-@\t\r]/.test(s)) {
      s = `'${s}`;
    }
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };

  const lines = [
    headers.join(','),
    ...rows.map((r) => headers.map((h) => escapeCsv(r[h])).join(',')),
  ];

  // UTF-8 BOM so Microsoft Excel reads Indonesian characters properly
  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const suffix = allMonths ? 'semua' : payload.monthKey;
  triggerDownload(blob, `DompetKu-Laporan-${suffix}.csv`);
}

export function exportToExcel(payload: ReportPayload, allMonths = false) {
  const cutoffDay = payload.cutoffDay ?? 1;
  const periodLabel = formatPeriodRangeLabel(payload.monthKey, cutoffDay);
  const wb = XLSX.utils.book_new();
  const summary = computeMonthlySummary(payload.transactions, payload.monthKey, cutoffDay);
  const nw = computeNetWorth(payload.wallets);
  const budgetStatuses = computeBudgetStatuses(
    payload.budgets,
    payload.transactions,
    payload.categories,
    payload.monthKey,
    cutoffDay
  );

  // Sheet 1: Ringkasan
  const summarySheet = XLSX.utils.json_to_sheet([
    { Metrik: 'Periode Laporan', Nilai: allMonths ? 'Semua Waktu' : periodLabel },
    { Metrik: 'Total Aset', Nilai: nw.totalAssets },
    { Metrik: 'Total Liabilitas (Utang)', Nilai: nw.totalLiabilities },
    { Metrik: 'Net Worth (Kekayaan Bersih)', Nilai: nw.netWorth },
    { Metrik: 'Rasio Utang terhadap Aset (%)', Nilai: `${nw.debtToAssetRatio}%` },
    { Metrik: `Pemasukan (${payload.monthKey})`, Nilai: summary.income },
    { Metrik: `Pengeluaran (${payload.monthKey})`, Nilai: summary.expense },
    { Metrik: `Arus Kas Bersih (${payload.monthKey})`, Nilai: summary.netCashflow },
    { Metrik: 'Rasio Tabungan (%)', Nilai: `${summary.savingsRate}%` },
  ]);
  XLSX.utils.book_append_sheet(wb, summarySheet, 'Ringkasan');

  // Sheet 2: Transaksi
  const txRows = getTxRows(payload, allMonths);
  const txSheet = XLSX.utils.json_to_sheet(txRows.length ? txRows : [{ Info: 'Belum ada transaksi' }]);
  XLSX.utils.book_append_sheet(wb, txSheet, 'Transaksi');

  // Sheet 3: Dompet & Net Worth
  const walletSheet = XLSX.utils.json_to_sheet(
    payload.wallets.map((w) => ({
      NamaDompet: w.name,
      Kelompok: w.kind === 'asset' ? 'Aset' : 'Liabilitas',
      Jenis: w.subType,
      Saldo: w.kind === 'asset' ? w.balance : -w.balance,
      LimitKredit: w.creditLimit ?? '-',
      JatuhTempoTgl: w.dueDay ?? '-',
      Catatan: w.note ?? '-',
    }))
  );
  XLSX.utils.book_append_sheet(wb, walletSheet, 'Dompet & Net Worth');

  // Sheet 4: Budget
  const budgetSheet = XLSX.utils.json_to_sheet(
    budgetStatuses.map((b) => ({
      Kategori: b.categoryName,
      SubKategori: b.subCategoryName ?? 'Semua',
      BatasBudget: b.budget.limit,
      Terpakai: b.spent,
      Sisa: b.remaining,
      Persentase: `${b.percent}%`,
      Status: b.status === 'exceeded' ? 'MELAMPAUI BATAS' : b.status === 'warning' ? 'MENDEKATI BATAS' : 'AMAN',
    }))
  );
  XLSX.utils.book_append_sheet(wb, budgetSheet, 'Budget');

  const suffix = allMonths ? 'semua' : payload.monthKey;
  XLSX.writeFile(wb, `DompetKu-Laporan-${suffix}.xlsx`);
}

function escapeHtml(val: unknown): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function exportToPrintablePDF(payload: ReportPayload, allMonths = false) {
  const cutoffDay = payload.cutoffDay ?? 1;
  const periodLabel = formatPeriodRangeLabel(payload.monthKey, cutoffDay);
  const summary = computeMonthlySummary(payload.transactions, payload.monthKey, cutoffDay);
  const nw = computeNetWorth(payload.wallets);
  const budgetStatuses = computeBudgetStatuses(
    payload.budgets,
    payload.transactions,
    payload.categories,
    payload.monthKey,
    cutoffDay
  );
  const txRows = getTxRows(payload, allMonths);
  const title = allMonths ? 'Laporan Keuangan Lengkap' : `Laporan Keuangan — ${periodLabel}`;

  const html = `<!doctype html>
<html lang="id">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(title)} | DompetKu</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #0f172a; margin: 28px; font-size: 12px; }
  h1 { margin: 0 0 4px; font-size: 20px; color: #1d4ed8; }
  .sub { color: #64748b; margin-bottom: 18px; }
  .grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 20px; }
  .card { border: 1px solid #e2e8f0; border-radius: 10px; padding: 12px; background: #f8fafc; }
  .card .lbl { font-size: 11px; color: #64748b; }
  .card .val { font-size: 16px; font-weight: 700; margin-top: 4px; }
  .pos { color: #059669; } .neg { color: #e11d48; } .warn { color: #d97706; }
  h2 { font-size: 14px; margin: 18px 0 8px; border-bottom: 1px solid #e2e8f0; padding-bottom: 4px; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 14px; }
  th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid #e2e8f0; }
  th { background: #f1f5f9; font-weight: 600; font-size: 11px; }
  .num { text-align: right; font-variant-numeric: tabular-nums; }
  @media print { body { margin: 12px; } }
</style>
</head>
<body>
  <h1>DompetKu — ${escapeHtml(title)}</h1>
  <div class="sub">Dicetak pada ${new Date().toLocaleString('id-ID')}</div>
  <div class="grid">
    <div class="card"><div class="lbl">Net Worth</div><div class="val">${formatIDR(nw.netWorth)}</div></div>
    <div class="card"><div class="lbl">Total Aset</div><div class="val pos">${formatIDR(nw.totalAssets)}</div></div>
    <div class="card"><div class="lbl">Total Liabilitas</div><div class="val neg">${formatIDR(nw.totalLiabilities)}</div></div>
    <div class="card"><div class="lbl">Arus Kas Bulan Ini</div><div class="val ${summary.netCashflow >= 0 ? 'pos' : 'neg'}">${formatIDR(summary.netCashflow, true)}</div></div>
  </div>

  <h2>Ringkasan Budget (${escapeHtml(periodLabel)})</h2>
  <table>
    <thead><tr><th>Kategori</th><th>Sub-Kategori</th><th class="num">Batas</th><th class="num">Terpakai</th><th class="num">Status</th></tr></thead>
    <tbody>
      ${budgetStatuses
        .map(
          (b) => `<tr>
            <td>${escapeHtml(b.categoryName)}</td>
            <td>${escapeHtml(b.subCategoryName ?? 'Semua')}</td>
            <td class="num">${escapeHtml(formatIDR(b.budget.limit))}</td>
            <td class="num">${escapeHtml(formatIDR(b.spent))} (${escapeHtml(b.percent)}%)</td>
            <td class="num ${b.status === 'exceeded' ? 'neg' : b.status === 'warning' ? 'warn' : 'pos'}">${b.status === 'exceeded' ? 'MELAMPAUI' : b.status === 'warning' ? 'WASPADA' : 'AMAN'}</td>
          </tr>`
        )
        .join('')}
    </tbody>
  </table>

  <h2>Daftar Transaksi (${txRows.length})</h2>
  <table>
    <thead><tr><th>Tanggal</th><th>Tipe</th><th>Kategori</th><th>Dompet</th><th>Catatan</th><th class="num">Nominal</th></tr></thead>
    <tbody>
      ${txRows
        .map(
          (r) => `<tr>
            <td>${escapeHtml(formatDateID(r.Tanggal))}</td>
            <td>${escapeHtml(r.Tipe)}</td>
            <td>${escapeHtml(r.Kategori)}${r.SubKategori !== '-' ? ` / ${escapeHtml(r.SubKategori)}` : ''}</td>
            <td>${escapeHtml(r.Dompet)}${r.DompetTujuan !== '-' ? ` → ${escapeHtml(r.DompetTujuan)}` : ''}</td>
            <td>${escapeHtml(r.Catatan)}</td>
            <td class="num">${escapeHtml(formatIDR(r.Nominal))}</td>
          </tr>`
        )
        .join('')}
    </tbody>
  </table>
  <script>window.onload = () => { window.print(); };</script>
</body>
</html>`;

  const win = window.open('', '_blank', 'width=960,height=720');
  if (win) {
    win.document.open();
    win.document.write(html);
    win.document.close();
  }
}

export function exportBackupJSON(state: {
  wallets: Wallet[];
  categories: Category[];
  transactions: Transaction[];
  budgets: Budget[];
  reminders: Reminder[];
}) {
  const payload = {
    app: 'DompetKu',
    version: 1,
    exportedAt: new Date().toISOString(),
    data: state,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  triggerDownload(blob, `DompetKu-Backup-${new Date().toISOString().slice(0, 10)}.json`);
}

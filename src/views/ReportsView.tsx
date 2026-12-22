import { Download, FileSpreadsheet, FileText, Printer, RefreshCw, Trash2, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { InfoTooltip } from '../components/InfoTooltip';
import { useFinanceStore } from '../store/useFinanceStore';
import {
  exportBackupJSON,
  exportToCSV,
  exportToExcel,
  exportToPrintablePDF,
} from '../utils/exportReport';
import { formatMonthLabel } from '../utils/format';

export function ReportsView() {
  const {
    wallets,
    categories,
    transactions,
    budgets,
    reminders,
    selectedMonth,
    replaceAllData,
    loadDemoData,
    resetEmptyData,
  } = useFinanceStore();

  const [scope, setScope] = useState<'month' | 'all'>('month');
  const [status, setStatus] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const payload = { monthKey: selectedMonth, wallets, categories, transactions, budgets, reminders };
  const allMonths = scope === 'all';

  const handleImportJSON = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const data = parsed.data ?? parsed;
      if (!Array.isArray(data.wallets) || !Array.isArray(data.transactions)) {
        throw new Error('Format file backup JSON tidak valid.');
      }
      replaceAllData(data);
      setStatus(`Restore berhasil: ${data.transactions.length} transaksi & ${data.wallets.length} dompet.`);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Gagal import JSON.');
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-zinc-200 bg-white p-5 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1.5">
            <h2 className="text-base font-semibold tracking-tight text-zinc-950">Export Report</h2>
            <InfoTooltip
              align="left"
              text="Unduh laporan keuangan dalam format Excel (.xlsx) 4 sheet, CSV UTF-8, atau PDF siap cetak."
            />
          </div>
          <div className="inline-flex rounded-md bg-zinc-100 p-0.5 text-xs font-medium">
            <button
              type="button"
              onClick={() => setScope('month')}
              className={`rounded-sm px-3 py-1 ${
                scope === 'month' ? 'bg-white text-zinc-950 shadow-2xs' : 'text-zinc-500'
              }`}
            >
              {formatMonthLabel(selectedMonth)}
            </button>
            <button
              type="button"
              onClick={() => setScope('all')}
              className={`rounded-sm px-3 py-1 ${
                scope === 'all' ? 'bg-white text-zinc-950 shadow-2xs' : 'text-zinc-500'
              }`}
            >
              Semua Waktu
            </button>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
          {[
            {
              label: 'Excel (.xlsx)',
              icon: FileSpreadsheet,
              tip: '4 sheet lengkap: Ringkasan, Transaksi, Dompet & Net Worth, dan Budget.',
              action: () => {
                exportToExcel(payload, allMonths);
                setStatus('File Excel (.xlsx) dengan 4 sheet berhasil diunduh.');
              },
            },
            {
              label: 'CSV',
              icon: FileText,
              tip: 'Tabel UTF-8 universal yang langsung rapi dibuka di Google Sheets atau Excel.',
              action: () => {
                exportToCSV(payload, allMonths);
                setStatus('File CSV (UTF-8) berhasil diunduh.');
              },
            },
            {
              label: 'PDF Cetak',
              icon: Printer,
              tip: 'Laporan siap cetak berisi ringkasan Net Worth, status Budget, dan buku besar transaksi.',
              action: () => {
                exportToPrintablePDF(payload, allMonths);
                setStatus('Jendela cetak PDF dibuka. Pilih "Save as PDF".');
              },
            },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.label}
                className="flex items-center justify-between gap-2.5 rounded-xl border border-zinc-200 bg-white p-3.5 shadow-2xs transition hover:border-blue-400 hover:bg-zinc-50/50"
              >
                <button
                  type="button"
                  onClick={item.action}
                  className="flex flex-1 items-center gap-2.5 text-left"
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-blue-200 bg-blue-50 text-blue-600">
                    <Icon size={16} />
                  </span>
                  <span className="text-sm font-semibold text-zinc-900">{item.label}</span>
                </button>
                <InfoTooltip align="right" text={item.tip} />
              </div>
            );
          })}
        </div>

        {status && (
          <div className="mt-4 rounded-lg border border-blue-200 bg-blue-50/70 px-3.5 py-2 text-xs font-medium text-blue-800">
            {status}
          </div>
        )}
      </section>

      <section className="rounded-xl border border-zinc-200 bg-white p-5 shadow-2xs space-y-3">
        <div className="flex items-center gap-1.5">
          <h3 className="text-sm font-semibold text-zinc-900">Backup & Data Lokal</h3>
          <InfoTooltip
            align="left"
            text="Data tersimpan Local-First di browser Anda. Gunakan Backup/Restore JSON untuk mencadangkan atau memindahkan data."
          />
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => {
              exportBackupJSON({ wallets, categories, transactions, budgets, reminders });
              setStatus('Backup JSON diunduh.');
            }}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-3 text-xs font-medium text-white shadow-2xs hover:bg-blue-700"
          >
            <Download size={13} /> Backup JSON
          </button>

          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-800 shadow-2xs hover:bg-zinc-50"
          >
            <Upload size={13} /> Restore JSON
          </button>
          <input ref={fileRef} type="file" accept=".json,application/json" onChange={handleImportJSON} className="hidden" />

          <button
            type="button"
            onClick={() => {
              loadDemoData();
              setStatus('Data demo dimuat ulang.');
            }}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-700 shadow-2xs hover:bg-zinc-50"
          >
            <RefreshCw size={13} /> Muat Demo
          </button>

          <button
            type="button"
            onClick={() => {
              resetEmptyData();
              setStatus('Data direset kosong.');
            }}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-rose-200 bg-white px-3 text-xs font-medium text-rose-600 shadow-2xs hover:bg-rose-50"
          >
            <Trash2 size={13} /> Reset Kosong
          </button>
        </div>
      </section>
    </div>
  );
}

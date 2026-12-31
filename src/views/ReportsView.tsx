import { Download, FileSpreadsheet, FileText, Loader2, Printer, RefreshCw, Trash2, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { InfoTooltip } from '../components/InfoTooltip';
import { clearOfflineQueue } from '../services/offlineSyncQueue';
import { clearRemoteUserData, pushStateToSupabase } from '../services/supabaseSync';
import { useFinanceStore } from '../store/useFinanceStore';
import {
  exportBackupJSON,
  exportToCSV,
  exportToExcel,
  exportToPrintablePDF,
} from '../utils/exportReport';
import { formatPeriodRangeLabel } from '../utils/format';

export function ReportsView() {
  const {
    wallets,
    categories,
    transactions,
    budgets,
    reminders,
    selectedMonth,
    monthCutoffDay,
    integration,
    authEmail,
    replaceAllData,
    updateIntegration,
    loadDemoData,
    resetEmptyData,
  } = useFinanceStore();

  const [scope, setScope] = useState<'month' | 'all'>('month');
  const [status, setStatus] = useState<string | null>(null);
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const handleResetLocalOnly = () => {
    resetEmptyData();
    setResetConfirmOpen(false);
    setStatus(
      authEmail
        ? 'Data lokal direset kosong. Data lama di Supabase TIDAK ikut dihapus — karena Realtime Sync selalu aktif saat login, data cloud akan tertarik kembali bila tidak memakai Reset Lokal + Supabase.'
        : 'Data lokal direset kosong.'
    );
  };

  const handleResetLocalAndCloud = async () => {
    setResetBusy(true);
    setStatus('Menghapus data lama di Supabase...');
    const clearRes = await clearRemoteUserData(integration);
    if (!clearRes.ok) {
      setStatus(`${clearRes.message} Data lokal tidak diubah.`);
      setResetBusy(false);
      return;
    }

    resetEmptyData();
    const fresh = useFinanceStore.getState();
    const pushRes = await pushStateToSupabase(integration, {
      wallets: fresh.wallets,
      categories: fresh.categories,
      transactions: [],
      budgets: [],
      reminders: [],
    });

    setResetConfirmOpen(false);
    setResetBusy(false);

    if (pushRes.ok) {
      clearOfflineQueue();
      updateIntegration({ lastSyncedAt: new Date().toISOString() });
      setStatus(
        'Data lokal & Supabase berhasil direset kosong (Dompet Tunai Rp 0 + kategori default). Akun login & tautan Telegram tetap aman.'
      );
    } else {
      setStatus(
        `Data lama di Supabase sudah dihapus & lokal sudah kosong, tetapi gagal mengunggah data awal: ${pushRes.message}`
      );
    }
  };

  const payload = {
    monthKey: selectedMonth,
    cutoffDay: monthCutoffDay,
    wallets,
    categories,
    transactions,
    budgets,
    reminders,
  };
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

      if (integration.syncEnabled && authEmail) {
        const nextBundle = {
          wallets: data.wallets ?? wallets,
          categories: data.categories ?? categories,
          transactions: data.transactions ?? transactions,
          budgets: data.budgets ?? budgets,
          reminders: data.reminders ?? reminders,
        };
        const res = await pushStateToSupabase(integration, nextBundle);
        if (res.ok) {
          updateIntegration({ lastSyncedAt: new Date().toISOString() });
          setStatus(
            `Restore berhasil & tersinkron ke Supabase: ${nextBundle.transactions.length} transaksi & ${nextBundle.wallets.length} dompet.`
          );
        } else {
          setStatus(
            `Restore lokal berhasil (${data.transactions.length} transaksi), namun sync Supabase gagal: ${res.message}`
          );
        }
      } else {
        setStatus(
          `Restore lokal berhasil: ${data.transactions.length} transaksi & ${data.wallets.length} dompet.`
        );
      }
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Gagal import JSON.');
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-border bg-card p-5 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1.5">
            <h2 className="text-base font-semibold tracking-tight text-foreground">Export Report</h2>
            <InfoTooltip
              align="left"
              text="Unduh laporan keuangan dalam format Excel (.xlsx) 4 sheet, CSV UTF-8, atau PDF siap cetak."
            />
          </div>
          <div className="inline-flex rounded-md bg-muted p-0.5 text-xs font-medium">
            <button
              type="button"
              onClick={() => setScope('month')}
              className={`rounded-sm px-3 py-1 ${
                scope === 'month' ? 'bg-card text-foreground shadow-2xs' : 'text-muted-foreground'
              }`}
            >
              {formatPeriodRangeLabel(selectedMonth, monthCutoffDay)}
            </button>
            <button
              type="button"
              onClick={() => setScope('all')}
              className={`rounded-sm px-3 py-1 ${
                scope === 'all' ? 'bg-card text-foreground shadow-2xs' : 'text-muted-foreground'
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
                className="flex items-center justify-between gap-2.5 rounded-xl border border-border bg-card p-3.5 shadow-2xs transition hover:border-primary hover:bg-muted/50"
              >
                <button
                  type="button"
                  onClick={item.action}
                  className="flex flex-1 items-center gap-2.5 text-left"
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-primary-soft-border bg-primary-soft text-primary">
                    <Icon size={16} />
                  </span>
                  <span className="text-sm font-semibold text-foreground">{item.label}</span>
                </button>
                <InfoTooltip align="right" text={item.tip} />
              </div>
            );
          })}
        </div>

        {status && (
          <div className="mt-4 rounded-lg border border-primary-soft-border bg-primary-soft/70 px-3.5 py-2 text-xs font-medium text-primary-soft-foreground">
            {status}
          </div>
        )}
      </section>

      <section className="rounded-xl border border-border bg-card p-5 shadow-2xs space-y-3">
        <div className="flex items-center gap-1.5">
          <h3 className="text-sm font-semibold text-foreground">Backup & Data Lokal</h3>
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
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground shadow-2xs hover:bg-primary-hover"
          >
            <Download size={13} /> Backup JSON
          </button>

          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-card px-3 text-xs font-medium text-foreground shadow-2xs hover:bg-muted"
          >
            <Upload size={13} /> Restore JSON
          </button>
          <input ref={fileRef} type="file" accept=".json,application/json" onChange={handleImportJSON} className="hidden" />

          <button
            type="button"
            onClick={() => {
              const warningMsg = authEmail
                ? 'Muat ulang data demo? Data lokal saat ini akan diganti dengan data demo dan dapat tersinkron ke Supabase saat Anda login. Lanjutkan?'
                : 'Muat ulang data demo? Semua catatan lokal saat ini akan diganti dengan data demo. Pastikan sudah Backup JSON bila perlu.';
              if (!window.confirm(warningMsg)) return;
              loadDemoData();
              setStatus('Data demo dimuat ulang.');
            }}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-card px-3 text-xs font-medium text-foreground shadow-2xs hover:bg-muted"
          >
            <RefreshCw size={13} /> Muat Demo
          </button>

          <button
            type="button"
            disabled={resetBusy}
            onClick={() => {
              if (authEmail) {
                setResetConfirmOpen((v) => !v);
                return;
              }
              if (!window.confirm('Reset semua data lokal menjadi kosong? Pastikan sudah Backup JSON terlebih dahulu.')) {
                return;
              }
              handleResetLocalOnly();
            }}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-expense-border bg-card px-3 text-xs font-medium text-expense shadow-2xs hover:bg-expense-soft disabled:opacity-50"
          >
            {resetBusy ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />}
            Reset Kosong
          </button>
        </div>

        {resetConfirmOpen && authEmail && (
          <div className="rounded-lg border border-expense-border bg-expense-soft p-3.5 space-y-2.5 text-xs">
            <div className="space-y-1 text-expense-soft-foreground">
              <p className="font-semibold">Reset data kosong — pilih cakupan reset:</p>
              <p className="text-[11px] leading-relaxed">
                Pastikan sudah <strong>Backup JSON</strong> terlebih dahulu. Karena tombol <strong>Push ke Supabase</strong> hanya menambah/update data (tidak menghapus baris lama), pilih <strong>Reset Lokal + Supabase</strong> agar data lama/demo tidak tertarik kembali saat Realtime Sync aktif.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={resetBusy}
                onClick={() => void handleResetLocalAndCloud()}
                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-expense-strong px-3 text-xs font-medium text-primary-foreground shadow-2xs hover:bg-expense-strong/90 disabled:opacity-50"
              >
                {resetBusy ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />}
                Reset Lokal + Supabase
              </button>
              <button
                type="button"
                disabled={resetBusy}
                onClick={handleResetLocalOnly}
                className="h-8 rounded-md border border-expense-border bg-card px-3 text-xs font-medium text-expense hover:bg-expense-soft disabled:opacity-50"
              >
                Reset Lokal Saja
              </button>
              <button
                type="button"
                disabled={resetBusy}
                onClick={() => setResetConfirmOpen(false)}
                className="h-8 rounded-md border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-muted disabled:opacity-50"
              >
                Batal
              </button>
            </div>
            <p className="text-[10px] text-expense-soft-foreground">
              Reset Supabase tidak menghapus akun login maupun tautan bot Telegram.
            </p>
          </div>
        )}
      </section>
    </div>
  );
}

# STATUS.md — DompetKu

- **Sudah selesai:**
  - Kontras semantic color tokens Light & Dark (`tsk-da63524bfb`) & audit UI/UX (`tsk-6e4026a772`).
  - **Prioritas 1:** warna dinamis `Kesehatan Utang`, selisih `Lebih/Sisa Rp` alert budget, warna `Pemasukan` `var(--income)`, copy `Realtime Sync` + konfirmasi `Muat Demo`, tombol `Simpan Transaksi` sticky.
  - **Prioritas 2:** hapus shortcut Beranda desktop, sederhanakan panel kanan `Detail & Alert`, deduplikasi tab `Budget` & pindah `Piutang` ke `Alat Usaha`, pindah `Cutoff Bulanan` ke `Bot & Sync`, strip Rp + jatah harian di `BudgetsView`, pill `Selisih` & `Reset` filter di `TransactionsView`.
  - **Prioritas 3 (`tsk-88aacd82cb`):**
    - `TelegramSyncView.tsx`: accordion `Detail Teknis / Setup` (default tertutup) membungkus AI/env secrets, UUID & setup Bot Telegram, dan preview iOS Widget.
    - `App.tsx`: `Cetak Struk Thermal` jadi tautan eksternal `<a target="_blank" rel="noopener noreferrer">` ke `${import.meta.env.BASE_URL}thermal.html` dengan ikon `ExternalLink`.
    - `DashboardView.tsx`: empty state `Pengeluaran Minggu Ini` (`Rp 0`) diringkas jadi 1 baris kompak.
- **File utama:**
  - `src/index.css`, `src/types/finance.ts`, `src/App.tsx`
  - `src/views/DashboardView.tsx`, `WalletsView.tsx`, `BudgetsView.tsx`, `TransactionsView.tsx`, `AnalyticsView.tsx`, `ReportsView.tsx`, `TelegramSyncView.tsx`
  - `src/components/QuickEntryPanel.tsx`
- **Next step:**
  - Cek visual akhir Desktop & Mobile (Light & Dark Mode) di `localhost:5173`, lalu commit ke Git bila sudah sesuai.

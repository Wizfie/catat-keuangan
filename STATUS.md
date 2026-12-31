# STATUS.md — DompetKu

- **Sudah selesai:**
  - Kontras semantic color tokens Light & Dark (`tsk-da63524bfb`) & audit UI/UX (`tsk-6e4026a772`).
  - **Prioritas 1:** warna dinamis `Kesehatan Utang`, selisih `Lebih/Sisa Rp` alert budget, warna `Pemasukan` `var(--income)`, copy `Realtime Sync` + konfirmasi `Muat Demo`, tombol `Simpan Transaksi` sticky.
  - **Prioritas 2:** hapus shortcut Beranda desktop, sederhanakan panel kanan `Detail & Alert`, deduplikasi tab `Budget` & pindah `Piutang` ke `Alat Usaha`, pindah `Cutoff Bulanan` ke `Bot & Sync`, strip Rp + jatah harian di `BudgetsView`, pill `Selisih` & `Reset` filter di `TransactionsView`.
  - **Prioritas 3 (`tsk-88aacd82cb`):** accordion `Detail Teknis / Setup` (`TelegramSyncView.tsx`), link eksternal `Cetak Struk Thermal` (`App.tsx`), empty state kompak `Pengeluaran Minggu Ini` (`DashboardView.tsx`).
  - **Bot Telegram (`tsk-3bb89a8c5a`):** dukungan pemisah koma (`,`) aman angka (`1,5jt`, `12,5rb`, `10,5k`, `50,000`, `1.500,50`) untuk transaksi keluar/masuk, transfer, utang, piutang, cicil/lunas, tanggal opsional, dan `HELP_TEXT` baru; kompatibel mundur penuh + unit test `parser.test.ts` (belum deploy).
- **File utama:**
  - `src/index.css`, `src/types/finance.ts`, `src/App.tsx`, `src/views/*.tsx`, `src/components/QuickEntryPanel.tsx`
  - `supabase/functions/telegram-bot/index.ts`, `supabase/functions/telegram-bot/parser.test.ts`
- **Next step:**
  - Deploy Edge Function `supabase functions deploy telegram-bot` setelah review.
  - Cek visual akhir Desktop & Mobile (Light & Dark Mode) di `localhost:5173`, lalu commit ke Git bila sudah sesuai.

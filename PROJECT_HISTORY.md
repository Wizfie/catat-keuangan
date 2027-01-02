# Project History — DompetKu (`Catatan Keuangan`)

File ini menyimpan ringkasan progres, keputusan penting, dan langkah berikutnya agar konteks kerja bisa dibawa lewat **Git** saat pindah device.

> **Cara melanjutkan di device lain:** setelah `git pull`, minta agen: *"Baca `AGENTS.md` dan `PROJECT_HISTORY.md`, lalu lanjutkan dari langkah terakhir."*

---

## 2027-01-02 — Cetak Struk: Checkbox Include Biaya Admin Struk & Ignore Diskon
- **Status:** Selesai (`npm test` 41/41 & `npm run build` lulus)
- **Perubahan (4 file):**
  - **`src/utils/thermalReceipt.ts`:** menambahkan `receiptAdminFee`, `includeReceiptAdminInTotal`, dan `ignoreDiscount` pada `ThermalReceiptData` dan `ThermalShopProfile` (default keduanya `true`, ikut sync lintas device lewat `userSettingsSync`). Saat `includeReceiptAdminInTotal` dicentang, biaya admin bawaan hasil scan digabung ke `Tagihan`/`Subtotal` lalu `Biaya Admin` mengambil `Biaya Admin Default`; saat `ignoreDiscount` dicentang, `effectiveDiscount = 0` sehingga diskon/voucher tidak memotong `TOTAL BAYAR` dan tidak tampil di struk.
  - **`src/utils/bluetoothPrinter.ts`:** menyelaraskan cetak Bluetooth ESC/POS & render PNG canvas agar memakai `effectiveDiscount` dari `computeThermalTotals`.
  - **`src/apps/ThermalPrintApp.tsx`:** menambahkan checkbox **`Include biaya admin struk ke Total`** dan **`Ignore diskon / voucher`** lengkap dengan `InfoTooltip` dan badge nominal hasil scan di area Biaya Admin / Diskon, serta sinkronisasi otomatis `data.adminFee` saat `Biaya Admin Default` berubah.
  - **`src/utils/__tests__/finance.test.ts`:** menambahkan unit test untuk kasus AETRA, PLN, anti double-count default admin = 0, dan `ignoreDiscount`.
- **Next Steps:**
  - Commit dan push ke GitHub agar Cloudflare Pages men-deploy versi terbaru `thermal.html`.

---

## 2026-12-31 — Perbaikan UI/UX Prioritas 3 (`tsk-88aacd82cb`)
- **Status:** Selesai (`tsc`, `npm test`, `npm run build` diverifikasi)
- **Jaminan Integritas Data:** murni lapisan UI/navigasi; data, skema Supabase, RLS, sync, edge functions, `ThermalPrintApp.tsx`, dan entry build `thermal.html` tidak diubah/dihapus.
- **Perubahan (3 file):**
  - **`src/views/TelegramSyncView.tsx`:** memisahkan area harian (**Cloud Sync & Akun** + **Pengaturan Cutoff Bulanan**) dari informasi teknis dengan membungkus AI Baca Struk secrets, env frontend, UUID/tautan Bot Telegram, dan preview iOS Widget ke accordion **`Detail Teknis / Setup`** (tertutup default, semua tombol salin/toggle tetap aktif saat dibuka).
  - **`src/App.tsx`:** memisahkan menu `Cetak Struk Thermal` (sidebar desktop & drawer menu mobile) sebagai tautan eksternal `<a href="${import.meta.env.BASE_URL}thermal.html" target="_blank" rel="noopener noreferrer">` dengan ikon `ExternalLink` (menghormati Vite `base: './'`).
  - **`src/views/DashboardView.tsx`:** mengganti area bar chart kosong pada `Pengeluaran Minggu Ini` (`Rp 0`) dengan strip ringkas 1 baris ber-border dashed semantic (`Belum ada pengeluaran minggu ini` + rentang tanggal); chart penuh tetap tampil saat total `> 0`.
- **Next Steps:**
  - Cek visual akhir Desktop & Mobile (Light & Dark Mode) di browser (`localhost:5173`), lalu commit ke Git bila sudah sesuai.

---

## 2026-12-31 — Perbaikan Struktur & UI/UX Prioritas 2 (Desktop & Mobile — Data Aman)
- **Status:** Selesai (`tsc`, `npm test`, `npm run build` diverifikasi)
- **Jaminan Integritas Data:** tidak ada perubahan pada skema Supabase, RLS, `localStorage`, store Zustand, maupun logika sinkronisasi.
- **Perubahan (8 file):**
  - **`src/views/DashboardView.tsx` (Desktop):** menghapus 4 kartu shortcut duplikat di bagian bawah Beranda (sudah ada di sidebar sticky).
  - **`src/App.tsx` (Desktop & Mobile):** menyederhanakan panel kanan `Detail & Alert` (menghapus duplikat `Ringkasan Net Worth`, `Monitor Budget` hanya menampilkan item `warning`/`exceeded` + pesan aman bila seluruh budget aman), memisahkan route `wallets` → `<WalletsView />`, `budgets` → `<BudgetsView />`, menambahkan `receivables` (`Piutang`) ke `UTILITY_NAV_ITEMS` (`Alat Usaha`) dalam mode lebar penuh desktop, serta mengizinkan deep-link ke `UTILITY_NAV_ITEMS`.
  - **`src/types/finance.ts` & `src/views/WalletsView.tsx` (Desktop & Mobile):** menambahkan `'receivables'` ke `NavTab` dan menghapus bar 3 sub-tab ganda (`Dompet | Budget | Piutang`) di `WalletsView`.
  - **`src/views/ReportsView.tsx` → `src/views/TelegramSyncView.tsx` (Desktop & Mobile):** memindahkan `Pengaturan Cutoff Bulanan` dari `Export Report` ke halaman `Bot Telegram & Sync`.
  - **`src/views/BudgetsView.tsx` (Desktop & Mobile):** menambahkan strip ringkasan **Total Terpakai / Limit**, **Sisa / Lebih Total Budget**, serta **Sisa Hari Periode & jatah aman/hari** (menghindari double-count bila ada aturan `ALL` atau parent+sub kategori).
  - **`src/views/TransactionsView.tsx` (Desktop & Mobile):** menampilkan `Selisih` sebagai pill semantik tegas (`income-soft`/`expense-soft`) dan menambahkan tombol `Reset` filter yang muncul saat ada filter aktif.
- **Next Steps:**
  - Cek visual di mode Desktop (`≥1024px`) dan Mobile (`<1024px`) di browser (`localhost:5173`), lalu putuskan apakah ingin lanjut ke **Prioritas 3** (accordion teknis `TelegramSyncView`, empty state ringkas `Pengeluaran Minggu Ini` saat Rp 0, tautan eksternal `/thermal.html`).

---

## 2026-12-31 — Perbaikan UI/UX Prioritas 1 (Pure UI — Data Tidak Tersentuh)
- **Status:** Selesai (`tsc`, `npm test`, `npm run build` lulus; menunggu uji visual & keputusan Prioritas 2)
- **Jaminan Integritas Data:** hanya lapisan presentasi (warna, teks label, `window.confirm`, CSS sticky). Tidak ada perubahan pada store Zustand, `localStorage`, skema Supabase, RLS, maupun logika sinkronisasi.
- **Perubahan (4 file):**
  - **`src/views/DashboardView.tsx`:** warna dinamis `Kesehatan Utang` (`<=30%` `text-income`, `<=50%` `text-warning`, `>50%` `text-expense`) dan menampilkan selisih nominal **Lebih Rp X** / **Sisa Rp Y** pada alert cards budget.
  - **`src/views/AnalyticsView.tsx`:** menyelaraskan warna `Pemasukan` (pie perbandingan & bar cashflow + label atas) ke `var(--income)` agar konsisten dengan seluruh halaman lain; `Net Worth` tetap `var(--primary)`.
  - **`src/views/ReportsView.tsx`:** memperbarui copy usang `"matikan Auto-Sync Realtime"` / `"saat Auto-Sync aktif"` menjadi keterangan `Realtime Sync` yang selalu aktif saat login, serta menambahkan konfirmasi `window.confirm` pada tombol `Muat Demo`.
  - **`src/components/QuickEntryPanel.tsx`:** mengganti `overflow-x-hidden` ke `overflow-x-clip` dan membungkus tombol `Simpan Transaksi` dalam container `sticky bottom-0` (`bg-card/95 backdrop-blur-xs`) agar tetap terlihat tanpa scroll berlebih di desktop maupun `MobileBottomSheet`.
- **Verifikasi:**
  - `npx tsc --noEmit -p tsconfig.app.json`: exit code 0.
  - `npm test`: **2 passed (2), 26 passed (26)**.
  - `npm run build`: **sukses (exit code 0)**.
- **Next Steps:**
  - Cek visual di browser (`localhost:5173`), lalu putuskan apakah ingin lanjut ke **Prioritas 2** (deduplikasi shortcut Dashboard, panel kanan `Detail & Alert`, tab `Budget`/`Piutang`, pemindahan `Cutoff Bulanan`, `Reset Filter` Transaksi, dan total Rp di `BudgetsView`).

---

## 2026-12-31 — Perbaikan Kontras Semantic Color Tokens (Light & Dark Mode)
- **Status:** Selesai (`tsc`, `npm test`, `npm run build` lulus; menunggu cek visual akhir di browser & commit Git)
- **Akar Masalah (dari commit `2e392b7`):**
  - Token `*-foreground` (`expense`, `warning`, `income`, `info`) dipakai ganda sebagai teks di atas pill/tombol solid (`bg-expense-strong`, `bg-warning`, `bg-income-strong`) sekaligus di atas surface tinted (`bg-*-soft`), menghasilkan kontras 1.16:1–2.23:1.
  - `--muted-foreground` (`#71717a`) dan `--subtle-foreground` (`#a1a1aa` light / `#71717a` dark) terlalu pucat (2.33:1–4.40:1); `--income` (`#10b981`) di atas putih hanya 2.54:1; `text-primary` (`#2563eb`) di dark card hanya 3.65:1.
  - Border (`--border`, `--border-subtle`, `--primary-soft-border`) dan operator kalkulator (`bg-primary-soft/70`, `border-primary-soft-border/80`) terlalu tipis/samar.
- **Perubahan (15 file):**
  - **`src/index.css`:** menambahkan `--color-*-soft-foreground` di `@theme inline` & `:root`/`html.dark`, menjadikan `*-foreground` high-contrast untuk surface solid (putih `#ffffff` di light & `#be123c`/`#047857`, serta `#09090b` pada `#fbbf24`/`#60a5fa` di dark), mempertegas neutral hierarchy (`--muted-foreground`: `#52525b` / `#b0b0b8`; `--subtle-foreground`: `#686872` / `#8c8c96`), border (`--border`: `#d4d4d8` / `#323238`; `--border-subtle`: `#e4e4e7` / `#27272a`; `--input`: `#d4d4d8` / `#3f3f46`), semantic light colors (`--income: #047857`, `--expense: #be123c`, `--warning: #b45309`, `--info: #1d4ed8`), serta mapping `html.dark .text-primary` ke `var(--info)` (`#60a5fa`).
  - **Komponen & Views (14 file):** `App.tsx`, `DashboardView.tsx`, `BudgetsView.tsx`, `BusinessReviewView.tsx`, `ReceivablesView.tsx`, `RemindersView.tsx`, `ReportsView.tsx`, `WalletsView.tsx`, `AnalyticsView.tsx`, `CalculatedAmountInput.tsx`, `QuickEntryPanel.tsx`, `AuthGate.tsx`, `SyncConflictModal.tsx`, dan `TransactionDetailCard.tsx` — mengganti teks di surface soft menjadi `text-*-soft-foreground`, menghapus `opacity-*` yang menurunkan kontras teks/operator kalkulator, serta mempertegas `<CartesianGrid>` ke `var(--border)`.
- **Verifikasi:**
  - Audit rasio kontras hex (WCAG 2.1): seluruh pasangan teks Light & Dark kini **>= 4.84:1 (AA) hingga 13.53:1 (AAA)** (contoh: `expense-fg/expense-strong` 1.34:1 → 6.29:1, `warning-fg/warning` 2.23:1 → 5.02:1 light / 11.92:1 dark, `subtle-fg/card` 2.56:1 → 5.51:1 light / 5.66:1 dark).
  - `npx tsc --noEmit -p tsconfig.app.json`: exit code 0.
  - `npm test`: **2 passed (2), 26 passed (26)**.
  - `npm run build`: **sukses (exit code 0)**.
- **Next Steps:**
  - Uji visual Light & Dark mode di browser (`localhost:5173`) lalu commit & push ke Git bila sudah sesuai.

---

## 2026-12-30 — Penerapan Semantic Color Tokens (Tahap 1–4)
- **Status:** Selesai (test & build lulus; menunggu uji visual Light/Dark mode & commit Git)
- **Perubahan (21 file · `1245 insertions(+), 1039 deletions(-)`):**
  - **Fondasi Token & Tema (`src/index.css`):** mendefinisikan semantic color tokens untuk Light & Dark mode sehingga komponen dapat mengikuti tema tanpa prefix `dark:` maupun gradasi.
  - **App Shell & Komponen Inti (10 file):** migrasi ke semantic color tokens di `src/App.tsx`, `AuthGate.tsx`, `CalculatedAmountInput.tsx`, `CalendarHeatmapCard.tsx`, `MobileBottomSheet.tsx`, `QuickEntryPanel.tsx`, `Select.tsx`, `SwipeableRow.tsx`, `SyncConflictModal.tsx`, dan `TransactionDetailCard.tsx`.
  - **Views Utama (10 file):** migrasi ke semantic color tokens di `AnalyticsView.tsx`, `BudgetsView.tsx`, `BusinessReviewView.tsx`, `CategoriesView.tsx`, `DashboardView.tsx`, `ReceivablesView.tsx`, `RemindersView.tsx`, `ReportsView.tsx`, `TransactionsView.tsx`, dan `WalletsView.tsx`.
- **Keputusan:**
  - Mempertahankan atribut `data-preserve-theme="true"` pada area yang memang menjaga tampilan khusus (`ThermalPrintApp.tsx`, `TelegramSyncView.tsx`, `InfoTooltip.tsx`).
  - Mempertahankan swatch preset warna pilihan user dan prop hex pada `<IconBadge>`.
- **Verifikasi:**
  - `npm test` (Vitest): **2 passed (2), 26 passed (26)** (`syncReconcile.test.ts` 5 tests, `finance.test.ts` 21 tests).
  - `npm run build` (`tsc -b && vite build`): **sukses (exit code 0)**, 2111 modules transformed, tanpa error TypeScript/bundling.
  - Pengecekan statis 21 file termigrasi: **0** penggunaan `bg-gradient-`, **0** prefix `dark:`.
  - `data-preserve-theme="true"` terverifikasi utuh di `ThermalPrintApp.tsx` (baris 1985, 2198, 2497), `TelegramSyncView.tsx` (baris 591), dan `InfoTooltip.tsx` (baris 230).
- **Next Steps:**
  - Uji visual Light & Dark mode di browser/perangkat (mobile & desktop) untuk memastikan kontras dan konsistensi warna.
  - Commit & push perubahan ke Git bila sudah sesuai.
  - Opsional: **Tahap 5** untuk merapikan area `data-preserve-theme="true"` bila nantinya diperlukan.

---

## 2026-12-29 — Merge Piutang Telegram, Detail Full-Screen & Alert Jatuh Tempo Otomatis
- **Status:** Selesai (Edge Function `telegram-bot` sudah di-deploy ke **v27**; menunggu commit Git)
- **Perubahan:**
  - **Telegram Bot (`supabase/functions/telegram-bot/index.ts`):** input `piutang ...` kini otomatis **menggabungkan (merge)** ke piutang aktif yang memiliki `kind` dan nama pelanggan (`counterparty`) sama (case-insensitive): menambah `amount`, menggabungkan `description` via helper modul `appendReceivableDescription`, memperbarui `due_date` jika diisi, menghitung ulang `status`, dan memperbarui `updated_at` tanpa insert duplikat.
  - **Detail Piutang Full-Screen (`src/views/ReceivablesView.tsx`):** tampilan detail per pelanggan diubah dari modal/bottom-sheet menjadi halaman penuh (`fixed inset-0 z-50 flex flex-col bg-white`) dengan header sticky (`Kembali`, badge jenis & status), konten scrollable `max-w-3xl`, kompatibel `html.dark`, feedback inline, dan banner peringatan otomatis saat jatuh tempo hari ini / lewat tempo lengkap dengan tombol **Kirim Alert TG**.
  - **Alert Otomatis Jatuh Tempo (`src/store/useFinanceStore.ts`, `src/App.tsx`):** menambahkan `addAlert` dengan deduplikasi `id` (maks 30 item), serta pengecekan otomatis `loadReceivables()` saat app dibuka, status auth berubah, dan saat tab kembali fokus — mengirim in-app alert (`warning` hari ini, `danger` lewat tempo), notifikasi browser (jika diizinkan, 1×/hari/item via `dompetku_rcv_notified_v1`), dan alert Telegram otomatis (`sendReceivablesTelegramAlert(item.id)`, 1×/hari/item via `dompetku_rcv_tg_notified_v1` saat login Supabase).
- **Keputusan:**
  - Eksekusi paralel melalui 2 subagent (`Frontend Engineer` dan `Backend & Sync Engineer`) dengan pembagian file terpisah agar tidak bentrok.
- **Verifikasi:**
  - `npm test`: **2 passed (2), 26 passed (26)** (`finance.test.ts`, `syncReconcile.test.ts`).
  - `npm run build` (`tsc -b && vite build`): **sukses (exit code 0)**.
  - Deploy Edge Function `telegram-bot` (`rccsslajopljcyaxrtor` · production): **v26 → v27**, status `ACTIVE`, `verify_jwt: false` (terverifikasi via `list_edge_functions`).
- **Next Steps:**
  - Uji langsung di Telegram (`piutang ...` dengan nama pelanggan yang sama) dan cek tampilan detail full-screen di mobile/desktop.
  - Commit perubahan ke Git bila sudah sesuai.

---

## 2026-12-29 — Setup Harness Multi-Agent & Baseline Status Proyek
- **Status:** Selesai
- **Perubahan:**
  - Menambahkan harness lokal proyek: `AGENTS.md`, `PROJECT_HISTORY.md`, dan skill spesialis di `.agents/skills/` (`frontend`, `backend-sync`, `qa-security-reviewer`).
  - Mempertahankan `CONTINUE.md` sebagai referensi setup/deploy awal.
- **Keputusan:**
  - Mengikuti standar global `project-orchestrator` dengan `PROJECT_HISTORY.md` sebagai log handoff utama antar device via Git.
- **Ringkasan Progres Terakhir di Git (`main`):**
  - `c73b9d7` — Hybrid history + AI text categorization & 1-click new category suggestion di Telegram bot.
  - `69efa24` — Optimasi kecepatan OCR PPOB/struk (`flash-lite` minimal + kompresi gambar) & peningkatan nama/jatuh tempo piutang Telegram.
  - `b23f89e` — Default selector dompet ke Cash/Tunai & clamp `InfoTooltip` di safe area mobile.
  - `6e49688` — Modal detail & riwayat per dompet (transaksi & log saldo).
  - `51b2d61` — Pencegahan duplikasi scan struk Telegram (`update_id` dedup, `waitUntil`, timeout AI).
  - `74aaf5a` — Sheet detail piutang (riwayat, konfirmasi alert pelunasan, gesture swipe mobile).
  - `1adc53a` — Default piutang ke bisnis & batasi pembaruan saldo dompet hanya untuk piutang pribadi.
  - `fe367ab` — Realtime sync selalu aktif saat login (hapus checkbox auto-sync).
  - `bb99c33` — Sinkronisasi pengaturan lintas platform, perapihan header mobile, & penyelarasan bot/widget sync.
  - `b2cade5` — Penyederhanaan Dashboard/Analytics, piutang Telegram, & dukungan saldo negatif.
- **Verifikasi:**
  - Harness baru selesai dibuat (belum mengubah source code).
  - Git working tree berada di branch `main` (commit terakhir `c73b9d7`).
- **Next Steps:**
  - Commit file harness (`AGENTS.md`, `PROJECT_HISTORY.md`, `.agents/`) ke Git bila sudah sesuai.
  - Lanjutkan pengembangan fitur berikutnya atau jalankan audit/verifikasi (`npm test` & `npm run build`) sebelum rilis.

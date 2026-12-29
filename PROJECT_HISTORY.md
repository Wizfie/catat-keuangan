# Project History — DompetKu (`Catatan Keuangan`)

File ini menyimpan ringkasan progres, keputusan penting, dan langkah berikutnya agar konteks kerja bisa dibawa lewat **Git** saat pindah device.

> **Cara melanjutkan di device lain:** setelah `git pull`, minta agen: *"Baca `AGENTS.md` dan `PROJECT_HISTORY.md`, lalu lanjutkan dari langkah terakhir."*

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

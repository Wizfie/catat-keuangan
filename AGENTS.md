# AGENTS.md — DompetKu (`Catatan Keuangan`)

Aturan lokal proyek untuk pengembangan dan koordinasi multi-agent di Antigravity App. Prioritas aturan ini lebih tinggi daripada panduan umum di skill global `project-orchestrator`.

## 1. Gambaran Proyek & Tech Stack
- **Produk:** DompetKu — aplikasi catatan keuangan web (PWA) dengan **Mobile-First View (`<1024px`)** dan **Desktop Dual View (`≥1024px`)**, plus halaman **Thermal Print** (`thermal.html` / `src/apps/ThermalPrintApp.tsx`).
- **Frontend:** React 19, TypeScript, Vite 6, Tailwind CSS v4, Zustand (local-first `localStorage`), Recharts, SheetJS (`xlsx`), Lucide Icons.
- **Backend & Sync:** Supabase (Postgres + RLS, Auth, Realtime, Edge Functions: `telegram-bot`, `receipt-ai`, `widget-summary`), iOS Scriptable Widget (`ios-widget/dompetku-widget.js`), Cloudflare Pages (`wrangler.jsonc`).
- **Test & Build:** `npm test` (Vitest), `npm run build` (`tsc -b && vite build`).

## 2. Aturan Desain & UX
- Gaya visual minimalis bergaya **shadcn/ui**: palet netral Zinc, aksen **biru flat (`#2563eb`)**, **tanpa gradasi**.
- Penjelasan/tips menggunakan **`InfoTooltip`** (pastikan tetap aman di *safe area* mobile).
- Mendukung **Light & Dark Mode** (tersimpan dan tersinkronisasi via `userSettingsSync.ts`).
- **Mobile (`<1024px`):** bottom navigation, FAB `+`, `MobileBottomSheet`, dan gesture **swipe / long-press** (`SwipeableRow`) untuk aksi baris tanpa menumpuk tombol inline.
- **Desktop (`≥1024px`):** layout Dual View dengan aksi edit/hapus halus saat hover.

## 3. Aturan Domain & Integritas Data
- **Default dompet:** pilih Cash/Tunai secara default bila tersedia.
- **Piutang (`receivables`):** default bertipe **bisnis**; hanya piutang **pribadi** yang memengaruhi saldo dompet.
- **Sinkronisasi Supabase:** Realtime sync selalu aktif saat user sudah login; tangani konflik lewat `SyncConflictModal` & `syncReconcile.ts`, serta antrean offline via `offlineSyncQueue.ts`.
- **Telegram Bot & AI OCR:** pertahankan deduplikasi `update_id`, timeout AI, `waitUntil`, dan kategorisasi hybrid (riwayat + AI + saran kategori baru 1 klik).

## 4. Standar Keamanan
- Jangan pernah menaruh `TELEGRAM_BOT_TOKEN`, `GEMINI_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, atau `WIDGET_TOKEN` di kode frontend atau file ter-commit.
- Semua tabel Supabase wajib menggunakan **Row Level Security (RLS)** yang mengikat akses ke `auth.uid()`.
- Validasi webhook Telegram secret dan header token `widget-summary` sebelum memproses payload.

## 5. Pembagian Peran Agen (`.agents/skills/`)
- **`frontend`** — UI React/Tailwind, view, komponen mobile/desktop, kalkulator, thermal print, dan visualisasi Recharts.
- **`backend-sync`** — Skema Supabase, RLS, service sync/offline queue, Edge Functions (`telegram-bot`, `receipt-ai`, `widget-summary`), dan iOS Widget.
- **`qa-security-reviewer`** — Unit test Vitest, validasi logika finansial/rekonsiliasi, audit keamanan RLS/webhook/secret, serta verifikasi build.

## 6. Protokol Sesi & Handoff Lintas Device
1. Di awal sesi, baca `AGENTS.md` dan `PROJECT_HISTORY.md` (rujuk juga `CONTINUE.md` untuk panduan deploy awal).
2. Sebelum selesai, jalankan `npm test` dan `npm run build` sesuai cakupan perubahan.
3. Perbarui `PROJECT_HISTORY.md` dengan ringkasan perubahan, keputusan penting, status verifikasi, dan *next steps* agar siap di-commit ke Git.

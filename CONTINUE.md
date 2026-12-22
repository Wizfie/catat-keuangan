# Catatan Lanjut di Device Lain — DompetKu (`catat-keuangan`)

Dokumen ini berisi ringkasan lengkap status proyek, keputusan desain, struktur file penting, serta langkah cepat untuk melanjutkan pengembangan atau deployment di perangkat lain.

---

## 1. Status Saat Ini (Sudah Selesai & Terverifikasi)
- **Unit Test:** `9/9` lulus (`npm test` via Vitest)
- **Production Build:** `npm run build` (`tsc -b && vite build`) sukses tanpa error
- **Tech Stack:** React 19 + TypeScript + Vite 6 + Tailwind CSS v4 + Zustand (Local-First persist `localStorage`) + Recharts + SheetJS (`xlsx`) + `@supabase/supabase-js` + Lucide Icons

### Ringkasan Fitur & Keputusan Desain
- **Desain Visual:** Minimalis proper bergaya **shadcn/ui**, palet netral Zinc, aksen **biru flat (`#2563eb`)**, **tanpa gradasi sama sekali**, tips/penjelasan menggunakan **tooltip** (`InfoTooltip`), dan tersedia **Dark / Light Mode toggle** di header (tersimpan otomatis di `localStorage`).
- **2 View Otomatis Berbasis Ukuran Layar (`matchMedia('(min-width: 1024px)')`):**
  - **Mobile View (`< 1024px`):** bottom navigation, FAB `+`, bottom-sheet kalkulator, dan **gesture swipe ke kiri / long-press** untuk hapus item (`SwipeableRow`) tanpa tombol hapus inline agar bersih.
  - **Desktop Dual View (`≥ 1024px`):** sidebar kiri, konten utama di tengah, panel kanan untuk Catat Cepat / Scan Struk / Detail Transaksi & Monitor Alert (tombol edit/hapus muncul halus saat hover).
- **Multi Dompet, Net Worth & Liabilitas:** Aset (Tunai, Bank, E-Wallet, Tabungan, Investasi) & Liabilitas (Kartu Kredit + limit bar, Pinjaman, Cicilan), `Net Worth = Total Aset − Total Liabilitas`, Transfer antar dompet, dan Bayar Utang.
- **Multi Kategori & Sub-Kategori:** Bisa tambah, edit/rename, dan hapus kategori maupun sub-kategori (termasuk tombol `+ Tambah Sub` langsung di form input transaksi).
- **Calculated Input Numerik:** Keypad kalkulator bawaan (`+`, `-`, `×`, `÷`, `%`, `000`, plus singkatan `25k`, `1.5jt`).
- **Budget & Alert Melampaui Batas:** Per kategori atau sub-kategori, live warning sebelum transaksi disimpan, banner alert, notifikasi browser, dan alert Telegram.
- **Chart & Analitik:** Arus kas 6 bulan, tren Net Worth/Aset/Liabilitas, Donut kategori + rincian sub-kategori, serta **Monitor Pengeluaran Minggu Ini (Sen–Min)** dengan nominal di atas setiap bar.
- **Bot Telegram + Baca Struk Foto & File PDF:**
  - Simulator interaktif di tab **Bot Telegram & Sync** (uji chat cepat `-35000 kopi #gopay`, `/saldo`, `/networth`, `/budget` & upload foto/PDF/TXT struk).
  - Backend siap deploy via **Supabase Edge Function** (`supabase/functions/telegram-bot/index.ts`) dan alternatif **Cloudflare Worker** (`cloudflare-worker/telegram-worker.ts`) menggunakan **Gemini Interactions API (`gemini-4-hydrogen`)** dengan structured output JSON untuk membaca foto (`JPG/PNG/WebP`) maupun file `PDF`.
- **iOS Home Screen Widget (Scriptable):**
  - Script siap pakai di `ios-widget/dompetku-widget.js` (Small & Medium, Light & Dark mode, **nominal di atas setiap bar** pada Medium widget, tap langsung membuka `/?action=add` untuk Catat Cepat).
  - Backend aman bertoken di `supabase/functions/widget-summary/index.ts` (mendukung `GET` ringkasan mingguan untuk Widget & `POST` untuk Apple Shortcuts / Back Tap).
- **Export Report & Backup:** Excel `.xlsx` (4 sheet), CSV UTF-8, Laporan PDF siap cetak, Backup/Restore JSON.
- **PWA & Deploy Ready:** `public/manifest.webmanifest` (dengan App Shortcuts), `public/sw.js` (offline service worker), `public/_redirects` (Cloudflare Pages), `public/.nojekyll`, dan `.github/workflows/deploy-gh-pages.yml` (GitHub Pages).

---

## 2. Cara Melanjutkan di Device Lain
```bash
git clone https://github.com/Wizfie/catat-keuangan.git
cd catat-keuangan
npm install
npm run dev
```

Untuk test dan build:
```bash
npm test
npm run build
```

---

## 3. Peta File Penting
| Folder / File | Fungsi |
|---|---|
| `src/App.tsx` | Layout 2 View otomatis (Mobile `<1024px` / Dual View `≥1024px`), Dark Mode toggle, deep-link `?action=add` |
| `src/index.css` | Token shadcn Zinc Light & Dark mode (flat, tanpa gradasi) |
| `src/store/useFinanceStore.ts` | Store Zustand Local-First (dompet, transaksi, kategori/sub, budget, reminder, alert, tema) |
| `src/components/CalculatedAmountInput.tsx` | Input nominal + keypad kalkulator (`src/utils/calculator.ts`) |
| `src/components/QuickEntryPanel.tsx` | Form catat cepat + Scan Struk (foto/PDF) + tambah sub-kategori inline |
| `src/components/SwipeableRow.tsx` | Gesture swipe-to-delete & long-press action sheet untuk Mobile View |
| `src/components/InfoTooltip.tsx` | Tooltip minimalis pengganti teks tips/penjelasan |
| `src/views/*` | Beranda, Transaksi, Dompet, Budget, Analitik, Kategori, Pengingat, Export, Bot & Sync |
| `src/utils/receiptParser.ts` | Pembaca struk foto/PDF via Gemini API (`gemini-4-hydrogen`) + parser lokal |
| `src/utils/telegramParser.ts` | Parser perintah chat Bot Telegram |
| `src/utils/exportReport.ts` | Export Excel `.xlsx`, CSV, PDF siap cetak, dan JSON |
| `supabase/schema.sql` | Schema Postgres + RLS ketat + view `user_net_worth_summary` + `telegram_links` |
| `supabase/functions/telegram-bot/index.ts` | Webhook Bot Telegram + OCR Struk Foto/PDF |
| `supabase/functions/widget-summary/index.ts` | API iOS Widget (`GET`) & Apple Shortcuts (`POST`) |
| `cloudflare-worker/telegram-worker.ts` | Alternatif Bot Telegram di Cloudflare Worker |
| `ios-widget/dompetku-widget.js` | Script widget iOS untuk aplikasi gratis **Scriptable** |
| `.github/workflows/deploy-gh-pages.yml` | Auto-deploy ke GitHub Pages |

---

## 4. Checklist Deploy & Setup Produksi (Langkah Berikutnya)
1. **Deploy Frontend (pilih salah satu atau keduanya):**
   - **GitHub Pages:** Buka repo `Wizfie/catat-keuangan` → **Settings → Pages → Source: GitHub Actions**.
   - **Cloudflare Pages:** Connect repo GitHub → Build command `npm run build` → Output directory `dist`.
2. **Setup Supabase (untuk Cloud Sync, Bot Telegram & iOS Widget):**
   - Buat project di [supabase.com](https://supabase.com), jalankan `supabase/schema.sql` di SQL Editor.
   - Aktifkan Auth (buat akun user Anda) lalu catat `User UUID`, `SUPABASE_URL`, dan `Publishable / Anon Key`.
3. **Deploy Bot Telegram (Chat + Foto/PDF Struk):**
   - Ambil `TELEGRAM_BOT_TOKEN` dari `@BotFather` dan `GEMINI_API_KEY` dari Google AI Studio.
   - Deploy `supabase/functions/telegram-bot` (atau `cloudflare-worker/telegram-worker.ts`), set webhook Telegram, lalu kirim `/link <USER_UUID>` ke bot.
4. **Pasang iOS Home Screen Widget di iPhone:**
   - Set secret `WIDGET_TOKEN` & `WIDGET_USER_ID`, lalu deploy `supabase/functions/widget-summary --no-verify-jwt`.
   - Install **Scriptable** (gratis di App Store), paste `ios-widget/dompetku-widget.js`, isi `APP_URL`, `WIDGET_API_URL`, dan `WIDGET_TOKEN`, lalu tambahkan widget **Small** atau **Medium** ke Home Screen iPhone.
5. **Koneksi di Web App:**
   - Buka tab **Bot Telegram & Sync**, masukkan kredensial Supabase, klik **Push ke Supabase** (atau mulai dari **Reset Kosong** di tab Export Report jika ingin data bersih dari nol).

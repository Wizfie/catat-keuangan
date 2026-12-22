# DompetKu — Aplikasi Catatan Keuangan Web (Mobile-First + Desktop Dual View)

Aplikasi catatan keuangan berbasis web (PWA) dengan **2 tampilan**: **Mobile-First** (bottom navigation, FAB `+`, bottom-sheet kalkulator layaknya aplikasi native) dan **Desktop Dual View** (2 panel berdampingan: data/analitik di kiri, input kalkulator/scan struk & detail alert di kanan).

## Fitur Utama
- **Akses 2 View:** Otomatis responsif Mobile-First & Desktop Dual View, plus tombol switch langsung antara **Mobile Preview** ↔ **Dual View**.
- **Multi Dompet, Net Worth & Liabilitas:** Kelola Aset (Tunai, Bank, E-Wallet, Tabungan, Investasi) dan Liabilitas (Kartu Kredit dengan progress limit, Pinjaman, Cicilan) dengan kalkulasi otomatis `Net Worth = Total Aset − Total Liabilitas`.
- **Multi Kategori & Sub-Kategori:** CRUD penuh kategori Pemasukan & Pengeluaran beserta sub-kategorinya.
- **Calculated Input Numerik:** Keypad kalkulator bawaan (`+`, `-`, `×`, `÷`, `%`, `000`, plus singkatan `25k`, `1.5jt`).
- **Budget & Alert Melampaui Batas:** Aturan budget bulanan per kategori atau sub-kategori, progress bar visual, peringatan dini (misal ≥80%), alert melampaui batas (≥100%), notifikasi browser, dan notifikasi Telegram.
- **Chart & Analitik:** Grafik arus kas 6 bulan, tren Net Worth (Aset vs Liabilitas), dan donut breakdown per kategori + drilldown sub-kategori.
- **Scan Struk (Foto & File PDF):** Ekstrak otomatis merchant, nominal total, tanggal, metode bayar, dan rincian item dari foto (`JPG/PNG/WebP`) maupun file `PDF` menggunakan Gemini API (`gemini-4-hydrogen`).
- **Integrasi Bot Telegram (Chat + Foto/File Struk):**
  - Input cepat lewat chat: `-25000 kopi #gopay`, `-15k+10k makan bca`, `+5jt gaji bca`, `transfer 1jt bca -> bibit`, `bayar 800rb bca -> cicilan`.
  - Cek ringkasan: `/saldo`, `/networth`, `/budget`, `/ringkasan`.
  - **Kirim Foto Struk atau File PDF Struk langsung ke Bot Telegram** → otomatis dibaca AI, masuk database, update saldo, dan mengirim alert jika melampaui budget!
- **Pengingat Catatan & Tagihan:** Pengingat harian & jatuh tempo tagihan/utang (in-app + Web Notification + Telegram).
- **Export Report & Backup:** Export ke **Excel (`.xlsx`) 4 sheet**, **CSV**, **PDF Siap Cetak**, serta **Backup/Restore JSON**.

---

## Menjalankan Lokal
```bash
npm install
npm run dev
```

Menjalankan unit test:
```bash
npm test
```

Build produksi:
```bash
npm run build
```

---

## Deploy ke GitHub Pages
1. Push repository ini ke GitHub (branch `main`).
2. Buka **Settings → Pages → Build and deployment → Source: GitHub Actions**.
3. Workflow `.github/workflows/deploy-gh-pages.yml` akan otomatis build & deploy folder `dist/` (sudah memakai `base: './'`).

## Deploy ke Cloudflare Pages
1. Hubungkan repository GitHub Anda di **Cloudflare Dashboard → Workers & Pages → Create → Pages**.
2. Isi pengaturan build:
   - **Build command:** `npm run build`
   - **Build output directory:** `dist`
3. File `public/_redirects` sudah disertakan untuk SPA routing.

---

## Setup Cloud Sync (Supabase) & Bot Telegram (Termasuk Baca Foto/PDF Struk)
1. Buat project gratis di [Supabase](https://supabase.com) lalu jalankan SQL di `supabase/schema.sql`.
2. Buat bot baru lewat `@BotFather` di Telegram untuk mendapatkan `TELEGRAM_BOT_TOKEN`.
3. Dapatkan `GEMINI_API_KEY` dari Google AI Studio untuk fitur **Baca Foto & PDF Struk**.
4. Deploy webhook bot memilih salah satu:
   - **Supabase Edge Function** (`supabase/functions/telegram-bot/index.ts`):
     ```bash
     supabase secrets set TELEGRAM_BOT_TOKEN=... GEMINI_API_KEY=... TELEGRAM_WEBHOOK_SECRET=...
     supabase functions deploy telegram-bot --no-verify-jwt
     ```
   - **Atau Cloudflare Worker** (`cloudflare-worker/telegram-worker.ts`):
     ```bash
     cd cloudflare-worker
     npx wrangler secret put TELEGRAM_BOT_TOKEN
     npx wrangler secret put GEMINI_API_KEY
     npx wrangler secret put SUPABASE_URL
     npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY
     npx wrangler deploy
     ```
5. Daftarkan Webhook Telegram:
   ```bash
   curl "https://api.telegram.org/bot<TOKEN>/setWebhook?url=<URL_WEBHOOK_ANDA>&secret_token=<SECRET_ANDA>"
   ```
6. Kirim `/link <UUID_USER_SUPABASE>` ke bot Anda, lalu masukkan URL & Publishable/Anon Key Supabase pada tab **Bot & Sync** di aplikasi web.

---

## Setup iOS Home Screen Widget (Monitor Pengeluaran Minggu Ini + Catat Cepat)
1. Deploy Edge Function `widget-summary`:
   ```bash
   supabase secrets set WIDGET_TOKEN=<TOKEN_ACAK_ANDA> WIDGET_USER_ID=<UUID_USER_SUPABASE>
   supabase functions deploy widget-summary --no-verify-jwt
   ```
2. Install app gratis **Scriptable** di App Store iPhone.
3. Buat script baru dan paste isi `ios-widget/dompetku-widget.js`, lalu isi `APP_URL`, `WIDGET_API_URL`, dan `WIDGET_TOKEN`.
4. Tambahkan widget **Scriptable** (ukuran **Small** atau **Medium**) ke Home Screen iPhone dan pilih script `DompetKu`.
   - Widget menampilkan **total pengeluaran Senin–Minggu**, perbandingan `% vs minggu lalu`, grafik bar 7 hari (`Sen–Min`), dan tombol **`+ Catat Cepat`** yang langsung membuka kalkulator input (`?action=add`).
5. *(Opsional)* Untuk **Apple Shortcuts / Back Tap** tanpa membuka browser: buat Shortcut dengan aksi **Get Contents of URL** (`POST` ke URL `widget-summary` dengan header `x-widget-token` dan JSON body `{"amount": 25000, "note": "Kopi", "wallet": "GoPay"}`).


---
name: backend-sync
description: >-
  Gunakan skill ini saat mengubah skema Supabase, kebijakan RLS, layanan
  sinkronisasi/offline queue, Edge Functions (telegram-bot, receipt-ai,
  widget-summary), atau integrasi iOS Scriptable Widget pada DompetKu.
---

# Peran: Backend & Sync Engineer — DompetKu

## Ruang Lingkup File
- `supabase/schema.sql`
- `supabase/functions/telegram-bot/index.ts`
- `supabase/functions/receipt-ai/index.ts`
- `supabase/functions/widget-summary/index.ts`
- `src/services/*`, `src/hooks/useSupabaseRealtime.ts`, `src/utils/syncReconcile.ts`, `src/utils/telegramParser.ts`, `src/utils/receiptParser.ts`
- `ios-widget/dompetku-widget.js`, `wrangler.jsonc`

## Aturan Implementasi
1. **Keamanan RLS & Secret:** setiap tabel wajib punya RLS ketat berbasis `auth.uid()`; jangan pernah hardcode token/API key.
2. **Realtime & Offline Sync:** pastikan Realtime sync tetap aktif saat user login, konflik ditangani via `syncReconcile.ts` (`SyncConflictModal`), dan mutasi offline masuk ke `offlineSyncQueue.ts`.
3. **Telegram Bot & AI OCR:**
   - Pertahankan deduplikasi `update_id`, penggunaan `waitUntil`, dan timeout pemanggilan AI.
   - Jaga kompatibilitas kategorisasi hybrid (riwayat + AI + saran kategori baru 1 klik).
   - Pastikan piutang Telegram default bertipe bisnis kecuali dinyatakan pribadi.
4. **Widget API:** validasi header `x-widget-token` pada `widget-summary`.

## Verifikasi Wajib
- Jalankan `npm test` (termasuk `syncReconcile.test.ts` dan `finance.test.ts`).
- Jalankan `npm run build` untuk memastikan tipe TypeScript klien tetap sinkron.

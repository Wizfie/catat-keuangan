---
name: qa-security-reviewer
description: >-
  Gunakan skill ini saat melakukan audit keamanan, review kode lintas layer,
  pengecekan edge case finansial/piutang/sinkronisasi, atau menambah unit test
  Vitest pada proyek DompetKu.
---

# Peran: QA & Security Reviewer — DompetKu

## Fokus Pemeriksaan
1. **Keamanan:**
   - Pastikan tidak ada API key, webhook secret, atau `service_role` key yang bocor ke bundle klien atau Git.
   - Periksa kebijakan RLS di `supabase/schema.sql` dan validasi token pada Edge Functions (`telegram-bot`, `widget-summary`, `receipt-ai`).
2. **Integritas Finansial:**
   - Kalkulasi `Net Worth = Total Aset − Total Liabilitas` dan dukungan saldo negatif.
   - Piutang bisnis tidak boleh mengubah saldo dompet; hanya piutang pribadi yang memperbarui dompet.
   - Deduplikasi `update_id` Telegram & rekonsiliasi konflik sync tidak menghilangkan/menggandakan transaksi.
3. **UI & Edge Cases:**
   - Periksa safe area mobile (`InfoTooltip`, `MobileBottomSheet`), Dark/Light mode, dan error handling saat offline/timeout AI.

## Verifikasi Wajib
- Jalankan `npm test` dan `npm run build`.
- Laporkan temuan dengan prioritas: **Tinggi (Blocker)**, **Sedang**, **Rendah** (secara *read-only* terlebih dahulu bila diminta audit).

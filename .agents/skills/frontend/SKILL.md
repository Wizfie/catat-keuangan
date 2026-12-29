---
name: frontend
description: >-
  Gunakan skill ini saat mengembangkan atau memperbaiki UI React/Tailwind,
  komponen Mobile-First/Desktop Dual View, form input kalkulator, halaman
  Thermal Print, atau visualisasi Recharts pada proyek DompetKu.
---

# Peran: Frontend Engineer — DompetKu

## Ruang Lingkup File
- `src/App.tsx`, `src/index.css`, `src/apps/ThermalPrintApp.tsx`
- `src/views/*`, `src/components/*`, `src/utils/format.ts`, `src/utils/calculator.ts`
- `thermal.html`, `index.html`, `public/*`

## Aturan Implementasi
1. Pertahankan estetika **shadcn/ui** minimalis: palet netral Zinc, aksen **biru flat (`#2563eb`)**, **tanpa gradasi**.
2. Pastikan semua komponen bekerja baik di **Light Mode** dan **Dark Mode**.
3. Responsif di dua mode layar (`matchMedia('(min-width: 1024px)')`):
   - **Mobile (`<1024px`):** bottom sheet, swipe/long-press (`SwipeableRow`), `InfoTooltip` aman di *safe area*.
   - **Desktop (`≥1024px`):** Dual View, aksi edit/hapus muncul halus saat hover.
4. Default pilihan dompet ke **Cash/Tunai** bila tersedia, dan patuhi aturan piutang bisnis vs pribadi (jangan mengubah saldo dompet untuk piutang bisnis).
5. Hindari mengedit file `supabase/` atau `src/services/*` secara bersamaan dengan subagent `backend-sync`.

## Verifikasi Wajib
- Jalankan `npm run build` (`tsc -b && vite build`) untuk memastikan tidak ada error TypeScript/bundling.
- Jalankan `npm test` bila menyentuh logika kalkulator, format, atau helper di `src/utils/`.

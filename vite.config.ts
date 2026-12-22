import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Relative base path works on both GitHub Pages (/<repo>/) and Cloudflare Pages (/)
  base: './',
  build: {
    outDir: 'dist',
    sourcemap: false,
    rollupOptions: {
      input: {
        main: 'index.html',
        thermal: 'thermal.html',
      },
      output: {
        manualChunks: {
          charts: ['recharts'],
          excel: ['xlsx'],
          supabase: ['@supabase/supabase-js'],
        },
      },
    },
  },
});

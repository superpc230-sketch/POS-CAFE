import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

const API_TARGET = process.env.API_URL ?? 'http://127.0.0.1:3000';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      // Versi baru tidak langsung dipasang: kasir menekan "Muat ulang" saat aman (tidak sedang transaksi).
      registerType: 'prompt',
      // Pendaftaran service worker lewat kode aplikasi (lolos CSP script-src 'self').
      injectRegister: null,
      includeAssets: ['icons/favicon-48.png', 'icons/apple-touch-icon.png'],
      manifest: {
        name: 'The Five POS',
        short_name: 'The Five',
        description: 'Kasir dan administrasi The Five Coffee & Resto',
        lang: 'id',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'any',
        background_color: '#2B190F',
        theme_color: '#FDEB9E',
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        navigateFallback: '/index.html',
        // Service worker hanya menyimpan tampilan aplikasi (HTML/JS/CSS) agar bisa dibuka tanpa internet.
        // Data dari server (/api) tidak disimpan di sini: data kasir offline ada di IndexedDB
        // (foto data + antrean sinkron, lihat src/offline/engine.ts).
        navigateFallbackDenylist: [/^\/api\//],
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  server: {
    port: 5173,
    proxy: { '/api': { target: API_TARGET, changeOrigin: false } },
  },
  preview: {
    port: 4173,
    proxy: { '/api': { target: API_TARGET, changeOrigin: false } },
  },
  // Semua aset jadi file terpisah (tanpa data: URI) agar sesuai Content-Security-Policy server.
  build: { sourcemap: false, target: 'es2022', assetsInlineLimit: 0 },
});

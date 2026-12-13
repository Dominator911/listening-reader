import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'prompt',
      // Registration is done in src/appUpdate.ts so updates never interrupt playback.
      injectRegister: false,
      includeAssets: ['apple-touch-icon.png'],
      manifest: {
        name: 'Listening Reader',
        short_name: 'Listen',
        description: 'Listen to your own EPUB and PDF books with text-to-speech.',
        start_url: './',
        scope: './',
        display: 'standalone',
        orientation: 'any',
        background_color: '#131312',
        theme_color: '#2f6b57',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,mjs,css,html,png,svg,woff2}'],
        // The voice engine's WebAssembly (~22 MB) is fetched only by people who choose an AI voice, then kept.
        runtimeCaching: [
          {
            urlPattern: ({ url }) => url.pathname.endsWith('.wasm'),
            handler: 'CacheFirst',
            options: { cacheName: 'ort-runtime', expiration: { maxEntries: 4 } },
          },
        ],
        // The pdf.js worker is ~1.3 MB; precache it so PDFs open offline.
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        navigateFallback: 'index.html',
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  base: './',
  // The voice worker loads its engines on demand, which needs ES-module workers.
  worker: { format: 'es' },
  // Pre-bundling would break the runtime's relative link to its .wasm file in development.
  optimizeDeps: { exclude: ['onnxruntime-web'] },
  build: { target: 'es2020' },
  test: {
    environment: 'jsdom',
    include: ['tests/**/*.test.ts'],
  },
});

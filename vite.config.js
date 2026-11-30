import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import path from 'path';
import { installPageMeta } from './vite-plugins/install-page-meta.js';

// Offline map: the Telavi tiles ship with the app (public/cityroute-map/telavi-v1), so the
// offline map is on by default. An external tile host can override this env at build time.
// (Not in unit tests: they run with the plain online map unless a test sets it.)
if (!process.env.VITEST && !process.env.VITE_OFFLINE_MAP_BASE_URL) {
  process.env.VITE_OFFLINE_MAP_BASE_URL = '/cityroute-map';
}

export default defineConfig({
  define: {
    'import.meta.env.VERCEL_ENV': JSON.stringify(process.env.VERCEL_ENV ?? ''),
  },
  server: {
    host: true,
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  plugins: [
    installPageMeta(),
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      // Enable the local preview demo's offline status/cache flow; ignored by production builds.
      devOptions: { enabled: true },
      // NOTE: Vite loads this vite.config.js before vite.config.ts, so this is the
      // effective build config. Keep the manifest in sync with vite.config.ts.
      // PWA icons in public/icons (PNG 192/512, maskable 512, Apple touch 180) + the SVG favicon.
      includeAssets: ['favicon.svg', 'icons/*.png'],
      manifest: {
        id: '/',
        name: 'CityRoute',
        short_name: 'CityRoute',
        description: 'საგამოცდო მარშრუტები ინსტრუქტორებისთვის',
        theme_color: '#0f766e',
        background_color: '#0f172a',
        display: 'standalone',
        // `any`: portrait phones AND landscape Android car head units (the layout already adapts).
        orientation: 'any',
        lang: 'ka',
        dir: 'ltr',
        start_url: '/',
        scope: '/',
        categories: ['navigation', 'education', 'travel'],
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: '/favicon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2,mp3,aac,json}'],
        runtimeCaching: [
          // Offline voice instructions (PWA Stage 3): same-origin /audio/** served from the
          // versioned cache the user fills with "ჩამოტვირთვა ოფლაინისთვის" (src/lib/offline-audio.ts).
          // Range requests: <audio> elements (esp. Safari/iOS) ask for byte ranges.
          // Keep cacheName equal to VOICE_CACHE_NAME and in sync with vite.config.ts.
          {
            urlPattern: /\/audio\/.+\.(?:wav|mp3|aac)$/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'cityroute-voice-v1',
              rangeRequests: true,
              cacheableResponse: { statuses: [200] },
            },
          },
          // Offline map tiles (PWA Stage 4C): <base>/cityroute-map/<map>-vN/{z}/{x}/{y}.webp
          // served from the versioned cache filled ONLY by the verified downloader
          // (src/lib/offline-map.ts). The service worker never stores tiles itself
          // (no response carries the required header), so unverified data can't get in.
          // Keep cacheName equal to OFFLINE_MAP_CACHE_NAME and in sync with vite.config.ts.
          {
            urlPattern: /^https?:\/\/[^?#]+\/cityroute-map\/[a-z0-9]+-v\d+\/\d+\/\d+\/\d+\.webp$/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'cityroute-map-telavi-v1',
              cacheableResponse: { headers: { 'x-cityroute-sw-store': 'never' } },
            },
          },
          {
            urlPattern: /^https:\/\/.*\.supabase\.co\/rest\/v1\/routes.*/i,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'routes-cache',
              networkTimeoutSeconds: 3,
              expiration: { maxEntries: 20, maxAgeSeconds: 60 * 60 * 24 * 7 },
            },
          },
          {
            urlPattern: /^https:\/\/.*\.supabase\.co\/storage\/v1\/object\/public\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'audio-cache',
              expiration: { maxEntries: 100, maxAgeSeconds: 60 * 60 * 24 * 30 },
            },
          },
          {
            urlPattern: /^https:\/\/[abcd]\.basemaps\.cartocdn\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'map-tiles-hd',
              expiration: { maxEntries: 1500, maxAgeSeconds: 60 * 60 * 24 * 90 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            urlPattern: /^https:\/\/[abc]\.tile\.openstreetmap\.org\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'map-tiles',
              expiration: { maxEntries: 500, maxAgeSeconds: 60 * 60 * 24 * 30 },
            },
          },
        ],
      },
    }),
  ],
});
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import path from 'path'
import { installPageMeta } from './vite-plugins/install-page-meta.js'

// Offline map: the Telavi tiles ship with the app (public/cityroute-map/telavi-v1), so the
// offline map is on by default. An external tile host can override this env at build time.
// (Not in unit tests: they run with the plain online map unless a test sets it.)
if (!process.env.VITEST && !process.env.VITE_OFFLINE_MAP_BASE_URL) {
  process.env.VITE_OFFLINE_MAP_BASE_URL = '/cityroute-map'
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
      '@': path.resolve(__dirname, 'src'),
    },
  },
  plugins: [
    installPageMeta(),
    react(),
    VitePWA({
      registerType: 'autoUpdate',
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
        cleanupOutdatedCaches: true,
        // Exclude route preview photos from precache (loaded on-demand from network)
        globPatterns: ['**/*.{js,css,html,ico,svg,woff2,mp3,wav,aac,json}'],
        runtimeCaching: [
          // Offline voice instructions (PWA Stage 3) — keep in sync with vite.config.js.
          {
            urlPattern: /\/audio\/.+\.(?:wav|mp3|aac)$/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'cityroute-voice-v1',
              rangeRequests: true,
              cacheableResponse: { statuses: [200] },
            },
          },
          // Offline map tiles (PWA Stage 4C) — keep in sync with vite.config.js.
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
              networkTimeoutSeconds: 5,
              expiration: { maxEntries: 20, maxAgeSeconds: 60 * 60 * 24 * 30 },
            },
          },
          {
            urlPattern: /^https:\/\/.*\.supabase\.co\/storage\/v1\/object\/public\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'audio-cache',
              expiration: { maxEntries: 200, maxAgeSeconds: 60 * 60 * 24 * 90 },
            },
          },
          // Route preview photos - load from network, cache in browser
          {
            urlPattern: /\/routes\/route-.*\.png$/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'route-photos',
              expiration: { maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 90 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          // თელავის რუკის ფილები - zoom 13-18 (street level detail)
          {
            urlPattern: /^https:\/\/[abcd]\.basemaps\.cartocdn\.com\/.*\/16\/.*\/(26653|26654|26655|26656|26657)\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'telavi-map-tiles-z16',
              expiration: { maxEntries: 500, maxAgeSeconds: 60 * 60 * 24 * 180 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            urlPattern: /^https:\/\/[abcd]\.basemaps\.cartocdn\.com\/.*\/17\/.*\/(53306|53307|53308|53309|53310|53311|53312|53313|53314|53315)\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'telavi-map-tiles-z17',
              expiration: { maxEntries: 1000, maxAgeSeconds: 60 * 60 * 24 * 180 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            urlPattern: /^https:\/\/[abcd]\.basemaps\.cartocdn\.com\/.*\/18\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'telavi-map-tiles-z18',
              expiration: { maxEntries: 2000, maxAgeSeconds: 60 * 60 * 24 * 180 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            urlPattern: /^https:\/\/[abcd]\.basemaps\.cartocdn\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'map-tiles-other',
              expiration: { maxEntries: 1000, maxAgeSeconds: 60 * 60 * 24 * 90 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            urlPattern: /^https:\/\/[abc]\.tile\.openstreetmap\.org\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'osm-tiles',
              expiration: { maxEntries: 500, maxAgeSeconds: 60 * 60 * 24 * 90 },
            },
          },
        ],
      },
    }),
  ],
})

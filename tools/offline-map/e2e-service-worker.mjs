// Service-worker check against a production build served by `vite preview`.
// Prereq (separate process): build with VITE_OFFLINE_MAP_BASE_URL=http://127.0.0.1:8787/cityroute-map
// into a temporary outDir and run `vite preview --outDir <dir> --port 5191`.
// Usage: node e2e-service-worker.mjs [previewOrigin]   (tile server is started here on :8787)
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { REPO_ROOT } from './config.mjs'
import { startServer } from './server.mjs'

const previewOrigin = process.argv[2] ?? 'http://127.0.0.1:5191'
const require = createRequire(join(REPO_ROOT, 'package.json'))
const { chromium } = require('playwright')
const server = await startServer(8787)
const base = 'http://127.0.0.1:8787/cityroute-map/telavi-v1'
const browser = await chromium.launch()
const context = await browser.newContext() // isolated profile
const page = await context.newPage()
await page.goto(`${previewOrigin}/login`)
await page.evaluate(() => navigator.serviceWorker.ready)
await page.reload() // now controlled by the service worker
const controlled = await page.evaluate(() => Boolean(navigator.serviceWorker.controller))

const cachedTile = `${base}/18/164188/97392.webp`
const uncachedTile = `${base}/18/164188/97393.webp`
const online = await page.evaluate(async ({ cachedTile, uncachedTile }) => {
  // Simulate the verified downloader storing one tile.
  const cache = await caches.open('cityroute-map-telavi-v1')
  const r = await fetch(cachedTile, { cache: 'no-store' })
  await cache.put(cachedTile, new Response(await r.arrayBuffer(), { headers: { 'content-type': 'image/webp' } }))
  // Online fetch of a NOT downloaded tile must work but must NOT be stored by the SW.
  const u = await fetch(uncachedTile)
  await new Promise((res) => setTimeout(res, 300))
  // Offline audio (Stage 3) regression: store one voice file the way the app's downloader does.
  const voiceUrl = '/audio/' + encodeURIComponent('დაწყება.wav')
  const voice = await caches.open('cityroute-voice-v1')
  const vr = await fetch(voiceUrl, { cache: 'no-cache' })
  await voice.put(voiceUrl, vr)
  return { uncachedStatus: u.status, swStoredUncached: Boolean(await cache.match(uncachedTile)), voiceStored: Boolean(await voice.match(voiceUrl)) }
}, { cachedTile, uncachedTile })

await context.setOffline(true)
const offline = await page.evaluate(async ({ cachedTile, uncachedTile }) => {
  const out = {}
  try { const r = await fetch(cachedTile); out.cachedStatus = r.status; out.cachedBytes = (await r.arrayBuffer()).byteLength } catch (e) { out.cachedError = String(e) }
  try { const r = await fetch(uncachedTile); out.uncachedStatus = r.status } catch (e) { out.uncachedError = 'network error (expected offline)' }
  out.imgWidth = await new Promise((resolve) => {
    const img = new Image()
    img.onload = () => resolve(img.naturalWidth)
    img.onerror = () => resolve('error')
    img.src = cachedTile
  })
  // Voice offline: full file and a byte-range request (what <audio> uses) from the SW.
  const voiceUrl = '/audio/' + encodeURIComponent('დაწყება.wav')
  try {
    const full = await fetch(voiceUrl)
    out.voiceFullStatus = full.status
    out.voiceFullBytes = (await full.arrayBuffer()).byteLength
    const part = await fetch(voiceUrl, { headers: { Range: 'bytes=0-99' } })
    out.voiceRangeStatus = part.status
    out.voiceRangeBytes = (await part.arrayBuffer()).byteLength
  } catch (e) {
    out.voiceError = String(e)
  }
  out.caches = await caches.keys()
  return out
}, { cachedTile, uncachedTile })

await browser.close()
server.close()
console.log(JSON.stringify({ controlled, online, offline }, null, 2))

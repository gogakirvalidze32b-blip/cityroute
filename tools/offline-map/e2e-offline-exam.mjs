// Full offline end-to-end check (Stage 4) against a REAL production build:
// real service worker + Cache Storage, real OfflineMapCard / OfflineAudioCard downloads,
// real ExamDriveSession + ExamLiveMapLeaflet on the preview-demo route (synthetic GPS).
//
// Prereq: build into <buildDir> with
//   VITE_OFFLINE_MAP_BASE_URL=https://cityroute-offline-e2e.vercel.app:5191/cityroute-map
//   VITE_PREVIEW_DEMO_MODE=true VERCEL_ENV=preview
// The demo route only opens on *.vercel.app (HSTS-preloaded, so HTTPS): Chromium maps that
// host to 127.0.0.1 and this script serves the build over HTTPS with a throwaway
// self-signed cert (pfx), ignoring the cert error. Tiles are served same-origin under
// /cityroute-map/ as a stand-in for tiles.cityroute.ge, and switched off for the offline
// phase. Isolated temporary profile; no real account, no backend writes.
//
// Usage: node e2e-offline-exam.mjs <buildDir> <pfxFile> [screenshotDir]
import { createServer } from 'node:https'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { extname, join, normalize } from 'node:path'
import { OUT_DIR, REPO_ROOT, TILES_DIR } from './config.mjs'

const buildDir = process.argv[2]
const pfxFile = process.argv[3]
const shotDir = process.argv[4] ?? join(tmpdir(), 'cityroute-offline-e2e')
if (!buildDir || !existsSync(join(buildDir, 'index.html')) || !pfxFile || !existsSync(pfxFile)) {
  throw new Error('usage: node e2e-offline-exam.mjs <buildDir> <pfxFile> [screenshotDir]')
}
mkdirSync(shotDir, { recursive: true })

const HOST = 'cityroute-offline-e2e.vercel.app'
const PORT = 5191
const ORIGIN = `https://${HOST}:${PORT}`
const TILE_PREFIX = `${ORIGIN}/cityroute-map/telavi-v1/`
let tileHostUp = true
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain' }

// Static HTTPS server for the build with SPA fallback (what Vercel does) + tile host stand-in.
const app = createServer({ pfx: readFileSync(pfxFile), passphrase: 'e2e-local-only' }, (req, res) => {
  const url = new URL(req.url, ORIGIN)
  const path = decodeURIComponent(url.pathname)
  if (path.startsWith('/cityroute-map/')) {
    if (!tileHostUp) { res.socket.destroy(); return } // host gone (network-level failure)
    const rel = path.slice('/cityroute-map/telavi-v1/'.length)
    const tileFile = rel === 'manifest.json' ? join(OUT_DIR, 'manifest.json') : normalize(join(TILES_DIR, rel))
    if (!tileFile.startsWith(normalize(OUT_DIR)) || !existsSync(tileFile)) { res.writeHead(404); res.end(); return }
    const tileBody = readFileSync(tileFile)
    res.writeHead(200, { 'content-type': rel === 'manifest.json' ? 'application/json' : 'image/webp', 'content-length': tileBody.length })
    res.end(tileBody)
    return
  }
  let file = normalize(join(buildDir, path))
  if (!file.startsWith(normalize(buildDir))) { res.writeHead(403); res.end(); return }
  if (!existsSync(file) || statSync(file).isDirectory()) file = join(buildDir, 'index.html')
  const body = readFileSync(file)
  const headers = { 'content-type': MIME[extname(file)] ?? 'application/octet-stream', 'content-length': body.length }
  // <audio> asks for byte ranges; answer them like a CDN would.
  const range = req.headers.range && /^bytes=(\d+)-(\d*)$/.exec(req.headers.range)
  if (range) {
    const start = Number(range[1]); const end = range[2] ? Number(range[2]) : body.length - 1
    res.writeHead(206, { ...headers, 'content-range': `bytes ${start}-${end}/${body.length}`, 'content-length': end - start + 1, 'accept-ranges': 'bytes' })
    res.end(body.subarray(start, end + 1)); return
  }
  res.writeHead(200, { ...headers, 'accept-ranges': 'bytes' })
  res.end(body)
})
await new Promise((resolve) => app.listen(PORT, '127.0.0.1', resolve))

const require = createRequire(join(REPO_ROOT, 'package.json'))
const { chromium } = require('playwright')
const profile = mkdtempSync(join(tmpdir(), 'cityroute-e2e-profile-'))
const context = await chromium.launchPersistentContext(profile, {
  viewport: { width: 420, height: 860 },
  ignoreHTTPSErrors: true,
  args: [
    `--host-resolver-rules=MAP ${HOST} 127.0.0.1`,
    '--ignore-certificate-errors',
    '--autoplay-policy=no-user-gesture-required',
  ],
})
const page = context.pages()[0] ?? (await context.newPage())
const report = { steps: [] }
const step = (name, data) => { report.steps.push({ name, ...data }); console.log(`- ${name}:`, JSON.stringify(data)) }
const shot = async (name) => page.screenshot({ path: join(shotDir, `${name}.png`) })

// Record every audio play attempt and tile network outcome.
await context.addInitScript(() => {
  window.__audioLog = []
  const play = HTMLMediaElement.prototype.play
  HTMLMediaElement.prototype.play = function (...args) {
    const entry = { src: decodeURIComponent(this.currentSrc || this.src || ''), ok: null }
    window.__audioLog.push(entry)
    const p = play.apply(this, args)
    Promise.resolve(p).then(() => { entry.ok = true }, (e) => { entry.ok = false; entry.error = String(e) })
    return p
  }
})
const tileNet = { fromSW: 0, fromNetwork: 0, failed: 0 }
let countTiles = false
page.on('response', (r) => { if (countTiles && r.url().startsWith(TILE_PREFIX)) r.fromServiceWorker() ? tileNet.fromSW++ : tileNet.fromNetwork++ })
page.on('requestfailed', (r) => { if (countTiles && r.url().startsWith(TILE_PREFIX)) tileNet.failed++ })
const pageErrors = []
page.on('pageerror', (e) => pageErrors.push(String(e)))
page.on('dialog', (d) => void d.accept()) // a confirm() means the user said yes

const mapState = () => page.evaluate(() => {
  const tilesEls = [...document.querySelectorAll('.leaflet-tile-pane img.leaflet-tile')]
  const recenter = document.querySelector('.exam-live-map__recenter')
  return {
    tilesTotal: tilesEls.length,
    tilesLoaded: tilesEls.filter((t) => t.classList.contains('leaflet-tile-loaded') && t.naturalWidth > 0).length,
    tilesBroken: tilesEls.filter((t) => t.complete && t.naturalWidth === 0).length,
    offlineTileSrc: tilesEls.filter((t) => t.src.includes('/cityroute-map/telavi-v1/')).length,
    routeLines: document.querySelectorAll('.leaflet-overlay-pane path').length,
    markers: document.querySelectorAll('.leaflet-marker-pane > *').length,
    vehicle: Boolean(document.querySelector('[data-testid="navigation-vehicle-marker"]')),
    maneuver: document.querySelector('[data-testid="next-maneuver"]')?.textContent?.trim().slice(0, 60) ?? null,
    camera: recenter ? (recenter.textContent.includes('🎯') ? 'FOLLOW' : 'FREE') : null,
    distance: document.querySelector('[data-testid="live-distance"]')?.textContent?.trim() ?? null,
    online: navigator.onLine,
    swControlled: Boolean(navigator.serviceWorker.controller),
  }
})
// Poll Cache Storage from Node (an async predicate in waitForFunction resolves immediately).
const waitForCache = async (name, min, ms) => {
  const end = Date.now() + ms
  for (;;) {
    const n = await page.evaluate(async (c) => (await (await caches.open(c)).keys()).length, name)
    if (n >= min) return n
    if (Date.now() > end) throw new Error(`: only ${n}/${min} cached`)
    await page.waitForTimeout(1000)
  }
}
const waitTilesSettled = async (ms = 4000) => {
  const end = Date.now() + ms
  let s
  do { await page.waitForTimeout(400); s = await mapState() } while (Date.now() < end && s.tilesLoaded + s.tilesBroken < s.tilesTotal)
  return s
}

try {
  // ---------- A) ONLINE: install SW, download map + voice through the real cards ----------
  await page.goto(`${ORIGIN}/preview-demo`)
  await page.evaluate(() => navigator.serviceWorker.ready)
  await page.reload()
  await page.waitForSelector('[data-testid="offline-map"]', { timeout: 15000 })
  step('A1 online demo home', { swControlled: await page.evaluate(() => Boolean(navigator.serviceWorker.controller)) })
  await shot('a1-home-online')

  const mapCard = page.locator('[data-testid="offline-map"]')
  await mapCard.locator('.offline-map__button').click()
  await waitForCache('cityroute-map-telavi-v1', 1484, 240000)
  await page.waitForTimeout(1500)
  step('A2 map downloaded', {
    cachedTiles: await page.evaluate(async () => (await (await caches.open('cityroute-map-telavi-v1')).keys()).length),
    cardText: (await mapCard.innerText()).replace(/\s+/g, ' ').slice(0, 200),
  })
  await shot('a2-map-downloaded')

  await page.locator('[data-testid="offline-audio"] .offline-audio__button').click()
  await waitForCache('cityroute-voice-v1', 30, 120000)
  step('A3 voice downloaded', { cachedVoice: await page.evaluate(async () => (await (await caches.open('cityroute-voice-v1')).keys()).length) })

  const firstRoute = await page.locator('[data-testid^="demo-route-card-"]').first().getAttribute('href')

  // ---------- B) OFFLINE: kill the tile host, cut the network, cold-reload the app ----------
  tileHostUp = false
  await context.setOffline(true)
  countTiles = true
  await page.goto(`${ORIGIN}${firstRoute}`)
  try {
    await page.waitForSelector('.exam-live-map, .leaflet-container', { timeout: 20000 })
  } catch (error) {
    await shot('b1-fail')
    console.log('B1 FAIL url=', page.url(), 'text=', (await page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 600))
    console.log('pageErrors=', JSON.stringify(pageErrors.slice(-5)))
    throw error
  }
  const preview = await waitTilesSettled(6000)
  step('B1 offline cold start, route preview map', preview)
  await shot('b1-offline-preview')

  // Start the exam, then drive with the demo GPS simulator.
  const start = page.getByRole('button', { name: /გამოცდის დაწყება|გაგრძელება/ }).first()
  await start.click({ timeout: 10000 })
  await page.waitForTimeout(1500)
  const play = page.getByRole('button', { name: 'PLAY' })
  if (await play.count()) await play.click().catch(() => {})
  const speed = page.locator('[data-testid="demo-time-scale"]')
  if (await speed.count()) await speed.selectOption({ index: (await speed.locator('option').count()) - 1 }).catch(() => {})
  await page.waitForTimeout(12000)
  const driving = await waitTilesSettled(5000)
  step('B2 offline driving (FOLLOW camera, GPS sim)', driving)
  await shot('b2-offline-driving')

  // NEXT PIN a few times to pass PINs (voice instructions).
  for (let i = 0; i < 3; i++) {
    const next = page.getByRole('button', { name: 'NEXT PIN' })
    if (await next.count() && await next.isEnabled()) { await next.click(); await page.waitForTimeout(3500) }
  }
  step('B3 PINs passed, voice attempts', {
    audio: await page.evaluate(() => window.__audioLog.slice(-8)),
    audioBanner: await page.locator('[data-testid="audio-playback-error"]').innerText().catch(() => null),
    voiceCacheMatches: await page.evaluate(async () => {
      const urls = [...new Set(window.__audioLog.map((a) => a.src))].slice(-6)
      const cache = await caches.open('cityroute-voice-v1')
      return Promise.all(urls.map(async (u) => ({ u: u.slice(-40), cached: Boolean(await cache.match(u)), cachedEncoded: Boolean(await cache.match(encodeURI(u))) })))
    }),
  })
  await shot('b3-after-pins')
  // An audio-hold banner pauses the exam; record it, then continue like a user would.
  const cont = page.locator('[data-testid="audio-playback-error"] .exam-audio-hold-banner__continue')
  if (await cont.count()) await cont.click().catch(() => {})

  // Zoom in / out with the keyboard on the map (Leaflet keyboard handler) and check tiles.
  const box = await page.locator('.leaflet-container').first().boundingBox()
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await page.keyboard.press('Equal'); await page.keyboard.press('Equal')
  const zoomIn = await waitTilesSettled(4000)
  step('B4 zoom in', zoomIn)
  await shot('b4-zoom-in')
  for (let i = 0; i < 4; i++) await page.keyboard.press('Minus')
  const zoomOut = await waitTilesSettled(4000)
  step('B5 zoom out', zoomOut)
  await shot('b5-zoom-out')

  // FREE camera: drag the map; then Recenter back to FOLLOW.
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down(); await page.mouse.move(box.x + box.width / 2 - 140, box.y + box.height / 2 + 90, { steps: 12 }); await page.mouse.up()
  await page.waitForTimeout(800)
  const free = await waitTilesSettled(3000)
  step('B6 drag -> FREE camera', free)
  await shot('b6-free')
  await page.locator('.exam-live-map__recenter').click()
  await page.waitForTimeout(1500)
  step('B7 Recenter -> FOLLOW camera', await waitTilesSettled(3000))
  await shot('b7-recenter')

  report.tileNetwork = { ...tileNet }
  report.audio = await page.evaluate(() => window.__audioLog)
  report.pageErrors = pageErrors
  report.offline = await page.evaluate(() => !navigator.onLine)
} finally {
  console.log('\nREPORT ' + JSON.stringify({ tileNetwork: report.tileNetwork, audioCount: report.audio?.length,
    audioOk: report.audio?.filter((a) => a.ok).length, audioFailed: report.audio?.filter((a) => a.ok === false),
    pageErrors: report.pageErrors, screenshots: shotDir }))
  await context.close()
  app.close()
  rmSync(profile, { recursive: true, force: true })
}

// End-to-end check of the app's REAL downloader (src/lib/offline-map.ts, loaded from the
// running Vite dev server) in Chromium, against the REAL generated tiles served locally.
// Real Cache Storage, fetch, SHA-256. Uses a fresh, isolated browser profile.
// Usage: node e2e-download.mjs [devOrigin]   (default http://127.0.0.1:5180)
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { REPO_ROOT } from './config.mjs'
import { startServer } from './server.mjs'

const devOrigin = process.argv[2] ?? 'http://127.0.0.1:5180'
const require = createRequire(join(REPO_ROOT, 'package.json'))
const { chromium } = require('playwright')
const server = await startServer()
const tileHost = `http://127.0.0.1:${server.address().port}`
const browser = await chromium.launch()
const context = await browser.newContext() // isolated profile: no user data touched
const page = await context.newPage()
await page.goto(`${devOrigin}/support`)

const result = await page.evaluate(async (base) => {
  const lib = await import('/src/lib/offline-map.ts')
  const source = { baseUrl: `${base}/cityroute-map`, mapId: 'telavi-v1' }
  const log = {}
  log.before = await lib.checkOfflineMap(source)

  // 1) Start, then pause after ~300 tiles.
  const controller = new AbortController()
  const t0 = performance.now()
  let paused = null
  try {
    await lib.downloadOfflineMap({ source, signal: controller.signal, onProgress: (p) => { if (p.done >= 300) controller.abort() } })
  } catch (e) {
    paused = e.code
  }
  log.pausedWith = paused
  log.afterPause = await lib.checkOfflineMap(source)

  // 2) Resume to completion.
  let lastProgress = null
  log.final = await lib.downloadOfflineMap({ source, onProgress: (p) => { lastProgress = p } })
  log.lastProgress = lastProgress
  log.seconds = +((performance.now() - t0) / 1000).toFixed(1)
  log.quickCheck = await lib.checkOfflineMap(source)

  // 3) Damage one stored tile -> full verification must catch it and clear Ready.
  const cache = await caches.open('cityroute-map-telavi-v1')
  const victim = `${base}/cityroute-map/telavi-v1/18/164188/97392.webp`
  await cache.put(victim, new Response(new Uint8Array([1, 2, 3])))
  log.badAfterDamage = await lib.verifyOfflineMap(source)
  log.afterDamage = await lib.checkOfflineMap(source)
  // 4) Resume repairs only the damaged tile.
  log.repaired = await lib.downloadOfflineMap({ source })
  log.cacheNames = await caches.keys()
  const est = await navigator.storage.estimate()
  log.storageUsageMB = +(est.usage / 1048576).toFixed(2)
  return log
}, tileHost)

await browser.close()
server.close()
console.log(JSON.stringify(result, null, 2))

// Renders the required XYZ tiles as 512 px WebP (256 CSS px @2x) with MapLibre in
// headless Chromium (Playwright from the app's node_modules, read-only).
// Metatiles: blocks of BLOCK×BLOCK tiles are rendered together with a buffer, then
// sliced, so labels/lines are continuous across tile edges.
// Usage: node render-tiles.mjs [--only z]   Output: OUT_DIR/tiles/{z}/{x}/{y}.webp
import { mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { computeCoverage } from './coverage.mjs'
import { IMAGE_SIZE, PIXEL_RATIO, REPO_ROOT, TILES_DIR, TILE_SIZE, WEBP_QUALITY, tileToLat, tileToLng } from './config.mjs'
import { assetLog, startServer } from './server.mjs'

const require = createRequire(join(REPO_ROOT, 'package.json'))
const { chromium } = require('playwright')

const BLOCK = 4 // tiles per side per metatile
const BUFFER = 128 // CSS px around each metatile
const onlyZoom = process.argv.includes('--only') ? Number(process.argv[process.argv.indexOf('--only') + 1]) : null

const { tiles } = computeCoverage()
const wanted = tiles.filter((t) => onlyZoom === null || t.z === onlyZoom)

// Group required tiles into metatile blocks.
const blocks = new Map()
for (const t of wanted) {
  const bx = Math.floor(t.x / BLOCK)
  const by = Math.floor(t.y / BLOCK)
  const key = `${t.z}/${bx}/${by}`
  if (!blocks.has(key)) blocks.set(key, { z: t.z, bx, by, tiles: [] })
  blocks.get(key).tiles.push(t)
}

const server = await startServer()
const origin = `http://127.0.0.1:${server.address().port}`
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--ignore-gpu-blocklist'] })
const viewport = BLOCK * TILE_SIZE + 2 * BUFFER
const consoleErrors = []
const RELOAD_EVERY = 12 // fresh page/WebGL context regularly (SwiftShader can lose it)
const MAX_ATTEMPTS = 4
let page = null
let blocksOnPage = 0
let reloads = 0
let retries = 0

async function openPage() {
  if (page) await page.close()
  page = await browser.newPage({ viewport: { width: viewport, height: viewport }, deviceScaleFactor: PIXEL_RATIO })
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()) })
  await page.goto(`${origin}/render.html`)
  await page.waitForFunction(() => window.renderReady !== undefined, null, { timeout: 30000 })
  await page.evaluate(() => window.renderReady)
  blocksOnPage = 0
  reloads += 1
}
await openPage()

let written = 0
let bytes = 0
const started = Date.now()
for (const block of blocks.values()) {
  const { z, bx, by } = block
  // World pixel (Leaflet zoom z, 256 px tiles) of the block centre.
  const cx = (bx * BLOCK + BLOCK / 2) * TILE_SIZE
  const cy = (by * BLOCK + BLOCK / 2) * TILE_SIZE
  const lng = tileToLng(cx / TILE_SIZE, z)
  const lat = tileToLat(cy / TILE_SIZE, z)
  const crops = block.tiles.map((t) => ({
    key: `${t.z}/${t.x}/${t.y}`,
    sx: (BUFFER + (t.x - bx * BLOCK) * TILE_SIZE) * PIXEL_RATIO,
    sy: (BUFFER + (t.y - by * BLOCK) * TILE_SIZE) * PIXEL_RATIO,
  }))
  // MapLibre zoom uses 512 px world tiles: Leaflet zoom z == MapLibre zoom z - 1.
  if (blocksOnPage >= RELOAD_EVERY) await openPage()
  let result = null
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    result = await page.evaluate((args) => window.renderView(args), {
      lng, lat, zoom: z - 1, crops, size: IMAGE_SIZE, quality: WEBP_QUALITY,
    })
    blocksOnPage += 1
    if (!result.blankKey && !result.contextLost) break
    retries += 1
    if (attempt === MAX_ATTEMPTS) throw new Error(`block ${z}/${bx}/${by} still blank after ${MAX_ATTEMPTS} attempts (${result.blankKey})`)
    await openPage()
  }
  if (result.canvasW !== viewport * PIXEL_RATIO) throw new Error(`unexpected canvas ${result.canvasW}`)
  for (const t of result.tiles) {
    if (t.type !== 'image/webp') throw new Error(`browser did not encode WebP (${t.type})`)
    const [tz, tx, ty] = t.key.split('/')
    const dir = join(TILES_DIR, tz, tx)
    mkdirSync(dir, { recursive: true })
    const buf = Buffer.from(t.b64, 'base64')
    writeFileSync(join(dir, `${ty}.webp`), buf)
    written += 1
    bytes += buf.length
  }
  if (result.errors.length) consoleErrors.push(...result.errors)
}

await browser.close()
server.close()
console.log(JSON.stringify({
  blocks: blocks.size, written, bytes, mb: +(bytes / 1048576).toFixed(2), seconds: Math.round((Date.now() - started) / 1000),
  pageLoads: reloads, blankRetries: retries,
  assetsFetched: assetLog.fetched, consoleErrors: [...new Set(consoleErrors)].slice(0, 20),
}, null, 2))

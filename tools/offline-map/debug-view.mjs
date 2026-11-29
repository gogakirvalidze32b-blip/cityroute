// Debug helper: renders one Leaflet-zoom view and saves a full-viewport screenshot
// plus MapLibre diagnostics. Usage: node debug-view.mjs <z> <x> <y> [out.png]
import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { INSPECT_DIR, PIXEL_RATIO, REPO_ROOT, TILE_SIZE, tileToLat, tileToLng } from './config.mjs'
import { startServer } from './server.mjs'

const [z, x, y] = process.argv.slice(2, 5).map(Number)
const out = process.argv[5] ?? join(INSPECT_DIR, `debug-${z}-${x}-${y}.png`)
const require = createRequire(join(REPO_ROOT, 'package.json'))
const { chromium } = require('playwright')
const server = await startServer()
const origin = `http://127.0.0.1:${server.address().port}`
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--ignore-gpu-blocklist'] })
const page = await browser.newPage({ viewport: { width: 768, height: 768 }, deviceScaleFactor: PIXEL_RATIO })
const logs = []
page.on('console', (m) => logs.push(`${m.type()}: ${m.text()}`))
page.on('requestfailed', (r) => logs.push(`requestfailed: ${r.url()}`))
await page.goto(`${origin}/render.html`)
await page.waitForFunction(() => window.renderReady !== undefined)
await page.evaluate(() => window.renderReady)
const lng = tileToLng(x + 0.5, z)
const lat = tileToLat(y + 0.5, z)
const info = await page.evaluate(async ({ lng, lat, zoom }) => {
  const map = window.cityMap
  map.jumpTo({ center: [lng, lat], zoom })
  await new Promise((r) => map.once('idle', r))
  const src = map.getSource('protomaps')
  return {
    zoom: map.getZoom(), center: map.getCenter(), loaded: map.loaded(), tilesLoaded: map.areTilesLoaded(),
    rendered: map.queryRenderedFeatures().length, layers: map.getStyle().layers.length,
    sourceMax: src && src.maxzoom, errors: window.mapErrors || [],
  }
}, { lng, lat, zoom: z - 1 })
mkdirSync(INSPECT_DIR, { recursive: true })
await page.screenshot({ path: out })
console.log(JSON.stringify({ lng, lat, info, out, logs: logs.slice(0, 20) }, null, 2))
await browser.close()
server.close()
void TILE_SIZE

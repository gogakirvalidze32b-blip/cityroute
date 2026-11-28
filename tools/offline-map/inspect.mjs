// Visual inspection: Leaflet (same engine as the app) with ONLY the generated tiles
// and the app's route lines overlaid. Screenshots -> OUT_DIR/inspection/*.png
// Also verifies: no Leaflet tile errors and no request leaves 127.0.0.1.
// Usage: node inspect.mjs
import { mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { INSPECT_DIR, REPO_ROOT, loadRouteLines } from './config.mjs'
import { startServer } from './server.mjs'

const require = createRequire(join(REPO_ROOT, 'package.json'))
const { chromium } = require('playwright')
mkdirSync(INSPECT_DIR, { recursive: true })

const server = await startServer()
const origin = `http://127.0.0.1:${server.address().port}`
const browser = await chromium.launch()
const external = []
const shots = []

async function session(name, viewport, views) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 2 })
  page.on('request', (r) => { if (!r.url().startsWith(origin) && !r.url().startsWith('data:')) external.push(r.url()) })
  await page.goto(`${origin}/inspect.html`)
  await page.waitForFunction(() => window.inspectReady === true)
  for (const v of views) {
    if (v.fit) {
      await page.evaluate(() => new Promise((r) => { window.inspectMap.fitBounds(window.routeBounds, { animate: false }); setTimeout(r, 1500) }))
    } else {
      await page.evaluate(({ lat, lng, zoom }) => window.showView(lat, lng, zoom), v)
      await page.waitForTimeout(400)
    }
    const file = join(INSPECT_DIR, `${name}-${v.label}.png`)
    await page.screenshot({ path: file })
    const zoom = await page.evaluate(() => window.inspectMap.getZoom())
    shots.push({ file, zoom })
  }
  const tileErrors = await page.evaluate(() => window.tileErrors)
  await page.close()
  return tileErrors
}

const lines = loadRouteLines()
const at = (points, f) => points[Math.min(points.length - 1, Math.floor(f * (points.length - 1)))]
let tileErrors = 0

// Head unit (landscape): overview + each full route at z16.
const landscape = { width: 1024, height: 600 }
const landscapeViews = [{ label: 'overview', fit: true }]
lines.forEach((l, i) => {
  const lats = l.points.map((p) => p[0]); const lngs = l.points.map((p) => p[1])
  landscapeViews.push({ label: `route${i + 1}-z16`, lat: (Math.min(...lats) + Math.max(...lats)) / 2, lng: (Math.min(...lngs) + Math.max(...lngs)) / 2, zoom: 16 })
})
tileErrors += await session('headunit', landscape, landscapeViews)

// Phone (portrait): z17/z18 along every route + overzoom 19/20 sample.
const portrait = { width: 412, height: 780 }
const phoneViews = []
lines.forEach((l, i) => {
  for (const f of [0, 0.25, 0.5, 0.75, 1]) {
    const [lat, lng] = at(l.points, f)
    phoneViews.push({ label: `route${i + 1}-z18-${Math.round(f * 100)}`, lat, lng, zoom: 18 })
  }
  const [lat, lng] = at(l.points, 0.5)
  phoneViews.push({ label: `route${i + 1}-z17-mid`, lat, lng, zoom: 17 })
})
const [mlat, mlng] = at(lines[0].points, 0.4)
phoneViews.push({ label: 'route1-z19-overzoom', lat: mlat, lng: mlng, zoom: 19 })
phoneViews.push({ label: 'route1-z20-overzoom', lat: mlat, lng: mlng, zoom: 20 })
tileErrors += await session('phone', portrait, phoneViews)

await browser.close()
server.close()
const report = { screenshots: shots.length, tileErrors, externalRequests: [...new Set(external)], shots }
writeFileSync(join(INSPECT_DIR, 'inspection-report.json'), JSON.stringify(report, null, 2))
console.log(JSON.stringify({ screenshots: shots.length, tileErrors, externalRequests: report.externalRequests.length }, null, 2))

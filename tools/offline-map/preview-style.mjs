// Side-by-side preview of a style variant WITHOUT touching the generated tile set.
// Renders the same Leaflet-zoom views with the approved style and a preview style.
// Usage: node preview-style.mjs preview/style-oneway.json [label]
import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { INSPECT_DIR, PIXEL_RATIO, REPO_ROOT } from './config.mjs'
import { startServer } from './server.mjs'

const variant = process.argv[2]
const label = process.argv[3] ?? 'preview'
// Views: Leaflet zoom + centre. Junction of აღმაშენებლის ქუჩა (one-way, on a route).
const VIEWS = [
  { name: 'agmashenebeli-z18', lat: 41.926199, lng: 45.45461, z: 18 },
  { name: 'agmashenebeli-z17', lat: 41.926199, lng: 45.45461, z: 17 },
  { name: 'agmashenebeli-z16', lat: 41.926199, lng: 45.45461, z: 16 },
]
const require = createRequire(join(REPO_ROOT, 'package.json'))
const { chromium } = require('playwright')
const server = await startServer()
const origin = `http://127.0.0.1:${server.address().port}`
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--ignore-gpu-blocklist'] })
mkdirSync(INSPECT_DIR, { recursive: true })
const files = []
for (const [tag, styleUrl] of [['current', '/style.json'], [label, `/${variant}`]]) {
  const page = await browser.newPage({ viewport: { width: 512, height: 512 }, deviceScaleFactor: PIXEL_RATIO })
  await page.goto(`${origin}/render.html?style=${encodeURIComponent(styleUrl)}`)
  await page.waitForFunction(() => window.renderReady !== undefined)
  await page.evaluate(() => window.renderReady)
  for (const v of VIEWS) {
    await page.evaluate(async ({ lat, lng, zoom }) => {
      const map = window.cityMap
      map.jumpTo({ center: [lng, lat], zoom })
      await new Promise((r) => map.once('idle', r))
    }, { lat: v.lat, lng: v.lng, zoom: v.z - 1 })
    const file = join(INSPECT_DIR, `${v.name}-${tag}.png`)
    await page.screenshot({ path: file })
    files.push(file)
  }
  await page.close()
}
await browser.close()
server.close()
console.log(files.join('\n'))

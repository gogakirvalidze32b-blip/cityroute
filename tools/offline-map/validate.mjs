// Validates every generated tile and writes the integration manifest.
//  1. every required tile exists, nothing extra
//  2. WebP container check (RIFF size == file size, VP8/VP8L/VP8X) + 512×512 dimensions
//  3. full image decode in Chromium (createImageBitmap) + uniform-colour detection
//  4. SHA-256 + byte size per tile -> OUT_DIR/manifest.json
// Usage: node validate.mjs
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { computeCoverage, verifyRouteCoverage } from './coverage.mjs'
import {
  ATTRIBUTION_HTML, ATTRIBUTION_TEXT, COVERAGE, IMAGE_FORMAT, IMAGE_SIZE, MAP_NAME, MAP_VERSION, MAX_NATIVE_ZOOM,
  MIN_ZOOM, OUT_DIR, PIXEL_RATIO, REPO_ROOT, TILES_DIR, TILE_SIZE, expandBounds,
} from './config.mjs'
import { startServer } from './server.mjs'

function webpInfo(buf) {
  if (buf.length < 30) return { ok: false, reason: 'too small' }
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') return { ok: false, reason: 'not RIFF/WEBP' }
  if (buf.readUInt32LE(4) + 8 !== buf.length) return { ok: false, reason: 'RIFF size mismatch (truncated?)' }
  const chunk = buf.toString('ascii', 12, 16)
  let width, height
  if (chunk === 'VP8 ') {
    if (buf[23] !== 0x9d || buf[24] !== 0x01 || buf[25] !== 0x2a) return { ok: false, reason: 'bad VP8 start code' }
    width = buf.readUInt16LE(26) & 0x3fff
    height = buf.readUInt16LE(28) & 0x3fff
  } else if (chunk === 'VP8L') {
    if (buf[20] !== 0x2f) return { ok: false, reason: 'bad VP8L signature' }
    const bits = buf.readUInt32LE(21)
    width = (bits & 0x3fff) + 1
    height = ((bits >> 14) & 0x3fff) + 1
  } else if (chunk === 'VP8X') {
    width = 1 + buf.readUIntLE(24, 3)
    height = 1 + buf.readUIntLE(27, 3)
  } else return { ok: false, reason: `unknown chunk ${chunk}` }
  return { ok: width === IMAGE_SIZE && height === IMAGE_SIZE, width, height, chunk, reason: width === IMAGE_SIZE && height === IMAGE_SIZE ? null : 'wrong dimensions' }
}

const { bounds, perZoom, tiles } = computeCoverage()
const required = new Set(tiles.map((t) => `${t.z}/${t.x}/${t.y}`))
const routeCheck = verifyRouteCoverage(tiles)

// Files present on disk.
const present = new Set()
for (const z of readdirSync(TILES_DIR)) for (const x of readdirSync(join(TILES_DIR, z))) for (const f of readdirSync(join(TILES_DIR, z, x))) present.add(`${z}/${x}/${f.replace(/\.webp$/, '')}`)
const missing = [...required].filter((k) => !present.has(k))
const extra = [...present].filter((k) => !required.has(k))

const entries = []
const invalid = []
const hashCounts = new Map()
let totalBytes = 0
for (const t of tiles) {
  const key = `${t.z}/${t.x}/${t.y}`
  const file = join(TILES_DIR, String(t.z), String(t.x), `${t.y}.webp`)
  if (!existsSync(file)) continue
  const buf = readFileSync(file)
  const info = webpInfo(buf)
  if (!info.ok) invalid.push({ key, reason: info.reason })
  const sha256 = createHash('sha256').update(buf).digest('hex')
  hashCounts.set(sha256, (hashCounts.get(sha256) ?? 0) + 1)
  totalBytes += buf.length
  entries.push([t.z, t.x, t.y, buf.length, sha256])
}

// Decode every tile in Chromium.
const require = createRequire(join(REPO_ROOT, 'package.json'))
const { chromium } = require('playwright')
const server = await startServer()
const origin = `http://127.0.0.1:${server.address().port}`
const browser = await chromium.launch()
const page = await browser.newPage()
await page.goto(`${origin}/inspect.html?blank=1`)
const decode = await page.evaluate(async (keys) => {
  const failures = []
  const uniform = [] // a single colour (legit for fields/water, reported for review)
  const blank = [] // pure white / transparent = failed render (fatal)
  const canvas = new OffscreenCanvas(512, 512)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  for (const key of keys) {
    try {
      const res = await fetch(`/tiles/${key}.webp`)
      const bmp = await createImageBitmap(await res.blob())
      if (bmp.width !== 512 || bmp.height !== 512) failures.push(`${key}: ${bmp.width}x${bmp.height}`)
      ctx.clearRect(0, 0, 512, 512)
      ctx.drawImage(bmp, 0, 0)
      const d = ctx.getImageData(0, 0, 512, 512).data
      const n = d.length / 4
      const r0 = d[0], g0 = d[1], b0 = d[2]
      let same = 0
      let white = 0
      for (let i = 0; i < d.length; i += 4) {
        if (Math.abs(d[i] - r0) <= 3 && Math.abs(d[i + 1] - g0) <= 3 && Math.abs(d[i + 2] - b0) <= 3) same += 1
        if (d[i + 3] < 8 || (d[i] > 250 && d[i + 1] > 250 && d[i + 2] > 250)) white += 1
      }
      if (white / n > 0.995) blank.push(key)
      else if (same / n > 0.995) uniform.push(key)
      bmp.close()
    } catch (e) {
      failures.push(`${key}: ${e}`)
    }
  }
  return { failures, uniform, blank }
}, entries.map(([z, x, y]) => `${z}/${x}/${y}`))
await browser.close()
server.close()

const duplicates = [...hashCounts.values()].filter((n) => n > 1).reduce((a, n) => a + n, 0)
const source = JSON.parse(readFileSync(join(OUT_DIR, 'source.json'), 'utf8'))
const ok = missing.length === 0 && extra.length === 0 && invalid.length === 0 && decode.failures.length === 0 &&
  decode.blank.length === 0 && routeCheck.missing.length === 0

const manifest = {
  schema: 1,
  name: MAP_NAME,
  version: MAP_VERSION,
  id: `${MAP_NAME}-${MAP_VERSION}`,
  generatedAt: new Date().toISOString(),
  format: IMAGE_FORMAT,
  mimeType: 'image/webp',
  tileSize: TILE_SIZE,
  pixelRatio: PIXEL_RATIO,
  imageSize: IMAGE_SIZE,
  minZoom: MIN_ZOOM,
  maxNativeZoom: MAX_NATIVE_ZOOM,
  urlTemplate: '{z}/{x}/{y}.webp',
  bounds: expandBounds(bounds, 1000),
  routeBounds: bounds,
  coverage: COVERAGE,
  tileCount: entries.length,
  totalBytes,
  perZoom,
  attribution: { text: ATTRIBUTION_TEXT, html: ATTRIBUTION_HTML },
  source: { provider: source.provider, buildKey: source.buildKey, osmDataTime: source.metadata['planetiler:osm:osmosisreplicationtime'] },
  style: { base: '@protomaps/basemaps light (BSD-3-Clause)', adjustments: 'CityRoute driving clarity (tools/offline-map/build-style.mjs)', fonts: 'Noto Sans (SIL OFL 1.1)' },
  // [z, x, y, bytes, sha256]
  tiles: entries,
}
writeFileSync(join(OUT_DIR, 'manifest.json'), JSON.stringify(manifest))
const manifestBytes = statSync(join(OUT_DIR, 'manifest.json')).size

const report = {
  ok,
  tileCount: entries.length,
  required: required.size,
  totalBytes,
  totalMB: +(totalBytes / 1048576).toFixed(2),
  manifestBytes,
  perZoom,
  missing: missing.length,
  extra: extra.length,
  invalidContainer: invalid,
  decodeFailures: decode.failures,
  blankRenderTiles: decode.blank.length,
  blankSample: decode.blank.slice(0, 10),
  uniformColourTiles: decode.uniform.length,
  uniformSample: decode.uniform.slice(0, 10),
  identicalContentTiles: duplicates,
  routeCoverageChecks: routeCheck.checks,
  routeCoverageMissing: routeCheck.missing.length,
}
writeFileSync(join(OUT_DIR, 'validation-report.json'), JSON.stringify(report, null, 2))
console.log(JSON.stringify(report, null, 2))
if (!ok) process.exitCode = 1

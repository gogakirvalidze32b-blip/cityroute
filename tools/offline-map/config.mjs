// Shared configuration for the CityRoute offline map pipeline (Stage 4B).
// Read-only use of the app's route geometry; never writes inside the app.
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const TOOLS_DIR = dirname(fileURLToPath(import.meta.url))
export const REPO_ROOT = resolve(TOOLS_DIR, '..', '..')
/** Build output lives OUTSIDE the repository. */
export const BUILD_ROOT = process.env.CITYROUTE_MAP_BUILD_DIR ?? 'D:\\CityRoute\\offline-map-build'
export const MAP_NAME = 'telavi'
export const MAP_VERSION = 'v1'
export const OUT_DIR = join(BUILD_ROOT, `${MAP_NAME}-${MAP_VERSION}`)
export const TILES_DIR = join(OUT_DIR, 'tiles')
export const VECTOR_DIR = join(OUT_DIR, 'vector')
export const ASSETS_DIR = join(OUT_DIR, 'assets')
export const INSPECT_DIR = join(OUT_DIR, 'inspection')

/** Leaflet-compatible XYZ tiles: 256 CSS px, rendered at 2x (512 px images). */
export const TILE_SIZE = 256
export const PIXEL_RATIO = 2
export const IMAGE_SIZE = TILE_SIZE * PIXEL_RATIO
export const IMAGE_FORMAT = 'webp'
export const WEBP_QUALITY = 0.86

/**
 * Coverage rules (validated against the real routes, see coverage.mjs):
 *  z12–15  route bounding box + 1 km  (overview / route preview)
 *  z16–18  route bounding box + 300 m (full exam area incl. every side street,
 *          junction and detour near the routes; actual z18 WebP tiles are tiny,
 *          so the full box costs ~1 MB more than a ±250 m corridor)
 * Zoom 19–20 in the app are served by scaling z18 (maxNativeZoom 18).
 * coverage.mjs additionally verifies every route point lies inside z18 coverage.
 */
export const COVERAGE = [
  { zooms: [12, 13, 14, 15], mode: 'bbox', bufferM: 1000 },
  { zooms: [16, 17, 18], mode: 'bbox', bufferM: 300 },
]
export const MIN_ZOOM = 12
export const MAX_NATIVE_ZOOM = 18

/** Vector source zooms extracted from the Protomaps build (data max zoom is 15). */
export const VECTOR_ZOOMS = [8, 9, 10, 11, 12, 13, 14, 15]
export const VECTOR_BUFFER_M = 2500

export const ATTRIBUTION_TEXT = '© OpenStreetMap contributors'
export const ATTRIBUTION_HTML =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors · <a href="https://protomaps.com">Protomaps</a>'

/** All route lines (lat,lng) from the app's geometry files. */
export function loadRouteLines() {
  const files = [1, 2, 3, 4].map((n) => join(REPO_ROOT, 'src', 'data', 'route-geometry', `route-${n}.geometry.json`))
  const lines = []
  for (const file of files) {
    const json = JSON.parse(readFileSync(file, 'utf8'))
    const points = []
    collectPairs(json, points)
    lines.push({ file, points: points.map(([a, b]) => (a > 40 && a < 43 && b > 44 && b < 47 ? [a, b] : [b, a])) })
  }
  return lines
}

function collectPairs(value, out) {
  if (Array.isArray(value) && value.length === 2 && typeof value[0] === 'number' && typeof value[1] === 'number') {
    out.push(value)
    return
  }
  if (Array.isArray(value)) value.forEach((v) => collectPairs(v, out))
  else if (value && typeof value === 'object') Object.values(value).forEach((v) => collectPairs(v, out))
}

export function routeBounds(lines = loadRouteLines()) {
  let s = Infinity, n = -Infinity, w = Infinity, e = -Infinity
  for (const line of lines) for (const [lat, lng] of line.points) {
    s = Math.min(s, lat); n = Math.max(n, lat); w = Math.min(w, lng); e = Math.max(e, lng)
  }
  return { s, n, w, e }
}

export const M_PER_DEG_LAT = 111320
export function mPerDegLng(lat) {
  return 111320 * Math.cos((lat * Math.PI) / 180)
}

export function lngToTileX(lng, z) {
  return Math.floor(((lng + 180) / 360) * 2 ** z)
}
export function latToTileY(lat, z) {
  const r = (lat * Math.PI) / 180
  return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z)
}
export function tileToLng(x, z) {
  return (x / 2 ** z) * 360 - 180
}
export function tileToLat(y, z) {
  const n = Math.PI - (2 * Math.PI * y) / 2 ** z
  return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)))
}

export function expandBounds(b, bufferM) {
  const lat = (b.s + b.n) / 2
  const dLat = bufferM / M_PER_DEG_LAT
  const dLng = bufferM / mPerDegLng(lat)
  return { s: b.s - dLat, n: b.n + dLat, w: b.w - dLng, e: b.e + dLng }
}

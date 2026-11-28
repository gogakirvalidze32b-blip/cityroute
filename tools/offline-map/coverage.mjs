// Computes the exact set of required XYZ tiles from the real route geometry.
// Writes OUT_DIR/coverage.json. Usage: node coverage.mjs
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  COVERAGE, OUT_DIR, M_PER_DEG_LAT, mPerDegLng, expandBounds, latToTileY, lngToTileX,
  loadRouteLines, routeBounds,
} from './config.mjs'

/** Densify a polyline so no gap between samples exceeds stepM metres. */
function densify(points, stepM) {
  const out = []
  for (let i = 0; i < points.length; i += 1) {
    const [lat1, lng1] = points[i]
    out.push([lat1, lng1])
    if (i === points.length - 1) break
    const [lat2, lng2] = points[i + 1]
    const dy = (lat2 - lat1) * M_PER_DEG_LAT
    const dx = (lng2 - lng1) * mPerDegLng(lat1)
    const d = Math.hypot(dx, dy)
    const steps = Math.floor(d / stepM)
    for (let k = 1; k <= steps; k += 1) {
      const t = k / (steps + 1)
      out.push([lat1 + (lat2 - lat1) * t, lng1 + (lng2 - lng1) * t])
    }
  }
  return out
}

export function computeCoverage() {
  const lines = loadRouteLines()
  const bounds = routeBounds(lines)
  const required = new Map() // key z/x/y -> {z,x,y,rule}
  const perZoom = {}
  for (const rule of COVERAGE) {
    for (const z of rule.zooms) {
      const before = required.size
      if (rule.mode === 'bbox') {
        const b = expandBounds(bounds, rule.bufferM)
        for (let x = lngToTileX(b.w, z); x <= lngToTileX(b.e, z); x += 1) {
          for (let y = latToTileY(b.n, z); y <= latToTileY(b.s, z); y += 1) {
            required.set(`${z}/${x}/${y}`, { z, x, y, rule: `bbox+${rule.bufferM}m` })
          }
        }
      } else {
        // Corridor: every tile touched by a disc of bufferM around densified route samples.
        const r = rule.bufferM
        const grid = []
        for (let dy = -r; dy <= r; dy += 25) for (let dx = -r; dx <= r; dx += 25) if (Math.hypot(dx, dy) <= r) grid.push([dy, dx])
        for (const line of lines) {
          for (const [lat, lng] of densify(line.points, 10)) {
            const kLng = mPerDegLng(lat)
            for (const [dy, dx] of grid) {
              const x = lngToTileX(lng + dx / kLng, z)
              const y = latToTileY(lat + dy / M_PER_DEG_LAT, z)
              required.set(`${z}/${x}/${y}`, { z, x, y, rule: `corridor±${r}m` })
            }
          }
        }
      }
      perZoom[z] = required.size - before
    }
  }
  const tiles = [...required.values()].sort((a, b) => a.z - b.z || a.x - b.x || a.y - b.y)
  return { bounds, perZoom, tiles }
}

/**
 * Independent check: every route point (densified every 10 m) plus a ±250 m disc
 * around it must be covered at every zoom 16–18 (and the point itself at 12–15).
 */
export function verifyRouteCoverage(tiles) {
  const have = new Set(tiles.map((t) => `${t.z}/${t.x}/${t.y}`))
  const lines = loadRouteLines()
  const misses = []
  let checks = 0
  const disc = []
  for (let dy = -250; dy <= 250; dy += 50) for (let dx = -250; dx <= 250; dx += 50) if (Math.hypot(dx, dy) <= 250) disc.push([dy, dx])
  for (const line of lines) {
    for (const [lat, lng] of densify(line.points, 10)) {
      const kLng = mPerDegLng(lat)
      for (let z = 12; z <= 18; z += 1) {
        const offsets = z >= 16 ? disc : [[0, 0]]
        for (const [dy, dx] of offsets) {
          checks += 1
          const key = `${z}/${lngToTileX(lng + dx / kLng, z)}/${latToTileY(lat + dy / M_PER_DEG_LAT, z)}`
          if (!have.has(key)) misses.push(key)
        }
      }
    }
  }
  return { checks, missing: [...new Set(misses)] }
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}`) {
  const { bounds, perZoom, tiles } = computeCoverage()
  const routeCheck = verifyRouteCoverage(tiles)
  mkdirSync(OUT_DIR, { recursive: true })
  writeFileSync(join(OUT_DIR, 'coverage.json'), JSON.stringify({ bounds, perZoom, count: tiles.length, routeCheck, tiles }, null, 0))
  console.log('route bounds', bounds)
  console.log('tiles per zoom', perZoom)
  console.log('total required tiles', tiles.length)
  console.log('route coverage checks', routeCheck.checks, 'missing tiles', routeCheck.missing.length)
}

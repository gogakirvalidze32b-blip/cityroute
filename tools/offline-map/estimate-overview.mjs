// Estimates the impact of wider z12–14 overview coverage WITHOUT rendering anything.
// Size estimate = extra tiles × measured average WebP size of the current tiles at that zoom.
// Usage: node estimate-overview.mjs
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { OUT_DIR, expandBounds, latToTileY, lngToTileX, routeBounds } from './config.mjs'

const manifest = JSON.parse(readFileSync(join(OUT_DIR, 'manifest.json'), 'utf8'))
const avg = {}
for (const z of [12, 13, 14, 15]) {
  const t = manifest.tiles.filter((e) => e[0] === z)
  avg[z] = t.reduce((s, e) => s + e[3], 0) / t.length
}
const bounds = routeBounds()
function count(z, bufferM) {
  const b = expandBounds(bounds, bufferM)
  return (lngToTileX(b.e, z) - lngToTileX(b.w, z) + 1) * (latToTileY(b.s, z) - latToTileY(b.n, z) + 1)
}
const current = { 12: count(12, 1000), 13: count(13, 1000), 14: count(14, 1000) }
const rows = []
for (const bufferM of [1000, 3000, 5000, 8000]) {
  const per = { 12: count(12, bufferM), 13: count(13, bufferM), 14: count(14, bufferM) }
  const extra = [12, 13, 14].reduce((s, z) => s + (per[z] - current[z]), 0)
  // Tiles further from town are mostly fields/forest -> usually smaller than the town average;
  // use the measured z14/z15 town average as a conservative (upper) estimate.
  const extraBytes = [12, 13, 14].reduce((s, z) => s + (per[z] - current[z]) * Math.max(avg[z], avg[15]), 0)
  const kmW = ((bounds.e - bounds.w) * 111.32 * Math.cos((bounds.s * Math.PI) / 180) + (2 * bufferM) / 1000).toFixed(1)
  const kmH = ((bounds.n - bounds.s) * 111.32 + (2 * bufferM) / 1000).toFixed(1)
  rows.push({ bufferM, areaKm: `${kmW}×${kmH}`, perZoom: per, extraTiles: extra, extraKB: Math.round(extraBytes / 1024) })
}
console.log(JSON.stringify({ averageBytesPerTile: Object.fromEntries(Object.entries(avg).map(([k, v]) => [k, Math.round(v)])), current, rows }, null, 2))

// Extracts ONLY the Telavi area vector tiles (OSM-derived, ODbL) from the public
// Protomaps daily basemap build, using read-only HTTP range requests.
// Writes OUT_DIR/vector/{z}/{x}/{y}.mvt (decompressed) + source.json.
// Usage: node extract-vector.mjs [buildKey]   e.g. 20251127.pmtiles
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PMTiles } from 'pmtiles'
import { OUT_DIR, VECTOR_BUFFER_M, VECTOR_DIR, VECTOR_ZOOMS, expandBounds, latToTileY, lngToTileX, routeBounds } from './config.mjs'

const BUILDS_URL = 'https://build-metadata.protomaps.dev/builds.json'
const BUILD_BASE = 'https://build.protomaps.com/'

async function latestBuildKey() {
  const response = await fetch(BUILDS_URL)
  if (!response.ok) throw new Error(`builds.json HTTP ${response.status}`)
  const builds = await response.json()
  const keys = builds.map((b) => b.key).filter((k) => /^\d{8}\.pmtiles$/.test(k)).sort()
  if (keys.length === 0) throw new Error('No Protomaps builds listed')
  return keys[keys.length - 1]
}

const key = process.argv[2] ?? (await latestBuildKey())
const url = BUILD_BASE + key
const archive = new PMTiles(url)
const header = await archive.getHeader()
const metadata = await archive.getMetadata()
const area = expandBounds(routeBounds(), VECTOR_BUFFER_M)

let count = 0
let bytes = 0
for (const z of VECTOR_ZOOMS) {
  for (let x = lngToTileX(area.w, z); x <= lngToTileX(area.e, z); x += 1) {
    for (let y = latToTileY(area.n, z); y <= latToTileY(area.s, z); y += 1) {
      const tile = await archive.getZxy(z, x, y)
      if (!tile) continue
      const dir = join(VECTOR_DIR, String(z), String(x))
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, `${y}.mvt`), new Uint8Array(tile.data))
      count += 1
      bytes += tile.data.byteLength
    }
  }
}

mkdirSync(OUT_DIR, { recursive: true })
const source = {
  provider: 'Protomaps daily basemap build (OpenStreetMap data)',
  url,
  buildKey: key,
  extractedAt: new Date().toISOString(),
  area,
  zooms: VECTOR_ZOOMS,
  tileCount: count,
  bytes,
  header: { minZoom: header.minZoom, maxZoom: header.maxZoom, tileType: header.tileType, tileCompression: header.tileCompression },
  metadata: {
    attribution: metadata?.attribution,
    version: metadata?.version ?? metadata?.['planetiler:version'],
    'planetiler:osm:osmosisreplicationtime': metadata?.['planetiler:osm:osmosisreplicationtime'],
    description: metadata?.description,
  },
}
writeFileSync(join(OUT_DIR, 'source.json'), JSON.stringify(source, null, 2))
console.log(JSON.stringify({ key, count, bytes, maxZoom: header.maxZoom, attribution: source.metadata.attribution, osmTime: source.metadata['planetiler:osm:osmosisreplicationtime'] }, null, 2))

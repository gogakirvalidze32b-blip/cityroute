/**
 * 2026-12-05 (owner request: Route 2's line is the reference; routes 1/3/4 must follow
 * their roads with the same quality). Three stretches of the frozen geometry were left
 * off the road by older automatic processing; this rebuilds only those stretches.
 *
 *  R3-A  Alazani Avenue northbound to the finish (route-3 vertices 385..408, ~560 m):
 *        a generated copy of the road shifted ~6 m sideways (off the carriageway on the
 *        map). Replaced by Route 2's own vertices for the same road in the same direction
 *        (route-2 218..229), with a 6 m fillet for the left turn from the cross street,
 *        then a gentle (~5°) join into PIN 25, which stays a vertex of the line.
 *  R3-B  Chavchavadze roundabout, return leg (route-3 vertices 153..154): a 20 m spike
 *        that cut across the traffic island and doubled back. Removed; the line now runs
 *        up the west connector to the junction like the outbound leg.
 *  R4-A  Same roundabout, eastbound (route-4 vertices 64..89): a 75 m rounding arc that
 *        ran beside the road. Replaced by the real path: west connector → roundabout
 *        (ring fitted to the ring vertices routes 1 and 2 already use, r ≈ 7.45 m,
 *        driven anticlockwise) → tangent exit to the east road.
 *
 * Everything else is byte-identical. PINs keep their exact coordinates (chainage table
 * re-anchored the same way as scripts/reshape-alazani-finish-uturn.mts).
 *
 * Usage: npx vite-node scripts/fix-offroad-route-stretches.mts           (dry run)
 *        npx vite-node scripts/fix-offroad-route-stretches.mts -- --write (writes JSON)
 */
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { positionAtChainageMeters, prepareRouteGeometry } from '../src/lib/pure-route-geometry'

type P = [number, number]
const WRITE = process.argv.includes('--write')
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const GEO_DIR = resolve(ROOT, 'src/data/route-geometry')
const TABLE_PATH = resolve(ROOT, 'src/data/pin-chainage.json')

const LAT0 = 41.92
const MY = 111_320
const MX = 111_320 * Math.cos((LAT0 * Math.PI) / 180)
const ORIGIN: P = [41.92, 45.48]
const toXY = ([lat, lng]: P): P => [(lng - ORIGIN[1]) * MX, (lat - ORIGIN[0]) * MY]
const round8 = (v: number) => Math.round(v * 1e8) / 1e8
const toLL = ([x, y]: P): P => [round8(ORIGIN[0] + y / MY), round8(ORIGIN[1] + x / MX)]
const sub = (a: P, b: P): P => [a[0] - b[0], a[1] - b[1]]
const add = (a: P, b: P): P => [a[0] + b[0], a[1] + b[1]]
const mul = (a: P, k: number): P => [a[0] * k, a[1] * k]
const dot = (a: P, b: P) => a[0] * b[0] + a[1] * b[1]
const len = (a: P) => Math.hypot(a[0], a[1])
const unit = (a: P): P => mul(a, 1 / len(a))
const dist = (a: P, b: P) => len(sub(toXY(a), toXY(b)))
const same = (a: P, b: P) => a[0] === b[0] && a[1] === b[1]
const bearing = (a: P, b: P) => {
  const [dx, dy] = sub(toXY(b), toXY(a))
  return ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360
}

/** Circular fillet of radius r at corner `c` between a→c and c→b (returns the arc points). */
function fillet(a: P, c: P, b: P, r: number, stepM = 1): P[] {
  const C = toXY(c)
  const d1 = unit(sub(toXY(a), C))
  const d2 = unit(sub(toXY(b), C))
  const half = Math.acos(Math.max(-1, Math.min(1, dot(d1, d2)))) / 2
  const t = r / Math.tan(half)
  const t1 = add(C, mul(d1, t))
  const t2 = add(C, mul(d2, t))
  const o = add(C, mul(unit(add(d1, d2)), r / Math.sin(half)))
  const a1 = Math.atan2(t1[1] - o[1], t1[0] - o[0])
  const a2 = Math.atan2(t2[1] - o[1], t2[0] - o[0])
  let sweep = a2 - a1
  while (sweep > Math.PI) sweep -= 2 * Math.PI
  while (sweep < -Math.PI) sweep += 2 * Math.PI
  const steps = Math.max(2, Math.ceil((Math.abs(sweep) * r) / stepM))
  const out: P[] = []
  for (let i = 0; i <= steps; i++) {
    const ang = a1 + (sweep * i) / steps
    out.push(toLL([o[0] + r * Math.cos(ang), o[1] + r * Math.sin(ang)]))
  }
  return out
}

/** Roundabout ring: fitted to route-1 ring vertices 158..162 (all within 0.01 m) and route-2 143..145. */
const RING_CENTER: P = [41.9190283, 45.4855828]
const RING_R = 7.45
/** Anticlockwise path around the ring from the tangent from `from` to the tangent towards `to`. */
function ringPath(from: P, to: P, stepM = 1): P[] {
  const c = toXY(RING_CENTER)
  const tangentAngle = (p: P, entering: boolean) => {
    const v = sub(toXY(p), c)
    const phi = Math.atan2(v[1], v[0])
    const alpha = Math.acos(RING_R / len(v))
    // entering anticlockwise: tangent point at phi + alpha; leaving anticlockwise: phi - alpha
    return entering ? phi + alpha : phi - alpha
  }
  const aIn = tangentAngle(from, true)
  let aOut = tangentAngle(to, false)
  while (aOut <= aIn) aOut += 2 * Math.PI
  const sweep = aOut - aIn
  const steps = Math.max(2, Math.ceil((sweep * RING_R) / stepM))
  const out: P[] = []
  for (let i = 0; i <= steps; i++) {
    const ang = aIn + (sweep * i) / steps
    out.push(toLL([c[0] + RING_R * Math.cos(ang), c[1] + RING_R * Math.sin(ang)]))
  }
  return out
}

type Entry = { sort_order: number; chainage_m: number; lead_m: number; offset_lat_deg: number; offset_lng_deg: number; origin: string }
type Geo = { routeId: string; version: string; source: string; matchLine: P[]; mapLines: P[][] }
const table = JSON.parse(readFileSync(TABLE_PATH, 'utf8')) as Record<string, { geometryVersion: string; pins: Entry[] }>
const loadGeo = (slug: string) => JSON.parse(readFileSync(resolve(GEO_DIR, `${slug}.geometry.json`), 'utf8')) as Geo
const versionOf = (line: unknown) => 'g1-' + createHash('sha256').update(JSON.stringify(line)).digest('hex').slice(0, 16)

const f64 = new Float64Array(1)
const i64 = new BigInt64Array(f64.buffer)
const nextUp = (x: number) => { if (x === 0) return Number.MIN_VALUE; f64[0] = x; i64[0] += x > 0 ? 1n : -1n; return f64[0] }
const nextDown = (x: number) => -nextUp(-x)
function exactOffset(pin: number, base: number): number {
  let off = pin - base
  for (let k = 0; k < 64 && base + off !== pin; k++) off = base + off < pin ? nextUp(off) : nextDown(off)
  if (base + off !== pin) throw new Error('cannot reproduce PIN coordinate exactly')
  return off
}

/**
 * Replace the vertices strictly between `a` and `b` (both kept) with `insert`.
 * Returns the new line and the PIN table re-anchored so every PIN keeps its exact coordinate.
 */
function splice(slug: string, geo: Geo, pins: Entry[], a: number, b: number, insert: P[], label: string, log: string[]) {
  const oldLine = geo.matchLine
  const newLine: P[] = [...oldLine.slice(0, a + 1), ...insert, ...oldLine.slice(b)]
  const oldG = prepareRouteGeometry(slug, oldLine)
  const newG = prepareRouteGeometry(slug, newLine)
  if (oldG.coordinates.length !== oldLine.length || newG.coordinates.length !== newLine.length) throw new Error(`${slug}: geometry dropped points`)
  const oldCum = [...oldG.cumulativeMeters]
  const newCum = [...newG.cumulativeMeters]
  const newB = a + 1 + insert.length
  const delta = newCum[newB] - oldCum[b]
  const moved: string[] = []
  const newPins = pins.map((e) => {
    const ob = positionAtChainageMeters(oldG, e.chainage_m)!
    const pin: P = [ob[0] + e.offset_lat_deg, ob[1] + e.offset_lng_deg]
    let ch: number
    if (e.chainage_m <= oldCum[a] + 1e-9) return { ...e }
    // A PIN anchored on the kept end vertex b (within 0.5 m) stays anchored to it.
    if (e.chainage_m >= oldCum[b] - 0.5) ch =Math.round((e.chainage_m + delta) * 1000) / 1000
    else {
      let best = { ch: newCum[a], d: Infinity }
      for (let c = newCum[a]; c <= newCum[newB]; c += 0.05) {
        const d = dist(positionAtChainageMeters(newG, c)!, pin)
        if (d < best.d) best = { ch: c, d }
      }
      ch = Math.round(best.ch * 1000) / 1000
      moved.push(`#${e.sort_order} ${e.chainage_m}→${ch} (${best.d.toFixed(2)} m from line)`)
    }
    const nb = positionAtChainageMeters(newG, ch)!
    return { ...e, chainage_m: ch, offset_lat_deg: exactOffset(pin[0], nb[0]), offset_lng_deg: exactOffset(pin[1], nb[1]) }
  })
  for (const [i, e] of newPins.entries()) {
    const o = pins[i]
    const ob = positionAtChainageMeters(oldG, o.chainage_m)!
    const nb = positionAtChainageMeters(newG, e.chainage_m)!
    if (ob[0] + o.offset_lat_deg !== nb[0] + e.offset_lat_deg || ob[1] + o.offset_lng_deg !== nb[1] + e.offset_lng_deg) {
      throw new Error(`${slug} PIN ${e.sort_order}: coordinate not reproduced exactly`)
    }
    if (i > 0 && e.chainage_m < newPins[i - 1].chainage_m) throw new Error(`${slug}: PIN order broken at ${e.sort_order}`)
  }
  // map lines: the old span [a..b] must appear in exactly one map line
  const span = oldLine.slice(a, b + 1)
  let hits = 0
  const mapLines = geo.mapLines.map((ml) => {
    outer: for (let i = 0; i + span.length <= ml.length; i++) {
      for (let j = 0; j < span.length; j++) if (!same(ml[i + j], span[j])) continue outer
      hits++
      return [...ml.slice(0, i + 1), ...insert, ...ml.slice(i + span.length - 1)]
    }
    return ml
  })
  if (hits !== 1) throw new Error(`${slug} ${label}: span found in ${hits} map lines`)
  // sharpest vertex turn in the new stretch
  let maxTurn = 0
  for (let i = Math.max(1, a); i <= Math.min(newLine.length - 2, newB); i++) {
    const d = Math.abs(((bearing(newLine[i], newLine[i + 1]) - bearing(newLine[i - 1], newLine[i]) + 540) % 360) - 180)
    maxTurn = Math.max(maxTurn, d)
  }
  log.push(
    `${slug} ${label}: vertices ${a + 1}..${b - 1} (${b - a - 1}) → ${insert.length}; ` +
      `chainage ${oldCum[a].toFixed(1)}..${oldCum[b].toFixed(1)} m; delta ${delta.toFixed(3)} m; ` +
      `sharpest vertex turn ${maxTurn.toFixed(1)}°; length ${oldCum.at(-1)!.toFixed(1)} → ${newCum.at(-1)!.toFixed(1)} m` +
      (moved.length ? `; re-projected ${moved.join(', ')}` : ''),
  )
  return { geo: { ...geo, matchLine: newLine, mapLines }, pins: newPins }
}

const indexOf = (line: P[], p: P, from = 0) => {
  const i = line.findIndex((q, k) => k >= from && same(q, p))
  if (i < 0) throw new Error(`vertex ${p} not found`)
  return i
}

const log: string[] = []
const r2 = loadGeo('route-2').matchLine
const results: Record<string, { geo: Geo; pins: Entry[] }> = {}

// ---- route-3 ----
{
  const slug = 'route-3'
  let geo = loadGeo(slug)
  if (table[slug].geometryVersion !== geo.version) throw new Error(`${slug}: table/geometry version differ`)
  let pins = table[slug].pins
  // R3-B first (lower indices are unaffected by R3-A, but do it on the current indices)
  {
    const line = geo.matchLine
    const a = indexOf(line, [41.919055, 45.485329])
    const b = indexOf(line, [41.919246, 45.485402], a)
    if (b !== a + 3) throw new Error('R3-B: unexpected spike layout (already fixed?)')
    ;({ geo, pins } = splice(slug, geo, pins, a, b, [], 'R3-B roundabout spike', log))
  }
  // R3-A
  {
    const line = geo.matchLine
    const a = indexOf(line, [41.92483, 45.47185], 300) // cross street, last vertex before the junction
    // PIN 25 (41.929207,45.475204) is a vertex of the Route 3 line by design (PIN 25 → PIN 26
    // are consecutive vertices); keep it and join it ~40 m after Route 2's vertex 229 (≈5°).
    const b = indexOf(line, [41.929207, 45.475204], a)
    const r2a = indexOf(r2, [41.924773, 45.472255], 150) // junction on the east carriageway
    const r2b = indexOf(r2, [41.928889, 45.474949], r2a)
    const road = r2.slice(r2a, r2b + 1)
    const turn = fillet(line[a], road[0], road[1], 6)
    ;({ geo, pins } = splice(slug, geo, pins, a, b, [...turn, ...road.slice(1)], 'R3-A Alazani approach', log))
  }
  results[slug] = { geo, pins }
}

// ---- route-4 ----
{
  const slug = 'route-4'
  let geo = loadGeo(slug)
  if (table[slug].geometryVersion !== geo.version) throw new Error(`${slug}: table/geometry version differ`)
  let pins = table[slug].pins
  const line = geo.matchLine
  const a = indexOf(line, [41.919694, 45.484947])
  const b = indexOf(line, [41.918932, 45.485994], a)
  if (b - a < 20) throw new Error('R4-A: arc not found (already fixed?)')
  const junction: P = [41.919246, 45.485402]
  const connector: P = [41.919137, 45.485412]
  const ring = ringPath(connector, line[b])
  ;({ geo, pins } = splice(slug, geo, pins, a, b, [junction, connector, ...ring], 'R4-A roundabout eastbound', log))
  results[slug] = { geo, pins }
}

console.log(log.join('\n'))
for (const [slug, { geo, pins }] of Object.entries(results)) {
  const version = versionOf(geo.matchLine)
  console.log(slug, table[slug].geometryVersion, '→', version)
  if (WRITE) {
    writeFileSync(
      resolve(GEO_DIR, `${slug}.geometry.json`),
      JSON.stringify({
        routeId: geo.routeId,
        version,
        source: geo.source + '; off-road stretches rebuilt on the road (scripts/fix-offroad-route-stretches.mts, 2026-12-05)',
        matchLine: geo.matchLine,
        mapLines: geo.mapLines,
      }) + '\n',
      'utf8',
    )
    table[slug] = { geometryVersion: version, pins }
  }
}
if (WRITE) {
  writeFileSync(TABLE_PATH, JSON.stringify(table, null, 1) + '\n', 'utf8')
  console.log('Wrote route-3/route-4 geometry and pin-chainage.json')
} else console.log('Dry run — add --write to apply.')

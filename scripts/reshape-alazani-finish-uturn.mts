/**
 * Reshape the shared Alazani finish U-turn on Telavi routes 1–4.
 *
 * Old geometry: the finish run goes NE up Alazani Avenue and, at 41.93383, turns
 * back in a ~4.5 m hairpin that then cuts diagonally across the ~14 m median to
 * the SW carriageway. Cars cannot turn there; they turn at the median gap at
 * ~41.93432 (the apex of drawing telavi.kml). For Route 2 that 47 m stretch is
 * exactly its own START run, so a northbound car at the finish sat on the start
 * line (same lane, same heading) while the finish line had already turned.
 *
 * New geometry (identical rule for all four routes):
 *   NE carriageway → Route 2's own start vertex 41.934033,45.478299 → along the
 *   road toward the median gap → smooth cubic U-turn whose tip is the KML apex →
 *   SW carriageway straight down to the route's existing first SW-lane vertex.
 * Everything before the NE-lane vertex at 41.93383 and from that SW vertex on is
 * byte-identical. Route 2's start run is not touched.
 *
 * PINs keep their exact coordinates: PINs after the U-turn get chainage + delta
 * (same offsets), a PIN inside the reshaped span is re-projected onto the side of
 * the turn it was on and gets a new offset. Speed bands are shifted separately.
 *
 * Usage: npx tsx scripts/reshape-alazani-finish-uturn.mts          (dry run)
 *        npx tsx scripts/reshape-alazani-finish-uturn.mts --write  (writes JSON)
 */
import { createHash } from 'node:crypto'
import { execSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  positionAtChainageMeters,
  prepareRouteGeometry,
  type PreparedRouteGeometry,
} from '../src/lib/pure-route-geometry'

type P = [number, number]
const WRITE = process.argv.includes('--write')
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const GEO_DIR = resolve(ROOT, 'src/data/route-geometry')
const TABLE_PATH = resolve(ROOT, 'src/data/pin-chainage.json')

/** NE-lane vertex where the old hairpin starts (route 3 differs by ~0.6 m). */
const OLD_TURN_START: P = [41.93383053, 45.47816489]
/** Route 2's start-run vertex on the NE carriageway (reused so the lines coincide). */
const NE_LANE_VERTEX: P = [41.934033, 45.478299]
/** drawing telavi.kml apex = Route 2 start-run vertex at the median gap. */
const UTURN_TIP: P = [41.934319, 45.478401]
/** drawing telavi.kml return point on the SW carriageway (check only). */
const KML_RETURN: P = [41.9341205, 45.47817611]
/** SW carriageway (return lane) as drawn by routes 1/2: last hairpin vertex → next vertex. */
const SW_LANE_A: P = [41.93388718, 45.47801679]
const ARC_STEP_M = 1
const turnInfo = { spacingM: 0 }

const LAT0 = UTURN_TIP[0]
const M_PER_DEG_LAT = 111_320
const M_PER_DEG_LNG = 111_320 * Math.cos((LAT0 * Math.PI) / 180)
const toXY = ([lat, lng]: P): P => [(lng - UTURN_TIP[1]) * M_PER_DEG_LNG, (lat - UTURN_TIP[0]) * M_PER_DEG_LAT]
const toLL = ([x, y]: P): P => [round8(UTURN_TIP[0] + y / M_PER_DEG_LAT), round8(UTURN_TIP[1] + x / M_PER_DEG_LNG)]
const round8 = (v: number) => Math.round(v * 1e8) / 1e8
const sub = (a: P, b: P): P => [a[0] - b[0], a[1] - b[1]]
const add = (a: P, b: P): P => [a[0] + b[0], a[1] + b[1]]
const mul = (a: P, k: number): P => [a[0] * k, a[1] * k]
const dot = (a: P, b: P) => a[0] * b[0] + a[1] * b[1]
const len = (a: P) => Math.hypot(a[0], a[1])
const unit = (a: P): P => mul(a, 1 / len(a))
const dist = (a: P, b: P) => len(sub(toXY(a), toXY(b)))
const bearing = (a: P, b: P) => {
  const [dx, dy] = sub(toXY(b), toXY(a))
  return ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360
}

const f64 = new Float64Array(1)
const i64 = new BigInt64Array(f64.buffer)
function nextUp(x: number): number {
  if (x === 0) return Number.MIN_VALUE
  f64[0] = x
  i64[0] += x > 0 ? 1n : -1n
  return f64[0]
}
function nextDown(x: number): number {
  return -nextUp(-x)
}

function versionOf(line: unknown): string {
  return 'g1-' + createHash('sha256').update(JSON.stringify(line)).digest('hex').slice(0, 16)
}

function sameLL(a: P, b: P, tolM: number) {
  return dist(a, b) <= tolM
}

/**
 * Fillet radius of the turn inside the KML "V". The two carriageways converge at the
 * apex at ~25°, so a radius of 3 m puts the tangent points ~13.5 m before the apex on
 * both roads and the top of the arc ~11 m below (south of) the apex — on the pavement
 * where the two roads have already merged, never past the junction.
 */
const FILLET_RADIUS_M = 3
/** --only route-N: rebuild just that route from its git HEAD geometry/table; other routes untouched. */
const ONLY = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : null

/**
 * 2026-12-05 v2 (owner review of the preview): follow drawing telavi.kml exactly.
 * East road: NE_LANE_VERTEX → apex (the KML first leg, ~15°). West road: apex →
 * KML_RETURN (~220°) → SW_LANE_A (existing vertex, ~206°). The sharp apex is replaced
 * by a circular fillet of FILLET_RADIUS_M tangent to both roads.
 * Returns the points strictly between the old turn start and SW_LANE_A.
 */
function buildKmlTurn(r: number): P[] {
  const c = toXY(UTURN_TIP)
  const d1 = unit(sub(toXY(NE_LANE_VERTEX), c)) // from apex back down the east road
  const d2 = unit(sub(toXY(KML_RETURN), c)) // from apex down the west road
  const half = Math.acos(Math.max(-1, Math.min(1, dot(d1, d2)))) / 2
  const t = r / Math.tan(half)
  const t1 = add(c, mul(d1, t))
  const t2 = add(c, mul(d2, t))
  const o = add(c, mul(unit(add(d1, d2)), r / Math.sin(half)))
  const a1 = Math.atan2(t1[1] - o[1], t1[0] - o[0])
  const a2 = Math.atan2(t2[1] - o[1], t2[0] - o[0])
  let sweep = a2 - a1
  while (sweep > Math.PI) sweep -= 2 * Math.PI
  while (sweep < -Math.PI) sweep += 2 * Math.PI
  const steps = Math.max(2, Math.ceil((Math.abs(sweep) * r) / ARC_STEP_M))
  const arc: P[] = []
  for (let i = 0; i <= steps; i++) {
    const ang = a1 + (sweep * i) / steps
    arc.push([o[0] + r * Math.cos(ang), o[1] + r * Math.sin(ang)])
  }
  turnInfo.spacingM = t // tangent distance from the apex
  return [NE_LANE_VERTEX, ...arc.map(toLL), KML_RETURN]
}

function cumulative(line: P[]): number[] {
  const c = [0]
  for (let i = 1; i < line.length; i++) c.push(c[i - 1] + dist(line[i - 1], line[i]))
  return c
}

/**
 * a = NE-lane vertex where the old hairpin starts; b = last hairpin vertex, which
 * already lies on the SW carriageway (kept, so everything from b on is unchanged).
 */
function findSpan(line: P[]): { a: number; b: number } {
  const a = line.findIndex((p, i) => i > 10 && sameLL(p, OLD_TURN_START, 1.0))
  if (a < 0) throw new Error('old turn start not found')
  for (let n = a + 2; n < line.length - 1; n++) {
    const brg = bearing(line[n], line[n + 1])
    if (brg > 200 && brg < 212) return { a, b: n }
  }
  throw new Error('SW vertex not found')
}

function sameSpanIn(line: P[], seg: P[]): number {
  outer: for (let i = 0; i + seg.length <= line.length; i++) {
    for (let j = 0; j < seg.length; j++) {
      if (line[i + j][0] !== seg[j][0] || line[i + j][1] !== seg[j][1]) continue outer
    }
    return i
  }
  return -1
}

type Entry = {
  sort_order: number
  chainage_m: number
  lead_m: number
  offset_lat_deg: number
  offset_lng_deg: number
  origin: string
}
const table = JSON.parse(readFileSync(TABLE_PATH, 'utf8')) as Record<string, { geometryVersion: string; pins: Entry[] }>
const report: Record<string, unknown> = {}
const gitHead = (rel: string) => JSON.parse(execSync(`git show HEAD:${rel}`, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 << 20 }))
const base = (ONLY ? gitHead('src/data/pin-chainage.json') : table) as typeof table
const SLUGS = ONLY ? [ONLY] : ['route-1', 'route-2', 'route-3', 'route-4']
if (ONLY && !['route-1', 'route-2', 'route-3', 'route-4'].includes(ONLY)) throw new Error('bad --only')

for (const slug of SLUGS) {
  const path = resolve(GEO_DIR, `${slug}.geometry.json`)
  const geo = (ONLY ? gitHead(`src/data/route-geometry/${slug}.geometry.json`) : JSON.parse(readFileSync(path, 'utf8'))) as {
    routeId: string; version: string; source: string; matchLine: P[]; mapLines: P[][]
  }
  if (base[slug].geometryVersion !== geo.version) throw new Error(`${slug}: table/geometry version differ`)
  const oldLine = geo.matchLine
  const { a, b } = findSpan(oldLine)
  // Use the line's own SW vertex and the next SW vertex to define the SW carriageway.
  // One fixed SW-carriageway line for all four routes, so the turn is identical.
  const radius = FILLET_RADIUS_M // identical turn on all four routes
  const uturn = buildKmlTurn(radius)
  if (dist(oldLine[b], SW_LANE_A) > 0.05) throw new Error(`${slug}: return vertex is not on the shared SW lane`)
  const newLine: P[] = [...oldLine.slice(0, a + 1), ...uturn, ...oldLine.slice(b)]

  const oldG = prepareRouteGeometry(slug, oldLine)
  const newG = prepareRouteGeometry(slug, newLine)
  if (oldG.coordinates.length !== oldLine.length || newG.coordinates.length !== newLine.length) throw new Error(`${slug}: geometry dropped points`)
  // Chainage exactly as the app measures it.
  const oldCum = [...oldG.cumulativeMeters]
  const newCum = [...newG.cumulativeMeters]
  const oldB = oldCum[b]
  const newBIdx = a + 1 + uturn.length
  const newB = newCum[newBIdx]
  const delta = newB - oldB

  // Map lines: replace the identical old span.
  const oldSpan = oldLine.slice(a, b + 1)
  const newMapLines = geo.mapLines.map((ml) => {
    const at = sameSpanIn(ml, oldSpan)
    if (at < 0) return ml
    return [...ml.slice(0, at + 1), ...uturn, ...ml.slice(at + oldSpan.length - 1)]
  })
  const replacedMaps = newMapLines.filter((ml, i) => ml !== geo.mapLines[i]).length
  if (replacedMaps !== 1) throw new Error(`${slug}: expected exactly one map line with the old U-turn, got ${replacedMaps}`)

  // Curve checks.
  let minRadius = Infinity
  for (let i = a + 2; i < newBIdx - 1; i++) {
    const p0 = toXY(newLine[i - 1]), p1 = toXY(newLine[i]), p2 = toXY(newLine[i + 1])
    const A = len(sub(p1, p0)), B = len(sub(p2, p1)), C = len(sub(p2, p0))
    const area2 = Math.abs((p1[0] - p0[0]) * (p2[1] - p0[1]) - (p1[1] - p0[1]) * (p2[0] - p0[0]))
    if (area2 > 1e-9) minRadius = Math.min(minRadius, (A * B * C) / (2 * area2))
  }
  let maxTurnPerVertex = 0
  for (let i = a + 1; i <= newBIdx; i++) {
    const d = Math.abs(((bearing(newLine[i], newLine[i + 1]) - bearing(newLine[i - 1], newLine[i]) + 540) % 360) - 180)
    maxTurnPerVertex = Math.max(maxTurnPerVertex, d)
  }
  const kmlReturnOffset = Math.min(...newLine.slice(newBIdx - 3, newBIdx + 2).map((p, i, arr) => {
    // distance from KML return point to the SW segment
    if (i === arr.length - 1) return Infinity
    const s0 = toXY(p), s1 = toXY(arr[i + 1]), x = toXY(KML_RETURN)
    const t = Math.max(0, Math.min(1, dot(sub(x, s0), sub(s1, s0)) / dot(sub(s1, s0), sub(s1, s0))))
    return len(sub(x, add(s0, mul(sub(s1, s0), t))))
  }))

  /** Offset that reproduces `pin` bit-for-bit as base + offset (the app's formula). */
  const exactOffset = (pin: number, base: number): number => {
    let off = pin - base
    for (let k = 0; k < 64 && base + off !== pin; k++) {
      off = base + off < pin ? nextUp(off) : nextDown(off)
    }
    if (base + off !== pin) throw new Error(`${slug}: cannot reproduce PIN coordinate exactly`)
    return off
  }
  // PIN chainage: keep each PIN's coordinate (exactly).
  const pins = base[slug].pins.map((e) => {
    if (e.chainage_m <= oldCum[a] + 1e-9) return { ...e }
    if (e.chainage_m >= oldB - 1e-9) {
      const ob = positionAtChainageMeters(oldG, e.chainage_m)!
      const pin: P = [ob[0] + e.offset_lat_deg, ob[1] + e.offset_lng_deg]
      const ch = Math.round((e.chainage_m + delta) * 1000) / 1000
      const nb = positionAtChainageMeters(newG, ch)!
      return { ...e, chainage_m: ch, offset_lat_deg: exactOffset(pin[0], nb[0]), offset_lng_deg: exactOffset(pin[1], nb[1]) }
    }
    // Inside the reshaped span: project onto the same side of the turn.
    const base = positionAtChainageMeters(oldG, e.chainage_m)!
    const pin: P = [base[0] + e.offset_lat_deg, base[1] + e.offset_lng_deg]
    const oldTipCh = oldCum[a] + (oldB - oldCum[a]) * 0.5 // old hairpin tip is mid-span
    const onReturn = e.chainage_m > oldTipCh
    const lo = onReturn ? newCum[a + 1 + Math.floor(uturn.length / 2)] : newCum[a]
    const hi = onReturn ? newCum[Math.min(newLine.length - 1, newBIdx + 1)] : newCum[a + 1 + Math.floor(uturn.length / 2)]
    let best = { ch: lo, d: Infinity }
    for (let ch = lo; ch <= hi; ch += 0.05) {
      const q = positionAtChainageMeters(newG, ch)!
      const d = dist(q, pin)
      if (d < best.d) best = { ch, d }
    }
    const ch = Math.round(best.ch * 1000) / 1000
    const q = positionAtChainageMeters(newG, ch)!
    return {
      ...e,
      chainage_m: ch,
      offset_lat_deg: exactOffset(pin[0], q[0]),
      offset_lng_deg: exactOffset(pin[1], q[1]),
      _moved: { from: e.chainage_m, side: onReturn ? 'return' : 'approach', offsetM: best.d },
    }
  })
  // Every PIN must reproduce its coordinate on the new line.
  let worstPinError = 0
  for (const [i, e] of pins.entries()) {
    const old = base[slug].pins[i]
    const ob = positionAtChainageMeters(oldG, old.chainage_m)!
    const nb = positionAtChainageMeters(newG, e.chainage_m)!
    const before: P = [ob[0] + old.offset_lat_deg, ob[1] + old.offset_lng_deg]
    const after: P = [nb[0] + e.offset_lat_deg, nb[1] + e.offset_lng_deg]
    if (before[0] !== after[0] || before[1] !== after[1]) throw new Error(`${slug} PIN ${e.sort_order}: coordinate not reproduced exactly`)
    const err = dist(before, after)
    worstPinError = Math.max(worstPinError, err)
  }
  for (let i = 1; i < pins.length; i++) {
    if (pins[i].chainage_m < pins[i - 1].chainage_m) throw new Error(`${slug}: PIN order broken at ${pins[i].sort_order}`)
  }

  const version = versionOf(newLine)
  report[slug] = {
    oldVersion: geo.version,
    newVersion: version,
    replacedVertices: `${a + 1}..${b - 1} (${b - a - 1} pts) -> ${uturn.length} pts`,
    oldTurnStartCh: +oldCum[a].toFixed(3),
    oldSwVertexCh: +oldB.toFixed(3),
    newSwVertexCh: +newB.toFixed(3),
    deltaM: +delta.toFixed(3),
    oldLength: +oldCum.at(-1)!.toFixed(3),
    newLength: +newCum.at(-1)!.toFixed(3),
    filletRadiusM: radius,
    tangentDistanceFromApexM: +turnInfo.spacingM.toFixed(2),
    minTurnRadiusM: +minRadius.toFixed(2),
    maxTurnPerVertexDeg: +maxTurnPerVertex.toFixed(1),
    kmlReturnPointToLineM: +kmlReturnOffset.toFixed(2),
    tipToKmlApexM: +Math.min(...uturn.map((p) => dist(p, UTURN_TIP))).toFixed(2),
    movedPins: pins.filter((p: any) => p._moved).map((p: any) => ({ order: p.sort_order, ...p._moved, to: p.chainage_m })),
    shiftedPins: pins.filter((p, i) => !(p as any)._moved && p.chainage_m !== base[slug].pins[i].chainage_m).map((p) => p.sort_order),
    worstPinCoordinateErrorM: worstPinError,
  }

  if (WRITE) {
    writeFileSync(
      path,
      JSON.stringify({
        routeId: geo.routeId,
        version,
        source: geo.source + '; finish U-turn reshaped to the Alazani median gap (drawing telavi.kml, 2026-12-05)',
        matchLine: newLine,
        mapLines: newMapLines,
      }) + '\n',
      'utf8',
    )
    table[slug] = {
      geometryVersion: version,
      pins: pins.map(({ _moved, ...rest }: any) => rest),
    }
  }
}

console.log(JSON.stringify(report, null, 2))
if (WRITE) {
  writeFileSync(TABLE_PATH, JSON.stringify(table, null, 1) + '\n', 'utf8')
  console.log('Wrote route-geometry/*.geometry.json and pin-chainage.json')
} else {
  console.log('Dry run — nothing written. Add --write to apply.')
}




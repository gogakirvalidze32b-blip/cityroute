/**
 * Deliberate, reviewed changes since the pre-migration snapshot (pin-route-baseline.json).
 * The snapshot itself is never regenerated; every intended difference is listed here
 * explicitly so the guards still catch anything else.
 *
 * 2026-11-29 (owner request): PINs moved along the route by kilometre —
 *   R1/R3/R4 #2 +15 m, R1 #32 / R2 #26 / R3 #28 / R4 #29 +20 m, R1 #28 / R4 #25 −15 m —
 * and Route 4 #7, #11, #27 use the wider 20 m audio trigger.
 * Instruction text, audio, id, order and every other field must stay identical.
 */
export const INTENDED_POSITION_CHANGES: Readonly<Record<string, readonly number[]>> = {
  'route-1': [2, 28, 32],
  'route-2': [26],
  'route-3': [2, 28],
  'route-4': [2, 25, 29],
}

export const INTENDED_TRIGGER_CHANGES: Readonly<Record<string, Readonly<Record<number, number>>>> = {
  'route-4': { 7: 20, 11: 20, 27: 20 },
}

/**
 * 2026-12-05 (owner request, drawing telavi.kml): the shared Alazani finish U-turn of
 * routes 1–4 follows the KML: up the east carriageway toward the apex (41.934319,
 * 45.478401) where both carriageways merge, a 3 m fillet inside that junction (~11 m
 * below the apex), then down the west carriageway through the KML return point —
 * instead of the old ~4.5 m hairpin that cut diagonally across the median.
 * Only that one turn may differ from the snapshot:
 * every point before and after it must stay byte-identical (checked below).
 * PIN coordinates are unchanged (chainage table re-anchored exactly).
 * Generator: scripts/reshape-alazani-finish-uturn.mts
 */
export const FINISH_UTURN_TIP: readonly [number, number] = [41.934319, 45.478401]
/** Every changed point (old and new) lies within this distance of the U-turn tip. */
export const FINISH_UTURN_REVISION_RADIUS_M = 80

type Line = readonly (readonly [number, number])[]

function metersBetween(a: readonly [number, number], b: readonly [number, number]): number {
  const north = (a[0] - b[0]) * 111_320
  const east = (a[1] - b[1]) * 111_320 * Math.cos((a[0] * Math.PI) / 180)
  return Math.hypot(north, east)
}

/**
 * 2026-12-05 (owner request: Route 2's line is the reference, routes 3/4 must follow their
 * roads the same way). Three stretches that older automatic processing had left off the
 * road were rebuilt by scripts/fix-offroad-route-stretches.mts:
 *  - route-3, Alazani Avenue northbound before the finish: a copy of the road shifted ~6 m
 *    sideways → Route 2's own vertices for that road (PIN 25 stays a line vertex);
 *  - route-3, Chavchavadze roundabout return leg: a spike across the traffic island removed;
 *  - route-4, same roundabout eastbound: a 75 m rounding arc beside the road → connector +
 *    the roundabout ring (r 7.45 m, the ring routes 1 and 2 already use) + tangent exit.
 * Each changed run must lie entirely inside its zone; every other point stays identical.
 */
export const OFFROAD_REVISION_ZONES: readonly { slugs: readonly string[]; center: readonly [number, number]; radiusM: number; name: string }[] = [
  { name: 'Chavchavadze roundabout', slugs: ['route-3', 'route-4'], center: [41.9192, 45.4853], radiusM: 70 },
  { name: 'Alazani approach to the finish', slugs: ['route-3'], center: [41.92698, 45.47365], radiusM: 300 },
]

const samePoint = (p: readonly [number, number], q: readonly [number, number]) => p[0] === q[0] && p[1] === q[1]

/** Contiguous changed runs between two lines that share all other points in order. */
function changedRuns(before: Line, after: Line): Array<{ at: number; oldRun: Line; newRun: Line }> {
  const runs: Array<{ at: number; oldRun: Line; newRun: Line }> = []
  const resyncs = (i: number, j: number) => {
    for (let k = 0; k < 3; k++) {
      if (i + k >= before.length || j + k >= after.length) return i + k === before.length && j + k === after.length
      if (!samePoint(before[i + k], after[j + k])) return false
    }
    return true
  }
  let i = 0
  let j = 0
  while (i < before.length || j < after.length) {
    if (i < before.length && j < after.length && samePoint(before[i], after[j])) { i++; j++; continue }
    let found: [number, number] | null = null
    search: for (let total = 1; total <= 400; total++) {
      for (let di = 0; di <= total; di++) {
        const dj = total - di
        if (i + di > before.length || j + dj > after.length) continue
        if (resyncs(i + di, j + dj)) { found = [di, dj]; break search }
      }
    }
    if (!found) found = [before.length - i, after.length - j]
    runs.push({ at: i, oldRun: before.slice(i, i + found[0]), newRun: after.slice(j, j + found[1]) })
    i += found[0]
    j += found[1]
  }
  return runs
}

/**
 * The only differences between `before` and `after` are reviewed revisions: the finish
 * U-turn (one run within FINISH_UTURN_REVISION_RADIUS_M of the tip, in the finish part of
 * the line) and the off-road fixes in OFFROAD_REVISION_ZONES (pass `slug` to allow them).
 * Returns null when that holds, else a reason.
 */
export function finishUturnOnlyDifference(before: Line, after: Line, slug?: string): string | null {
  const runs = changedRuns(before, after)
  let finishRuns = 0
  for (const { at, oldRun, newRun } of runs) {
    const points = [...oldRun, ...newRun]
    const inFinish = at >= before.length * 0.75 && points.every((p) => metersBetween(p, FINISH_UTURN_TIP) <= FINISH_UTURN_REVISION_RADIUS_M)
    if (inFinish) {
      if (newRun.length === 0) return 'the finish U-turn was removed'
      finishRuns++
      continue
    }
    const zone = OFFROAD_REVISION_ZONES.find(
      (z) => slug !== undefined && z.slugs.includes(slug) && points.every((p) => metersBetween(p, z.center) <= z.radiusM),
    )
    if (zone) continue
    if (at < before.length * 0.75 && !slug) return `difference starts at point ${at} of ${before.length} (not the finish)`
    const far = points.find((p) => metersBetween(p, FINISH_UTURN_TIP) > FINISH_UTURN_REVISION_RADIUS_M) ?? points[0]
    return `changed point ${far?.[0]},${far?.[1]} (run at point ${at}) is outside every reviewed revision`
  }
  if (finishRuns > 1) return 'more than one finish U-turn run changed'
  return null
}

/** The old and the new finish U-turn runs between two lines (throws if anything else differs). */
export function finishUturnRuns(before: Line, after: Line): { oldRun: Line; newRun: Line } {
  const reason = finishUturnOnlyDifference(before, after)
  if (reason) throw new Error(reason)
  const same = (p: readonly [number, number], q: readonly [number, number]) => p[0] === q[0] && p[1] === q[1]
  let head = 0
  while (head < before.length && head < after.length && same(before[head], after[head])) head++
  let tail = 0
  while (
    tail < before.length - head &&
    tail < after.length - head &&
    same(before[before.length - 1 - tail], after[after.length - 1 - tail])
  ) tail++
  return { oldRun: before.slice(head, before.length - tail), newRun: after.slice(head, after.length - tail) }
}

/** `line` with the old finish U-turn run replaced by the new one (unchanged if absent). */
export function applyFinishUturnRevision<T extends readonly [number, number]>(
  line: readonly T[],
  runs: { oldRun: Line; newRun: Line },
): T[] {
  const { oldRun, newRun } = runs
  if (oldRun.length === 0) return [...line]
  outer: for (let i = 0; i + oldRun.length <= line.length; i++) {
    for (let j = 0; j < oldRun.length; j++) {
      if (line[i + j][0] !== oldRun[j][0] || line[i + j][1] !== oldRun[j][1]) continue outer
    }
    return [...line.slice(0, i), ...(newRun as unknown as T[]), ...line.slice(i + oldRun.length)]
  }
  return [...line]
}

export function positionChangeIntended(slug: string, order: number): boolean {
  return INTENDED_POSITION_CHANGES[slug]?.includes(order) ?? false
}

export function intendedTriggerDistance(slug: string, order: number): number | undefined {
  return INTENDED_TRIGGER_CHANGES[slug]?.[order]
}

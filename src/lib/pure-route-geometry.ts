export const ACTIVE_ROUTE_IDS = ['route-1', 'route-2', 'route-3', 'route-4'] as const

export type ActiveRouteId = (typeof ACTIVE_ROUTE_IDS)[number]
export type LatLng = readonly [lat: number, lng: number]

export interface PreparedRouteGeometry {
  readonly routeId: ActiveRouteId
  readonly coordinates: readonly LatLng[]
  readonly cumulativeMeters: readonly number[]
  readonly totalLengthMeters: number
}

export interface RouteProjection {
  readonly routeId: ActiveRouteId
  readonly segmentIndex: number
  readonly segmentFraction: number
  readonly position: LatLng
  readonly chainageMeters: number
  readonly crossTrackMeters: number
  readonly segmentBearingDegrees: number
}

export interface GpsFix {
  readonly position: LatLng
  readonly accuracyMeters: number
  readonly timestampMs: number
  readonly headingDegrees?: number | null
  /** GPS speed (m/s). Needed for the U-turn shortcut below; without it that rule never runs. */
  readonly speedMetersPerSecond?: number | null
}

/**
 * U-turn taken where the real road allows it, not exactly on the drawn line
 * (2026-12-06, Route 4 PIN 29 field freeze): the car may cross to the return
 * carriageway at a median gap 30–80 m before the drawn U-turn. The forward
 * corridor and the lit-PIN bearing then kept the match on the outbound
 * carriageway, the car's travel showed up as "reverse / stationary" there,
 * progress froze and every later PIN stayed silent.
 *
 * When the car is moving (speed ≥ SHORTCUT_MIN_SPEED_MPS, GPS course known) AGAINST the
 * forward direction of the road it is matched to (> SHORTCUT_WRONG_ROAD_DEG), a forward
 * candidate up to SHORTCUT_MAX_FORWARD_M ahead whose forward direction agrees with the
 * course (< SHORTCUT_COURSE_MATCH_DEG), close to the fix and physically reachable from the
 * last match, is taken. A route is only ever driven forward, so driving against
 * the matched road's direction means the match is on the wrong carriageway.
 */
const SHORTCUT_MIN_SPEED_MPS = 3
const SHORTCUT_WRONG_ROAD_DEG = 120
const SHORTCUT_COURSE_MATCH_DEG = 45
const SHORTCUT_MAX_FORWARD_M = 300
const SHORTCUT_MAX_CROSS_TRACK_M = 20

export interface RouteMatchState {
  readonly routeId: ActiveRouteId
  readonly chainageMeters: number
  readonly segmentIndex: number
  readonly position: LatLng
  readonly timestampMs: number
  readonly accuracyMeters: number
}

export type RouteDirection = 'forward' | 'reverse' | 'stationary' | 'unknown'

export type RouteMatchStatus =
  | 'matched'
  | 'invalid-fix'
  | 'stale-fix'
  | 'future-fix'
  | 'poor-accuracy'
  | 'route-mismatch'
  | 'out-of-order-fix'
  | 'gps-jump'
  | 'off-route'
  | 'ambiguous-route-match'

export interface RouteMatchResult {
  readonly status: RouteMatchStatus
  readonly accepted: boolean
  readonly projection: RouteProjection | null
  readonly direction: RouteDirection
  readonly nextState: RouteMatchState | null
  /** The match crossed to the return carriageway of a U-turn (see SHORTCUT_* rules). */
  readonly uturnShortcut?: boolean
}

export interface PinRouteCompletionOptions {
  readonly maxPinCrossTrackMeters?: number
  readonly maxFixCrossTrackMeters?: number
  readonly maxAccuracyMeters?: number
  readonly approachWindowMeters?: number
  readonly minimumForwardMeters?: number
  readonly expectedPinChainageMeters?: number
  readonly pinProjectionWindowMeters?: number
  readonly requireExpectedPinChainage?: boolean
  readonly gpsPosition?: LatLng
  readonly maxGpsToPinMeters?: number
  /**
   * Sparse GPS: when one forward step of at most this many metres jumped from
   * before the PIN's window to past it (no fix ever landed inside the window),
   * the PIN still counts as reached — late by less than one step — instead of
   * staying "behind" forever and freezing every later PIN. 0/undefined = off.
   */
  readonly crossingMaxSpanMeters?: number
  /**
   * The PIN's real kilometre (PIN table). A crossing only counts on that occurrence
   * of the PIN (±30 m), never on another pass of a road the route drives twice.
   */
  readonly crossingPinChainageMeters?: number
}

/** A crossing counts only within this distance of the PIN's real kilometre. */
export const PIN_CROSSING_OCCURRENCE_TOLERANCE_M = 30

export const MAX_GPS_PASS_GAP_MS = 60_000

export type PinRouteCompletionStatus =
  | 'ready'
  | 'no-route-match'
  | 'gps-gap'
  | 'poor-accuracy'
  | 'stationary'
  | 'reverse-direction'
  | 'gps-off-route'
  | 'pin-off-route'
  | 'gps-too-far-from-pin'
  | 'pin-not-in-approach-window'

export interface PinRouteCompletionResult {
  readonly status: PinRouteCompletionStatus
  readonly ready: boolean
  readonly pinProjection: RouteProjection | null
  readonly fixProjection: RouteProjection | null
  /** Set when the PIN was reached by a sparse-GPS crossing: metres the fix is past the PIN. */
  readonly crossedLateMeters?: number
}

export interface RouteMatchOptions {
  readonly nowMs: number
  readonly maxGpsAgeMs?: number
  readonly futureToleranceMs?: number
  readonly maxAccuracyMeters?: number
  readonly maxCrossTrackMeters?: number
  readonly maxSpeedMetersPerSecond?: number
  readonly stationaryThresholdMeters?: number
  readonly ambiguityToleranceMeters?: number
  readonly ambiguitySeparationMeters?: number
  readonly expectedChainageMeters?: number
  readonly expectedChainageWindowMeters?: number
  readonly expectedForwardChainageMeters?: number
}

const EARTH_RADIUS_METERS = 6_371_008.8
const DEGREES_TO_RADIANS = Math.PI / 180

function isValidPosition(position: LatLng): boolean {
  const [lat, lng] = position
  return Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180
}

function distanceMeters(from: LatLng, to: LatLng): number {
  const lat1 = from[0] * DEGREES_TO_RADIANS
  const lat2 = to[0] * DEGREES_TO_RADIANS
  const deltaLat = (to[0] - from[0]) * DEGREES_TO_RADIANS
  const deltaLng = (to[1] - from[1]) * DEGREES_TO_RADIANS
  const sinLat = Math.sin(deltaLat / 2)
  const sinLng = Math.sin(deltaLng / 2)
  const a = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng
  return 2 * EARTH_RADIUS_METERS * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)))
}

function bearingDegrees(from: LatLng, to: LatLng): number {
  const lat1 = from[0] * DEGREES_TO_RADIANS
  const lat2 = to[0] * DEGREES_TO_RADIANS
  const deltaLng = (to[1] - from[1]) * DEGREES_TO_RADIANS
  const y = Math.sin(deltaLng) * Math.cos(lat2)
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(deltaLng)
  return (Math.atan2(y, x) / DEGREES_TO_RADIANS + 360) % 360
}

/** Forward along-route bearing at a chainage (for lit-PIN / dual-carriage disambiguation). */
function bearingAtChainageMeters(
  route: PreparedRouteGeometry,
  chainageMeters: number,
): number | null {
  if (
    !Number.isFinite(chainageMeters) ||
    chainageMeters < 0 ||
    chainageMeters > route.totalLengthMeters ||
    route.coordinates.length < 2
  ) {
    return null
  }
  let segmentIndex = 0
  for (let index = 0; index < route.cumulativeMeters.length - 1; index++) {
    if (route.cumulativeMeters[index + 1] >= chainageMeters) {
      segmentIndex = index
      break
    }
    segmentIndex = index
  }
  return bearingDegrees(route.coordinates[segmentIndex], route.coordinates[segmentIndex + 1])
}

/** Point on the prepared route at an along-route chainage (Google/Yandex-style road snap). */
export function positionAtChainageMeters(
  route: PreparedRouteGeometry,
  chainageMeters: number,
): LatLng | null {
  if (
    !Number.isFinite(chainageMeters) ||
    chainageMeters < 0 ||
    route.coordinates.length < 2
  ) {
    return null
  }
  const clamped = Math.min(chainageMeters, route.totalLengthMeters)
  let segmentIndex = 0
  for (let index = 0; index < route.cumulativeMeters.length - 1; index++) {
    if (route.cumulativeMeters[index + 1] >= clamped) {
      segmentIndex = index
      break
    }
    segmentIndex = index
  }
  const start = route.coordinates[segmentIndex]
  const end = route.coordinates[Math.min(segmentIndex + 1, route.coordinates.length - 1)]
  const segmentStart = route.cumulativeMeters[segmentIndex]
  const segmentEnd = route.cumulativeMeters[Math.min(segmentIndex + 1, route.cumulativeMeters.length - 1)]
  const span = segmentEnd - segmentStart
  const fraction = span > 0 ? (clamped - segmentStart) / span : 0
  return [
    start[0] + (end[0] - start[0]) * fraction,
    start[1] + (end[1] - start[1]) * fraction,
  ]
}

/** Shortest signed turn in (-180, 180] — local copy so geometry stays free of route-nav imports. */
function shortestTurnDegrees(fromDeg: number, toDeg: number): number {
  return ((toDeg - fromDeg + 540) % 360) - 180
}

function circularLerpDegrees(fromDeg: number, toDeg: number, t: number): number {
  const clamped = Math.max(0, Math.min(1, t))
  const turn = shortestTurnDegrees(fromDeg, toDeg)
  return ((fromDeg + turn * clamped) % 360 + 360) % 360
}

function smoothstep01(t: number): number {
  const x = Math.max(0, Math.min(1, t))
  return x * x * (3 - 2 * x)
}

type SharpBearingVertex = {
  readonly vertexChainageMeters: number
  readonly entryBearingDegrees: number
  readonly exitBearingDegrees: number
  readonly signedTurnDegrees: number
}

type SharpBearingCluster = {
  readonly startChainageMeters: number
  readonly endChainageMeters: number
  readonly entryBearingDegrees: number
  readonly exitBearingDegrees: number
  /** Sum of vertex turns — keeps zig-zag lerp on the road side (~−180°, not +180°). */
  readonly signedTurnDegrees: number
}

/**
 * Collect sharp polyline vertices near `chainageMeters` (finish-corridor U-tips /
 * zig-zags). Used only for arrow heading rounding — not PIN logic.
 */
function collectSharpBearingVertices(
  route: PreparedRouteGeometry,
  chainageMeters: number,
  searchAheadMeters: number,
  minTurnDeg: number,
  lookBehindMeters = 20,
): SharpBearingVertex[] {
  const searchEnd = Math.min(route.totalLengthMeters, chainageMeters + searchAheadMeters)
  const searchStart = Math.max(0, chainageMeters - lookBehindMeters)
  const out: SharpBearingVertex[] = []
  for (let index = 0; index < route.coordinates.length - 2; index++) {
    const vertexChainage = route.cumulativeMeters[index + 1]
    if (vertexChainage < searchStart) continue
    if (vertexChainage > searchEnd) break
    const entry = bearingDegrees(route.coordinates[index], route.coordinates[index + 1])
    const exit = bearingDegrees(route.coordinates[index + 1], route.coordinates[index + 2])
    const signedTurnDegrees = shortestTurnDegrees(entry, exit)
    if (Math.abs(signedTurnDegrees) < minTurnDeg) continue
    out.push({
      vertexChainageMeters: vertexChainage,
      entryBearingDegrees: entry,
      exitBearingDegrees: exit,
      signedTurnDegrees,
    })
  }
  return out
}

/**
 * Merge consecutive sharp vertices within `clusterGapMeters` into one corridor
 * (R2 PIN3: two ~90° turns ~16 m apart). Blend first.entry → last.exit along the
 * summed road turn so the heading target stays monotonic — per-vertex handoff
 * used to cliff ~88° then reverse and spin the heading-up map.
 */
function clusterSharpBearingVertices(
  vertices: readonly SharpBearingVertex[],
  clusterGapMeters: number,
): SharpBearingCluster[] {
  if (vertices.length === 0) return []
  const clusters: SharpBearingCluster[] = []
  let start = vertices[0]
  let end = vertices[0]
  let signedTurnDegrees = vertices[0].signedTurnDegrees
  for (let i = 1; i < vertices.length; i++) {
    const next = vertices[i]
    if (next.vertexChainageMeters - end.vertexChainageMeters <= clusterGapMeters) {
      end = next
      signedTurnDegrees += next.signedTurnDegrees
      continue
    }
    clusters.push({
      startChainageMeters: start.vertexChainageMeters,
      endChainageMeters: end.vertexChainageMeters,
      entryBearingDegrees: start.entryBearingDegrees,
      exitBearingDegrees: end.exitBearingDegrees,
      signedTurnDegrees,
    })
    start = next
    end = next
    signedTurnDegrees = next.signedTurnDegrees
  }
  clusters.push({
    startChainageMeters: start.vertexChainageMeters,
    endChainageMeters: end.vertexChainageMeters,
    entryBearingDegrees: start.entryBearingDegrees,
    exitBearingDegrees: end.exitBearingDegrees,
    signedTurnDegrees,
  })
  return clusters
}

/** Pick the ±360° unwrap of shortest(from→to) closest to the road's signed turn. */
function turnAlongPreferred(
  fromDeg: number,
  toDeg: number,
  preferredSignedTurnDeg: number,
): number {
  const shortest = shortestTurnDegrees(fromDeg, toDeg)
  const candidates = [shortest, shortest + 360, shortest - 360]
  let best = shortest
  let bestDist = Number.POSITIVE_INFINITY
  for (const candidate of candidates) {
    const dist = Math.abs(candidate - preferredSignedTurnDeg)
    if (dist < bestDist) {
      best = candidate
      bestDist = dist
    }
  }
  return best
}

function circularLerpAlongPreferredTurn(
  fromDeg: number,
  toDeg: number,
  t: number,
  preferredSignedTurnDeg: number,
): number {
  const clamped = Math.max(0, Math.min(1, t))
  const turn = turnAlongPreferred(fromDeg, toDeg, preferredSignedTurnDeg)
  return ((fromDeg + turn * clamped) % 360 + 360) % 360
}

/** Prefer the cluster that overlaps the blend window; else the nearest ahead. */
function pickSharpBearingCluster(
  clusters: readonly SharpBearingCluster[],
  chainageMeters: number,
  blendHalfWindowMeters: number,
): SharpBearingCluster | null {
  if (clusters.length === 0) return null
  let best: SharpBearingCluster | null = null
  let bestScore = Number.POSITIVE_INFINITY
  for (const cluster of clusters) {
    const blendStart = cluster.startChainageMeters - blendHalfWindowMeters
    const blendEnd = cluster.endChainageMeters + blendHalfWindowMeters
    if (chainageMeters >= blendStart && chainageMeters <= blendEnd) {
      // Inside blend: prefer the soonest-ending active corridor.
      const score = cluster.endChainageMeters - chainageMeters
      if (score < bestScore) {
        best = cluster
        bestScore = score
      }
      continue
    }
    if (chainageMeters < blendStart) {
      const score = blendStart - chainageMeters + 1000
      if (score < bestScore) {
        best = cluster
        bestScore = score
      }
    }
  }
  return best
}

/**
 * Maps-style nav arrow: forward bearing from `chainageMeters` along increasing chainage.
 *
 * A single geographic chord (`chainage` → `chainage+lookAhead`) cuts across sharp
 * U-tips (R1 PIN32 / R2#26 / R3#28 / R4#29) and can flip the arrow ~180°.
 *
 * Instead:
 * 1. Round heading through sharp polyline vertices with circular lerp (0°/360° safe).
 *    Back-to-back zig-zags (R2 PIN3) are clustered so the target stays monotonic.
 * 2. Otherwise use a short path-following circular mean that stops before a hairpin tip.
 */
export function forwardBearingAlongRoute(
  route: PreparedRouteGeometry,
  chainageMeters: number,
  lookAheadMeters = 18,
): number | null {
  if (!Number.isFinite(chainageMeters) || !Number.isFinite(lookAheadMeters) || lookAheadMeters <= 0) {
    return null
  }
  const from = positionAtChainageMeters(route, chainageMeters)
  if (!from) return null
  const localBearing = bearingAtChainageMeters(route, chainageMeters)
  if (localBearing == null) return null

  // Round the displayed heading through V-shaped U-tips / zig-zag clusters so
  // the arrow turns smoothly instead of snapping with the raw segment tangent.
  const SHARP_TURN_DEG = 70
  const BLEND_HALF_WINDOW_M = 18
  const CLUSTER_GAP_M = 45
  // Keep the whole zig-zag cluster in view for the full blend window so the
  // first vertex cannot age out mid-corridor (that caused a 40°+ handoff jump).
  const lookBehindMeters = CLUSTER_GAP_M + BLEND_HALF_WINDOW_M + 5
  const vertices = collectSharpBearingVertices(
    route,
    chainageMeters,
    Math.max(lookAheadMeters * 2, BLEND_HALF_WINDOW_M + 5, CLUSTER_GAP_M),
    SHARP_TURN_DEG,
    lookBehindMeters,
  )
  const cluster = pickSharpBearingCluster(
    clusterSharpBearingVertices(vertices, CLUSTER_GAP_M),
    chainageMeters,
    BLEND_HALF_WINDOW_M,
  )
  if (cluster) {
    const blendStart = cluster.startChainageMeters - BLEND_HALF_WINDOW_M
    const blendEnd = cluster.endChainageMeters + BLEND_HALF_WINDOW_M
    if (chainageMeters >= blendStart && chainageMeters <= blendEnd) {
      // Same blend on every route. (A Route 2 special case used to hold the entry
      // bearing until the cluster's LAST vertex: through the U-turn crossover after
      // PIN 2 the arrow kept pointing back down the entry carriageway while the car
      // crossed, then spun ~180° within 18 m — fixed 2026-12-06.)
      const t = smoothstep01((chainageMeters - blendStart) / Math.max(1e-6, blendEnd - blendStart))
      return circularLerpAlongPreferredTurn(
        cluster.entryBearingDegrees,
        cluster.exitBearingDegrees,
        t,
        cluster.signedTurnDegrees,
      )
    }
  }

  const maxAlong = Math.min(lookAheadMeters, Math.max(0, route.totalLengthMeters - chainageMeters))
  if (maxAlong < 0.5) return localBearing

  // Gentle curves: distance-weighted circular mean along the polyline; stop before
  // a hairpin so the chord never cuts across the tip onto the return leg.
  const MAX_STEP_TURN_FROM_PATH_START_DEG = 70
  const SAMPLE_STEP_M = 1
  let sinAcc = 0
  let cosAcc = 0
  let weightSum = 0
  let prev = from
  let pathStartBearing: number | null = null
  const decayTauM = Math.max(3, lookAheadMeters * 0.35)

  for (let along = SAMPLE_STEP_M; along <= maxAlong + 1e-6; along += SAMPLE_STEP_M) {
    const sampleAt = Math.min(route.totalLengthMeters, chainageMeters + along)
    const point = positionAtChainageMeters(route, sampleAt)
    if (!point) break
    const stepDist = distanceMeters(prev, point)
    if (stepDist < 0.15) {
      prev = point
      continue
    }
    const stepBearing = bearingDegrees(prev, point)
    if (pathStartBearing == null) pathStartBearing = stepBearing
    if (
      Math.abs(shortestTurnDegrees(pathStartBearing, stepBearing)) > MAX_STEP_TURN_FROM_PATH_START_DEG
    ) {
      break
    }
    const weight = Math.exp(-along / decayTauM)
    const rad = stepBearing * DEGREES_TO_RADIANS
    sinAcc += weight * Math.sin(rad)
    cosAcc += weight * Math.cos(rad)
    weightSum += weight
    prev = point
  }

  if (weightSum < 1e-6) return localBearing
  return ((Math.atan2(sinAcc, cosAcc) / DEGREES_TO_RADIANS) + 360) % 360
}

function localMeters(origin: LatLng, point: LatLng): readonly [number, number] {
  const meanLatitude = ((origin[0] + point[0]) / 2) * DEGREES_TO_RADIANS
  const x = (point[1] - origin[1]) * DEGREES_TO_RADIANS * EARTH_RADIUS_METERS * Math.cos(meanLatitude)
  const y = (point[0] - origin[0]) * DEGREES_TO_RADIANS * EARTH_RADIUS_METERS
  return [x, y]
}

export function prepareRouteGeometry(
  routeId: ActiveRouteId,
  coordinates: readonly LatLng[],
): PreparedRouteGeometry {
  if (!ACTIVE_ROUTE_IDS.includes(routeId)) {
    throw new RangeError(`Unsupported active route: ${routeId}`)
  }
  if (coordinates.length < 2 || coordinates.some((position) => !isValidPosition(position))) {
    throw new RangeError('Route geometry must contain at least two valid [lat, lng] coordinates')
  }

  const copiedCoordinates = coordinates.map(([lat, lng]) => [lat, lng] as const)
  const cumulativeMeters: number[] = [0]
  for (let index = 1; index < copiedCoordinates.length; index += 1) {
    cumulativeMeters.push(
      cumulativeMeters[index - 1] + distanceMeters(copiedCoordinates[index - 1], copiedCoordinates[index]),
    )
  }

  const totalLengthMeters = cumulativeMeters[cumulativeMeters.length - 1]
  if (!Number.isFinite(totalLengthMeters) || totalLengthMeters <= 0) {
    throw new RangeError('Route geometry must have a positive length')
  }

  return {
    routeId,
    coordinates: copiedCoordinates,
    cumulativeMeters,
    totalLengthMeters,
  }
}

function projectToSegment(
  route: PreparedRouteGeometry,
  position: LatLng,
  segmentIndex: number,
): RouteProjection {
  const start = route.coordinates[segmentIndex]
  const end = route.coordinates[segmentIndex + 1]
  const [endX, endY] = localMeters(start, end)
  const [positionX, positionY] = localMeters(start, position)
  const segmentLengthSquared = endX * endX + endY * endY
  const fraction = segmentLengthSquared === 0
    ? 0
    : Math.max(0, Math.min(1, (positionX * endX + positionY * endY) / segmentLengthSquared))
  const projectedPosition: LatLng = [
    start[0] + (end[0] - start[0]) * fraction,
    start[1] + (end[1] - start[1]) * fraction,
  ]
  const [projectedX, projectedY] = localMeters(start, projectedPosition)

  return {
    routeId: route.routeId,
    segmentIndex,
    segmentFraction: fraction,
    position: projectedPosition,
    chainageMeters:
      route.cumulativeMeters[segmentIndex] +
      (route.cumulativeMeters[segmentIndex + 1] - route.cumulativeMeters[segmentIndex]) * fraction,
    crossTrackMeters: Math.hypot(positionX - projectedX, positionY - projectedY),
    segmentBearingDegrees: bearingDegrees(start, end),
  }
}

function getProjections(route: PreparedRouteGeometry, position: LatLng): RouteProjection[] {
  return route.coordinates.slice(0, -1).map((_, index) => projectToSegment(route, position, index))
}

export function findNearestSegment(route: PreparedRouteGeometry, position: LatLng): RouteProjection | null {
  if (!isValidPosition(position)) return null
  return getProjections(route, position).reduce<RouteProjection | null>(
    (nearest, projection) =>
      nearest === null || projection.crossTrackMeters < nearest.crossTrackMeters ? projection : nearest,
    null,
  )
}

export function projectPointToRoute(route: PreparedRouteGeometry, position: LatLng): RouteProjection | null {
  return findNearestSegment(route, position)
}

export function projectPointToRouteNearChainage(
  route: PreparedRouteGeometry,
  position: LatLng,
  expectedChainageMeters: number,
  windowMeters = 40,
): RouteProjection | null {
  if (
    !isValidPosition(position) ||
    !Number.isFinite(expectedChainageMeters) ||
    expectedChainageMeters < 0 ||
    expectedChainageMeters > route.totalLengthMeters ||
    !Number.isFinite(windowMeters) ||
    windowMeters <= 0
  ) return null

  return getProjections(route, position)
    .filter(
      (projection) => Math.abs(projection.chainageMeters - expectedChainageMeters) <= windowMeters,
    )
    .reduce<RouteProjection | null>(
      (nearest, projection) =>
        nearest === null || projection.crossTrackMeters < nearest.crossTrackMeters
          ? projection
          : nearest,
      null,
    )
}

export function projectOrderedPointsToRoute(
  route: PreparedRouteGeometry,
  positions: readonly LatLng[],
  maxCrossTrackMeters = 20,
  preferLatestOccurrence = false,
): RouteProjection | null {
  let minimumChainageMeters = 0
  let lastProjection: RouteProjection | null = null

  for (const [positionIndex, position] of positions.entries()) {
    const isLastPosition = positionIndex === positions.length - 1
    const projection = getProjections(route, position)
      .filter(
        (candidate) =>
          candidate.chainageMeters >= minimumChainageMeters - 5 &&
          candidate.crossTrackMeters <= maxCrossTrackMeters,
      )
      .reduce<RouteProjection | null>(
        (selected, candidate) => {
          if (selected === null) return candidate
          if (preferLatestOccurrence && isLastPosition) {
            const occurrenceGapMeters = candidate.chainageMeters - selected.chainageMeters
            if (occurrenceGapMeters >= 100) return candidate
            if (candidate.crossTrackMeters < selected.crossTrackMeters) return candidate
            if (
              candidate.crossTrackMeters === selected.crossTrackMeters &&
              candidate.chainageMeters > selected.chainageMeters
            ) {
              return candidate
            }
            return selected
          }
          return candidate.chainageMeters < selected.chainageMeters ||
            (candidate.chainageMeters === selected.chainageMeters &&
              candidate.crossTrackMeters < selected.crossTrackMeters)
            ? candidate
            : selected
        },
        null,
      )

    if (!projection) return null
    minimumChainageMeters = Math.max(minimumChainageMeters, projection.chainageMeters)
    lastProjection = projection
  }

  return lastProjection
}

export function evaluatePinRouteCompletion(
  route: PreparedRouteGeometry,
  pinPosition: LatLng,
  match: RouteMatchResult,
  previous: RouteMatchState | null,
  options: PinRouteCompletionOptions = {},
): PinRouteCompletionResult {
  const projectionChainage = options.expectedPinChainageMeters ??
    (match.accepted ? match.projection?.chainageMeters : undefined)
  const pinProjection = projectionChainage === undefined
    ? options.requireExpectedPinChainage ? null : projectPointToRoute(route, pinPosition)
    : projectPointToRouteNearChainage(
        route,
        pinPosition,
        projectionChainage,
        options.pinProjectionWindowMeters,
      ) ?? (options.requireExpectedPinChainage ? null : projectPointToRoute(route, pinPosition))
  if (!match.accepted || !match.projection || !match.nextState || !previous) {
    return {
      status: 'no-route-match',
      ready: false,
      pinProjection,
      fixProjection: match.projection,
    }
  }

  if (match.nextState.timestampMs - previous.timestampMs > MAX_GPS_PASS_GAP_MS) {
    return { status: 'gps-gap', ready: false, pinProjection, fixProjection: match.projection }
  }

  const maxAccuracyMeters = options.maxAccuracyMeters ?? 12
  const maxFixCrossTrackMeters = options.maxFixCrossTrackMeters ?? 20
  const maxPinCrossTrackMeters = options.maxPinCrossTrackMeters ?? 20
  const approachWindowMeters = options.approachWindowMeters ?? 20
  const minimumForwardMeters = options.minimumForwardMeters ?? 2

  if (match.nextState.accuracyMeters > maxAccuracyMeters) {
    return { status: 'poor-accuracy', ready: false, pinProjection, fixProjection: match.projection }
  }
  if (match.projection.crossTrackMeters > maxFixCrossTrackMeters) {
    return { status: 'gps-off-route', ready: false, pinProjection, fixProjection: match.projection }
  }
  if (!pinProjection || pinProjection.crossTrackMeters > maxPinCrossTrackMeters) {
    return { status: 'pin-off-route', ready: false, pinProjection, fixProjection: match.projection }
  }
  // Sparse-GPS crossing: this forward step started at or before the PIN window and
  // ended past it, so no fix could land inside the window.
  const crossingMaxSpanMeters = options.crossingMaxSpanMeters ?? 0
  const stepMeters = match.nextState.chainageMeters - previous.chainageMeters
  const crossedSinceLastFix =
    crossingMaxSpanMeters > 0 &&
    match.direction === 'forward' &&
    stepMeters > 0 &&
    stepMeters <= crossingMaxSpanMeters &&
    previous.chainageMeters <= pinProjection.chainageMeters + approachWindowMeters &&
    match.projection.chainageMeters > pinProjection.chainageMeters + approachWindowMeters &&
    (!options.gpsPosition || distanceMeters(options.gpsPosition, pinPosition) <= crossingMaxSpanMeters) &&
    (options.crossingPinChainageMeters === undefined ||
      Math.abs(pinProjection.chainageMeters - options.crossingPinChainageMeters) <=
        PIN_CROSSING_OCCURRENCE_TOLERANCE_M)
  if (
    !crossedSinceLastFix &&
    options.gpsPosition &&
    options.maxGpsToPinMeters !== undefined &&
    distanceMeters(options.gpsPosition, pinPosition) > options.maxGpsToPinMeters
  ) {
    return {
      status: 'gps-too-far-from-pin',
      ready: false,
      pinProjection,
      fixProjection: match.projection,
    }
  }

  const forwardMeters = match.nextState.chainageMeters - previous.chainageMeters
  if (match.direction !== 'forward' || forwardMeters < minimumForwardMeters) {
    return {
      status: match.direction === 'reverse' ? 'reverse-direction' : 'stationary',
      ready: false,
      pinProjection,
      fixProjection: match.projection,
    }
  }

  const pinDeltaMeters = pinProjection.chainageMeters - match.projection.chainageMeters
  if (!crossedSinceLastFix && (pinDeltaMeters < -approachWindowMeters || pinDeltaMeters > approachWindowMeters)) {
    return {
      status: 'pin-not-in-approach-window',
      ready: false,
      pinProjection,
      fixProjection: match.projection,
    }
  }

  return {
    status: 'ready',
    ready: true,
    pinProjection,
    fixProjection: match.projection,
    ...(crossedSinceLastFix && (pinDeltaMeters < -approachWindowMeters || pinDeltaMeters > approachWindowMeters)
      ? { crossedLateMeters: -pinDeltaMeters }
      : {}),
  }
}

function rejected(
  status: RouteMatchStatus,
  projection: RouteProjection | null = null,
): RouteMatchResult {
  return { status, accepted: false, projection, direction: 'unknown', nextState: null }
}

function angleDifferenceDegrees(first: number, second: number): number {
  const difference = Math.abs(((first - second) % 360 + 360) % 360)
  return Math.min(difference, 360 - difference)
}

export function matchGpsPosition(
  route: PreparedRouteGeometry,
  fix: GpsFix,
  previous: RouteMatchState | null,
  options: RouteMatchOptions,
): RouteMatchResult {
  const maxGpsAgeMs = options.maxGpsAgeMs ?? 15_000
  const futureToleranceMs = options.futureToleranceMs ?? 2_000
  const maxAccuracyMeters = options.maxAccuracyMeters ?? 50
  const maxCrossTrackMeters = options.maxCrossTrackMeters ?? 80
  const maxSpeedMetersPerSecond = options.maxSpeedMetersPerSecond ?? 55
  const stationaryThresholdMeters = options.stationaryThresholdMeters ?? 2
  const ambiguityToleranceMeters = options.ambiguityToleranceMeters ?? 5
  const ambiguitySeparationMeters = options.ambiguitySeparationMeters ?? 100
  const expectedChainageWindowMeters = options.expectedChainageWindowMeters ?? 40

  if (
    !isValidPosition(fix.position) ||
    !Number.isFinite(fix.accuracyMeters) ||
    fix.accuracyMeters < 0 ||
    !Number.isFinite(fix.timestampMs) ||
    !Number.isFinite(options.nowMs) ||
    (fix.headingDegrees != null && (!Number.isFinite(fix.headingDegrees) || fix.headingDegrees < 0 || fix.headingDegrees > 360))
  ) {
    return rejected('invalid-fix')
  }
  if (options.nowMs - fix.timestampMs > maxGpsAgeMs) return rejected('stale-fix')
  if (fix.timestampMs - options.nowMs > futureToleranceMs) return rejected('future-fix')
  if (fix.accuracyMeters > maxAccuracyMeters) return rejected('poor-accuracy')
  if (
    previous &&
    (previous.routeId !== route.routeId ||
      !Number.isFinite(previous.chainageMeters) ||
      previous.chainageMeters < 0 ||
      previous.chainageMeters > route.totalLengthMeters ||
      !Number.isFinite(previous.timestampMs) ||
      !Number.isFinite(previous.accuracyMeters) ||
      previous.accuracyMeters < 0)
  ) {
    return rejected('route-mismatch')
  }
  if (previous && fix.timestampMs <= previous.timestampMs) return rejected('out-of-order-fix')

  const projections = getProjections(route, fix.position)
  const nearest = projections.reduce<RouteProjection | null>(
    (current, projection) =>
      current === null || projection.crossTrackMeters < current.crossTrackMeters ? projection : current,
    null,
  )
  if (!nearest) return rejected('invalid-fix')

  let usedShortcut = false
  let candidates = projections.map((projection) => ({
    projection,
    score: projection.crossTrackMeters,
    deltaMeters: 0,
  }))

  if (!previous && options.expectedChainageMeters !== undefined) {
    const expectedChainageMeters = options.expectedChainageMeters
    if (
      expectedChainageMeters === undefined ||
      !Number.isFinite(expectedChainageMeters) ||
      expectedChainageMeters < 0 ||
      expectedChainageMeters > route.totalLengthMeters ||
      !Number.isFinite(expectedChainageWindowMeters) ||
      expectedChainageWindowMeters <= 0
    ) {
      return rejected('invalid-fix', nearest)
    }
    candidates = candidates.filter(
      ({ projection }) =>
        Math.abs(projection.chainageMeters - expectedChainageMeters) <=
        expectedChainageWindowMeters,
    )
    if (candidates.length === 0) return rejected('ambiguous-route-match', nearest)
  }

  const preferredForwardChainageMeters = options.expectedForwardChainageMeters
  const forwardPinDistanceMeters =
    previous != null && preferredForwardChainageMeters !== undefined
      ? preferredForwardChainageMeters - previous.chainageMeters
      : null
  const distantRoute3Pin =
    route.routeId === 'route-3' &&
    forwardPinDistanceMeters != null &&
    forwardPinDistanceMeters > 80
  // Corridor / opposite-carriage bearing must follow the road just ahead of the
  // vehicle — NOT the bearing at a distant lit PIN past a corner. Using the PIN
  // bearing (e.g. R4 #25 after a right turn) wrongly treated the approach road
  // as the opposite carriageway, froze the demo arrow at #24, then snapped/spun.
  const litPinBearingDegrees =
    preferredForwardChainageMeters !== undefined &&
    !distantRoute3Pin
      ? bearingAtChainageMeters(
          route,
          previous != null
            ? Math.min(
                previous.chainageMeters + 25,
                preferredForwardChainageMeters,
              )
            : preferredForwardChainageMeters,
        )
      : null
  const preferTowardLitPin =
    previous != null && preferredForwardChainageMeters !== undefined
  const litPinStillAhead =
    preferTowardLitPin &&
    preferredForwardChainageMeters! > previous.chainageMeters

  if (previous) {
    const elapsedSeconds = (fix.timestampMs - previous.timestampMs) / 1000
    const allowedTravelMeters =
      maxSpeedMetersPerSecond * elapsedSeconds +
      previous.accuracyMeters +
      fix.accuracyMeters +
      stationaryThresholdMeters
    const scored = candidates
      .map(({ projection }) => {
        const deltaMeters = projection.chainageMeters - previous.chainageMeters
        const movementBearing = deltaMeters < 0
          ? (projection.segmentBearingDegrees + 180) % 360
          : projection.segmentBearingDegrees
        const headingPenalty =
          fix.headingDegrees == null || Math.abs(deltaMeters) <= stationaryThresholdMeters
            ? 0
            : angleDifferenceDegrees(fix.headingDegrees, movementBearing) * 0.05
        // Lit PIN ahead: punish reverse snaps on loops / dual carriage so travel
        // stays on the same road toward that PIN.
        const reverseVsPinPenalty =
          litPinStillAhead && deltaMeters < -stationaryThresholdMeters ? 40 : 0
        // Same compass heading on a parallel opposite carriageway: geographic step
        // exceeds along-route progress — keep the arrow on the lit-PIN road.
        const geographicStepMeters = distanceMeters(previous.position, projection.position)
        const alongStepMeters = Math.abs(deltaMeters)
        const sideJumpPenalty =
          geographicStepMeters > alongStepMeters + 10
            ? (geographicStepMeters - alongStepMeters) * 1.5
            : 0
        const pastLitPinPenalty =
          litPinStillAhead &&
          projection.chainageMeters > preferredForwardChainageMeters! + 20
            ? 35
            : 0
        // Opposite carriageway near agency/Alazani: same place, bearing ~+180° from
        // the lit-PIN road run (e.g. 206° vs 26°). Never prefer that for the arrow.
        const oppositeCarriagePenalty =
          litPinBearingDegrees != null &&
          angleDifferenceDegrees(
            projection.segmentBearingDegrees,
            litPinBearingDegrees,
          ) >= 90
            ? 55
            : 0
        return {
          projection,
          deltaMeters,
          score:
            projection.crossTrackMeters +
            Math.abs(deltaMeters) * (preferTowardLitPin ? 0.04 : 0.01) +
            headingPenalty +
            reverseVsPinPenalty +
            sideJumpPenalty +
            pastLitPinPenalty +
            oppositeCarriagePenalty,
        }
      })

    // U-turn shortcut (see SHORTCUT_* above).
    const course = fix.headingDegrees
    const matchedRoadBearing = bearingAtChainageMeters(route, previous.chainageMeters)
    const drivingAgainstMatchedRoad =
      course != null &&
      fix.speedMetersPerSecond != null &&
      Number.isFinite(fix.speedMetersPerSecond) &&
      fix.speedMetersPerSecond >= SHORTCUT_MIN_SPEED_MPS &&
      matchedRoadBearing != null &&
      angleDifferenceDegrees(course, matchedRoadBearing) > SHORTCUT_WRONG_ROAD_DEG
    const shortcut = drivingAgainstMatchedRoad
      ? scored.filter(
          ({ deltaMeters, projection }) =>
            deltaMeters > stationaryThresholdMeters &&
            deltaMeters <= SHORTCUT_MAX_FORWARD_M &&
            projection.crossTrackMeters <= SHORTCUT_MAX_CROSS_TRACK_M &&
            angleDifferenceDegrees(course!, projection.segmentBearingDegrees) < SHORTCUT_COURSE_MATCH_DEG &&
            distanceMeters(previous.position, projection.position) <= allowedTravelMeters,
        )
      : []

    usedShortcut = shortcut.length > 0
    candidates = usedShortcut ? shortcut : scored
      .filter(({ deltaMeters, projection }) => {
        if (Math.abs(deltaMeters) <= allowedTravelMeters) return true
        if (
          route.routeId === 'route-3' &&
          preferredForwardChainageMeters !== undefined &&
          deltaMeters > stationaryThresholdMeters &&
          Math.abs(
            projection.chainageMeters - preferredForwardChainageMeters,
          ) <= 40
        ) {
          return true
        }
        // Escape hatch: if we are stuck on the opposite Alazani carriageway, allow a
        // one-shot snap back onto the lit-PIN road near its expected chainage.
        return (
          litPinBearingDegrees != null &&
          preferredForwardChainageMeters !== undefined &&
          angleDifferenceDegrees(
            projection.segmentBearingDegrees,
            litPinBearingDegrees,
          ) < 90 &&
          Math.abs(projection.chainageMeters - preferredForwardChainageMeters) <= 150
        )
      })

    // Hard lock onto the lit-PIN corridor / bearing when the PIN is still ahead.
    // Not for a U-turn shortcut: that corridor is what held the match on the
    // carriageway the car had already left.
    if (usedShortcut) {
      // keep the shortcut candidates
    } else if (litPinStillAhead && preferredForwardChainageMeters !== undefined) {
      const corridorMin = Math.max(
        0,
        previous.chainageMeters - Math.max(allowedTravelMeters, 40),
      )
      const corridorMax = preferredForwardChainageMeters + 20
      const sameRoadTowardPin = candidates.filter(
        (candidate) =>
          candidate.projection.chainageMeters >= corridorMin &&
          candidate.projection.chainageMeters <= corridorMax &&
          (litPinBearingDegrees == null ||
            angleDifferenceDegrees(
              candidate.projection.segmentBearingDegrees,
              litPinBearingDegrees,
            ) < 90),
      )
      if (sameRoadTowardPin.length > 0) {
        candidates = sameRoadTowardPin
      }
    } else if (
      preferTowardLitPin &&
      preferredForwardChainageMeters !== undefined &&
      litPinBearingDegrees != null
    ) {
      // Already past the lit PIN on a wrong opposite run — snap back to the PIN road.
      const aligned = candidates.filter(
        (candidate) =>
          angleDifferenceDegrees(
            candidate.projection.segmentBearingDegrees,
            litPinBearingDegrees,
          ) < 90 &&
          Math.abs(candidate.projection.chainageMeters - preferredForwardChainageMeters) <=
            Math.max(allowedTravelMeters, 80),
      )
      if (aligned.length > 0) {
        candidates = aligned
      }
    }
  }

  if (candidates.length === 0) return rejected('gps-jump', nearest)
  candidates.sort((first, second) => first.score - second.score)
  let best = candidates[0]
  const competingCandidate = candidates.slice(1).find(
    (candidate) =>
      Math.abs(candidate.projection.chainageMeters - best.projection.chainageMeters) >= ambiguitySeparationMeters,
  )
  if (
    competingCandidate &&
    competingCandidate.score - best.score <= ambiguityToleranceMeters
  ) {
    const preferredChainageMeters = preferredForwardChainageMeters
    const forwardCandidates =
      previous &&
      preferredChainageMeters !== undefined &&
      preferredChainageMeters > previous.chainageMeters
      ? candidates
          .filter(
            (candidate) =>
              candidate.deltaMeters > stationaryThresholdMeters &&
              candidate.projection.chainageMeters <= preferredChainageMeters + 20 &&
              candidate.score - best.score <= ambiguityToleranceMeters,
          )
          .sort(
            (first, second) =>
              Math.abs(first.projection.chainageMeters - preferredChainageMeters) -
              Math.abs(second.projection.chainageMeters - preferredChainageMeters),
          )
      : []
    // Lit PIN ahead: do not let noisy/opposing GPS heading discard the forward run.
    const headingAwareForwardCandidates =
      preferTowardLitPin || fix.headingDegrees == null
        ? forwardCandidates
        : forwardCandidates.filter(
            (candidate) =>
              angleDifferenceDegrees(
                fix.headingDegrees!,
                candidate.projection.segmentBearingDegrees,
              ) <= 45,
          )
    const distinctForwardChainages = headingAwareForwardCandidates.filter(
      (candidate, index) =>
        index === 0 ||
        headingAwareForwardCandidates
          .slice(0, index)
          .every(
            (previousCandidate) =>
              Math.abs(
                candidate.projection.chainageMeters -
                  previousCandidate.projection.chainageMeters,
              ) >= ambiguitySeparationMeters,
          ),
    )
    const reverseCandidateSupportsAmbiguity = previous && fix.headingDegrees != null &&
      candidates.some(
        (candidate) =>
          candidate.deltaMeters < -stationaryThresholdMeters &&
          Math.abs(candidate.projection.chainageMeters - best.projection.chainageMeters) >=
            ambiguitySeparationMeters &&
          candidate.score - best.score <= ambiguityToleranceMeters &&
          angleDifferenceDegrees(
            fix.headingDegrees,
            candidate.projection.segmentBearingDegrees,
          ) >= 90,
      )
    // Unique forward continuation toward the lit PIN always wins; otherwise keep
    // the older heading/null-heading gates so opposing GPS heading stays ambiguous.
    if (
      distinctForwardChainages.length === 1 &&
      (preferTowardLitPin ||
        reverseCandidateSupportsAmbiguity ||
        fix.headingDegrees == null)
    ) {
      best = distinctForwardChainages[0]
    } else if (previous) {
      // Out-and-back / dual pass (e.g. R3 PIN15): same street, opposite bearings.
      // Prefer continuing forward from the locked pass instead of rejecting — that
      // reject left the arrow freezing or slewing toward the opposing pass (~180°).
      const forwardContinuation = candidates
        .filter(
          (candidate) =>
            candidate.deltaMeters > stationaryThresholdMeters &&
            // Plaza overlap (R3 PIN15≈PIN24 corner): never teleport hundreds of
            // meters forward onto the return pass in one fix.
            candidate.deltaMeters <= 120 &&
            candidate.score - best.score <= ambiguityToleranceMeters,
        )
        .sort((first, second) => {
          if (preferredChainageMeters !== undefined) {
            const firstDist = Math.abs(first.projection.chainageMeters - preferredChainageMeters)
            const secondDist = Math.abs(second.projection.chainageMeters - preferredChainageMeters)
            if (Math.abs(firstDist - secondDist) > 40) return firstDist - secondDist
          }
          // Prefer the smallest forward step on the locked pass.
          return first.deltaMeters - second.deltaMeters || first.score - second.score
        })[0]
      if (forwardContinuation) best = forwardContinuation
      else return rejected('ambiguous-route-match', best.projection)
    } else if (preferredChainageMeters !== undefined) {
      // Cold start on an out-and-back plaza (R3 PIN15): no locked pass yet, but the
      // lit-PIN chainage still picks the correct occurrence instead of spinning
      // between ~280° and the opposing ~100° / PIN24 corner overlap.
      const towardLitPin = candidates
        .filter((candidate) => candidate.score - best.score <= ambiguityToleranceMeters)
        .sort(
          (first, second) =>
            Math.abs(first.projection.chainageMeters - preferredChainageMeters) -
            Math.abs(second.projection.chainageMeters - preferredChainageMeters),
        )[0]
      if (towardLitPin) best = towardLitPin
      else return rejected('ambiguous-route-match', best.projection)
    } else {
      return rejected('ambiguous-route-match', best.projection)
    }
  }

  // If a lit PIN is ahead and the best snap went reverse onto a worse road, prefer
  // a forward candidate only when it is at least as on-road (no forward teleport).
  if (preferTowardLitPin && best.deltaMeters < -stationaryThresholdMeters) {
    const forwardTowardPin = candidates
      .filter(
        (candidate) =>
          candidate.deltaMeters > stationaryThresholdMeters &&
          candidate.projection.chainageMeters <= preferredForwardChainageMeters! + 20 &&
          candidate.projection.crossTrackMeters <= best.projection.crossTrackMeters + 3 &&
          candidate.score - best.score <= ambiguityToleranceMeters,
      )
      .sort((first, second) => first.score - second.score)[0]
    if (forwardTowardPin) best = forwardTowardPin
  }
  if (best.projection.crossTrackMeters > maxCrossTrackMeters) {
    // Lit-PIN road can sit ~50 m from GPS when the opposite carriageway is nearer;
    // still accept the aligned run so the arrow does not freeze on 180°-wrong bearing.
    const litAlignedRecovery =
      litPinBearingDegrees != null &&
      angleDifferenceDegrees(
        best.projection.segmentBearingDegrees,
        litPinBearingDegrees,
      ) < 90 &&
      best.projection.crossTrackMeters <= Math.max(maxCrossTrackMeters, 70)
    if (!litAlignedRecovery) {
      return rejected('off-route', best.projection)
    }
  }

  const direction: RouteDirection = previous
    ? best.deltaMeters > stationaryThresholdMeters
      ? 'forward'
      : best.deltaMeters < -stationaryThresholdMeters
        ? 'reverse'
        : 'stationary'
    : 'unknown'
  const nextState: RouteMatchState = {
    routeId: route.routeId,
    chainageMeters: best.projection.chainageMeters,
    segmentIndex: best.projection.segmentIndex,
    position: best.projection.position,
    timestampMs: fix.timestampMs,
    accuracyMeters: fix.accuracyMeters,
  }

  return {
    status: 'matched',
    accepted: true,
    projection: best.projection,
    direction,
    nextState,
    ...(usedShortcut ? { uturnShortcut: true } : {}),
  }
}

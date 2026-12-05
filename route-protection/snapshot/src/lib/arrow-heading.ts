import { forwardBearingAlongRoute, positionAtChainageMeters, type PreparedRouteGeometry } from '@/lib/pure-route-geometry'

/**
 * Vehicle-arrow heading helpers (arrow ONLY — no PIN / km / speed-zone logic).
 *
 * The arrow heading is a pure function of the arrow's along-route chainage
 * (forwardBearingAlongRoute). Two things used to make it wrong:
 *  1. A 10°-per-GPS-fix slew cap: a 90° corner needs 9 fixes, the car has
 *     already driven 75–125 m by then, so the arrow stayed diagonal.
 *  2. The raw matched chainage could hop forward onto the opposing pass at a
 *     hairpin for a fix or two, flipping the arrow ~110°.
 *
 * This module supplies the arrow-only chainage guard and the tuned constants.
 */

/** Look-ahead used to sample the forward road direction (unchanged: 14 m). */
export const ARROW_LOOK_AHEAD_M = 14
/** Ignore heading changes below this (GPS wobble on straights). */
export const ARROW_DEADBAND_DEG = 3
/**
 * Per-update heading cap. The target is already a continuous function of
 * chainage, so this only has to stop numeric flips; it must NOT throttle real
 * turns (it used to be 10°/fix).
 */
export const ARROW_MAX_STEP_DEG = 180

export type ArrowChainageState = {
  readonly chainageMeters: number
  readonly timestampMs: number
  /** Smoothed along-route speed (m/s). */
  readonly speedMps: number
}

const DEFAULT_SPEED_MPS = 15
const MAX_SPEED_MPS = 40
const GAP_RESET_MS = 8_000
const REBASE_BACKWARD_M = 30
const ADVANCE_SLACK_M = 8
const SPEED_HEADROOM = 1.6

/**
 * Arrow-only guard on the matched chainage:
 *  - never moves backward (small GPS regressions are ignored);
 *  - forward jumps are limited to what the observed speed allows, so a single
 *    bad match onto the opposing pass cannot spin the arrow;
 *  - after a long gap, or a large genuine re-lock (>30 m back), it re-bases.
 * Does NOT alter the HUD km / chainage progress, which stays in the caller.
 */
export function advanceArrowChainage(
  previous: ArrowChainageState | null,
  candidateChainageMeters: number,
  timestampMs: number,
): ArrowChainageState {
  if (!Number.isFinite(candidateChainageMeters) || !Number.isFinite(timestampMs)) {
    return previous ?? { chainageMeters: 0, timestampMs: 0, speedMps: DEFAULT_SPEED_MPS }
  }
  if (!previous) {
    return { chainageMeters: candidateChainageMeters, timestampMs, speedMps: DEFAULT_SPEED_MPS }
  }
  const dtMs = timestampMs - previous.timestampMs
  if (dtMs <= 0) return previous
  if (dtMs > GAP_RESET_MS) {
    return { chainageMeters: candidateChainageMeters, timestampMs, speedMps: previous.speedMps }
  }
  const delta = candidateChainageMeters - previous.chainageMeters
  if (delta < -REBASE_BACKWARD_M) {
    return { chainageMeters: candidateChainageMeters, timestampMs, speedMps: previous.speedMps }
  }
  const dtSec = dtMs / 1000
  const maxAdvance = Math.max(4, previous.speedMps * SPEED_HEADROOM) * dtSec + ADVANCE_SLACK_M
  const advance = Math.min(Math.max(0, delta), maxAdvance)
  const observed = Math.min(MAX_SPEED_MPS, advance / dtSec)
  const speedMps = previous.speedMps * 0.6 + observed * 0.4
  return { chainageMeters: previous.chainageMeters + advance, timestampMs, speedMps }
}

/**
 * Time-based heading slew for the map's per-frame loop. Moves `current` toward
 * `next` (already eased) but never faster than `maxDegPerSecond`, so a new GPS
 * fix at a corner rotates the arrow smoothly instead of snapping in ~0.2 s.
 * Shortest-arc, 0°/360° safe. Frame-rate independent.
 */
export const ARROW_MAX_ROTATION_DEG_PER_S = 240

export function limitHeadingStep(
  currentDeg: number,
  nextDeg: number,
  elapsedMs: number,
  maxDegPerSecond = ARROW_MAX_ROTATION_DEG_PER_S,
): number {
  if (!Number.isFinite(currentDeg)) return ((nextDeg % 360) + 360) % 360
  if (!Number.isFinite(nextDeg)) return currentDeg
  const turn = ((nextDeg - currentDeg + 540) % 360) - 180
  const maxStep = Math.max(0, maxDegPerSecond) * (Math.max(0, elapsedMs) / 1000)
  const step = Math.sign(turn) * Math.min(Math.abs(turn), maxStep)
  return (((currentDeg + step) % 360) + 360) % 360
}

// ---------------------------------------------------------------------------
// Wrong-pass self-correction (arrow only)
//
// Exam routes revisit the same street in opposite directions (gap ~0–1 m), so
// a position alone cannot tell which pass the car is on. If the session's
// chainage sits on the wrong pass, the arrow would face 180° backwards for the
// whole stretch. The real direction of travel (GPS track) is the tie-breaker.
// This only changes the chainage the ARROW heading reads — never HUD km, PIN
// progress, audio or match state.
// ---------------------------------------------------------------------------

type LL = readonly [number, number]
const EARTH_R = 6371008.8
const DEG = Math.PI / 180

function toXY(origin: LL, p: LL): [number, number] {
  return [(p[1] - origin[1]) * DEG * EARTH_R * Math.cos(origin[0] * DEG), (p[0] - origin[0]) * DEG * EARTH_R]
}
function bearingXY(dx: number, dy: number): number {
  return ((Math.atan2(dx, dy) / DEG) + 360) % 360
}
function turnBetween(from: number, to: number): number {
  return ((to - from + 540) % 360) - 180
}

export type RoutePassCandidate = { readonly chainageMeters: number; readonly crossTrackMeters: number }

/** Every distinct pass of the route within `maxCrossTrackMeters` of `position`. */
export function routePassCandidates(
  geometry: PreparedRouteGeometry,
  position: LL,
  maxCrossTrackMeters = 15,
): RoutePassCandidate[] {
  const c = geometry.coordinates
  const cum = geometry.cumulativeMeters
  const raw: RoutePassCandidate[] = []
  for (let i = 0; i < c.length - 1; i += 1) {
    const a = toXY(position, c[i] as LL)
    const b = toXY(position, c[i + 1] as LL)
    const dx = b[0] - a[0]
    const dy = b[1] - a[1]
    const len2 = dx * dx + dy * dy
    const t = len2 > 0 ? Math.max(0, Math.min(1, -(a[0] * dx + a[1] * dy) / len2)) : 0
    const d = Math.hypot(a[0] + dx * t, a[1] + dy * t)
    if (d <= maxCrossTrackMeters) {
      raw.push({ chainageMeters: cum[i] + t * (cum[i + 1] - cum[i]), crossTrackMeters: d })
    }
  }
  raw.sort((x, y) => x.chainageMeters - y.chainageMeters)
  const out: RoutePassCandidate[] = []
  for (const r of raw) {
    const last = out[out.length - 1]
    if (last && r.chainageMeters - last.chainageMeters <= 60) {
      if (r.crossTrackMeters < last.crossTrackMeters) out[out.length - 1] = r
    } else {
      out.push(r)
    }
  }
  return out
}

export type ArrowTrackPoint = { readonly position: LL; readonly timestampMs: number }

export type ArrowTrackerState = {
  readonly chain: ArrowChainageState
  /** true once the arrow follows its own pass instead of the session's chainage. */
  readonly override: boolean
  readonly votes: number
  readonly track: readonly ArrowTrackPoint[]
}

const TRACK_MAX_AGE_MS = 15_000
const TRAVEL_MIN_BASELINE_M = 25
const TRAVEL_MAX_BASELINE_M = 120
const TRAVEL_MAX_DEVIATION_M = 7
const WRONG_PASS_MIN_DISAGREE_DEG = 120
const WRONG_PASS_MAX_CANDIDATE_DEG = 50
const WRONG_PASS_VOTES = 2
const SAME_PASS_M = 60
const MERGE_BACK_M = 40

/** Bearing of straight-ish recent movement (≥25 m baseline), else null. */
export function recentTravelBearing(
  track: readonly ArrowTrackPoint[],
  current: LL,
  minimumBaselineMeters = TRAVEL_MIN_BASELINE_M,
): number | null {
  for (let i = track.length - 1; i >= 0; i -= 1) {
    const [x, y] = toXY(current, track[i].position)
    const dist = Math.hypot(x, y)
    if (dist < minimumBaselineMeters) continue
    if (dist > TRAVEL_MAX_BASELINE_M) return null
    for (let j = i + 1; j < track.length; j += 1) {
      const [px, py] = toXY(current, track[j].position)
      // perpendicular distance of the intermediate fix from the chord
      const dev = Math.abs(px * y - py * x) / dist
      if (dev > TRAVEL_MAX_DEVIATION_M) return null
    }
    return bearingXY(-x, -y)
  }
  return null
}

// ---------------------------------------------------------------------------
// Turn entry (arrow only)
//
// Where the two legs of a U-turn run side by side (the Alazani finish: both
// carriageways merge at the KML apex), the matcher can place the car on the
// return leg while it is still driving up the approach. The arrow then points
// back down the road the car is driving up; on Route 2 the wrong-pass check below
// even moved it onto the START run (same line through the apex) — the arrow ran on
// north and swung back, as if reversing. If the arrow's own pass, just behind it,
// lies on the car and runs the way the car is driving, the arrow stays there.
// ---------------------------------------------------------------------------
const TURN_ENTRY_BEHIND_M = 60
const TURN_ENTRY_MAX_CROSS_TRACK_M = 4
/** Same, when a moving GPS course disagrees with the arrow (m). */
const TURN_ENTRY_GPS_MAX_CROSS_TRACK_M = 12
const TURN_ENTRY_MIN_GAIN_M = 5
const TURN_ENTRY_MAX_TRAVEL_DIFF_DEG = 50
const TURN_ENTRY_MIN_DISAGREE_DEG = 90

const TURN_ENTRY_CHORD_M = 25
/** GPS course this far from the arrow = the arrow ran ahead of the car (below: it follows the turn). */
const TURN_ENTRY_GPS_DISAGREE_DEG = 45
/** GPS course is trusted from this speed (m/s). */
const TURN_ENTRY_GPS_MIN_SPEED_MPS = 3
/** Below this GPS speed (m/s) the car is stopped: the arrow holds still. */
const ARROW_STOPPED_SPEED_MPS = 1
/** An override whose route point is this far from the GPS fix is released (m). */
const OVERRIDE_RELEASE_GAP_M = 30

/** Straight-line bearing of the route from chainage `fromM` to `toM` (null if too short). */
function routeChordBearing(geometry: PreparedRouteGeometry, fromM: number, toM: number): number | null {
  const from = Math.max(0, fromM)
  const to = Math.min(geometry.totalLengthMeters, toM)
  if (to - from < 5) return null
  const a = positionAtChainageMeters(geometry, from)
  const b = positionAtChainageMeters(geometry, to)
  if (!a || !b) return null
  const [x, y] = toXY([a[0], a[1]], [b[0], b[1]])
  if (Math.hypot(x, y) < 5) return null
  return bearingXY(x, y)
}

/** Nearest point of the route to `position` with chainage in [fromM, toM]. */
function projectWithinChainage(
  geometry: PreparedRouteGeometry,
  position: LL,
  fromM: number,
  toM: number,
): RoutePassCandidate | null {
  const c = geometry.coordinates
  const cum = geometry.cumulativeMeters
  let best: RoutePassCandidate | null = null
  for (let i = 0; i < c.length - 1; i += 1) {
    if (cum[i + 1] < fromM || cum[i] > toM) continue
    const a = toXY(position, c[i] as LL)
    const b = toXY(position, c[i + 1] as LL)
    const dx = b[0] - a[0]
    const dy = b[1] - a[1]
    const len = cum[i + 1] - cum[i]
    const len2 = dx * dx + dy * dy
    const tMin = len > 0 ? Math.max(0, (fromM - cum[i]) / len) : 0
    const tMax = len > 0 ? Math.min(1, (toM - cum[i]) / len) : 1
    const t = len2 > 0 ? Math.max(tMin, Math.min(tMax, -(a[0] * dx + a[1] * dy) / len2)) : tMin
    const d = Math.hypot(a[0] + dx * t, a[1] + dy * t)
    if (!best || d < best.crossTrackMeters) best = { chainageMeters: cum[i] + t * len, crossTrackMeters: d }
  }
  return best
}

/** Own-pass chainage just behind the arrow that the car is actually on, or null. */
export function turnEntryChainage(
  geometry: PreparedRouteGeometry,
  position: LL,
  track: readonly ArrowTrackPoint[],
  arrowChainageMeters: number,
  /** Trustworthy GPS course of this fix (moving), if any. */
  gpsCourseDegrees: number | null = null,
): number | null {
  const travel = recentTravelBearing(track, position)
  if (travel == null) return null
  const here = forwardBearingAlongRoute(geometry, arrowChainageMeters, ARROW_LOOK_AHEAD_M)
  if (here == null) return null
  if (gpsCourseDegrees != null) {
    // A moving phone's own course is the best direction signal. Agreeing with the
    // arrow (mid-turn, while the 25 m baseline still points the old way): the arrow
    // is right — never pull it back (Route 2 finish U-turn at 45 km/h). Clearly
    // disagreeing: the match ran ahead onto the turn apex before the car turned
    // (Route 3 finish at 25 km/h showed 15° → 307° → 7°) — pull back.
    if (Math.abs(turnBetween(here, gpsCourseDegrees)) < TURN_ENTRY_GPS_DISAGREE_DEG) return null
  } else if (Math.abs(turnBetween(here, travel)) < TURN_ENTRY_MIN_DISAGREE_DEG) {
    return null
  }
  const at = positionAtChainageMeters(geometry, arrowChainageMeters)
  if (!at) return null
  const [ax, ay] = toXY(position, [at[0], at[1]])
  const arrowGapMeters = Math.hypot(ax, ay)
  const behind = projectWithinChainage(geometry, position, arrowChainageMeters - TURN_ENTRY_BEHIND_M, arrowChainageMeters - 1)
  // With a moving GPS course that clearly disagrees with the arrow, the course is the
  // evidence; the fix itself may sit a few metres off (Route 2 finish U-turn, seed
  // 2000: 9.7 m accuracy, match 8 m into the apex → arrow 275° while driving 23°).
  const maxCrossTrack = gpsCourseDegrees != null ? TURN_ENTRY_GPS_MAX_CROSS_TRACK_M : TURN_ENTRY_MAX_CROSS_TRACK_M
  if (!behind || behind.crossTrackMeters > maxCrossTrack) return null
  if (arrowGapMeters < behind.crossTrackMeters + TURN_ENTRY_MIN_GAIN_M) return null
  const b = forwardBearingAlongRoute(geometry, behind.chainageMeters, ARROW_LOOK_AHEAD_M)
  if (b == null || Math.abs(turnBetween(b, travel)) >= TURN_ENTRY_MAX_TRAVEL_DIFF_DEG) return null
  if (gpsCourseDegrees != null && Math.abs(turnBetween(b, gpsCourseDegrees)) >= TURN_ENTRY_MAX_TRAVEL_DIFF_DEG) return null
  return behind.chainageMeters
}

/** Chainage of the other pass whose direction matches the car's real travel, or null. */
export function detectWrongPassChainage(
  geometry: PreparedRouteGeometry,
  position: LL,
  track: readonly ArrowTrackPoint[],
  arrowChainageMeters: number,
  aggressive = false,
  /** Trustworthy GPS course of this fix (moving), if any. */
  gpsCourseDegrees: number | null = null,
): number | null {
  const travel = recentTravelBearing(
    track,
    position,
    aggressive ? 12 : TRAVEL_MIN_BASELINE_M,
  )
  if (travel == null) return null
  const here = forwardBearingAlongRoute(geometry, arrowChainageMeters, ARROW_LOOK_AHEAD_M)
  if (here == null || Math.abs(turnBetween(here, travel)) < WRONG_PASS_MIN_DISAGREE_DEG) return null
  // A moving phone's own course agreeing with the arrow's pass: the arrow is on the
  // right pass, even if the older GPS track (still the approach of a U-turn) says
  // otherwise. Route 2 finish U-turn (weak GPS): the 25 m track still ran ~26° while
  // the car already drove 225° → the arrow jumped onto the START run (602 m, 15°).
  if (gpsCourseDegrees != null && Math.abs(turnBetween(here, gpsCourseDegrees)) < TURN_ENTRY_GPS_DISAGREE_DEG) {
    return null
  }
  // Just through a sharp turn the recent GPS track is still mostly the approach.
  // If the arrow's own pass just BEHIND it explains that track, it is the right pass
  // (otherwise Route 2's start run, the same line through the finish apex, "wins").
  const behind = routeChordBearing(geometry, arrowChainageMeters - TURN_ENTRY_CHORD_M, arrowChainageMeters - 2)
  if (behind != null && Math.abs(turnBetween(behind, travel)) < WRONG_PASS_MAX_CANDIDATE_DEG) return null
  let best: { ch: number; diff: number } | null = null
  for (const cand of routePassCandidates(geometry, position, 15)) {
    if (Math.abs(cand.chainageMeters - arrowChainageMeters) <= SAME_PASS_M) continue
    const b = forwardBearingAlongRoute(geometry, cand.chainageMeters, ARROW_LOOK_AHEAD_M)
    if (b == null) continue
    const diff = Math.abs(turnBetween(b, travel))
    // The other pass must also run the way the phone is moving now.
    if (gpsCourseDegrees != null && Math.abs(turnBetween(b, gpsCourseDegrees)) >= WRONG_PASS_MAX_CANDIDATE_DEG) continue
    if (diff < WRONG_PASS_MAX_CANDIDATE_DEG && (!best || diff < best.diff)) best = { ch: cand.chainageMeters, diff }
  }
  return best ? best.ch : null
}

/**
 * One GPS fix of arrow-only chainage tracking. Normal mode follows the session's
 * matched chainage (guarded). If the car's real direction of travel disagrees
 * with the arrow's pass on two consecutive fixes and another pass of the same
 * road agrees, the arrow switches pass and tracks it by local projection until
 * the session's chainage agrees again.
 */
export function stepArrowTracker(
  state: ArrowTrackerState | null,
  input: {
    readonly geometry: PreparedRouteGeometry
    readonly position: LL
    readonly matchedChainageMeters: number | null
    readonly timestampMs: number
    readonly aggressiveSelfCorrection?: boolean
    /** Raw GPS course and speed of this fix (optional). */
    readonly gpsHeadingDegrees?: number | null
    readonly gpsSpeedMps?: number | null
  },
): ArrowTrackerState | null {
  const { geometry, position, matchedChainageMeters, timestampMs, aggressiveSelfCorrection = false } = input
  // Standing still (traffic stop): GPS jitter is not travel. Freeze the arrow —
  // no chain moves, no pass switches, no jitter in the travel track. A stop right
  // before the finish U-turn otherwise flipped it 241° ↔ 4° (realistic GPS drive).
  if (
    state?.chain &&
    input.gpsSpeedMps != null &&
    Number.isFinite(input.gpsSpeedMps) &&
    input.gpsSpeedMps < ARROW_STOPPED_SPEED_MPS
  ) {
    return state
  }
  const gpsCourse =
    input.gpsHeadingDegrees != null &&
    Number.isFinite(input.gpsHeadingDegrees) &&
    (input.gpsSpeedMps ?? 0) >= TURN_ENTRY_GPS_MIN_SPEED_MPS
      ? input.gpsHeadingDegrees
      : null
  const track = [...(state?.track ?? []), { position, timestampMs }]
    .filter((p) => timestampMs - p.timestampMs <= TRACK_MAX_AGE_MS)
    .slice(-20)
  const hasMatch = matchedChainageMeters != null && Number.isFinite(matchedChainageMeters)
  let chain = state?.chain ?? null
  let override = state?.override ?? false
  let votes = state?.votes ?? 0

  if (!chain) {
    if (!hasMatch) return null
    chain = advanceArrowChainage(null, matchedChainageMeters as number, timestampMs)
    return { chain, override: false, votes: 0, track }
  }

  if (override) {
    const dtSec = Math.max(0, (timestampMs - chain.timestampMs) / 1000)
    const expected = chain.chainageMeters + chain.speedMps * dtSec
    const window = 40 + chain.speedMps * dtSec * 1.5
    let local: RoutePassCandidate | null = null
    for (const cand of routePassCandidates(geometry, position, 15)) {
      if (Math.abs(cand.chainageMeters - expected) > window) continue
      if (!local || Math.abs(cand.chainageMeters - expected) < Math.abs(local.chainageMeters - expected)) local = cand
    }
    if (local) chain = advanceArrowChainage(chain, local.chainageMeters, timestampMs)
    if (hasMatch && Math.abs((matchedChainageMeters as number) - chain.chainageMeters) <= MERGE_BACK_M) {
      override = false
    }
    // Safety release: the overriding pass must stay with the car. Where two passes
    // share a road (Route 2 start run = finish approach) the override can pick the
    // other pass; once the roads part, its point runs away from the GPS and the
    // arrow froze on it for the rest of the route (realistic GPS drive, seed 2000:
    // Route 2 arrow stuck at 15° from 0.7 km). Back to the matched progress.
    if (override && hasMatch) {
      const at = positionAtChainageMeters(geometry, chain.chainageMeters)
      const gapMeters = at ? Math.hypot(...toXY(position, [at[0], at[1]])) : Number.POSITIVE_INFINITY
      if (gapMeters > OVERRIDE_RELEASE_GAP_M) {
        return {
          chain: advanceArrowChainage(null, matchedChainageMeters as number, timestampMs),
          override: false,
          votes: 0,
          track,
        }
      }
    }
    return { chain, override, votes: 0, track }
  }

  if (hasMatch) chain = advanceArrowChainage(chain, matchedChainageMeters as number, timestampMs)
  const entry = turnEntryChainage(geometry, position, track, chain.chainageMeters, gpsCourse)
  if (entry != null) chain = { ...chain, chainageMeters: entry }
  const wrong = detectWrongPassChainage(
    geometry,
    position,
    track,
    chain.chainageMeters,
    aggressiveSelfCorrection,
    gpsCourse,
  )
  votes = wrong != null ? votes + 1 : 0
  const requiredVotes = aggressiveSelfCorrection ? 1 : WRONG_PASS_VOTES
  if (wrong != null && votes >= requiredVotes) {
    chain = { chainageMeters: wrong, timestampMs, speedMps: chain.speedMps }
    return { chain, override: true, votes: 0, track }
  }
  return { chain, override, votes, track }
}

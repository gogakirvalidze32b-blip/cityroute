/**
 * Realistic car + phone GPS simulation (test-only).
 *
 * Unlike route-replay.ts (constant speed, white noise), this models how a phone
 * in a moving car actually reports GPS:
 *  - speed: cruise target, limited by road curvature (lateral 2.5 m/s²), smooth
 *    acceleration (1.6 m/s²) and braking (2.4 m/s²), pull-away from rest,
 *    traffic stops (car stationary for N s), stop at the finish;
 *  - position error: correlated drift (Gauss–Markov, τ = 12 s) + small white noise
 *    + occasional multipath spikes (with a worse reported accuracy);
 *  - timing: receiver latency (the position is from 0.3–0.9 s before delivery),
 *    irregular update interval (±15 %), dropped fixes and short GPS gaps;
 *  - reported heading/speed: course over ground with noise; heading null and
 *    position wandering while stationary, like real devices.
 */
import type { GpsPosition } from '@/lib/gps'
import {
  forwardBearingAlongRoute,
  positionAtChainageMeters,
  type PreparedRouteGeometry,
} from '@/lib/pure-route-geometry'
import { createRng } from './route-replay'

export type DriveProfile = {
  readonly id: string
  readonly description: string
  /** Cruise speed on straights (m/s). */
  readonly cruiseMps: number
  /** Nominal GPS interval (ms). */
  readonly intervalMs: number
  /** Correlated drift sigma (m). */
  readonly driftMeters: number
  /** Probability a fix is dropped. */
  readonly dropRate: number
  /** Probability per fix that a 2–4 s GPS gap starts. */
  readonly gapRate: number
  /** Probability of a multipath spike (12–20 m off). */
  readonly spikeRate: number
  /** Number of traffic stops along the route. */
  readonly trafficStops: number
  readonly seed: number
}

export type RealisticFix = GpsPosition & {
  readonly truthChainageMeters: number
  readonly truthSpeedMps: number
  /** Wall-clock time the fix is delivered to the app (ms). */
  readonly deliveredAtMs: number
}

const M_PER_DEG_LAT = 111_320
const LATERAL_ACCEL = 2.5
const ACCEL = 1.6
const DECEL = 2.4

function gaussian(rng: () => number): number {
  const u = Math.max(1e-12, rng())
  const v = rng()
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
}

function turnRad(a: number, b: number): number {
  return (Math.abs(((b - a + 540) % 360) - 180) * Math.PI) / 180
}

/** Curvature-limited speed on a 1 m grid. */
function speedLimitProfile(geometry: PreparedRouteGeometry, cruise: number): number[] {
  const n = Math.floor(geometry.totalLengthMeters)
  const limit: number[] = new Array(n + 1)
  for (let s = 0; s <= n; s += 1) {
    const before = forwardBearingAlongRoute(geometry, Math.max(0, s - 12), 10)
    const after = forwardBearingAlongRoute(geometry, Math.min(n - 1, s + 2), 10)
    let v = cruise
    if (before != null && after != null) {
      const angle = turnRad(before, after)
      if (angle > 0.05) {
        const radius = 14 / angle
        v = Math.min(cruise, Math.max(2.5, Math.sqrt(LATERAL_ACCEL * radius)))
      }
    }
    limit[s] = v
  }
  return limit
}

export function synthesizeRealisticDrive(
  geometry: PreparedRouteGeometry,
  profile: DriveProfile,
  options: { readonly startTimestampMs: number; readonly startDwellS?: number },
): RealisticFix[] {
  const rng = createRng(profile.seed)
  const n = Math.floor(geometry.totalLengthMeters)
  const v = speedLimitProfile(geometry, profile.cruiseMps)
  v[0] = 0
  v[n] = 0
  // Traffic stops at pseudo-random places (not in the first/last 300 m).
  const stops = new Map<number, number>()
  for (let k = 0; k < profile.trafficStops; k += 1) {
    const at = Math.floor(300 + rng() * (n - 600))
    stops.set(at, 8 + Math.floor(rng() * 14))
    v[at] = 0
  }
  for (let s = 1; s <= n; s += 1) v[s] = Math.min(v[s]!, Math.sqrt(v[s - 1]! ** 2 + 2 * ACCEL))
  for (let s = n - 1; s >= 0; s -= 1) v[s] = Math.min(v[s]!, Math.sqrt(v[s + 1]! ** 2 + 2 * DECEL))
  // Time at each grid metre (dwell inserted after stops).
  const t: number[] = new Array(n + 1)
  t[0] = options.startDwellS ?? 6
  for (let s = 1; s <= n; s += 1) {
    const mean = Math.max(0.35, (v[s - 1]! + v[s]!) / 2)
    t[s] = t[s - 1]! + 1 / mean + (stops.get(s - 1) ?? 0)
  }
  const endTime = t[n]! + 4
  const truthAt = (time: number): { s: number; speed: number } => {
    if (time <= t[0]!) return { s: 0, speed: 0 }
    if (time >= t[n]!) return { s: n, speed: 0 }
    let lo = 0
    let hi = n
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1
      if (t[mid]! <= time) lo = mid
      else hi = mid
    }
    const dwell = stops.get(lo) ?? 0
    const moveStart = t[lo]! + dwell
    if (time < moveStart) return { s: lo, speed: 0 }
    const frac = Math.min(1, (time - moveStart) / Math.max(1e-6, t[hi]! - moveStart))
    return { s: lo + frac, speed: v[lo]! + (v[hi]! - v[lo]!) * frac }
  }

  const fixes: RealisticFix[] = []
  let driftN = 0
  let driftE = 0
  let lastT = 0
  let gapUntil = -1
  const tau = 12
  for (let time = 1; time <= endTime; time += (profile.intervalMs / 1000) * (0.85 + rng() * 0.3)) {
    const dt = time - lastT
    lastT = time
    const decay = Math.exp(-dt / tau)
    const kick = profile.driftMeters * Math.sqrt(1 - decay * decay)
    driftN = driftN * decay + kick * gaussian(rng)
    driftE = driftE * decay + kick * gaussian(rng)
    if (time < gapUntil) continue
    if (rng() < profile.gapRate) {
      gapUntil = time + 2 + rng() * 2
      continue
    }
    if (rng() < profile.dropRate) continue
    const latency = 0.3 + rng() * 0.6
    const measured = time - latency
    const truth = truthAt(measured)
    const at = positionAtChainageMeters(geometry, truth.s)
    if (!at) continue
    let errN = driftN + gaussian(rng) * 1.0
    let errE = driftE + gaussian(rng) * 1.0
    let accuracy = 4 + Math.abs(gaussian(rng)) * 3
    if (rng() < profile.spikeRate) {
      const angle = rng() * Math.PI * 2
      const size = 12 + rng() * 8
      errN += Math.cos(angle) * size
      errE += Math.sin(angle) * size
      accuracy = 15 + rng() * 10
    }
    const lat = at[0] + errN / M_PER_DEG_LAT
    const lng = at[1] + errE / (M_PER_DEG_LAT * Math.cos((at[0] * Math.PI) / 180))
    const course = forwardBearingAlongRoute(geometry, truth.s, 5)
    const moving = truth.speed > 1.2
    fixes.push({
      lat,
      lng,
      accuracy: Math.round(accuracy * 10) / 10,
      heading: moving && course != null ? (course + gaussian(rng) * 4 + 360) % 360 : null,
      speed: moving ? Math.max(0, truth.speed + gaussian(rng) * 0.3) : Math.abs(gaussian(rng) * 0.15),
      timestamp: options.startTimestampMs + Math.round(measured * 1000),
      truthChainageMeters: truth.s,
      truthSpeedMps: truth.speed,
      deliveredAtMs: options.startTimestampMs + Math.round(time * 1000),
    })
  }
  return fixes
}

export const REALISTIC_PROFILES: readonly DriveProfile[] = [
  {
    id: 'slow-city',
    description: 'Slow: cruise 25 km/h, 1 Hz, 3 m drift, 3 traffic stops',
    cruiseMps: 6.9, intervalMs: 1000, driftMeters: 3, dropRate: 0.03, gapRate: 0.003, spikeRate: 0.004, trafficStops: 3, seed: 101,
  },
  {
    id: 'medium',
    description: 'Medium: cruise 45 km/h, 1 Hz, 4 m drift, 2 traffic stops',
    cruiseMps: 12.5, intervalMs: 1000, driftMeters: 4, dropRate: 0.05, gapRate: 0.005, spikeRate: 0.006, trafficStops: 2, seed: 202,
  },
  {
    id: 'fast',
    description: 'Fast: cruise 70 km/h, 1 Hz, 4 m drift, 1 traffic stop',
    cruiseMps: 19.4, intervalMs: 1000, driftMeters: 4, dropRate: 0.05, gapRate: 0.005, spikeRate: 0.006, trafficStops: 1, seed: 303,
  },
  {
    id: 'fast-degraded',
    description: 'Fast, weak phone GPS: 70 km/h, ~1.5 s fixes, 6 m drift, 10 % drops, gaps, spikes',
    cruiseMps: 19.4, intervalMs: 1500, driftMeters: 6, dropRate: 0.1, gapRate: 0.012, spikeRate: 0.015, trafficStops: 1, seed: 404,
  },
]

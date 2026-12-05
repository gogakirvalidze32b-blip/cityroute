import { describe, expect, it } from 'vitest'
import { TELAVI_ROUTES_FALLBACK } from '@/data/telavi-routes'
import { ARROW_LOOK_AHEAD_M, detectWrongPassChainage, stepArrowTracker, type ArrowTrackerState } from '@/lib/arrow-heading'
import { examRouteLine } from '@/lib/pin-route-line'
import { forwardBearingAlongRoute, positionAtChainageMeters, prepareRouteGeometry } from '@/lib/pure-route-geometry'

/** 2026-12-05 realistic GPS drive: arrow safety rules. */
const route = TELAVI_ROUTES_FALLBACK.find((item) => item.slug === 'route-2')!
const pins = [...route.pins].sort((a, b) => a.sort_order - b.sort_order)
const geometry = prepareRouteGeometry('route-2', examRouteLine('route-2', pins))
const at = (ch: number): [number, number] => {
  const p = positionAtChainageMeters(geometry, ch)!
  return [p[0], p[1]]
}

describe('arrow tracker safety', () => {
  it('holds still while the car is stopped (GPS jitter is not travel)', () => {
    let state: ArrowTrackerState | null = null
    for (let i = 0; i < 6; i += 1) {
      state = stepArrowTracker(state, { geometry, position: at(1000 + i * 10), matchedChainageMeters: 1000 + i * 10, timestampMs: 1_000 + i * 1000, gpsSpeedMps: 10 })
    }
    const before = state!.chain.chainageMeters
    for (let i = 0; i < 5; i += 1) {
      const jitter = at(1050 + (i % 2 ? 6 : -6))
      state = stepArrowTracker(state, { geometry, position: jitter, matchedChainageMeters: 1052, timestampMs: 7_000 + i * 1000, gpsSpeedMps: 0.2, gpsHeadingDegrees: null })
    }
    expect(state!.chain.chainageMeters).toBe(before)
  })

  it('releases an override whose pass ran away from the car (shared road, then roads part)', () => {
    // Route 2: the arrow was overriding onto the FINISH pass (~8727 m) while the car
    // drove the START run (~700 m) after the shared stretch.
    const stuck: ArrowTrackerState = {
      chain: { chainageMeters: 8727, timestampMs: 1_000, speedMps: 0 },
      override: true,
      votes: 0,
      track: [],
    }
    const next = stepArrowTracker(stuck, { geometry, position: at(700), matchedChainageMeters: 700, timestampMs: 2_000, gpsSpeedMps: 12 })
    expect(next!.override).toBe(false)
    expect(Math.abs(next!.chain.chainageMeters - 700)).toBeLessThan(15)
  })

  it('finish U-turn: a moving GPS course that agrees with the arrow blocks a jump onto the start run', () => {
    // Weak GPS through the Route 2 finish U-turn: the recent 25 m track still runs
    // up the approach (~26°) while the car already drives the return leg (~225°).
    // The start run (~600 m, ~15°) shares that road and "matches" the old track.
    // Real fixes from the realistic drive (Route 2, fast-degraded, seed 0):
    // lat, lng, timestamp, GPS course, GPS speed, matched chainage.
    const fixes: Array<[number, number, number, number, number, number]> = [
      [41.93360814392908, 45.477989442212035, 1800000549288, 25.1, 19.3, 8667],
      [41.933772692282396, 45.478174126716674, 1800000550692, 23.6, 16.23, 8690],
      [41.93398811247116, 45.47824369336009, 1800000552032, 23.1, 13.07, 8715],
      [41.93411218937967, 45.478254743492634, 1800000554095, 19.0, 8.2, 8729],
      [41.93415612028213, 45.47826108493373, 1800000555593, 309.7, 4.44, 8757],
      [41.93418540283737, 45.478232977045295, 1800000557090, 225.2, 3.39, 8756],
    ]
    const drive = (useCourse: boolean) => {
      let state: ArrowTrackerState | null = null
      for (const [lat, lng, timestampMs, course, speed, matched] of fixes) {
        state = stepArrowTracker(state, {
          geometry,
          position: [lat, lng],
          matchedChainageMeters: matched,
          timestampMs,
          gpsHeadingDegrees: useCourse ? course : null,
          gpsSpeedMps: speed,
        })
      }
      return state!
    }
    const blind = drive(false)
    expect(blind.chain.chainageMeters, 'the hazard: track-only direction picks the start run').toBeLessThan(1000)
    const fixed = drive(true)
    expect(fixed.override).toBe(false)
    expect(fixed.chain.chainageMeters).toBeGreaterThan(8700)
    // And the wrong-pass check itself declines while the phone's course agrees with the arrow.
    const track = fixes.slice(0, 5).map(([lat, lng, timestampMs]) => ({ position: [lat, lng] as [number, number], timestampMs }))
    expect(detectWrongPassChainage(geometry, [fixes[5]![0], fixes[5]![1]], track, 8757, false, 225.2)).toBeNull()
  })

  it('finish U-turn: a match that ran into the apex is pulled back while the GPS course still runs up the approach', () => {
    // Realistic drive, Route 2 fast, seed 2000. At 8736 m (course 23°, 7.4 m/s,
    // accuracy 9.7 m) the match jumped to 8744 m inside the apex → arrow showed 275°,
    // then 11°, then 220° (a 99° swing back). The arrow must not leave the approach
    // before the car turns, and must follow the turn afterwards without swinging back.
    const fixes: Array<[number, number, number, number, number, number]> = [
      [41.93385518889761, 45.47827806889545, 1800000549279, 22.4, 14.78, 8703],
      [41.93398518794003, 45.47835220020102, 1800000550557, 25.6, 11.65, 8718],
      [41.93408942282633, 45.47836656340139, 1800000551650, 19.1, 9.27, 8729],
      [41.93411470752352, 45.47837908203182, 1800000552425, 23.2, 7.36, 8744],
      [41.93412443364973, 45.47837973680131, 1800000552983, 3.9, 6.0, 8745],
      [41.93416916574798, 45.478327285199306, 1800000554571, 232.2, 4.14, 8752],
      [41.934174078615385, 45.47831033027331, 1800000555132, 215.7, 3.39, 8752],
      [41.93415308527479, 45.478219048336015, 1800000556309, 216.7, 4.36, 8759],
      [41.93415110422947, 45.47823945047623, 1800000557275, 227.8, 5.09, 8758],
      [41.93408823198086, 45.478162557866256, 1800000558240, 209.6, 7.16, 8768],
    ]
    let state: ArrowTrackerState | null = null
    const headings: number[] = []
    for (const [lat, lng, timestampMs, course, speed, matched] of fixes) {
      state = stepArrowTracker(state, {
        geometry,
        position: [lat, lng],
        matchedChainageMeters: matched,
        timestampMs,
        gpsHeadingDegrees: course,
        gpsSpeedMps: speed,
      })
      headings.push(forwardBearingAlongRoute(geometry, state!.chain.chainageMeters, ARROW_LOOK_AHEAD_M)!)
    }
    const diff = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180)
    // Before the turn (course ~4–26°): the arrow stays within 45° of the course.
    for (let i = 0; i < 5; i += 1) expect(diff(headings[i]!, fixes[i]![3]), `fix ${i}`).toBeLessThan(45)
    // After the turn: follows the return leg (~207–232°).
    for (let i = 5; i < fixes.length; i += 1) expect(diff(headings[i]!, fixes[i]![3]), `fix ${i}`).toBeLessThan(45)
  })
})

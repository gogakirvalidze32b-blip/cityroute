import { describe, expect, it } from 'vitest'
import { TELAVI_ROUTES_FALLBACK } from '@/data/telavi-routes'
import { ARROW_LOOK_AHEAD_M, stepArrowTracker, type ArrowTrackerState } from '@/lib/arrow-heading'
import { examRouteLine } from '@/lib/pin-route-line'
import pinChainage from '@/data/pin-chainage.json'
import { forwardBearingAlongRoute, positionAtChainageMeters, prepareRouteGeometry } from '@/lib/pure-route-geometry'

/**
 * 2026-12-06 — Route 2, after PIN 2 ("turn left"): the route U-turns through the
 * median crossover (entry carriageway ~206°, crossover ~114°, second carriageway
 * ~26°). A Route 2-only special case held the arrow at 206° through the whole
 * crossover and then spun it ~180° within 18 m: while the car crossed, the arrow
 * pointed back down the road it came from.
 */
const route = TELAVI_ROUTES_FALLBACK.find((item) => item.slug === 'route-2')!
const pins = [...route.pins].sort((a, b) => a.sort_order - b.sort_order)
const geometry = prepareRouteGeometry('route-2', examRouteLine('route-2', pins))
// Official PIN kilometres (both carriageways are ~18 m apart, so a nearest-point
// projection of PIN 3 would land on the wrong one).
const officialChainage = (order: number) =>
  (pinChainage as Record<string, { pins: Array<{ sort_order: number; chainage_m: number }> }>)['route-2'].pins.find(
    (pin) => pin.sort_order === order,
  )!.chainage_m
const pin2 = officialChainage(2)
const pin3 = officialChainage(3)

const angle = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180)
const signedTurn = (from: number, to: number) => ((to - from + 540) % 360) - 180
/** Direction the car actually drives at this chainage (1 m chord). */
function travelBearing(ch: number) {
  const a = positionAtChainageMeters(geometry, ch)!
  const b = positionAtChainageMeters(geometry, ch + 1)!
  const y = (b[1] - a[1]) * Math.cos((a[0] * Math.PI) / 180)
  return ((Math.atan2(y, b[0] - a[0]) * 180) / Math.PI + 360) % 360
}

describe('Route 2 PIN 2 → crossover U-turn arrow', () => {
  it('PIN 2 and PIN 3 sit on opposite carriageways around the crossover', () => {
    expect(pin2).toBeGreaterThan(90)
    expect(pin3).toBeGreaterThan(pin2 + 40)
    expect(angle(travelBearing(pin2), travelBearing(pin3))).toBeGreaterThan(150)
  })

  it('arrow never points back against the travel direction through the crossover', () => {
    let worst = 0
    for (let ch = pin2 - 30; ch <= pin3 + 20; ch += 1) {
      const arrow = forwardBearingAlongRoute(geometry, ch, ARROW_LOOK_AHEAD_M)!
      worst = Math.max(worst, angle(arrow, travelBearing(ch)))
    }
    // Turn anticipation is fine; reversed (> 90°) is the bug.
    expect(worst).toBeLessThan(60)
  })

  it('arrow turns smoothly and to the LEFT (no spin, no right-hand swing)', () => {
    let prev = forwardBearingAlongRoute(geometry, pin2, ARROW_LOOK_AHEAD_M)!
    let total = 0
    let maxStep = 0
    for (let ch = pin2 + 1; ch <= pin3; ch += 1) {
      const next = forwardBearingAlongRoute(geometry, ch, ARROW_LOOK_AHEAD_M)!
      const turn = signedTurn(prev, next)
      expect(turn).toBeLessThanOrEqual(1) // never turns right
      maxStep = Math.max(maxStep, Math.abs(turn))
      total += turn
      prev = next
    }
    expect(maxStep).toBeLessThan(8) // per metre (old code: 15°/m)
    expect(total).toBeLessThan(-150)
    expect(total).toBeGreaterThan(-210)
  })

  it('live arrow tracker follows the car through the crossover at 20 and 45 km/h', () => {
    for (const speed of [5.6, 12.5]) {
      let state: ArrowTrackerState | null = null
      let worst = 0
      let t = 0
      for (let ch = pin2 - 40; ch <= pin3 + 30; ch += speed) {
        const position = positionAtChainageMeters(geometry, ch)!
        t += 1000
        state = stepArrowTracker(state, {
          geometry,
          position: [position[0], position[1]],
          matchedChainageMeters: ch,
          timestampMs: t,
          gpsHeadingDegrees: travelBearing(ch),
          gpsSpeedMps: speed,
        })
        const arrow = forwardBearingAlongRoute(geometry, state!.chain.chainageMeters, ARROW_LOOK_AHEAD_M)!
        if (ch > pin2 - 20) worst = Math.max(worst, angle(arrow, travelBearing(ch)))
      }
      expect(worst, `speed ${speed}`).toBeLessThan(90)
    }
  })
})

import { describe, expect, it } from 'vitest'
import { chainagePinsForRoute } from '@/data/pin-chainage'
import { TELAVI_ROUTES_FALLBACK } from '@/data/telavi-routes'
import type { ChainagePin } from '@/lib/pin-chainage-trigger'
import { examRouteLine } from '@/lib/pin-route-line'
import { matchGpsPosition, prepareRouteGeometry } from '@/lib/pure-route-geometry'
import { RELOCK_BEHIND_HANDLED_M, route2ColdRelockWindow } from '@/lib/route-2-finish-relock'
import { FINISH_UTURN_TIP } from '@/test/migration-baseline/intended-changes'

/** Same matcher options as ExamDriveSession's audio route match. */
const OPTIONS = {
  nowMs: 1010,
  maxGpsAgeMs: 15_000,
  maxAccuracyMeters: 30,
  maxCrossTrackMeters: 30,
  maxSpeedMetersPerSecond: 55,
  stationaryThresholdMeters: 2,
  ambiguityToleranceMeters: 5,
  ambiguitySeparationMeters: 100,
}

function load(slug: 'route-1' | 'route-2') {
  const route = TELAVI_ROUTES_FALLBACK.find((item) => item.slug === slug)!
  const pins = [...route.pins].sort((a, b) => a.sort_order - b.sort_order)
  const geometry = prepareRouteGeometry(slug, examRouteLine(slug, pins))
  const table = chainagePinsForRoute(slug, pins)
  if ('reason' in table) throw new Error(table.reason)
  return { pins, geometry, chainagePins: table.pins as ChainagePin[] }
}

/** Every 1 m point within `radius` m of the KML apex (where cars actually turn). */
function aroundApex(radius: number): Array<[number, number]> {
  const out: Array<[number, number]> = []
  for (let dn = -radius; dn <= radius; dn++) {
    for (let de = -radius; de <= radius; de++) {
      if (Math.hypot(dn, de) <= radius) out.push([FINISH_UTURN_TIP[0] + dn / 111_320, FINISH_UTURN_TIP[1] + de / 82_800])
    }
  }
  return out
}

describe('Route 2 finish: a cold GPS re-lock never lands on its own start run', () => {
  const { geometry, chainagePins } = load('route-2')
  const startRunEnd = 2000 // Route 2's start run through the apex is at ~0.4–0.7 km
  const handledThrough = (order: number) => new Set(chainagePins.filter((pin) => pin.sortOrder <= order).map((pin) => pin.sortOrder))

  it('reproduces the problem without the window: a fix at the apex matched the START run', () => {
    const match = matchGpsPosition(geometry, { position: [...FINISH_UTURN_TIP], accuracyMeters: 8, timestampMs: 1000, headingDegrees: null }, null, OPTIONS)
    expect(match.accepted).toBe(true)
    expect(match.projection!.chainageMeters).toBeLessThan(startRunEnd)
  })

  it('with PINs 1–25 handled, every fix within 6 m of the apex re-locks on the finish', () => {
    const window = route2ColdRelockWindow('route-2', handledThrough(25), chainagePins, geometry.totalLengthMeters)!
    expect(window).not.toBeNull()
    const pin25 = chainagePins.find((pin) => pin.sortOrder === 25)!
    expect(window.expectedChainageMeters - window.expectedChainageWindowMeters).toBeCloseTo(pin25.chainageMeters - RELOCK_BEHIND_HANDLED_M, 6)
    expect(window.expectedChainageMeters + window.expectedChainageWindowMeters).toBeCloseTo(geometry.totalLengthMeters, 6)
    const wrong: string[] = []
    let onFinish = 0
    for (const position of aroundApex(6)) {
      const match = matchGpsPosition(
        geometry,
        { position, accuracyMeters: 8, timestampMs: 1000, headingDegrees: null },
        null,
        { ...OPTIONS, ...window },
      )
      if (!match.accepted) continue
      if (match.projection!.chainageMeters < startRunEnd) wrong.push(position.join(','))
      else onFinish++
    }
    expect(wrong).toEqual([])
    expect(onFinish).toBeGreaterThan(100)
  })

  it('does not apply before any PIN is handled (the start of the exam is unchanged)', () => {
    expect(route2ColdRelockWindow('route-2', new Set(), chainagePins, geometry.totalLengthMeters)).toBeNull()
    expect(route2ColdRelockWindow('route-2', null, chainagePins, geometry.totalLengthMeters)).toBeNull()
    expect(route2ColdRelockWindow('route-2', handledThrough(3), null, geometry.totalLengthMeters)).toBeNull()
  })

  it('on the start run itself (PINs 1–3 handled) the start run stays reachable', () => {
    const window = route2ColdRelockWindow('route-2', handledThrough(3), chainagePins, geometry.totalLengthMeters)!
    const match = matchGpsPosition(
      geometry,
      { position: [...FINISH_UTURN_TIP], accuracyMeters: 8, timestampMs: 1000, headingDegrees: null },
      null,
      { ...OPTIONS, ...window },
    )
    expect(match.accepted).toBe(true)
    expect(match.projection!.chainageMeters).toBeLessThan(startRunEnd)
  })

  it('never applies to routes 1, 3 and 4', () => {
    const { geometry: g1, chainagePins: pins1 } = load('route-1')
    const all = new Set(pins1.map((pin) => pin.sortOrder))
    for (const slug of ['route-1', 'route-3', 'route-4']) {
      expect(route2ColdRelockWindow(slug, all, pins1, g1.totalLengthMeters)).toBeNull()
    }
  })
})

import { describe, expect, it } from 'vitest'
import { ROUTE_POLYLINES } from '@/data/route-polylines'
import auditedPins from '@/data/audio-audit-pins.fixture.json'
import route3Road from '@/data/route-3-road.json'
import route4Road from '@/data/route-4-road.json'
import { resolveDemoPinChainage } from '@/lib/preview-gps-demo-pin'
import {
  ACTIVE_ROUTE_IDS,
  evaluatePinRouteCompletion,
  findNearestSegment,
  matchGpsPosition,
  positionAtChainageMeters,
  prepareRouteGeometry,
  projectOrderedPointsToRoute,
  projectPointToRoute,
  type ActiveRouteId,
  type LatLng,
  type RouteMatchState,
} from './pure-route-geometry'

const straightRoute = prepareRouteGeometry('route-1', [
  [41.9, 45.5],
  [41.9, 45.51],
])

function makeState(chainageMeters: number, timestampMs = 1_000): RouteMatchState {
  return {
    routeId: 'route-1',
    chainageMeters,
    segmentIndex: 0,
    position: [41.9, 45.5],
    timestampMs,
    accuracyMeters: 3,
  }
}

describe('pure route geometry', () => {
  it('prepares cumulative metric chainage in coordinate order', () => {
    const route = prepareRouteGeometry('route-1', [
      [41.9, 45.5],
      [41.9, 45.501],
      [41.901, 45.501],
    ])

    expect(route.cumulativeMeters[0]).toBe(0)
    expect(route.cumulativeMeters[1]).toBeGreaterThan(80)
    expect(route.cumulativeMeters[2]).toBeGreaterThan(route.cumulativeMeters[1])
    expect(route.totalLengthMeters).toBe(route.cumulativeMeters[2])
  })

  it('rejects invalid and zero-length geometries', () => {
    expect(() => prepareRouteGeometry('route-1', [[41.9, 45.5]])).toThrow(RangeError)
    expect(() => prepareRouteGeometry('route-1', [[41.9, 45.5], [41.9, 45.5]])).toThrow(RangeError)
    expect(() =>
      prepareRouteGeometry('route-1', [[91, 45.5], [41.9, 45.5]]),
    ).toThrow(RangeError)
  })

  it('projects a point onto the closest segment and reports cross-track distance', () => {
    const point: LatLng = [41.9005, 45.505]
    const projection = projectPointToRoute(straightRoute, point)

    expect(projection).not.toBeNull()
    expect(projection?.segmentIndex).toBe(0)
    expect(projection?.segmentFraction).toBeCloseTo(0.5, 2)
    expect(projection?.chainageMeters).toBeCloseTo(straightRoute.totalLengthMeters / 2, 0)
    expect(projection?.crossTrackMeters).toBeGreaterThan(50)
    expect(projection?.crossTrackMeters).toBeLessThan(60)
    expect(findNearestSegment(straightRoute, [NaN, 45.5])).toBeNull()
  })

  it('finds the nearest segment on a multi-segment route', () => {
    const route = prepareRouteGeometry('route-2', [
      [41.9, 45.5],
      [41.9, 45.501],
      [41.901, 45.501],
    ])
    const projection = findNearestSegment(route, [41.9005, 45.50102])

    expect(projection?.segmentIndex).toBe(1)
    expect(projection?.crossTrackMeters).toBeLessThan(3)
  })

  it('classifies forward, reverse, stationary, and initial direction', () => {
    const start = matchGpsPosition(
      straightRoute,
      { position: [41.9, 45.501], accuracyMeters: 3, timestampMs: 30_000 },
      makeState(0),
      { nowMs: 30_000 },
    )
    expect(start.status).toBe('matched')
    expect(start.direction).toBe('forward')

    const reverse = matchGpsPosition(
      straightRoute,
      { position: [41.9, 45.5], accuracyMeters: 3, timestampMs: 50_000 },
      makeState(straightRoute.totalLengthMeters, 30_000),
      { nowMs: 50_000 },
    )
    expect(reverse.direction).toBe('reverse')

    const stationary = matchGpsPosition(
      straightRoute,
      { position: [41.9, 45.5], accuracyMeters: 3, timestampMs: 2_000 },
      makeState(0),
      { nowMs: 2_000 },
    )
    expect(stationary.direction).toBe('stationary')

    const initial = matchGpsPosition(
      straightRoute,
      { position: [41.9, 45.5], accuracyMeters: 3, timestampMs: 2_000 },
      null,
      { nowMs: 2_000 },
    )
    expect(initial.direction).toBe('unknown')
  })

  it.each([
    ['invalid-fix', { position: [91, 45.5] as LatLng, accuracyMeters: 2, timestampMs: 1_000 }, 1_000],
    ['poor-accuracy', { position: [41.9, 45.5] as LatLng, accuracyMeters: 80, timestampMs: 1_000 }, 1_000],
    ['stale-fix', { position: [41.9, 45.5] as LatLng, accuracyMeters: 2, timestampMs: 1_000 }, 20_000],
    ['future-fix', { position: [41.9, 45.5] as LatLng, accuracyMeters: 2, timestampMs: 5_000 }, 1_000],
  ] as const)('rejects unreliable GPS as %s', (expectedStatus, fix, nowMs) => {
    const result = matchGpsPosition(straightRoute, fix, null, { nowMs })
    expect(result.status).toBe(expectedStatus)
    expect(result.accepted).toBe(false)
  })

  it('rejects out-of-order fixes and implausible chainage jumps', () => {
    const outOfOrder = matchGpsPosition(
      straightRoute,
      { position: [41.9, 45.501], accuracyMeters: 3, timestampMs: 900 },
      makeState(0, 1_000),
      { nowMs: 1_000 },
    )
    expect(outOfOrder.status).toBe('out-of-order-fix')

    const jump = matchGpsPosition(
      straightRoute,
      { position: [41.9, 45.509], accuracyMeters: 3, timestampMs: 1_100 },
      makeState(0, 1_000),
      { nowMs: 1_100, maxSpeedMetersPerSecond: 10 },
    )
    expect(jump.status).toBe('gps-jump')
    expect(jump.accepted).toBe(false)
  })

  it('does not use match state from a different route', () => {
    const result = matchGpsPosition(
      straightRoute,
      { position: [41.9, 45.501], accuracyMeters: 3, timestampMs: 2_000 },
      { ...makeState(0), routeId: 'route-2' },
      { nowMs: 2_000 },
    )
    expect(result.status).toBe('route-mismatch')
    expect(result.accepted).toBe(false)
  })

  it('reports off-route fixes without accepting them', () => {
    const result = matchGpsPosition(
      straightRoute,
      { position: [41.91, 45.505], accuracyMeters: 3, timestampMs: 1_000 },
      null,
      { nowMs: 1_000, maxCrossTrackMeters: 20 },
    )
    expect(result.status).toBe('off-route')
    expect(result.projection).not.toBeNull()
    expect(result.accepted).toBe(false)
  })

  it('flags an ambiguous loop crossing without prior match context', () => {
    const loop = prepareRouteGeometry('route-3', [
      [41.9, 45.5],
      [41.9, 45.501],
      [41.901, 45.501],
      [41.901, 45.5],
      [41.9, 45.5],
    ])
    const ambiguous = matchGpsPosition(
      loop,
      { position: [41.9, 45.5], accuracyMeters: 2, timestampMs: 10_000 },
      null,
      { nowMs: 10_000 },
    )
    expect(ambiguous.status).toBe('ambiguous-route-match')
    expect(ambiguous.accepted).toBe(false)
  })

  it('uses a nearby sequential PIN as initial route context without bypassing movement checks', () => {
    const loop = prepareRouteGeometry('route-3', [
      [41.9, 45.5],
      [41.9, 45.501],
      [41.901, 45.501],
      [41.901, 45.5],
      [41.9, 45.5],
    ])
    const anchored = matchGpsPosition(
      loop,
      { position: [41.9, 45.5], accuracyMeters: 2, timestampMs: 10_000 },
      null,
      { nowMs: 10_000, expectedChainageMeters: 0 },
    )

    expect(anchored.status).toBe('matched')
    expect(anchored.direction).toBe('unknown')
    expect(anchored.projection?.chainageMeters).toBeLessThan(40)

    const next = matchGpsPosition(
      loop,
      { position: [41.9, 45.5001], accuracyMeters: 2, timestampMs: 12_000 },
      anchored.nextState,
      { nowMs: 12_000 },
    )
    expect(next.status).toBe('matched')
    expect(next.direction).toBe('forward')
  })

  it('uses Route 3 PIN order to select the later occurrence on its repeated road trace', () => {
    const route = prepareRouteGeometry(
      'route-3',
      route3Road.map(([lat, lng]) => [lat, lng] as const),
    )
    const pinPosition = (order: number): LatLng => {
      const pin = auditedPins.find((item) => item.route === 3 && item.pin === order)!
      return [pin.lat, pin.lng]
    }
    const nearestOccurrence = projectPointToRoute(route, pinPosition(13))
    const orderedOccurrence = projectOrderedPointsToRoute(route, [
      pinPosition(10),
      pinPosition(11),
      pinPosition(13),
    ], 20, true)

    expect(nearestOccurrence).not.toBeNull()
    expect(orderedOccurrence).not.toBeNull()
    expect(orderedOccurrence!.chainageMeters).toBeGreaterThan(2_650)
    expect(orderedOccurrence!.chainageMeters).toBeLessThan(2_700)
    expect(orderedOccurrence!.chainageMeters).toBeGreaterThan(nearestOccurrence!.chainageMeters)
    expect(orderedOccurrence!.crossTrackMeters).toBeLessThan(20)
  })

  it('keeps Route 3 PIN 13 progression forward after the route turns', () => {
    const route = prepareRouteGeometry(
      'route-3',
      route3Road.map(([lat, lng]) => [lat, lng] as const),
    )
    const pins = (orders: number[]): LatLng[] => orders.map((order) => {
      const pin = auditedPins.find((item) => item.route === 3 && item.pin === order)!
      return [pin.lat, pin.lng]
    })
    const previousProjection = projectOrderedPointsToRoute(
      route,
      pins(Array.from({ length: 11 }, (_, index) => index + 1)),
    )
    const targetProjection = projectOrderedPointsToRoute(
      route,
      pins([...Array.from({ length: 11 }, (_, index) => index + 1), 13]),
      20,
      true,
    )
    expect(previousProjection).not.toBeNull()
    expect(targetProjection).not.toBeNull()
    const previousPosition = positionAtChainageMeters(route, previousProjection!.chainageMeters)!
    const fixPosition = positionAtChainageMeters(route, targetProjection!.chainageMeters - 25)!
    const previous: RouteMatchState = {
      routeId: 'route-3',
      chainageMeters: previousProjection!.chainageMeters,
      segmentIndex: 0,
      position: previousPosition,
      timestampMs: 1_000,
      accuracyMeters: 3,
    }

    const result = matchGpsPosition(
      route,
      {
        position: fixPosition,
        accuracyMeters: 3,
        timestampMs: 2_000,
      },
      previous,
      {
        nowMs: 2_000,
        expectedForwardChainageMeters: targetProjection!.chainageMeters,
      },
    )

    expect(result.status).toBe('matched')
    expect(result.direction).toBe('forward')
    expect(result.projection!.chainageMeters).toBeGreaterThan(targetProjection!.chainageMeters - 40)
  })

  it('keeps Route 3 PIN 7 on its forward continuation and rejects the repeated loop branch', () => {
    const route = prepareRouteGeometry(
      'route-3',
      route3Road.map(([lat, lng]) => [lat, lng] as const),
    )
    const pins = (orders: number[]): LatLng[] => orders.map((order) => {
      const pin = auditedPins.find((item) => item.route === 3 && item.pin === order)!
      return [pin.lat, pin.lng]
    })
    const pin7Projection = projectOrderedPointsToRoute(route, pins([1, 2, 3, 4, 5, 6, 7]))
    const pin8Projection = projectOrderedPointsToRoute(route, pins([1, 2, 3, 4, 5, 6, 7, 8]))

    expect(pin7Projection).not.toBeNull()
    expect(pin8Projection).not.toBeNull()
    expect(pin7Projection!.chainageMeters).toBeGreaterThan(1_500)
    expect(pin7Projection!.chainageMeters).toBeLessThan(1_550)
    expect(pin8Projection!.chainageMeters).toBeGreaterThan(pin7Projection!.chainageMeters)

    const previous: RouteMatchState = {
      routeId: 'route-3',
      chainageMeters: pin7Projection!.chainageMeters,
      segmentIndex: 168,
      position: route.coordinates[168],
      timestampMs: 10_000,
      accuracyMeters: 3,
    }
    const fix = {
      position: route.coordinates[170],
      accuracyMeters: 3,
      timestampMs: 20_000,
      headingDegrees: 113,
    }
    const result = matchGpsPosition(route, fix, previous, {
      nowMs: 20_000,
      expectedForwardChainageMeters: pin8Projection!.chainageMeters,
    })

    expect(result.status).toBe('matched')
    expect(result.direction).toBe('forward')
    expect(result.projection?.chainageMeters).toBeGreaterThan(pin7Projection!.chainageMeters)
    expect(result.projection?.segmentIndex).toBeLessThan(200)
  })

  it('prefers the forward Route 3 continuation even without GPS heading when expected chainage is known', () => {
    const route = prepareRouteGeometry(
      'route-3',
      route3Road.map(([lat, lng]) => [lat, lng] as const),
    )
    const pins = (orders: number[]): LatLng[] => orders.map((order) => {
      const pin = auditedPins.find((item) => item.route === 3 && item.pin === order)!
      return [pin.lat, pin.lng]
    })
    const pin7Projection = projectOrderedPointsToRoute(route, pins([1, 2, 3, 4, 5, 6, 7]))
    const pin8Projection = projectOrderedPointsToRoute(route, pins([1, 2, 3, 4, 5, 6, 7, 8]))

    const previous: RouteMatchState = {
      routeId: 'route-3',
      chainageMeters: pin7Projection!.chainageMeters,
      segmentIndex: 168,
      position: route.coordinates[168],
      timestampMs: 10_000,
      accuracyMeters: 3,
    }
    const fix = {
      position: route.coordinates[170],
      accuracyMeters: 3,
      timestampMs: 20_000,
    }

    const result = matchGpsPosition(route, fix, previous, {
      nowMs: 20_000,
      expectedForwardChainageMeters: pin8Projection!.chainageMeters,
    })

    expect(result.status).toBe('matched')
    expect(result.direction).toBe('forward')
    expect(result.projection?.segmentIndex).toBeLessThan(200)
    expect(result.projection?.chainageMeters).toBeGreaterThan(pin7Projection!.chainageMeters)
  })

  it('uses forward PIN sequence and GPS heading to resolve an opposing repeated segment', () => {
    const route = prepareRouteGeometry(
      'route-3',
      route3Road.map(([lat, lng]) => [lat, lng] as const),
    )
    const previous: RouteMatchState = {
      routeId: 'route-3',
      chainageMeters: route.cumulativeMeters[124]!,
      segmentIndex: 124,
      position: route.coordinates[124],
      timestampMs: 1_000,
      accuracyMeters: 3,
    }
    const fix = {
      position: route.coordinates[144],
      accuracyMeters: 3,
      timestampMs: 11_000,
      headingDegrees: 72,
    }

    expect(matchGpsPosition(route, fix, previous, { nowMs: 11_000 }).status)
      .toBe('ambiguous-route-match')
    const result = matchGpsPosition(route, fix, previous, {
      nowMs: 11_000,
      expectedForwardChainageMeters: route.cumulativeMeters[144],
    })
    expect(result.status).toBe('matched')
    expect(result.direction).toBe('forward')
    expect(result.projection?.chainageMeters).toBeGreaterThan(previous.chainageMeters)
    // Lit PIN ahead: even opposing GPS heading must stay on the forward road run.
    const opposing = matchGpsPosition(
      route,
      { ...fix, headingDegrees: 252 },
      previous,
      { nowMs: 11_000, expectedForwardChainageMeters: route.cumulativeMeters[144] },
    )
    expect(opposing.status).toBe('matched')
    expect(opposing.direction).toBe('forward')
    expect(opposing.projection?.chainageMeters).toBeGreaterThan(previous.chainageMeters)
  })

  it('uses recent chainage context to disambiguate a repeated location', () => {
    const loop = prepareRouteGeometry('route-4', [
      [41.9, 45.5],
      [41.9, 45.501],
      [41.901, 45.501],
      [41.901, 45.5],
      [41.9, 45.5],
    ])
    const result = matchGpsPosition(
      loop,
      { position: [41.9, 45.5], accuracyMeters: 2, timestampMs: 11_000 },
      { ...makeState(0, 10_000), routeId: 'route-4' },
      { nowMs: 11_000 },
    )
    expect(result.status).toBe('matched')
    expect(result.projection?.chainageMeters).toBeLessThan(100)
  })

  it('keeps matching through route-4 #24→#25 turn while lit PIN #25 is ahead', () => {
    const pins = (auditedPins as Array<{ route: number; pin: number; lat: number; lng: number }>)
      .filter((row) => row.route === 4)
      .map((row) => ({ sort_order: row.pin, lat: row.lat, lng: row.lng }))
    const route = prepareRouteGeometry(
      'route-4',
      (route4Road as number[][]).map((point) => [point[0]!, point[1]!] as LatLng),
    )
    const ch24 = resolveDemoPinChainage(route, pins, 24, 0)
    const ch25 = resolveDemoPinChainage(route, pins, 25, ch24 ?? 0)
    expect(ch24).not.toBeNull()
    expect(ch25).not.toBeNull()

    let previous: RouteMatchState | null = null
    let timestampMs = 1_000
    const chainages: number[] = []
    for (let chainage = ch24! - 40; chainage <= ch25! + 40; chainage += 8) {
      const position = positionAtChainageMeters(route, chainage)
      expect(position).not.toBeNull()
      timestampMs += 300
      const matched = matchGpsPosition(
        route,
        { position: position!, accuracyMeters: 5, timestampMs, headingDegrees: null },
        previous,
        {
          nowMs: timestampMs + 5,
          maxCrossTrackMeters: 40,
          expectedForwardChainageMeters: ch25!,
        },
      )
      expect(matched.accepted, `chainage ${Math.round(chainage)} → ${matched.status}`).toBe(true)
      expect(matched.direction).not.toBe('reverse')
      previous = matched.nextState!
      chainages.push(previous.chainageMeters)
    }

    for (let index = 1; index < chainages.length; index++) {
      expect(chainages[index]).toBeGreaterThanOrEqual(chainages[index - 1] - 2)
    }
    expect(chainages.at(-1)!).toBeGreaterThan(ch25! - 20)
  })

  it('rejects the opposite-bearing Alazani carriageway when a lit PIN is ahead', () => {
    const dual = prepareRouteGeometry('route-1', [
      [41.93, 45.476],
      [41.932, 45.477],
      [41.934, 45.478],
      [41.9345, 45.4782],
      [41.9325, 45.4772],
      [41.9305, 45.4762],
    ])
    const outbound = matchGpsPosition(
      dual,
      { position: [41.931, 45.4765], accuracyMeters: 3, timestampMs: 1_000 },
      null,
      { nowMs: 1_000, expectedChainageMeters: 80, expectedChainageWindowMeters: 120 },
    )
    expect(outbound.accepted).toBe(true)
    const previous = outbound.nextState!
    const litPinChainage = previous.chainageMeters + 120
    // GPS sits where outbound (~26°) and return (~206°) both exist.
    const fix = {
      position: [41.932, 45.477] as const,
      accuracyMeters: 3,
      timestampMs: 4_000,
      headingDegrees: 206,
    }
    const matched = matchGpsPosition(dual, fix, previous, {
      nowMs: 4_000,
      maxCrossTrackMeters: 40,
      expectedForwardChainageMeters: litPinChainage,
    })
    expect(matched.accepted).toBe(true)
    expect(matched.projection!.segmentBearingDegrees).toBeLessThan(90)
    expect(matched.projection!.segmentBearingDegrees).toBeGreaterThan(0)
  })

  it('never jumps to a parallel opposite road with the same forward bearing while a lit PIN is ahead', () => {
    // South carriageway eastbound (lit PIN), short U-turn, then north also eastbound.
    const dual = prepareRouteGeometry('route-1', [
      [41.9, 45.5],
      [41.9, 45.501],
      [41.9, 45.502],
      [41.90025, 45.502],
      [41.90025, 45.503],
      [41.90025, 45.504],
    ])
    const litPin = projectPointToRoute(dual, [41.9, 45.5015])
    expect(litPin).not.toBeNull()
    const onSouth = matchGpsPosition(
      dual,
      { position: [41.9, 45.5005], accuracyMeters: 3, timestampMs: 1_000 },
      null,
      { nowMs: 1_000 },
    )
    expect(onSouth.accepted).toBe(true)
    const previous = onSouth.nextState!
    // GPS sits on the northern parallel road (same eastbound bearing).
    const fix = {
      position: [41.9002, 45.5028] as const,
      accuracyMeters: 3,
      timestampMs: 6_000,
      headingDegrees: 90,
    }
    const withoutLitPin = matchGpsPosition(dual, fix, previous, {
      nowMs: 6_000,
      maxCrossTrackMeters: 40,
    })
    const withLitPin = matchGpsPosition(dual, fix, previous, {
      nowMs: 6_000,
      maxCrossTrackMeters: 40,
      expectedForwardChainageMeters: litPin!.chainageMeters,
    })

    // Without the lit-PIN lock the parallel northern run can win (same bearing).
    expect(withoutLitPin.accepted).toBe(true)
    expect(withoutLitPin.projection!.position[0]).toBeGreaterThan(41.9001)

    // With a lit PIN on the southern run: never accept that opposite carriageway.
    if (withLitPin.accepted) {
      expect(withLitPin.projection!.position[0]).toBeLessThan(41.9001)
      expect(withLitPin.projection!.chainageMeters).toBeLessThanOrEqual(
        litPin!.chainageMeters + 20,
      )
    } else {
      expect(['off-route', 'gps-jump', 'ambiguous-route-match']).toContain(withLitPin.status)
    }
  })

  it('requires a real forward route movement before a PIN becomes ready', () => {
    const previous = makeState(350, 1_000)
    const projection = projectPointToRoute(straightRoute, [41.9, 45.5045])
    if (!projection) throw new Error('expected forward projection')
    const match = {
      status: 'matched' as const,
      accepted: true,
      projection,
      direction: 'forward' as const,
      nextState: { ...makeState(projection.chainageMeters, 2_000), accuracyMeters: 3 },
    }
    const result = evaluatePinRouteCompletion(
      straightRoute,
      [41.9, 45.505],
      match,
      previous,
      { maxAccuracyMeters: 12, maxPinCrossTrackMeters: 20, approachWindowMeters: 50 },
    )
    expect(result.ready).toBe(true)
  })

  it('does not infer a passed PIN across a GPS gap longer than 60 seconds', () => {
    const previous = makeState(350, 1_000)
    const projection = projectPointToRoute(straightRoute, [41.9, 45.5045])
    if (!projection) throw new Error('expected forward projection')
    const match = {
      status: 'matched' as const,
      accepted: true,
      projection,
      direction: 'forward' as const,
      nextState: { ...makeState(projection.chainageMeters, 62_001), accuracyMeters: 3 },
    }

    expect(
      evaluatePinRouteCompletion(
        straightRoute,
        [41.9, 45.505],
        match,
        previous,
        { maxAccuracyMeters: 12, maxPinCrossTrackMeters: 20, approachWindowMeters: 50 },
      ).status,
    ).toBe('gps-gap')
  })

  it('checks GPS-to-PIN distance separately and never falls back from an expected occurrence', () => {
    const pinPosition: LatLng = [41.9, 45.505]
    const pinProjection = projectPointToRoute(straightRoute, pinPosition)
    if (!pinProjection) throw new Error('expected PIN projection')
    const previous = makeState(pinProjection.chainageMeters - 20, 1_000)
    const match = matchGpsPosition(
      straightRoute,
      {
        position: [41.90007, 45.505],
        accuracyMeters: 3,
        timestampMs: 2_000,
      },
      previous,
      { nowMs: 2_000, maxCrossTrackMeters: 20 },
    )
    expect(match.accepted).toBe(true)

    const inRange = evaluatePinRouteCompletion(
      straightRoute,
      pinPosition,
      match,
      previous,
      {
        expectedPinChainageMeters: pinProjection.chainageMeters,
        requireExpectedPinChainage: true,
        gpsPosition: [41.90007, 45.505],
        maxGpsToPinMeters: 10,
        approachWindowMeters: 10,
      },
    )
    expect(inRange.ready).toBe(true)

    const outsideGpsRadius = evaluatePinRouteCompletion(
      straightRoute,
      pinPosition,
      match,
      previous,
      {
        expectedPinChainageMeters: pinProjection.chainageMeters,
        requireExpectedPinChainage: true,
        gpsPosition: [41.90011, 45.505],
        maxGpsToPinMeters: 10,
        approachWindowMeters: 10,
      },
    )
    expect(outsideGpsRadius.status).toBe('gps-too-far-from-pin')

    const wrongOccurrence = evaluatePinRouteCompletion(
      straightRoute,
      pinPosition,
      match,
      previous,
      {
        expectedPinChainageMeters: pinProjection.chainageMeters + 150,
        requireExpectedPinChainage: true,
        gpsPosition: pinPosition,
        maxGpsToPinMeters: 10,
        approachWindowMeters: 10,
      },
    )
    expect(wrongOccurrence.status).toBe('pin-off-route')
  })

  it('sparse GPS: a forward step that jumps over the PIN window still reaches the PIN (bounded, own occurrence only)', async () => {
    const { positionAtChainageMeters } = await import('./pure-route-geometry')
    const pinPosition: LatLng = [41.9, 45.505]
    const pin = projectPointToRoute(straightRoute, pinPosition)!
    const previous = makeState(pin.chainageMeters - 15, 1_000)
    const at = (chainage: number): LatLng => {
      const p = positionAtChainageMeters(straightRoute, chainage)!
      return [p[0], p[1]]
    }
    const stepTo = (chainage: number) =>
      matchGpsPosition(straightRoute, { position: at(chainage), accuracyMeters: 3, timestampMs: 3_000 }, previous, {
        nowMs: 3_000,
        maxCrossTrackMeters: 20,
      })
    const base = { approachWindowMeters: 10, maxGpsToPinMeters: 40, minimumForwardMeters: 1 }
    // 33 m step: from 15 m before the PIN to 18 m past it — no fix inside ±10 m.
    const jump = stepTo(pin.chainageMeters + 18)
    expect(jump.accepted).toBe(true)
    const legacy = evaluatePinRouteCompletion(straightRoute, pinPosition, jump, previous, { ...base, gpsPosition: at(pin.chainageMeters + 18) })
    expect(legacy.status).toBe('pin-not-in-approach-window') // old behaviour: PIN stuck "behind"
    const crossed = evaluatePinRouteCompletion(straightRoute, pinPosition, jump, previous, {
      ...base,
      gpsPosition: at(pin.chainageMeters + 18),
      crossingMaxSpanMeters: 100,
      crossingPinChainageMeters: pin.chainageMeters,
    })
    expect(crossed.ready).toBe(true)
    expect(crossed.crossedLateMeters).toBeCloseTo(18, 0)
    // Never on another occurrence of the PIN (its real kilometre is elsewhere).
    const otherPass = evaluatePinRouteCompletion(straightRoute, pinPosition, jump, previous, {
      ...base,
      gpsPosition: at(pin.chainageMeters + 18),
      crossingMaxSpanMeters: 100,
      crossingPinChainageMeters: pin.chainageMeters + 500,
    })
    expect(otherPass.ready).toBe(false)
    // A step longer than the allowed span (GPS jump) does not count.
    const longJump = stepTo(pin.chainageMeters + 120)
    const tooFar = evaluatePinRouteCompletion(straightRoute, pinPosition, longJump, previous, {
      ...base,
      gpsPosition: at(pin.chainageMeters + 120),
      crossingMaxSpanMeters: 100,
      crossingPinChainageMeters: pin.chainageMeters,
    })
    expect(tooFar.ready).toBe(false)
  })

  it('rejects a stationary drift fix instead of completing the PIN', () => {
    const previous = makeState(400, 1_000)
    const match = matchGpsPosition(
      straightRoute,
      { position: [41.90001, 45.5045], accuracyMeters: 3, timestampMs: 2_000 },
      previous,
      { nowMs: 2_000, maxAccuracyMeters: 12, maxCrossTrackMeters: 20 },
    )
    const result = evaluatePinRouteCompletion(
      straightRoute,
      [41.9, 45.505],
      match,
      previous,
      { minimumForwardMeters: 2 },
    )
    expect(result.ready).toBe(false)
    expect(['stationary', 'reverse-direction', 'pin-not-in-approach-window']).toContain(result.status)
  })

  it('rejects a wrong-direction return as PIN completion', () => {
    const previous = makeState(600, 1_000)
    const projection = projectPointToRoute(straightRoute, [41.9, 45.5035])
    if (!projection) throw new Error('expected reverse projection')
    const match = {
      status: 'matched' as const,
      accepted: true,
      projection,
      direction: 'reverse' as const,
      nextState: { ...makeState(projection.chainageMeters, 2_000), accuracyMeters: 3 },
    }
    const result = evaluatePinRouteCompletion(
      straightRoute,
      [41.9, 45.505],
      match,
      previous,
    )
    expect(result.ready).toBe(false)
    expect(result.status).toBe('reverse-direction')
  })

  it('rejects an off-route pin projection and poor GPS accuracy', () => {
    const previous = makeState(400, 1_000)
    const poor = matchGpsPosition(
      straightRoute,
      { position: [41.9, 45.5045], accuracyMeters: 18, timestampMs: 2_000 },
      previous,
      { nowMs: 2_000, maxAccuracyMeters: 12, maxCrossTrackMeters: 20 },
    )
    expect(evaluatePinRouteCompletion(straightRoute, [41.9, 45.505], poor, previous).status).toBe('no-route-match')

    const matched = matchGpsPosition(
      straightRoute,
      { position: [41.9, 45.5045], accuracyMeters: 3, timestampMs: 2_000 },
      previous,
      { nowMs: 2_000, maxAccuracyMeters: 12, maxCrossTrackMeters: 20 },
    )
    const offRoutePin = evaluatePinRouteCompletion(
      straightRoute,
      [41.91, 45.505],
      matched,
      previous,
    )
    expect(offRoutePin.ready).toBe(false)
    expect(offRoutePin.status).toBe('pin-off-route')
  })

  it('validates geometry for exactly the four active routes', () => {
    expect(ACTIVE_ROUTE_IDS).toEqual(['route-1', 'route-2', 'route-3', 'route-4'])

    for (const routeId of ACTIVE_ROUTE_IDS) {
      const coordinates = ROUTE_POLYLINES[routeId]
      const route = prepareRouteGeometry(routeId as ActiveRouteId, coordinates)

      expect(coordinates.length).toBeGreaterThanOrEqual(2)
      expect(route.totalLengthMeters).toBeGreaterThan(0)
      expect(route.cumulativeMeters).toHaveLength(coordinates.length)
      expect(route.cumulativeMeters.every(Number.isFinite)).toBe(true)
      expect(route.cumulativeMeters.every((value, index, values) => index === 0 || value >= values[index - 1])).toBe(true)
    }
  })
})

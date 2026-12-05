import { describe, expect, it } from 'vitest'
import { gapBridgeDuePin, gapBridgePredictedChainage, type GapBridgeAnchor } from './gps-gap-bridge'
import type { ChainagePin } from './pin-chainage-trigger'

const pins: ChainagePin[] = [
  { sortOrder: 7, chainageMeters: 1000, leadMeters: 15, lat: 0, lng: 0 },
  { sortOrder: 8, chainageMeters: 1300, leadMeters: 15, lat: 0, lng: 0 },
]
const anchor: GapBridgeAnchor = { receivedAtMs: 10_000, chainageMeters: 930, speedMps: 12.5 }
const none = new Set<number>()

describe('GPS gap bridge', () => {
  it('does not predict during normal 1 Hz updates', () => {
    expect(gapBridgePredictedChainage(anchor, 11_200)).toBeNull()
  })
  it('speaks the next PIN when the predicted car reaches its speak point inside a gap', () => {
    // 930 + 12.5 × 6 × 0.85 = 993.75 ≥ 1000 − 15; after 5 s only 983
    expect(gapBridgeDuePin(anchor, 16_000, pins, none, none)).toBe(7)
    expect(gapBridgeDuePin(anchor, 15_000, pins, none, none)).toBeNull()
  })
  it('never bridges a long gap, a slow car, a done or excluded PIN, or a far PIN', () => {
    expect(gapBridgeDuePin(anchor, 18_000, pins, none, none)).toBeNull()
    expect(gapBridgeDuePin({ ...anchor, speedMps: 3 }, 15_000, pins, none, none)).toBeNull()
    expect(gapBridgeDuePin(anchor, 15_000, pins, new Set([7]), none)).toBeNull()
    expect(gapBridgeDuePin(anchor, 15_000, pins, none, new Set([7]))).toBeNull()
    expect(gapBridgeDuePin({ ...anchor, chainageMeters: 800 }, 16_000, pins, none, none)).toBeNull()
  })
  it('only the single next PIN, never one behind the car', () => {
    expect(gapBridgeDuePin({ ...anchor, chainageMeters: 1010 }, 15_000, pins, none, none)).toBeNull()
  })
})

import type { ChainagePin } from '@/lib/pin-chainage-trigger'

/**
 * Route 2 only (2026-12-05): its START run (≈0.4–0.7 km) drives the same east carriageway
 * of Alazani Avenue northbound as its FINISH approach, straight through the U-turn apex of
 * drawing telavi.kml. A cold GPS lock (page resume, GPS gap — no previous match) with no
 * PIN within 25 m took the nearest line, so a car turning at the apex during the finish was
 * matched to the START run (~620 m instead of ~8.7 km): start and finish got mixed.
 *
 * A PIN that has already been handled was passed by the car, so the car cannot be more than
 * a little behind it. This returns a cold-lock chainage window from
 * `RELOCK_BEHIND_HANDLED_M` before the furthest handled PIN to the route end, or null when
 * it does not apply (other routes, nothing handled yet, no chainage table).
 */
export const RELOCK_BEHIND_HANDLED_M = 50

export function route2ColdRelockWindow(
  routeSlug: string,
  handledOrders: ReadonlySet<number> | null | undefined,
  chainagePins: readonly ChainagePin[] | null | undefined,
  routeLengthMeters: number,
): { expectedChainageMeters: number; expectedChainageWindowMeters: number } | null {
  if (routeSlug !== 'route-2' || !handledOrders || handledOrders.size === 0 || !chainagePins) return null
  if (!Number.isFinite(routeLengthMeters) || routeLengthMeters <= 0) return null
  let furthest = -Infinity
  for (const pin of chainagePins) {
    if (handledOrders.has(pin.sortOrder) && pin.chainageMeters > furthest) furthest = pin.chainageMeters
  }
  if (!Number.isFinite(furthest)) return null
  const from = Math.max(0, Math.min(routeLengthMeters, furthest - RELOCK_BEHIND_HANDLED_M))
  const half = (routeLengthMeters - from) / 2
  if (half <= 0) return null
  return { expectedChainageMeters: from + half, expectedChainageWindowMeters: half }
}

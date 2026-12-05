import { describe, expect, it } from 'vitest'
import { TELAVI_ROUTES_FALLBACK } from '@/data/telavi-routes'
import { ARROW_LOOK_AHEAD_M, stepArrowTracker, type ArrowTrackerState } from '@/lib/arrow-heading'
import { examRouteLine } from '@/lib/pin-route-line'
import { forwardBearingAlongRoute, positionAtChainageMeters, prepareRouteGeometry } from '@/lib/pure-route-geometry'
import { FINISH_UTURN_TIP } from '@/test/migration-baseline/intended-changes'

/**
 * 2026-12-05 (owner review of the preview): at the shared Alazani finish U-turn the
 * Route 2 arrow first ran on north-east (onto Route 2's START run, which follows the
 * same line through the apex), then swung back — it looked like reversing. Routes
 * 1/3/4 have no other pass there and turned correctly. The arrow must follow the
 * finish pass through the turn on every route.
 */
const turnDiff = (a: number, b: number) => Math.abs(((b - a + 540) % 360) - 180)

describe('finish U-turn: the arrow follows the turn, never another pass (all 4 routes)', () => {
  for (const slug of ['route-1', 'route-2', 'route-3', 'route-4'] as const) {
    for (const [label, speedMps, intervalMs, snapAhead] of [
      ['demo 20 km/h, 1 Hz', 5.56, 1000, false],
      ['40 km/h, 1 Hz', 11.1, 1000, false],
      ['20 km/h, 2 s', 5.56, 2000, false],
      // What the preview showed: still on the approach, the match already jumps onto
      // the return leg a few metres away (the carriageways merge at the apex).
      ['20 km/h, 1 Hz, match jumps onto the return leg early', 5.56, 1000, true],
      ['40 km/h, 1 Hz, match jumps onto the return leg early', 11.1, 1000, true],
    ] as const) {
      it(`${slug} (${label})`, () => {
        const route = TELAVI_ROUTES_FALLBACK.find((item) => item.slug === slug)!
        const pins = [...route.pins].sort((a, b) => a.sort_order - b.sort_order)
        const geometry = prepareRouteGeometry(slug, examRouteLine(slug, pins))
        // chainage of the arc top in the finish part of the line
        let tipCh = 0
        let best = Infinity
        for (let i = Math.floor(geometry.coordinates.length * 0.8); i < geometry.coordinates.length; i++) {
          const p = geometry.coordinates[i]
          const d = Math.hypot((p[0] - FINISH_UTURN_TIP[0]) * 111_320, (p[1] - FINISH_UTURN_TIP[1]) * 82_800)
          if (d < best) { best = d; tipCh = geometry.cumulativeMeters[i] }
        }
        let state: ArrowTrackerState | null = null
        let t = 1_000_000
        let previousHeading: number | null = null
        const problems: string[] = []
        for (let ch = tipCh - 150; ch <= tipCh + 120; ch += speedMps * (intervalMs / 1000)) {
          t += intervalMs
          const position = positionAtChainageMeters(geometry, ch)!
          let matched = ch
          if (snapAhead && ch < tipCh && ch > tipCh - 30) {
            // nearest return-leg point (chainage tip..tip+40) within 8 m wins
            let bestD = 8
            for (let c = tipCh; c <= tipCh + 40; c += 0.5) {
              const q = positionAtChainageMeters(geometry, c)!
              const d = Math.hypot((q[0] - position[0]) * 111_320, (q[1] - position[1]) * 82_800)
              if (d < bestD) { bestD = d; matched = c }
            }
          }
          state = stepArrowTracker(state, { geometry, position: [position[0], position[1]], matchedChainageMeters: matched, timestampMs: t })
          const arrowCh = state!.chain.chainageMeters
          if (state!.override) problems.push(`override at ${(ch - tipCh).toFixed(0)} m → arrow ch ${arrowCh.toFixed(0)}`)
          if (Math.abs(arrowCh - ch) > 25) problems.push(`arrow ${(arrowCh - ch).toFixed(0)} m off the car at ${(ch - tipCh).toFixed(0)} m`)
          const heading = forwardBearingAlongRoute(geometry, arrowCh, ARROW_LOOK_AHEAD_M)!
          // Approaching the turn the arrow faces up the east carriageway (~26°), the way the car drives.
          if (ch < tipCh - 15 && turnDiff(heading, 26) > 30) problems.push(`faces ${heading.toFixed(0)}° on the approach at ${(ch - tipCh).toFixed(0)} m`)
          // Through the turn the arrow only rotates one way (left, anticlockwise); no swing back.
          if (previousHeading != null && ch > tipCh - 30 && ch < tipCh + 30) {
            const signed = ((heading - previousHeading + 540) % 360) - 180
            if (signed > 20) problems.push(`swings back ${signed.toFixed(0)}° at ${(ch - tipCh).toFixed(0)} m`)
          }
          previousHeading = heading
        }
        expect(problems).toEqual([])
        // After the turn the arrow faces down the west carriageway (~207°), not north-east.
        expect(turnDiff(previousHeading!, 207)).toBeLessThan(30)
      })
    }
  }
})

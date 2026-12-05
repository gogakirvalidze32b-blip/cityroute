/**
 * Frozen route geometry must be byte-identical to the pre-migration runtime
 * geometry recorded in pin-route-baseline.json, and must not depend on PINs.
 *
 * Files were exported once from the baseline with:
 *   $env:WRITE_FROZEN_GEOMETRY='1'; npx vitest run src/test/migration-baseline/route-geometry-frozen.test.ts
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { MigrationBaseline } from './capture-baseline'
import { finishUturnOnlyDifference } from './intended-changes'

const BASELINE = JSON.parse(
  readFileSync(resolve(__dirname, 'pin-route-baseline.json'), 'utf8'),
) as MigrationBaseline
const GEOMETRY_DIR = resolve(__dirname, '../../data/route-geometry')

function versionOf(line: unknown): string {
  return 'g1-' + createHash('sha256').update(JSON.stringify(line)).digest('hex').slice(0, 16)
}

if (process.env.WRITE_FROZEN_GEOMETRY === '1') {
  describe('export frozen geometry', () => {
    it('writes route-N.geometry.json from the pre-migration baseline', () => {
      mkdirSync(GEOMETRY_DIR, { recursive: true })
      for (const route of BASELINE.routes) {
        const path = resolve(GEOMETRY_DIR, `${route.slug}.geometry.json`)
        if (existsSync(path)) throw new Error(`${path} exists; frozen geometry is never regenerated`)
        const matchLine = route.examRouteLine.coordinates
        writeFileSync(
          path,
          JSON.stringify({
            routeId: route.slug,
            version: versionOf(matchLine),
            source: 'examRouteLine/examMapRouteLines built from bundled PINs before the chainage migration (2026-11-27)',
            matchLine,
            mapLines: route.examMapRouteLines.coordinates,
          }) + '\n',
          'utf8',
        )
      }
    })
  })
} else {
  describe('frozen route geometry', async () => {
    const { frozenRouteGeometry } = await import('@/data/route-geometry')
    const { examRouteLine, examMapRouteLines } = await import('@/lib/pin-route-line')

    it('route line does not change when a PIN is moved (geometry is PIN-independent)', () => {
      for (const route of BASELINE.routes) {
        const frozen = frozenRouteGeometry(route.slug)!
        const pins = route.pins.map((pin) => ({ lat: pin.lat, lng: pin.lng, sort_order: pin.sort_order }))
        const moved = pins.map((pin, index) =>
          index === Math.floor(pins.length / 2) ? { ...pin, lat: pin.lat + 0.003, lng: pin.lng - 0.002 } : pin,
        )
        expect(examRouteLine(route.slug, moved), route.slug).toEqual(frozen.matchLine)
        expect(examMapRouteLines(route.slug, moved), route.slug).toEqual(frozen.mapLines)
        expect(examRouteLine(route.slug, []), route.slug).toEqual(frozen.matchLine)
      }
    })
    for (const route of BASELINE.routes) {
      it(`${route.slug}: identical to the pre-migration geometry except the reviewed finish U-turn`, () => {
        const frozen = frozenRouteGeometry(route.slug)!
        expect(frozen).not.toBeNull()
        // intended-changes.ts (2026-12-05): only the shared Alazani finish U-turn differs.
        expect(finishUturnOnlyDifference(route.examRouteLine.coordinates, frozen.matchLine, route.slug)).toBeNull()
        expect(frozen.mapLines).toHaveLength(route.examMapRouteLines.coordinates.length)
        for (const [index, line] of route.examMapRouteLines.coordinates.entries()) {
          expect(finishUturnOnlyDifference(line, frozen.mapLines[index], route.slug), `map line ${index}`).toBeNull()
        }
        // The new turn is drawn identically on the map and in the match line.
        expect(frozen.mapLines.at(-1)!.slice(-30), 'map line carries the same finish U-turn').toEqual(frozen.matchLine.slice(-30))
        expect(frozen.version).toBe(versionOf(frozen.matchLine))
        expect(frozen.version).not.toBe(versionOf(route.examRouteLine.coordinates))
      })
    }
  })
}

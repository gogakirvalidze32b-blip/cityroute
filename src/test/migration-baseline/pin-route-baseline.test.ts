/**
 * Guard: the chainage migration must not change PIN positions, order,
 * instruction text, audio mapping, trigger radii, route geometry or speed bands.
 *
 * Baseline written once, before the migration, with:
 *   $env:WRITE_MIGRATION_BASELINE='1'; npx vitest run src/test/migration-baseline
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { captureBaseline, type MigrationBaseline } from './capture-baseline'
import { finishUturnOnlyDifference, intendedTriggerDistance, positionChangeIntended } from './intended-changes'

const BASELINE_PATH = resolve(__dirname, 'pin-route-baseline.json')

describe('chainage migration baseline (PINs, audio, geometry, speed bands)', () => {
  const current = captureBaseline()

  if (process.env.WRITE_MIGRATION_BASELINE === '1') {
    it('writes the pre-migration baseline', () => {
      if (existsSync(BASELINE_PATH)) {
        throw new Error('Baseline already exists; it must never be regenerated.')
      }
      writeFileSync(BASELINE_PATH, JSON.stringify(current, null, 1) + '\n', 'utf8')
    })
    return
  }

  const baseline = JSON.parse(readFileSync(BASELINE_PATH, 'utf8')) as MigrationBaseline

  it('keeps session audio files identical', () => {
    expect(current.sessionAudio).toEqual(baseline.sessionAudio)
  })

  for (const expected of baseline.routes) {
    describe(expected.slug, () => {
      const actual = current.routes.find((route) => route.slug === expected.slug)!

      it('keeps the same PIN count, order, ids, positions, text, audio and radii', () => {
        expect(actual.pinCount).toBe(expected.pinCount)
        expect(actual.pins.map((pin) => pin.sort_order)).toEqual(expected.pins.map((pin) => pin.sort_order))
        for (const [index, pin] of expected.pins.entries()) {
          // Only the reviewed, deliberate changes (intended-changes.ts) may differ, and
          // only in that one field; text, audio, id, order and the rest stay identical.
          const intended = { ...pin } as Record<string, unknown>
          const now = { ...actual.pins[index] } as Record<string, unknown>
          if (positionChangeIntended(expected.slug, pin.sort_order)) {
            expect(now.lat !== pin.lat || now.lng !== pin.lng, `${expected.slug} #${pin.sort_order} moved`).toBe(true)
            delete intended.lat; delete intended.lng; delete now.lat; delete now.lng
          }
          const trigger = intendedTriggerDistance(expected.slug, pin.sort_order)
          if (trigger !== undefined) {
            expect(now.audio_trigger_distance_m).toBe(trigger)
            delete intended.audio_trigger_distance_m; delete now.audio_trigger_distance_m
          }
          expect(now, `${expected.slug} #${pin.sort_order}`).toEqual(intended)
        }
      })

      it('keeps route geometry identical except the reviewed finish U-turn (match line, map lines, polyline, road trace)', () => {
        // intended-changes.ts: only the shared Alazani finish U-turn may differ.
        expect(
          finishUturnOnlyDifference(expected.examRouteLine.coordinates, actual.examRouteLine.coordinates, expected.slug),
          `${expected.slug} match line`,
        ).toBeNull()
        expect(actual.examMapRouteLines.lines).toBe(expected.examMapRouteLines.lines)
        for (const [index, line] of expected.examMapRouteLines.coordinates.entries()) {
          expect(
            finishUturnOnlyDifference(line, actual.examMapRouteLines.coordinates[index], expected.slug),
            `${expected.slug} map line ${index}`,
          ).toBeNull()
        }
        // The turn now follows the KML junction (~80 m longer than the old hairpin), never shorter.
        const added = actual.examRouteLine.lengthMeters - expected.examRouteLine.lengthMeters
        expect(added).toBeGreaterThan(60)
        expect(added).toBeLessThan(100)
        expect(actual.polyline).toEqual(expected.polyline)
        expect(actual.examRoadTrace).toEqual(expected.examRoadTrace)
      })

      it('keeps speed-limit kilometre bands identical', () => {
        expect(actual.speedKmBands).toEqual(expected.speedKmBands)
      })
    })
  }
})

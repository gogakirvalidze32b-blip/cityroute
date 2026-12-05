/**
 * Realistic GPS drive of all four routes through the REAL ExamDriveSession
 * pipeline (GPS filter → route match → PIN trigger → audio queue → map arrow).
 *
 * Only browser boundaries are mocked (watchGps, audio playback, map widgets).
 * The trace comes from realistic-drive.ts: curvature-limited speed with
 * acceleration/braking and traffic stops, correlated GPS drift, multipath
 * spikes, receiver latency, irregular intervals, dropped fixes and gaps.
 *
 * Every route × profile runs in both PIN trigger modes:
 *  - LEGACY     — Production default (kilometre trigger is never activated there);
 *  - KILOMETRE  — Vercel Preview (all four routes).
 *
 * Set REALISTIC_REPORT=<file.json> to write the per-run report.
 */
import { writeFileSync } from 'node:fs'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, act, cleanup } from '@testing-library/react'
import { ExamDriveSession } from './ExamDriveSession'
import { saveActiveExam } from '@/lib/exam-persistence'
import { createExamSession } from '@/lib/exam-session'
import { examRouteLine } from '@/lib/pin-route-line'
import { forwardBearingAlongRoute, prepareRouteGeometry, type ActiveRouteId } from '@/lib/pure-route-geometry'
import type { GpsPosition } from '@/lib/gps'
import type { RouteWithPins } from '@/types/database'
import { currentProductionRoutes } from '@/test/migration-baseline/capture-baseline'
import { REALISTIC_PROFILES, synthesizeRealisticDrive, type DriveProfile, type RealisticFix } from '@/test/replay/realistic-drive'
import { setChainageTriggerRoutesForTesting } from '@/lib/pin-chainage-flag'
import { pinChainageTable } from '@/data/pin-chainage'
import { FINISH_UTURN_TIP } from '@/test/migration-baseline/intended-changes'

vi.mock('@/context/AuthContext', () => ({
  usePlanFeatures: () => ({ mapNav: true, errorPanel: true, canSwitchViews: true, routeAudio: true }),
}))
vi.mock('@/hooks/useExamLayoutMode', () => ({ useExamLayoutMode: () => 'desktop' as const }))

const h = vi.hoisted(() => ({
  gpsCb: null as null | ((pos: unknown) => void),
  truthChainage: 0,
  fixIndex: -1,
  heading: null as number | null,
  played: [] as Array<{ pinId: string; url: string; fixIndex: number; truthChainage: number }>,
}))

vi.mock('@/lib/audio', () => ({
  audioEngine: {
    play: vi.fn(),
    playDetailed: vi.fn((url: string, pinId: string, _instruction: string, options?: { onEnded?: () => void }) => {
      h.played.push({ pinId, url, fixIndex: h.fixIndex, truthChainage: h.truthChainage })
      options?.onEnded?.()
      return Promise.resolve('played')
    }),
    unlock: vi.fn(),
    isBusy: vi.fn(() => false),
    stopAll: vi.fn(),
    preload: vi.fn(),
    preloadAll: vi.fn(),
    setVolume: vi.fn(),
  },
}))

vi.mock('@/lib/gps', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/gps')>()
  return {
    ...actual,
    hasGpsConsent: vi.fn(() => false),
    markGpsConsentGranted: vi.fn(),
    clearGpsConsent: vi.fn(),
    requestGpsOnce: vi.fn(),
    requestWakeLock: vi.fn(() => Promise.resolve(() => {})),
    shouldAutoStartGps: vi.fn(() => Promise.resolve(false)),
    getGpsEnvironmentIssue: vi.fn(() => null),
    watchGps: vi.fn((cb: (pos: unknown) => void) => {
      h.gpsCb = cb
      return () => {}
    }),
  }
})

vi.mock('@/components/ExamErrorGrid', () => ({ ExamErrorGrid: () => <div /> }))
vi.mock('@/components/ExamLiveMap', () => ({
  ExamLiveMap: (props: { heading: number | null }) => {
    h.heading = props.heading
    return <div />
  },
}))
vi.mock('@/components/ExamScoreboard', () => ({ ExamScoreboard: () => <div /> }))
vi.mock('@/components/ExamSummary', () => ({ ExamSummary: () => <div /> }))
vi.mock('@/components/ExamViewSwitcher', () => ({ ExamViewSwitcher: () => <div /> }))
vi.mock('@/components/GpsAccuracyBadge', () => ({ GpsAccuracyBadge: () => <div /> }))
vi.mock('@/components/RoutePreviewMap', () => ({ RoutePreviewMap: () => <div /> }))

const ROUTES: readonly ActiveRouteId[] = ['route-1', 'route-2', 'route-3', 'route-4']
const MODES = ['LEGACY', 'KILOMETRE'] as const
/** A voice earlier than (lead + this) before its PIN kilometre is premature. */
const PREMATURE_SLACK_M = 25
/** A voice later than this after its PIN kilometre is late. */
const LATE_LIMIT_M = 45
/** Matched chainage further than this from the truth while moving = wrong segment. */
const MATCH_ERROR_M = 40
/** Arrow pointing more than this away from every road bearing within ±25 m of the car = backwards. */
const ARROW_REVERSE_DEG = 100

type FixLog = {
  truth: number
  speed: number
  heading: number | null
  status: string | null
  direction: string | null
  chainage: number | null
  /** Route progress the app ADOPTED (after all guards), carried forward. */
  progress: number | null
  /** Why the app did not adopt this fix's match (diagnostic). */
  held: string | null
}

export type RunReport = {
  route: string
  mode: string
  profile: string
  fixes: number
  durationS: number
  pins: number
  played: number
  missed: number[]
  duplicates: number[]
  outOfOrder: number[]
  premature: Array<{ order: number; offsetM: number }>
  late: Array<{ order: number; offsetM: number }>
  /** Every PIN that carries a "300 m" voice, and where it was spoken. */
  warn300: Array<{ order: number; offsetM: number | null }>
  startPin1OffsetM: number | null
  startMatchProblems: string[]
  matchErrors: Array<{ truth: number; chainage: number | null; status: string | null; direction: string | null }>
  backwardDirectionFixes: number
  progressErrors: Array<{ truth: number; progress: number | null }>
  progressBackSteps: Array<{ truth: number; from: number; to: number }>
  arrowReverse: Array<{ truth: number; heading: number }>
  uturnSwingBackDeg: number
  uturnHeadings: string
  finishPinPlayed: boolean
  nonPinVoices: string[]
}

const turnDiff = (a: number, b: number) => Math.abs(((b - a + 540) % 360) - 180)

function routeFor(slug: ActiveRouteId): RouteWithPins {
  return currentProductionRoutes().find((route) => route.slug === slug)!
}

async function drive(slug: ActiveRouteId, mode: (typeof MODES)[number], profile: DriveProfile): Promise<RunReport> {
  cleanup()
  localStorage.clear()
  h.played = []
  h.gpsCb = null
  h.fixIndex = -1
  h.heading = null
  const route = routeFor(slug)
  const pins = [...route.pins].sort((a, b) => a.sort_order - b.sort_order)
  const geometry = prepareRouteGeometry(slug, examRouteLine(slug, pins))
  // REALISTIC_SEED shifts every profile's seed: a different random drive (gaps,
  // drift, spikes, traffic-stop places) per matrix run.
  const seedShift = Number(process.env.REALISTIC_SEED ?? 0) || 0
  const fixes: RealisticFix[] = synthesizeRealisticDrive(
    geometry,
    { ...profile, seed: profile.seed + seedShift },
    { startTimestampMs: 1_800_000_000_000 },
  )
  setChainageTriggerRoutesForTesting(mode === 'KILOMETRE' ? [slug] : [])
  let clock = fixes[0]!.deliveredAtMs - 5_000
  const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => clock)
  let lastMatch: { status: string; direction: string; chainage: number | null } | null = null
  let progress: number | null = null
  let held: string | null = null
  const logSpy = vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
    if (args[0] === '[ROUTE PROGRESS]' && args[2] === '| Adopted:') progress = Number(String(args[3]).replace(/m$/, ''))
    if (args[0] === '[ROUTE PROGRESS]' && args[2] === '| Held:') held = args.slice(3).join(' ')
    if (args[0] === '[ROUTE MATCH]') {
      const chainageText = String(args[7] ?? '')
      lastMatch = {
        status: String(args[3]),
        direction: String(args[5]),
        chainage: /^\d+m$/.test(chainageText) ? Number(chainageText.slice(0, -1)) : null,
      }
    }
  })
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const logs: FixLog[] = []
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  try {
    saveActiveExam({
      routeId: route.id,
      routeSlug: route.slug,
      routeName: route.name_ka,
      phase: 'active',
      exam: createExamSession(route.id, route.name_ka),
      userPos: [fixes[0]!.lat, fixes[0]!.lng],
      heading: 0,
      speedKmh: 0,
      elapsedMs: 1000,
      triggeredPins: [],
      triggeredSortOrders: [],
      savedAt: clock,
    })
    render(<ExamDriveSession route={route} />)
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30))
    })
    expect(h.gpsCb).toBeTypeOf('function')
    for (const [index, fix] of fixes.entries()) {
      // Real time keeps running through GPS gaps: let the app's timers tick.
      const prev = index > 0 ? fixes[index - 1]! : null
      if (prev && fix.deliveredAtMs - prev.deliveredAtMs > 1_400) {
        for (let tt = prev.deliveredAtMs + 250; tt < fix.deliveredAtMs; tt += 250) {
          clock = tt
          const k = (tt - prev.deliveredAtMs) / (fix.deliveredAtMs - prev.deliveredAtMs)
          h.truthChainage = prev.truthChainageMeters + (fix.truthChainageMeters - prev.truthChainageMeters) * k
          await act(async () => {
            vi.advanceTimersByTime(250)
          })
        }
      }
      clock = fix.deliveredAtMs
      h.fixIndex = index
      h.truthChainage = fix.truthChainageMeters
      lastMatch = null
      held = null
      const { truthChainageMeters: _t, truthSpeedMps: _s, deliveredAtMs: _d, ...position } = fix
      await act(async () => {
        h.gpsCb!(position satisfies GpsPosition)
        await Promise.resolve()
      })
      const match = lastMatch as { status: string; direction: string; chainage: number | null } | null
      logs.push({
        truth: fix.truthChainageMeters,
        speed: fix.truthSpeedMps,
        heading: h.heading,
        status: match?.status ?? null,
        direction: match?.direction ?? null,
        chainage: match?.chainage ?? null,
        progress,
        held,
      })
    }
  } finally {
    cleanup()
    vi.useRealTimers()
    nowSpy.mockRestore()
    logSpy.mockRestore()
    setChainageTriggerRoutesForTesting(null)
  }

  if (process.env.REALISTIC_TRACE) {
    writeFileSync(
      `${process.env.REALISTIC_TRACE}-${slug}-${mode}-${profile.id}.json`,
      JSON.stringify(logs.map((log, i) => ({ ...log, fix: fixes[i] })), null, 0),
    )
  }

  // ---- audio audit -------------------------------------------------------
  const table = pinChainageTable(slug)!
  const entry = new Map(table.pins.map((pin) => [pin.sort_order, pin]))
  const orderById = new Map(route.pins.map((pin) => [pin.id, pin.sort_order]))
  const pinPlays = h.played.filter((item) => orderById.has(item.pinId))
  const orders = pinPlays.map((item) => orderById.get(item.pinId)!)
  const seen = new Set<number>()
  const duplicates: number[] = []
  for (const order of orders) {
    if (seen.has(order)) duplicates.push(order)
    seen.add(order)
  }
  const outOfOrder = orders.filter((order, i) => i > 0 && order < orders[i - 1]!)
  const allOrders = pins.map((pin) => pin.sort_order)
  const missed = allOrders.filter((order) => !seen.has(order))
  const premature: RunReport['premature'] = []
  const late: RunReport['late'] = []
  const offsetOf = new Map<number, number>()
  for (const item of pinPlays) {
    const order = orderById.get(item.pinId)!
    const pin = entry.get(order)
    if (!pin) continue
    const offset = Math.round(item.truthChainage - pin.chainage_m)
    if (!offsetOf.has(order)) offsetOf.set(order, offset)
    if (offset < -(pin.lead_m + PREMATURE_SLACK_M)) premature.push({ order, offsetM: offset })
    if (offset > LATE_LIMIT_M) late.push({ order, offsetM: offset })
  }
  const warn300 = pins
    .filter((pin) => /300/.test(`${pin.instruction_ka ?? ''} ${pin.audio_url ?? ''}`))
    .map((pin) => ({ order: pin.sort_order, offsetM: offsetOf.get(pin.sort_order) ?? null }))

  // ---- start ---------------------------------------------------------------
  const startMatchProblems: string[] = []
  for (const log of logs.filter((item) => item.truth > 30 && item.truth < 400 && item.speed > 2)) {
    if (log.progress != null && Math.abs(log.progress - log.truth) > MATCH_ERROR_M) {
      startMatchProblems.push(`progress ${log.progress} m while at ${log.truth.toFixed(0)} m`)
    }
  }

  // ---- matching over the whole drive ----------------------------------------
  const moving = logs.filter((log) => log.speed > 2)
  const matchErrors = moving
    .filter((log) => log.chainage != null && Math.abs(log.chainage - log.truth) > MATCH_ERROR_M)
    .map((log) => ({ truth: Math.round(log.truth), chainage: log.chainage, status: log.status, direction: log.direction }))
  const backwardDirectionFixes = moving.filter((log) => log.direction === 'reverse').length
  // Adopted progress (what drives PINs, km and the map): never far off, never backwards.
  const progressErrors = moving
    .filter((log) => log.progress != null && Math.abs(log.progress - log.truth) > MATCH_ERROR_M)
    .map((log) => ({ truth: Math.round(log.truth), progress: log.progress }))
  const progressBackSteps: Array<{ truth: number; from: number; to: number }> = []
  for (let i = 1; i < logs.length; i += 1) {
    const a = logs[i - 1]!.progress
    const b = logs[i]!.progress
    if (a != null && b != null && b < a - 10) progressBackSteps.push({ truth: Math.round(logs[i]!.truth), from: a, to: b })
  }

  // ---- arrow ---------------------------------------------------------------
  const arrowReverse: RunReport['arrowReverse'] = []
  for (const log of moving) {
    if (log.heading == null) continue
    let best = 360
    for (let c = log.truth - 25; c <= log.truth + 25; c += 2) {
      const bearing = forwardBearingAlongRoute(geometry, Math.max(0, c), 10)
      if (bearing != null) best = Math.min(best, turnDiff(log.heading, bearing))
    }
    if (best > ARROW_REVERSE_DEG) arrowReverse.push({ truth: Math.round(log.truth), heading: Math.round(log.heading) })
  }
  // Finish U-turn: the arrow rotates one way (anticlockwise); measure the worst swing back.
  let tipCh = 0
  let bestD = Infinity
  for (let i = Math.floor(geometry.coordinates.length * 0.8); i < geometry.coordinates.length; i += 1) {
    const p = geometry.coordinates[i]!
    const d = Math.hypot((p[0] - FINISH_UTURN_TIP[0]) * 111_320, (p[1] - FINISH_UTURN_TIP[1]) * 82_800)
    if (d < bestD) {
      bestD = d
      tipCh = geometry.cumulativeMeters[i]!
    }
  }
  const uturn = logs.filter((log) => log.truth > tipCh - 40 && log.truth < tipCh + 40 && log.heading != null)
  let uturnSwingBackDeg = 0
  for (let i = 1; i < uturn.length; i += 1) {
    const signed = ((uturn[i]!.heading! - uturn[i - 1]!.heading! + 540) % 360) - 180
    uturnSwingBackDeg = Math.max(uturnSwingBackDeg, signed)
  }

  const finishOrder = allOrders[allOrders.length - 1]!
  const pin1 = entry.get(allOrders[0]!)
  const pin1Play = pinPlays.find((item) => orderById.get(item.pinId) === allOrders[0])
  return {
    route: slug,
    mode,
    profile: profile.id,
    fixes: fixes.length,
    durationS: Math.round((fixes[fixes.length - 1]!.deliveredAtMs - fixes[0]!.deliveredAtMs) / 1000),
    pins: allOrders.length,
    played: pinPlays.length,
    missed,
    duplicates,
    outOfOrder,
    premature,
    late,
    warn300,
    startPin1OffsetM: pin1 && pin1Play ? Math.round(pin1Play.truthChainage - pin1.chainage_m) : null,
    startMatchProblems,
    matchErrors,
    backwardDirectionFixes,
    progressErrors,
    progressBackSteps,
    arrowReverse,
    uturnSwingBackDeg: Math.round(uturnSwingBackDeg),
    uturnHeadings: uturn.map((log) => Math.round(log.heading!)).join(' '),
    finishPinPlayed: seen.has(finishOrder),
    nonPinVoices: h.played.filter((item) => !orderById.has(item.pinId)).map((item) => `${item.pinId}@${Math.round(item.truthChainage)}m`),
  }
}

const reports: RunReport[] = []

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  localStorage.clear()
  if (process.env.REALISTIC_REPORT) writeFileSync(process.env.REALISTIC_REPORT, JSON.stringify(reports, null, 1))
})

describe('realistic GPS drive — all four routes, start to finish', () => {
  for (const slug of ROUTES) {
    for (const mode of MODES) {
      for (const profile of REALISTIC_PROFILES) {
        it(`${slug} ${mode} ${profile.id}: ${profile.description}`, async () => {
          const report = await drive(slug, mode, profile)
          reports.push(report)
          expect({
            missed: report.missed,
            duplicates: report.duplicates,
            outOfOrder: report.outOfOrder,
            premature: report.premature,
            late: report.late,
            startMatchProblems: report.startMatchProblems,
            progressErrors: report.progressErrors,
            progressBackSteps: report.progressBackSteps,
            arrowReverse: report.arrowReverse,
            finishPinPlayed: report.finishPinPlayed,
          }).toEqual({
            missed: [],
            duplicates: [],
            outOfOrder: [],
            premature: [],
            late: [],
            startMatchProblems: [],
            progressErrors: [],
            progressBackSteps: [],
            arrowReverse: [],
            finishPinPlayed: true,
          })
          expect(report.uturnSwingBackDeg, `finish U-turn arrow swing back: ${report.uturnHeadings}`).toBeLessThanOrEqual(25)
        }, 900_000)
      }
    }
  }
})

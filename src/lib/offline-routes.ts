// Per-route offline packages, built on the existing offline architecture:
//   * route geometry, PINs and instruction texts ship inside the app bundle
//     (TELAVI_ROUTES_FALLBACK is the source of truth) and are precached by the service
//     worker — available offline whenever the app shell is cached;
//   * the route's voice files are exactly collectPreloadAudioUrls(slug, pins) and are
//     stored in the existing verified voice cache via downloadOfflineAudio(), which the
//     service worker serves offline (CacheFirst + range requests);
//   * a small local registry remembers which routes were downloaded and the route-data
//     version, so a changed route can be offered as an update and deletes never remove
//     files another downloaded route still needs.
import { collectPreloadAudioUrls } from '@/data/route-audio'
import {
  OFFLINE_AUDIO_APPROX_MB,
  OFFLINE_AUDIO_URLS,
  VOICE_CACHE_NAME,
  checkOfflineAudio,
  downloadOfflineAudio,
  type DownloadProgress,
} from '@/lib/offline-audio'
import { getOfflineMapSource } from '@/lib/offline-map-config'
import { checkOfflineMap, deleteOfflineMap, downloadOfflineMap } from '@/lib/offline-map'
import type { PinRow } from '@/types/database'

export const OFFLINE_ROUTES_REGISTRY_KEY = 'cityroute-offline-routes-v1'

export type OfflineRouteInput = {
  slug: string
  name_ka: string
  pins: PinRow[]
  polyline?: unknown
}

export type OfflineRoutePackage = {
  slug: string
  audioUrls: string[]
  pinCount: number
  /** Hash of everything the route needs offline (geometry, PINs, texts, voice list). */
  version: string
  approxMB: number
}

type RegistryEntry = { version: string; audioUrls: string[]; downloadedAt: number }
type Registry = Record<string, RegistryEntry>

export type OfflineRouteStatus =
  | { state: 'unsupported' }
  | {
      /** app-pending: every voice file is stored, but the service worker does not control the page yet. */
      state: 'not-downloaded' | 'downloaded' | 'app-pending' | 'outdated' | 'incomplete'
      total: number
      missing: number
      appShellCached: boolean
    }

/** FNV-1a 32-bit — stable, dependency-free content version. */
function hash(text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16).padStart(8, '0')
}

export function routeOfflinePackage(route: OfflineRouteInput): OfflineRoutePackage {
  // Defensive: a route without pins must never break the routes page.
  const pins = [...(Array.isArray(route.pins) ? route.pins : [])].sort((a, b) => a.sort_order - b.sort_order)
  const audioUrls = collectPreloadAudioUrls(route.slug, pins)
  const fingerprint = JSON.stringify({
    slug: route.slug,
    polyline: route.polyline ?? null,
    pins: pins.map((p) => [p.sort_order, p.lat, p.lng, p.instruction_ka ?? null]),
    audio: [...audioUrls].sort(),
  })
  const share = OFFLINE_AUDIO_URLS.length ? audioUrls.length / OFFLINE_AUDIO_URLS.length : 0
  return {
    slug: route.slug,
    audioUrls,
    pinCount: pins.length,
    version: hash(fingerprint),
    approxMB: Math.max(0.1, Math.round(OFFLINE_AUDIO_APPROX_MB * share * 10) / 10),
  }
}

function readRegistry(): Registry {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(OFFLINE_ROUTES_REGISTRY_KEY) ?? '{}')
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Registry) : {}
  } catch {
    return {}
  }
}

function writeRegistry(registry: Registry) {
  try {
    window.localStorage.setItem(OFFLINE_ROUTES_REGISTRY_KEY, JSON.stringify(registry))
  } catch {
    /* storage unavailable: statuses fall back to "not downloaded" */
  }
}

/**
 * The bundled route data is offline only when the service worker controls the page.
 * A controlling worker has finished installing, i.e. its precache (app shell + route data)
 * is complete, and it serves /audio/** from the voice cache.
 */
function appShellCached(): boolean {
  return typeof navigator !== 'undefined' && Boolean(navigator.serviceWorker?.controller)
}

export async function checkOfflineRoute(route: OfflineRouteInput): Promise<OfflineRouteStatus> {
  const pkg = routeOfflinePackage(route)
  const audio = await checkOfflineAudio(pkg.audioUrls)
  if (audio.state === 'unsupported') return { state: 'unsupported' }
  const missing = audio.state === 'ready' ? 0 : audio.missing
  const entry = readRegistry()[route.slug]
  const base = { total: pkg.audioUrls.length, missing, appShellCached: appShellCached() }
  // "Ready" only when the files are really stored AND the app works offline.
  const stored = base.appShellCached ? 'downloaded' : 'app-pending'
  // No registry entry (e.g. files saved earlier by the voice download card): trust the cache.
  if (!entry) return { state: missing === 0 ? stored : 'not-downloaded', ...base }
  if (entry.version !== pkg.version) return { state: 'outdated', ...base }
  return { state: missing === 0 ? stored : 'incomplete', ...base }
}

/** Downloads (or updates) one route's voice files into the verified voice cache. */
export async function downloadOfflineRoute(
  route: OfflineRouteInput,
  onProgress?: (progress: DownloadProgress) => void,
): Promise<OfflineRouteStatus> {
  const pkg = routeOfflinePackage(route)
  const result = await downloadOfflineAudio(onProgress, pkg.audioUrls)
  if (result.state === 'unsupported') return { state: 'unsupported' }
  if (result.state === 'ready') {
    const registry = readRegistry()
    registry[route.slug] = { version: pkg.version, audioUrls: pkg.audioUrls, downloadedAt: Date.now() }
    writeRegistry(registry)
  }
  return checkOfflineRoute(route)
}

/**
 * Removes one downloaded route. Voice files still needed by another downloaded route stay.
 * Returns the number of bytes freed.
 */
export async function deleteOfflineRoute(route: OfflineRouteInput): Promise<number> {
  const registry = readRegistry()
  const entry = registry[route.slug]
  const own = entry?.audioUrls ?? routeOfflinePackage(route).audioUrls
  delete registry[route.slug]
  writeRegistry(registry)
  const stillNeeded = new Set(Object.values(registry).flatMap((other) => other.audioUrls))
  if (typeof caches === 'undefined') return 0
  const cache = await caches.open(VOICE_CACHE_NAME)
  let freed = 0
  for (const url of own) {
    if (stillNeeded.has(url)) continue
    const response = await cache.match(url)
    if (!response) continue
    try {
      freed += (await response.clone().blob()).size
    } catch {
      /* size unknown */
    }
    await cache.delete(url)
  }
  return freed
}

// ---------------------------------------------------------------------------
// All routes at once (one button): the same downloaders, one combined progress.
// ---------------------------------------------------------------------------

export type AllRoutesProgress = {
  /** Files processed so far (already stored files count instantly) / all files. */
  done: number
  total: number
  /** Per route: ready once all of its voice files are stored. */
  routes: Record<string, 'waiting' | 'downloading' | 'ready'>
  /** Map tiles phase (only when the offline map host is configured). */
  map: 'not-configured' | 'waiting' | 'downloading' | 'ready'
}

export type AllRoutesSummary = {
  routes: Record<string, OfflineRouteStatus>
  allReady: boolean
  map: 'not-configured' | 'unsupported' | 'ready' | 'missing'
}

/** Voice files ordered route by route (each file once), with each route's completion index. */
function orderedVoicePlan(routes: OfflineRouteInput[]) {
  const urls: string[] = []
  const seen = new Set<string>()
  const finishAt: Record<string, number> = {}
  for (const route of routes) {
    for (const url of routeOfflinePackage(route).audioUrls) {
      if (!seen.has(url)) {
        seen.add(url)
        urls.push(url)
      }
    }
    finishAt[route.slug] = urls.length
  }
  return { urls, finishAt }
}

export async function checkAllOfflineRoutes(routes: OfflineRouteInput[]): Promise<AllRoutesSummary> {
  const entries = await Promise.all(routes.map(async (r) => [r.slug, await checkOfflineRoute(r)] as const))
  const statuses = Object.fromEntries(entries) as Record<string, OfflineRouteStatus>
  let map: AllRoutesSummary['map'] = 'not-configured'
  if (getOfflineMapSource()) {
    const m = await checkOfflineMap()
    map = m.state === 'ready' ? 'ready' : m.state === 'unsupported' ? 'unsupported' : 'missing'
  }
  const routesReady = routes.length > 0 && entries.every(([, s]) => s.state === 'downloaded')
  return { routes: statuses, allReady: routesReady && (map === 'ready' || map === 'not-configured'), map }
}

/**
 * Downloads every route's offline material with one call: each route's voice files into
 * the verified voice cache (only missing files are fetched) and, when configured, the
 * shared offline map. Marks each route downloaded at its current data version.
 */
export async function downloadAllOfflineRoutes(
  routes: OfflineRouteInput[],
  onProgress?: (progress: AllRoutesProgress) => void,
  signal?: AbortSignal,
): Promise<AllRoutesSummary> {
  const { urls, finishAt } = orderedVoicePlan(routes)
  const mapConfigured = getOfflineMapSource() !== null
  const mapStatus = mapConfigured ? await checkOfflineMap() : null
  const mapTiles = mapStatus && 'total' in mapStatus ? Number(mapStatus.total) || 0 : 0
  const total = urls.length + (mapConfigured && mapStatus?.state !== 'ready' ? mapTiles : 0)
  const routeState = (done: number): AllRoutesProgress['routes'] => {
    const out: AllRoutesProgress['routes'] = {}
    let previous = 0
    for (const route of routes) {
      const end = finishAt[route.slug]
      out[route.slug] = done >= end ? 'ready' : done >= previous ? 'downloading' : 'waiting'
      previous = end
    }
    return out
  }
  const mapState = (phase: AllRoutesProgress['map']) => (mapConfigured ? phase : 'not-configured')

  const voice = await downloadOfflineAudio((p) => {
    onProgress?.({ done: p.done, total, routes: routeState(p.done), map: mapState('waiting') })
  }, urls)
  if (voice.state === 'unsupported') return { routes: {}, allReady: false, map: 'unsupported' }

  const registry = readRegistry()
  for (const route of routes) {
    const pkg = routeOfflinePackage(route)
    registry[route.slug] = { version: pkg.version, audioUrls: pkg.audioUrls, downloadedAt: Date.now() }
  }
  writeRegistry(registry)

  if (mapConfigured && mapStatus?.state !== 'ready') {
    await downloadOfflineMap({
      signal,
      onProgress: (p) => onProgress?.({ done: urls.length + p.done, total, routes: routeState(urls.length), map: 'downloading' }),
    })
  }
  onProgress?.({ done: total, total, routes: routeState(urls.length), map: mapState('ready') })
  return checkAllOfflineRoutes(routes)
}

/** Removes all downloaded route material (voice files + route registry, and the offline map). */
export async function deleteAllOfflineRoutes(routes: OfflineRouteInput[]): Promise<number> {
  const { urls } = orderedVoicePlan(routes)
  writeRegistry({})
  let freed = 0
  if (typeof caches !== 'undefined') {
    const cache = await caches.open(VOICE_CACHE_NAME)
    for (const url of urls) {
      const response = await cache.match(url)
      if (!response) continue
      try {
        freed += (await response.clone().blob()).size
      } catch {
        /* size unknown */
      }
      await cache.delete(url)
    }
  }
  if (getOfflineMapSource()) {
    const map = await checkOfflineMap()
    if (map.state !== 'not-configured' && map.state !== 'unsupported' && 'totalBytes' in map && map.state !== 'missing') {
      freed += Number(map.totalBytes) || 0
    }
    await deleteOfflineMap()
  }
  return freed
}

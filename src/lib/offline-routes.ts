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
  | { state: 'not-downloaded' | 'downloaded' | 'outdated' | 'incomplete'; total: number; missing: number; appShellCached: boolean }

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

/** The bundled route data is offline only when the service worker controls the page. */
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
  if (!entry) return { state: 'not-downloaded', ...base }
  if (entry.version !== pkg.version) return { state: 'outdated', ...base }
  return { state: missing === 0 ? 'downloaded' : 'incomplete', ...base }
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

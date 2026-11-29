// Offline map source configuration (PWA Stage 4C).
//
// The tiles are NOT hosted yet. Until a host is approved and configured, the offline
// map feature stays OFF and the app keeps using its current online map unchanged.
// To enable it later, set VITE_OFFLINE_MAP_BASE_URL at build time to the folder that
// contains the versioned map, e.g. https://tiles.cityroute.ge/cityroute-map
// (expected layout: <base>/telavi-v1/manifest.json and <base>/telavi-v1/{z}/{x}/{y}.webp,
// served with CORS `Access-Control-Allow-Origin` for the app origin).

/** Map version this app build uses. Bump together with the service-worker cacheName. */
export const OFFLINE_MAP_ID = 'telavi-v1'
export const OFFLINE_MAP_CACHE_PREFIX = 'cityroute-map-'
export const OFFLINE_MAP_CACHE_NAME = `${OFFLINE_MAP_CACHE_PREFIX}${OFFLINE_MAP_ID}`
/** Required last path segment of the base URL (the service worker matches it). */
export const OFFLINE_MAP_PATH_SEGMENT = 'cityroute-map'

/** Coverage of telavi-v1 (manifest `bounds`): no tile requests outside it. */
export const OFFLINE_MAP_BOUNDS = {
  south: 41.908056,
  west: 45.442064,
  north: 41.943769,
  east: 45.518828,
} as const
export const OFFLINE_MAP_MIN_NATIVE_ZOOM = 12
export const OFFLINE_MAP_MAX_NATIVE_ZOOM = 18
export const OFFLINE_MAP_ATTRIBUTION_TEXT = '© OpenStreetMap contributors · Protomaps'
/** telavi-v1 manifest: 1484 tiles, 11,611,096 bytes. Shown before the manifest is fetched. */
export const OFFLINE_MAP_APPROX_MB = 11.1

export type OfflineMapSource = {
  /** e.g. https://tiles.cityroute.ge/cityroute-map (no trailing slash) */
  baseUrl: string
  mapId: string
}

/** Accepts https URLs, or http only for local development hosts; must end with /cityroute-map. */
export function normalizeOfflineMapBaseUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.trim() === '') return null
  let url: URL
  try {
    url = new URL(raw.trim())
  } catch {
    return null
  }
  const localHttp = url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (url.protocol !== 'https:' && !localHttp) return null
  if (url.search || url.hash || url.username || url.password) return null
  const path = url.pathname.replace(/\/+$/, '')
  if (!path.endsWith(`/${OFFLINE_MAP_PATH_SEGMENT}`)) return null
  return `${url.origin}${path}`
}

export function getOfflineMapSource(
  env: Record<string, unknown> = import.meta.env as unknown as Record<string, unknown>,
): OfflineMapSource | null {
  const baseUrl = normalizeOfflineMapBaseUrl(env.VITE_OFFLINE_MAP_BASE_URL)
  return baseUrl ? { baseUrl, mapId: OFFLINE_MAP_ID } : null
}

export function offlineMapTileTemplate(source: OfflineMapSource): string {
  return `${source.baseUrl}/${source.mapId}/{z}/{x}/{y}.webp`
}

export function offlineMapTileUrl(source: OfflineMapSource, z: number, x: number, y: number): string {
  return `${source.baseUrl}/${source.mapId}/${z}/${x}/${y}.webp`
}

export function offlineMapManifestUrl(source: OfflineMapSource): string {
  return `${source.baseUrl}/${source.mapId}/manifest.json`
}

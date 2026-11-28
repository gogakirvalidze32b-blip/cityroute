import {
  OFFLINE_MAP_ATTRIBUTION_TEXT,
  OFFLINE_MAP_BOUNDS,
  OFFLINE_MAP_MAX_NATIVE_ZOOM,
  OFFLINE_MAP_MIN_NATIVE_ZOOM,
  getOfflineMapSource,
  offlineMapTileTemplate,
  type OfflineMapSource,
} from '@/lib/offline-map-config'

export type MapTileLayer = {
  url: string
  subdomains?: string
  maxNativeZoom?: number
  maxZoom?: number
  opacity?: number
}

export type MapTilesDefinition = {
  layers: MapTileLayer[]
  attribution: string
  /** Plain-text attribution shown by MapAttribution (required by the OSM licence). */
  attributionText: string
  maxNativeZoom: number
  maxZoom: number
  keepBuffer?: number
  /** Overrides the caller's detectRetina (e.g. @2x tiles must not be zoom-shifted). */
  detectRetina?: boolean
  minNativeZoom?: number
  /** [[south, west], [north, east]] — no tile requests outside. */
  bounds?: [[number, number], [number, number]]
}

/** OpenStreetMap standard tiles — no API key required. (Current online map, unchanged.) */
export const OSM_MAP_TILES: MapTilesDefinition = {
  layers: [
    {
      url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
      subdomains: 'abc',
    },
  ],
  attribution:
    '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  attributionText: '© OpenStreetMap contributors',
  maxNativeZoom: 20,
  maxZoom: 20,
  keepBuffer: 8,
}

/**
 * CityRoute's own Telavi tiles (Stage 4B): 256 CSS px rendered at 2x (512 px WebP),
 * so detectRetina must be off; z19–20 scale z18. Cached by the service worker after
 * the user downloads the offline map, otherwise loaded online from the same host.
 */
export function offlineMapTiles(source: OfflineMapSource): MapTilesDefinition {
  return {
    layers: [{ url: offlineMapTileTemplate(source) }],
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors · <a href="https://protomaps.com">Protomaps</a>',
    attributionText: OFFLINE_MAP_ATTRIBUTION_TEXT,
    maxNativeZoom: OFFLINE_MAP_MAX_NATIVE_ZOOM,
    maxZoom: 20,
    keepBuffer: 8,
    detectRetina: false,
    minNativeZoom: OFFLINE_MAP_MIN_NATIVE_ZOOM,
    bounds: [
      [OFFLINE_MAP_BOUNDS.south, OFFLINE_MAP_BOUNDS.west],
      [OFFLINE_MAP_BOUNDS.north, OFFLINE_MAP_BOUNDS.east],
    ],
  }
}

/**
 * Active basemap. Until an offline map host is configured (VITE_OFFLINE_MAP_BASE_URL),
 * this is exactly the previous OpenStreetMap definition.
 */
export function resolveMapTiles(source: OfflineMapSource | null = getOfflineMapSource()): MapTilesDefinition {
  return source ? offlineMapTiles(source) : OSM_MAP_TILES
}

export const MAP_TILES: MapTilesDefinition = resolveMapTiles()

export const MAP_TILE_HOSTS = [
  'https://a.tile.openstreetmap.org',
  'https://b.tile.openstreetmap.org',
  'https://c.tile.openstreetmap.org',
] as const

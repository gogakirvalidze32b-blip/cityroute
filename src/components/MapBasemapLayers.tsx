import { TileLayer } from 'react-leaflet'
import type { MapTileLayer, MapTilesDefinition } from '@/lib/map-tiles'

type Props = {
  tiles: MapTilesDefinition
  detectRetina?: boolean
  enabled?: boolean
}

const ERROR_TILE =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='256' height='256'%3E%3Crect fill='%231e293b' width='256' height='256'/%3E%3C/svg%3E"

/**
 * Leaflet TileLayer options for one basemap layer. Keys whose value is undefined are left
 * out: Leaflet copies an explicit `undefined` over its defaults, and an undefined
 * `subdomains` makes getTileUrl throw (it always resolves `{s}`). The OpenStreetMap layer
 * (subdomains 'abc') produces exactly the same options as before.
 */
export function basemapTileOptions(
  layer: MapTileLayer,
  index: number,
  tiles: MapTilesDefinition,
  detectRetina: boolean | undefined,
) {
  const options = {
    attribution: index === 0 ? tiles.attribution : undefined,
    subdomains: layer.subdomains,
    maxNativeZoom: layer.maxNativeZoom ?? tiles.maxNativeZoom,
    maxZoom: layer.maxZoom ?? tiles.maxZoom,
    opacity: layer.opacity,
    // The tile definition may override retina handling (CityRoute @2x tiles) and limit
    // requests to its coverage; the OpenStreetMap definition sets neither (unchanged).
    detectRetina: tiles.detectRetina ?? detectRetina,
    minNativeZoom: tiles.minNativeZoom,
    bounds: tiles.bounds,
    keepBuffer: 4,
    updateWhenIdle: false,
    updateWhenZooming: false,
    errorTileUrl: ERROR_TILE,
  }
  if (options.subdomains === undefined) delete (options as Partial<typeof options>).subdomains
  return options
}

export function MapBasemapLayers({ tiles, detectRetina, enabled = true }: Props) {
  if (!enabled) return null

  return (
    <>
      {tiles.layers.map((layer, index) => (
        <TileLayer key={layer.url} url={layer.url} {...basemapTileOptions(layer, index, tiles, detectRetina)} />
      ))}
    </>
  )
}

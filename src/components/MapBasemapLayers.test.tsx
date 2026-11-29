import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import L from 'leaflet'
import { MapBasemapLayers, basemapTileOptions } from '@/components/MapBasemapLayers'
import { MAP_TILES, OSM_MAP_TILES, offlineMapTiles } from '@/lib/map-tiles'

const tileProps = vi.hoisted(() => ({ last: null as null | Record<string, unknown> }))
vi.mock('react-leaflet', () => ({
  TileLayer: (props: { url: string } & Record<string, unknown>) => {
    tileProps.last = props
    return <div data-testid="map-tile" data-url={props.url} />
  },
}))

describe('MapBasemapLayers', () => {
  it('does not request basemap tiles when offline mode disables them', () => {
    render(<MapBasemapLayers tiles={MAP_TILES} enabled={false} />)

    expect(screen.queryAllByTestId('map-tile')).toHaveLength(0)
  })

  it('preserves the default basemap behavior outside offline mode', () => {
    render(<MapBasemapLayers tiles={MAP_TILES} />)

    expect(screen.getAllByTestId('map-tile')).toHaveLength(MAP_TILES.layers.length)
  })

  it('keeps the caller retina setting and adds no bounds for the OpenStreetMap layer', () => {
    render(<MapBasemapLayers tiles={OSM_MAP_TILES} detectRetina />)
    expect(tileProps.last).toMatchObject({ detectRetina: true, bounds: undefined, minNativeZoom: undefined, maxNativeZoom: 20 })
  })

  it('applies @2x CityRoute tile overrides (no retina shift, coverage bounds, native zooms)', () => {
    const tiles = offlineMapTiles({ baseUrl: 'https://tiles.example.test/cityroute-map', mapId: 'telavi-v1' })
    render(<MapBasemapLayers tiles={tiles} detectRetina />)
    expect(tileProps.last).toMatchObject({
      url: 'https://tiles.example.test/cityroute-map/telavi-v1/{z}/{x}/{y}.webp',
      detectRetina: false,
      minNativeZoom: 12,
      maxNativeZoom: 18,
      bounds: tiles.bounds,
    })
    expect(tileProps.last).not.toHaveProperty('subdomains')
  })

  it('real Leaflet builds tile URLs for both layers (no undefined subdomains crash)', () => {
    const offline = offlineMapTiles({ baseUrl: 'https://tiles.example.test/cityroute-map', mapId: 'telavi-v1' })
    for (const [tiles, expected] of [
      [offline, 'https://tiles.example.test/cityroute-map/telavi-v1/16/41047/24348.webp'],
      [OSM_MAP_TILES, /^https:\/\/[abc]\.tile\.openstreetmap\.org\/16\/41047\/24348\.png$/],
    ] as const) {
      const layer = L.tileLayer(tiles.layers[0].url, basemapTileOptions(tiles.layers[0], 0, tiles, true))
      ;(layer as unknown as { _tileZoom: number })._tileZoom = 16
      const url = layer.getTileUrl(Object.assign(L.point(41047, 24348), { z: 16 }) as L.Coords)
      if (typeof expected === 'string') expect(url).toBe(expected)
      else expect(url).toMatch(expected)
    }
    expect(basemapTileOptions(OSM_MAP_TILES.layers[0], 0, OSM_MAP_TILES, true).subdomains).toBe('abc')
  })
})

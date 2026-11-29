import { describe, expect, it } from 'vitest'
import { MAP_TILES, OSM_MAP_TILES, resolveMapTiles } from './map-tiles'

describe('active map tiles', () => {
  it('stays on the existing OpenStreetMap layer while no offline map host is configured', () => {
    expect(resolveMapTiles(null)).toBe(OSM_MAP_TILES)
    expect(MAP_TILES).toBe(OSM_MAP_TILES) // this build: VITE_OFFLINE_MAP_BASE_URL is not set
    expect(OSM_MAP_TILES.layers[0].url).toBe('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png')
    expect(OSM_MAP_TILES.maxNativeZoom).toBe(20)
    expect(OSM_MAP_TILES.detectRetina).toBeUndefined()
    expect(OSM_MAP_TILES.bounds).toBeUndefined()
    expect(OSM_MAP_TILES.attributionText).toBe('© OpenStreetMap contributors')
  })

  it('uses CityRoute @2x tiles with correct zoom/retina/bounds once configured', () => {
    const tiles = resolveMapTiles({ baseUrl: 'https://tiles.cityroute.ge/cityroute-map', mapId: 'telavi-v1' })
    expect(tiles.layers).toEqual([{ url: 'https://tiles.cityroute.ge/cityroute-map/telavi-v1/{z}/{x}/{y}.webp' }])
    expect(tiles.detectRetina).toBe(false)
    expect(tiles.maxNativeZoom).toBe(18)
    expect(tiles.minNativeZoom).toBe(12)
    expect(tiles.maxZoom).toBe(20)
    expect(tiles.bounds?.[0][0]).toBeLessThan(tiles.bounds![1][0])
    expect(tiles.attributionText).toContain('© OpenStreetMap contributors')
  })
})

import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  OFFLINE_MAP_CACHE_NAME,
  getOfflineMapSource,
  normalizeOfflineMapBaseUrl,
  offlineMapManifestUrl,
  offlineMapTileUrl,
  type OfflineMapSource,
} from './offline-map-config'
import {
  OfflineMapError,
  checkOfflineMap,
  deleteOfflineMap,
  downloadOfflineMap,
  parseOfflineMapManifest,
  removeOutdatedMapCaches,
  verifyOfflineMap,
} from './offline-map'

const SOURCE: OfflineMapSource = { baseUrl: 'https://tiles.example.test/cityroute-map', mapId: 'telavi-v1' }

/** In-memory Cache Storage with the subset of the API the module uses. */
class FakeCache {
  store = new Map<string, Response>()
  async match(url: string) {
    const hit = this.store.get(url)
    return hit ? hit.clone() : undefined
  }
  async put(url: string, response: Response) {
    this.store.set(url, response)
  }
  async delete(url: string) {
    return this.store.delete(url)
  }
  async keys() {
    return [...this.store.keys()].map((url) => ({ url }))
  }
}
class FakeCacheStorage {
  caches = new Map<string, FakeCache>()
  async has(name: string) {
    return this.caches.has(name)
  }
  async open(name: string) {
    if (!this.caches.has(name)) this.caches.set(name, new FakeCache())
    return this.caches.get(name)!
  }
  async keys() {
    return [...this.caches.keys()]
  }
  async delete(name: string) {
    return this.caches.delete(name)
  }
}

function tileBytes(z: number, x: number, y: number): Uint8Array {
  return new TextEncoder().encode(`RIFF-fake-webp-${z}-${x}-${y}-${'x'.repeat((x + y) % 7)}`)
}

function makeManifest(n = 6) {
  const tiles: [number, number, number, number, string][] = []
  for (let i = 0; i < n; i += 1) {
    const [z, x, y] = [18, 164160 + i, 97380]
    const body = tileBytes(z, x, y)
    tiles.push([z, x, y, body.byteLength, createHash('sha256').update(body).digest('hex')])
  }
  return {
    schema: 1 as const,
    id: 'telavi-v1',
    version: 'v1',
    tileCount: tiles.length,
    totalBytes: tiles.reduce((s, t) => s + t[3], 0),
    minZoom: 12,
    maxNativeZoom: 18,
    tiles,
  }
}

function makeFetch(manifest: ReturnType<typeof makeManifest>, overrides: Record<string, () => Response> = {}) {
  return vi.fn(async (url: string) => {
    if (overrides[url]) return overrides[url]()
    if (url === offlineMapManifestUrl(SOURCE)) return new Response(JSON.stringify(manifest), { status: 200 })
    const m = url.match(/\/(\d+)\/(\d+)\/(\d+)\.webp$/)
    if (m) return new Response(tileBytes(+m[1], +m[2], +m[3]), { status: 200, headers: { 'content-type': 'image/webp' } })
    return new Response('not found', { status: 404 })
  }) as unknown as typeof fetch & ReturnType<typeof vi.fn>
}

describe('offline map configuration', () => {
  it('is OFF unless a valid base URL is configured (tiles are not hosted yet)', () => {
    expect(getOfflineMapSource({})).toBeNull()
    expect(getOfflineMapSource({ VITE_OFFLINE_MAP_BASE_URL: '' })).toBeNull()
    expect(getOfflineMapSource({ VITE_OFFLINE_MAP_BASE_URL: 'https://tiles.cityroute.ge/cityroute-map/' })).toEqual({
      baseUrl: 'https://tiles.cityroute.ge/cityroute-map',
      mapId: 'telavi-v1',
    })
  })

  it('a bare path means tiles shipped with the app (same origin)', () => {
    expect(normalizeOfflineMapBaseUrl('/cityroute-map', 'https://cityroute.ge')).toBe('https://cityroute.ge/cityroute-map')
    expect(normalizeOfflineMapBaseUrl('/cityroute-map', 'http://127.0.0.1:5186')).toBe('http://127.0.0.1:5186/cityroute-map')
    expect(normalizeOfflineMapBaseUrl('/cityroute-map', 'http://example.com')).toBeNull() // plain http only locally
    expect(normalizeOfflineMapBaseUrl('/other', 'https://cityroute.ge')).toBeNull()
    expect(normalizeOfflineMapBaseUrl('/cityroute-map', null)).toBeNull()
  })

  it('the app ships the telavi-v1 tiles and manifest the downloader expects', async () => {
    const { existsSync, readFileSync } = await import('node:fs')
    const { join } = await import('node:path')
    const dir = join(process.cwd(), 'public', 'cityroute-map', 'telavi-v1')
    const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))
    expect(manifest.id).toBe('telavi-v1')
    const missing = (manifest.tiles as Array<[number, number, number]>).filter(([z, x, y]) => !existsSync(join(dir, `${z}`, `${x}`, `${y}.webp`)))
    expect(missing).toEqual([])
  })

  it('accepts only https (or local http) URLs ending in /cityroute-map', () => {
    expect(normalizeOfflineMapBaseUrl('http://tiles.example.com/cityroute-map')).toBeNull()
    expect(normalizeOfflineMapBaseUrl('https://tiles.example.com/other')).toBeNull()
    expect(normalizeOfflineMapBaseUrl('https://tiles.example.com/cityroute-map?x=1')).toBeNull()
    expect(normalizeOfflineMapBaseUrl('javascript:alert(1)')).toBeNull()
    expect(normalizeOfflineMapBaseUrl('http://127.0.0.1:8787/cityroute-map')).toBe('http://127.0.0.1:8787/cityroute-map')
    expect(normalizeOfflineMapBaseUrl('https://cdn.example.com/a/b/cityroute-map')).toBe('https://cdn.example.com/a/b/cityroute-map')
  })

  it('builds versioned tile and manifest URLs', () => {
    expect(offlineMapTileUrl(SOURCE, 18, 1, 2)).toBe('https://tiles.example.test/cityroute-map/telavi-v1/18/1/2.webp')
    expect(offlineMapManifestUrl(SOURCE)).toBe('https://tiles.example.test/cityroute-map/telavi-v1/manifest.json')
  })

  it('the bundled bounds match the generated telavi-v1 manifest (when the build output exists)', () => {
    let manifest: { bounds: { s: number; w: number; n: number; e: number }; id: string } | null = null
    try {
      manifest = JSON.parse(readFileSync('D:/CityRoute/offline-map-build/telavi-v1/manifest.json', 'utf8'))
    } catch {
      return // build output lives outside the repo; skip when absent
    }
    const src = readFileSync(resolve(process.cwd(), 'src/lib/offline-map-config.ts'), 'utf8')
    expect(manifest!.id).toBe('telavi-v1')
    for (const [key, value] of [['south', manifest!.bounds.s], ['west', manifest!.bounds.w], ['north', manifest!.bounds.n], ['east', manifest!.bounds.e]] as const) {
      const m = src.match(new RegExp(`${key}: ([0-9.]+)`))
      expect(Math.abs(Number(m![1]) - value)).toBeLessThan(0.000002)
    }
  })
})

describe('manifest validation', () => {
  it('accepts a correct manifest and rejects wrong version or tampered data', () => {
    const m = makeManifest()
    expect(parseOfflineMapManifest(m, 'telavi-v1').tileCount).toBe(6)
    expect(() => parseOfflineMapManifest({ ...m, id: 'telavi-v2' }, 'telavi-v1')).toThrow(OfflineMapError)
    expect(() => parseOfflineMapManifest({ ...m, schema: 2 }, 'telavi-v1')).toThrow()
    expect(() => parseOfflineMapManifest({ ...m, totalBytes: m.totalBytes + 1 }, 'telavi-v1')).toThrow()
    expect(() => parseOfflineMapManifest({ ...m, tileCount: 5 }, 'telavi-v1')).toThrow()
    expect(() => parseOfflineMapManifest({ ...m, tiles: [...m.tiles, m.tiles[0]], tileCount: 7, totalBytes: m.totalBytes + m.tiles[0][3] }, 'telavi-v1')).toThrow()
    expect(() => parseOfflineMapManifest({ ...m, tiles: [[18, 1, 2, 10, 'nothex']], tileCount: 1, totalBytes: 10 }, 'telavi-v1')).toThrow()
  })
})

describe('offline map download / verification', () => {
  let storage: FakeCacheStorage
  beforeEach(() => {
    storage = new FakeCacheStorage()
    vi.stubGlobal('caches', storage)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('reports not-configured / missing before anything is downloaded', async () => {
    expect(await checkOfflineMap(null)).toEqual({ state: 'not-configured' })
    expect(await checkOfflineMap(SOURCE)).toEqual({ state: 'missing', total: null, totalBytes: null })
  })

  it('downloads every tile, verifies, and only then reports Ready', async () => {
    const manifest = makeManifest()
    const fetchImpl = makeFetch(manifest)
    const progress: number[] = []
    const status = await downloadOfflineMap({ source: SOURCE, fetchImpl, onProgress: (p) => progress.push(p.done) })
    expect(status).toMatchObject({ state: 'ready', total: 6, totalBytes: manifest.totalBytes })
    expect(progress[0]).toBe(0)
    expect(progress.at(-1)).toBe(6)
    expect(fetchImpl).toHaveBeenCalledTimes(7) // manifest + 6 tiles
    expect(await checkOfflineMap(SOURCE)).toMatchObject({ state: 'ready' })
  })

  it('never reports Ready when all tiles exist but the verification marker is missing', async () => {
    const manifest = makeManifest()
    await downloadOfflineMap({ source: SOURCE, fetchImpl: makeFetch(manifest) })
    const cache = await storage.open(OFFLINE_MAP_CACHE_NAME)
    await cache.delete(`${SOURCE.baseUrl}/${SOURCE.mapId}/__cityroute-verified__`)
    expect(await checkOfflineMap(SOURCE)).toMatchObject({ state: 'partial', stored: 6, total: 6 })
  })

  it('rejects a corrupted tile (size/SHA-256 mismatch): not stored, not Ready', async () => {
    const manifest = makeManifest()
    const bad = offlineMapTileUrl(SOURCE, ...(manifest.tiles[2].slice(0, 3) as [number, number, number]))
    const fetchImpl = makeFetch(manifest, { [bad]: () => new Response(new Uint8Array([1, 2, 3]), { status: 200 }) })
    await expect(downloadOfflineMap({ source: SOURCE, fetchImpl })).rejects.toMatchObject({ code: 'integrity' })
    const cache = await storage.open(OFFLINE_MAP_CACHE_NAME)
    expect(await cache.match(bad)).toBeUndefined()
    const status = await checkOfflineMap(SOURCE)
    expect(status.state).not.toBe('ready')
  })

  it('pauses (abort) and resumes without re-downloading verified tiles', async () => {
    const manifest = makeManifest(8)
    const controller = new AbortController()
    let served = 0
    const base = makeFetch(manifest)
    const pausing = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('.webp') && ++served === 3) controller.abort()
      if (init?.signal?.aborted) throw new DOMException('aborted', 'AbortError')
      return base(url, init)
    }) as unknown as typeof fetch
    await expect(downloadOfflineMap({ source: SOURCE, fetchImpl: pausing, signal: controller.signal })).rejects.toMatchObject({ code: 'aborted' })
    const partial = await checkOfflineMap(SOURCE)
    expect(partial.state).toBe('partial')
    const storedBefore = partial.state === 'partial' ? partial.stored : 0
    expect(storedBefore).toBeGreaterThan(0)

    const resumeFetch = makeFetch(manifest)
    expect(await downloadOfflineMap({ source: SOURCE, fetchImpl: resumeFetch })).toMatchObject({ state: 'ready', total: 8 })
    const tileCalls = (resumeFetch as unknown as { mock: { calls: [string][] } }).mock.calls.filter(([u]) => u.endsWith('.webp'))
    expect(tileCalls).toHaveLength(8 - storedBefore)
  })

  it('stops on HTTP errors (wrong URL/version) without marking Ready', async () => {
    const manifest = makeManifest()
    const missingTile = offlineMapTileUrl(SOURCE, ...(manifest.tiles[0].slice(0, 3) as [number, number, number]))
    const fetchImpl = makeFetch(manifest, { [missingTile]: () => new Response('nope', { status: 404 }) })
    await expect(downloadOfflineMap({ source: SOURCE, fetchImpl })).rejects.toMatchObject({ code: 'network' })
    expect((await checkOfflineMap(SOURCE)).state).not.toBe('ready')
  })

  it('refuses a manifest for a different map version', async () => {
    const manifest = { ...makeManifest(), id: 'telavi-v2' }
    await expect(downloadOfflineMap({ source: SOURCE, fetchImpl: makeFetch(manifest as never) })).rejects.toMatchObject({ code: 'manifest' })
  })

  it('checks free storage before downloading', async () => {
    vi.stubGlobal('navigator', { ...navigator, storage: { estimate: async () => ({ quota: 100, usage: 90 }) } })
    const fetchImpl = makeFetch(makeManifest())
    await expect(downloadOfflineMap({ source: SOURCE, fetchImpl })).rejects.toMatchObject({ code: 'storage' })
    const tileCalls = (fetchImpl as unknown as { mock: { calls: [string][] } }).mock.calls.filter(([u]) => u.endsWith('.webp'))
    expect(tileCalls).toHaveLength(0)
  })

  it('rejects a duplicate download while one is running', async () => {
    const manifest = makeManifest()
    const first = downloadOfflineMap({ source: SOURCE, fetchImpl: makeFetch(manifest) })
    await expect(downloadOfflineMap({ source: SOURCE, fetchImpl: makeFetch(manifest) })).rejects.toMatchObject({ code: 'busy' })
    await first
  })

  it('full verification detects a damaged stored tile, removes it and clears Ready', async () => {
    const manifest = makeManifest()
    await downloadOfflineMap({ source: SOURCE, fetchImpl: makeFetch(manifest) })
    const cache = await storage.open(OFFLINE_MAP_CACHE_NAME)
    const damaged = offlineMapTileUrl(SOURCE, ...(manifest.tiles[1].slice(0, 3) as [number, number, number]))
    await cache.put(damaged, new Response(new Uint8Array([9])))
    expect(await verifyOfflineMap(SOURCE)).toBe(1)
    expect(await cache.match(damaged)).toBeUndefined()
    expect((await checkOfflineMap(SOURCE)).state).toBe('partial')
  })

  it('keeps the previous map version until the new one is fully verified (update safety)', async () => {
    const old = await storage.open('cityroute-map-telavi-v0')
    await old.put('https://tiles.example.test/cityroute-map/telavi-v0/18/1/1.webp', new Response('old'))
    await storage.open('cityroute-voice-v1')
    const manifest = makeManifest()
    // Failed update: old map must survive.
    const broken = offlineMapTileUrl(SOURCE, ...(manifest.tiles[3].slice(0, 3) as [number, number, number]))
    await expect(downloadOfflineMap({ source: SOURCE, fetchImpl: makeFetch(manifest, { [broken]: () => new Response('x', { status: 500 }) }) })).rejects.toBeInstanceOf(OfflineMapError)
    expect(await storage.has('cityroute-map-telavi-v0')).toBe(true)
    // Successful, verified update: only then the old version is removed (voice cache untouched).
    expect(await downloadOfflineMap({ source: SOURCE, fetchImpl: makeFetch(manifest) })).toMatchObject({ state: 'ready' })
    expect(await storage.has('cityroute-map-telavi-v0')).toBe(false)
    expect(await storage.has('cityroute-voice-v1')).toBe(true)
  })

  it('removes only older map caches and never the voice or other caches', async () => {
    for (const name of ['cityroute-map-telavi-v0', OFFLINE_MAP_CACHE_NAME, 'cityroute-voice-v1', 'workbox-precache-v2-x', 'map-tiles']) await storage.open(name)
    expect(await removeOutdatedMapCaches()).toEqual(['cityroute-map-telavi-v0'])
    expect(await storage.keys()).toEqual([OFFLINE_MAP_CACHE_NAME, 'cityroute-voice-v1', 'workbox-precache-v2-x', 'map-tiles'])
    await deleteOfflineMap()
    expect(await storage.keys()).toEqual(['cityroute-voice-v1', 'workbox-precache-v2-x', 'map-tiles'])
  })

  it('reports unsupported when Cache Storage is unavailable', async () => {
    vi.stubGlobal('caches', undefined)
    expect(await checkOfflineMap(SOURCE)).toEqual({ state: 'unsupported' })
  })
})

describe('service worker map rule', () => {
  const pattern = /^https?:\/\/[^?#]+\/cityroute-map\/[a-z0-9]+-v\d+\/\d+\/\d+\/\d+\.webp$/i
  it('is identical in vite.config.js (effective) and vite.config.ts, never stores, uses the versioned cache', () => {
    for (const config of ['vite.config.js', 'vite.config.ts']) {
      const source = readFileSync(resolve(process.cwd(), config), 'utf8')
      expect(source, config).toContain(String(pattern))
      expect(source, config).toContain(`cacheName: '${OFFLINE_MAP_CACHE_NAME}'`)
      expect(source, config).toContain(`cacheableResponse: { headers: { 'x-cityroute-sw-store': 'never' } }`)
      // Offline audio rule is still present.
      expect(source, config).toContain(`cacheName: 'cityroute-voice-v1'`)
    }
  })
  it('matches map tiles on any host/prefix but not manifests, other files or OSM tiles', () => {
    expect(pattern.test('https://tiles.cityroute.ge/cityroute-map/telavi-v1/18/164188/97392.webp')).toBe(true)
    expect(pattern.test('http://127.0.0.1:8787/cityroute-map/telavi-v1/12/2565/1521.webp')).toBe(true)
    expect(pattern.test('https://cdn.example.com/a/cityroute-map/telavi-v2/16/1/2.webp')).toBe(true)
    expect(pattern.test('https://tiles.cityroute.ge/cityroute-map/telavi-v1/manifest.json')).toBe(false)
    expect(pattern.test('https://a.tile.openstreetmap.org/17/1/2.png')).toBe(false)
    expect(pattern.test('https://tiles.cityroute.ge/cityroute-map/telavi-v1/18/1/2.webp?x=1')).toBe(false)
  })
})

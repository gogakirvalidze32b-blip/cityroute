import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { collectPreloadAudioUrls } from '@/data/route-audio'
import { TELAVI_ROUTES_FALLBACK } from '@/data/telavi-routes'
import { OFFLINE_AUDIO_URLS, VOICE_CACHE_NAME, downloadOfflineAudio } from '@/lib/offline-audio'
import {
  OFFLINE_ROUTES_REGISTRY_KEY,
  checkAllOfflineRoutes,
  checkOfflineRoute,
  deleteAllOfflineRoutes,
  deleteOfflineRoute,
  downloadAllOfflineRoutes,
  downloadOfflineRoute,
  routeOfflinePackage,
} from './offline-routes'

// Minimal in-memory Cache Storage with real Response bodies.
class MemoryCache {
  store = new Map<string, Response>()
  async match(url: string) { return this.store.get(url)?.clone() }
  async put(url: string, res: Response) { this.store.set(url, res.clone()) }
  async delete(url: string) { return this.store.delete(url) }
  async keys() { return [...this.store.keys()].map((u) => new Request(`http://x${u}`)) }
}
const cacheMap = new Map<string, MemoryCache>()
const fakeCaches = {
  open: async (name: string) => { if (!cacheMap.has(name)) cacheMap.set(name, new MemoryCache()); return cacheMap.get(name)! },
  delete: async (name: string) => cacheMap.delete(name),
  keys: async () => [...cacheMap.keys()],
  has: async (name: string) => cacheMap.has(name),
  match: async () => undefined,
}

const fetched: string[] = []
const route1 = TELAVI_ROUTES_FALLBACK.find((r) => r.slug === 'route-1')!
const route2 = TELAVI_ROUTES_FALLBACK.find((r) => r.slug === 'route-2')!
const four = TELAVI_ROUTES_FALLBACK.filter((r) => ['route-1', 'route-2', 'route-3', 'route-4'].includes(r.slug))

/** Simulates whether an active service worker controls the page (app shell precached). */
function setServiceWorkerController(active: boolean) {
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: { controller: active ? {} : null, addEventListener: () => {}, removeEventListener: () => {} },
  })
}

describe('offline route packages (existing voice cache + route registry)', () => {
  beforeEach(() => {
    cacheMap.clear()
    fetched.length = 0
    localStorage.clear()
    setServiceWorkerController(true)
    vi.stubGlobal('caches', fakeCaches)
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      fetched.push(url)
      return new Response(new Uint8Array(1000), { status: 200, headers: { 'content-type': 'audio/wav' } })
    }))
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    delete (navigator as { serviceWorker?: unknown }).serviceWorker
  })

  it('recognizes voice files saved earlier by the voice download card (no registry): ready, nothing re-downloaded', async () => {
    await downloadOfflineAudio(undefined, OFFLINE_AUDIO_URLS) // the existing voice card's download
    expect(localStorage.getItem(OFFLINE_ROUTES_REGISTRY_KEY)).toBeNull()
    const fetchedBefore = fetched.length
    const summary = await checkAllOfflineRoutes(four)
    expect(summary.allReady).toBe(true)
    for (const r of four) expect(summary.routes[r.slug].state).toBe('downloaded')
    await downloadAllOfflineRoutes(four)
    expect(fetched.length).toBe(fetchedBefore)
  })

  it('without a registry, a partial cache is still "not downloaded"', async () => {
    const urls = routeOfflinePackage(route2).audioUrls
    await downloadOfflineAudio(undefined, urls.slice(1))
    expect((await checkOfflineRoute(route2)).state).toBe('not-downloaded')
  })

  it('partial cache: download-all fetches exactly the missing files', async () => {
    await downloadOfflineAudio(undefined, OFFLINE_AUDIO_URLS)
    const cache = await fakeCaches.open(VOICE_CACHE_NAME)
    const removed = OFFLINE_AUDIO_URLS.slice(5, 8)
    for (const url of removed) await cache.delete(url)
    const fetchedBefore = fetched.length
    expect((await downloadAllOfflineRoutes(four)).allReady).toBe(true)
    expect(fetched.slice(fetchedBefore).sort()).toEqual([...removed].sort())
  })

  it('no active service worker: files stored but never "ready"; ready once the worker controls the page', async () => {
    setServiceWorkerController(false)
    await downloadAllOfflineRoutes(four)
    const pending = await checkAllOfflineRoutes(four)
    expect(pending.allReady).toBe(false)
    for (const r of four) expect(pending.routes[r.slug].state).toBe('app-pending')

    delete (navigator as { serviceWorker?: unknown }).serviceWorker // browser without service workers
    expect((await checkAllOfflineRoutes(four)).allReady).toBe(false)

    setServiceWorkerController(true)
    expect((await checkAllOfflineRoutes(four)).allReady).toBe(true)
  })

  it('a route package is exactly the voice files that route plays, plus a content version', () => {
    const pkg = routeOfflinePackage(route2)
    expect(pkg.audioUrls).toEqual(collectPreloadAudioUrls(route2.slug, [...route2.pins].sort((a, b) => a.sort_order - b.sort_order)))
    expect(pkg.pinCount).toBe(route2.pins.length)
    expect(pkg.version).toMatch(/^[0-9a-f]{8}$/)
    expect(routeOfflinePackage(route2).version).toBe(pkg.version)
  })

  it('the version changes when the route changes (PIN text / position)', () => {
    const changed = { ...route2, pins: route2.pins.map((p, i) => (i === 0 ? { ...p, lat: p.lat + 0.0001 } : p)) }
    expect(routeOfflinePackage(changed).version).not.toBe(routeOfflinePackage(route2).version)
  })

  it('download stores the route voice files with progress and reports "downloaded"', async () => {
    expect((await checkOfflineRoute(route2)).state).toBe('not-downloaded')
    const progress: number[] = []
    const status = await downloadOfflineRoute(route2, (p) => progress.push(p.done))
    expect(status).toMatchObject({ state: 'downloaded', missing: 0 })
    const pkg = routeOfflinePackage(route2)
    expect(progress.at(-1)).toBe(pkg.audioUrls.length)
    for (const url of pkg.audioUrls) expect(await (await fakeCaches.open(VOICE_CACHE_NAME)).match(url)).toBeTruthy()
    expect(JSON.parse(localStorage.getItem(OFFLINE_ROUTES_REGISTRY_KEY)!)['route-2'].version).toBe(pkg.version)
  })

  it('a missing file shows "incomplete"; a changed route shows "outdated" and can be updated', async () => {
    await downloadOfflineRoute(route2)
    const pkg = routeOfflinePackage(route2)
    await (await fakeCaches.open(VOICE_CACHE_NAME)).delete(pkg.audioUrls[0])
    expect((await checkOfflineRoute(route2)).state).toBe('incomplete')
    await downloadOfflineRoute(route2)

    const changed = { ...route2, pins: route2.pins.map((p, i) => (i === 0 ? { ...p, lng: p.lng + 0.0001 } : p)) }
    expect((await checkOfflineRoute(changed)).state).toBe('outdated')
    expect((await downloadOfflineRoute(changed)).state).toBe('downloaded')
  })

  it('delete frees only files no other downloaded route needs', async () => {
    await downloadOfflineRoute(route1)
    await downloadOfflineRoute(route2)
    const shared = routeOfflinePackage(route2).audioUrls.filter((u) => routeOfflinePackage(route1).audioUrls.includes(u))
    expect(shared.length).toBeGreaterThan(0)
    const freed = await deleteOfflineRoute(route2)
    const cache = await fakeCaches.open(VOICE_CACHE_NAME)
    for (const url of shared) expect(await cache.match(url)).toBeTruthy() // route 1 still needs them
    // Status follows the real cache: route 1 covers every route-2 file, so route 2 still plays offline.
    expect((await checkOfflineRoute(route2)).state).toBe('downloaded')
    expect((await checkOfflineRoute(route1)).state).toBe('downloaded')
    expect(freed).toBeGreaterThanOrEqual(0)

    const freed1 = await deleteOfflineRoute(route1)
    expect(freed1).toBeGreaterThan(0)
    expect(cache.store.size).toBe(0)
  })

  it('download-all: one call, every route ready, per-route status in progress, only missing files fetched', async () => {
    // Pretend route-2 was downloaded earlier: its files must not be fetched again.
    await downloadOfflineRoute(route2)
    const fetchedBefore = fetched.length
    const updates: Array<{ done: number; total: number; routes: Record<string, string> }> = []
    const summary = await downloadAllOfflineRoutes(four, (p) => updates.push(p))
    expect(summary.allReady).toBe(true)
    for (const r of four) expect(summary.routes[r.slug].state).toBe('downloaded')
    const union = new Set(four.flatMap((r) => routeOfflinePackage(r).audioUrls))
    const newlyFetched = fetched.slice(fetchedBefore)
    expect(new Set(newlyFetched).size).toBe(newlyFetched.length)
    expect(newlyFetched.length).toBe(union.size - routeOfflinePackage(route2).audioUrls.length)
    expect(updates.at(-1)).toMatchObject({ done: union.size, total: union.size })
    expect(Object.values(updates.at(-1)!.routes).every((s) => s === 'ready')).toBe(true)
    expect(updates.some((u) => Object.values(u.routes).includes('downloading'))).toBe(true)

    // A second run downloads nothing.
    const fetchedAfter = fetched.length
    await downloadAllOfflineRoutes(four)
    expect(fetched.length).toBe(fetchedAfter)

    // Delete-all removes every route file and the registry.
    const freed = await deleteAllOfflineRoutes(four)
    expect(freed).toBeGreaterThan(0)
    expect((await fakeCaches.open(VOICE_CACHE_NAME)).store.size).toBe(0)
    expect((await checkAllOfflineRoutes(four)).allReady).toBe(false)
  })

  it('a route without pins never throws (routes page must keep rendering)', () => {
    const noPins = { slug: 'route-x', name_ka: 'X' } as unknown as Parameters<typeof routeOfflinePackage>[0]
    expect(() => routeOfflinePackage(noPins)).not.toThrow()
    expect(routeOfflinePackage(noPins).pinCount).toBe(0)
  })

  it('reports unsupported without Cache Storage', async () => {
    vi.stubGlobal('caches', undefined)
    expect((await checkOfflineRoute(route2)).state).toBe('unsupported')
  })
})

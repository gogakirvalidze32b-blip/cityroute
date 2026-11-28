import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { POINT_AUDIO_STEMS, ROUTE_1_SESSION_AUDIO } from '@/data/route-1-voice'
import {
  checkOfflineAudio,
  deleteOfflineAudio,
  downloadOfflineAudio,
  isLikelyMeteredConnection,
  OFFLINE_AUDIO_APPROX_MB,
  OFFLINE_AUDIO_URLS,
  removeOutdatedVoiceCaches,
  VOICE_CACHE_NAME,
} from './offline-audio'

const root = process.cwd()
const audioDir = resolve(root, 'public/audio')

function listWavs(dir: string, prefix = ''): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name)
    return statSync(full).isDirectory() ? listWavs(full, `${prefix}${name}/`) : name.endsWith('.wav') ? [`${prefix}${name}`] : []
  })
}

/** Minimal in-memory Cache Storage for unit tests. */
class FakeCache {
  store = new Map<string, Response>()
  async match(url: string) {
    const hit = this.store.get(url)
    return hit ? hit.clone() : undefined
  }
  async put(url: string, response: Response) {
    this.store.set(url, response)
  }
}
class FakeCacheStorage {
  caches = new Map<string, FakeCache>()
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

const wav = () => new Response(new Uint8Array([82, 73, 70, 70]), { status: 200, headers: { 'content-type': 'audio/wav' } })

describe('offline voice file list', () => {
  it('covers every WAV in public/audio exactly once, with the existing URL format', () => {
    const files = listWavs(audioDir)
    expect(files).toHaveLength(30)
    expect(OFFLINE_AUDIO_URLS).toHaveLength(files.length)
    expect(new Set(OFFLINE_AUDIO_URLS).size).toBe(OFFLINE_AUDIO_URLS.length)
    const decoded = OFFLINE_AUDIO_URLS.map((url) => decodeURIComponent(url.replace(/^\/audio\//, '')))
    expect([...decoded].sort()).toEqual([...files].sort())
    for (const file of decoded) expect(existsSync(join(audioDir, file))).toBe(true)
    // Commas stay literal (as audioPublicUrl always did); spaces/Unicode are encoded.
    expect(OFFLINE_AUDIO_URLS.some((url) => url.includes(',') && !url.includes('%2C'))).toBe(true)
    expect(OFFLINE_AUDIO_URLS.length).toBe(Object.keys(ROUTE_1_SESSION_AUDIO).length + POINT_AUDIO_STEMS.length)
  })

  it('states a realistic download size', () => {
    const bytes = listWavs(audioDir).reduce((sum, file) => sum + statSync(join(audioDir, file)).size, 0)
    expect(Math.abs(bytes / 1024 / 1024 - OFFLINE_AUDIO_APPROX_MB)).toBeLessThan(1)
  })

  it('serves /audio from the same versioned cache in the effective service worker config', () => {
    for (const config of ['vite.config.js', 'vite.config.ts']) {
      const source = readFileSync(resolve(root, config), 'utf8')
      expect(source, config).toContain(`cacheName: '${VOICE_CACHE_NAME}'`)
      expect(source, config).toMatch(/urlPattern: \/\\\/audio\\\/\.\+\\\.\(\?:wav\|mp3\|aac\)\$\/i,\s*handler: 'CacheFirst'/)
      expect(source, config).toMatch(/rangeRequests: true/)
    }
    // Not precached automatically (no unexpected 9 MB download on mobile data).
    expect(readFileSync(resolve(root, 'vite.config.js'), 'utf8')).not.toMatch(/globPatterns: \[[^\]]*wav/)
  })
})

describe('offline voice cache', () => {
  let storage: FakeCacheStorage
  beforeEach(() => {
    storage = new FakeCacheStorage()
    vi.stubGlobal('caches', storage)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('reports missing files until everything is stored, then ready', async () => {
    const urls = ['/audio/a.wav', '/audio/b.wav']
    expect(await checkOfflineAudio(urls)).toEqual({ state: 'missing', total: 2, missing: 2 })
    const fetchMock = vi.fn(async () => wav())
    vi.stubGlobal('fetch', fetchMock)
    const progress: number[] = []
    expect(await downloadOfflineAudio((p) => progress.push(p.done), urls)).toEqual({ state: 'ready', total: 2 })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(progress).toEqual([0, 1, 2])
    expect(await checkOfflineAudio(urls)).toEqual({ state: 'ready', total: 2 })
  })

  it('skips files that are already stored', async () => {
    const urls = ['/audio/a.wav', '/audio/b.wav']
    await (await storage.open(VOICE_CACHE_NAME)).put('/audio/a.wav', wav())
    const fetchMock = vi.fn(async () => wav())
    vi.stubGlobal('fetch', fetchMock)
    await downloadOfflineAudio(undefined, urls)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledWith('/audio/b.wav', { cache: 'no-cache' })
  })

  it('never stores an HTML fallback page as audio and keeps already-downloaded files on failure', async () => {
    const urls = ['/audio/a.wav', '/audio/b.wav']
    vi.stubGlobal('fetch', vi.fn(async (url: string) =>
      url.endsWith('b.wav') ? new Response('<html>', { status: 200, headers: { 'content-type': 'text/html' } }) : wav(),
    ))
    await expect(downloadOfflineAudio(undefined, urls)).rejects.toThrow()
    expect(await checkOfflineAudio(urls)).toEqual({ state: 'missing', total: 2, missing: 1 })
  })

  it('removes only older voice caches, never unrelated caches', async () => {
    await storage.open('cityroute-voice-v0')
    await storage.open(VOICE_CACHE_NAME)
    await storage.open('workbox-precache-v2-https://x/')
    await storage.open('osm-tiles')
    await storage.open('audio-cache')
    expect(await removeOutdatedVoiceCaches()).toEqual(['cityroute-voice-v0'])
    expect(await storage.keys()).toEqual([VOICE_CACHE_NAME, 'workbox-precache-v2-https://x/', 'osm-tiles', 'audio-cache'])
  })

  it('deletes only the current voice cache', async () => {
    await storage.open(VOICE_CACHE_NAME)
    await storage.open('osm-tiles')
    await deleteOfflineAudio()
    expect(await storage.keys()).toEqual(['osm-tiles'])
  })

  it('reports unsupported when Cache Storage is unavailable', async () => {
    vi.stubGlobal('caches', undefined)
    expect(await checkOfflineAudio()).toEqual({ state: 'unsupported' })
  })
})

describe('metered connection hint', () => {
  it('detects data saver, cellular and slow connections', () => {
    expect(isLikelyMeteredConnection({ connection: { saveData: true } })).toBe(true)
    expect(isLikelyMeteredConnection({ connection: { type: 'cellular' } })).toBe(true)
    expect(isLikelyMeteredConnection({ connection: { effectiveType: '3g' } })).toBe(true)
    expect(isLikelyMeteredConnection({ connection: { type: 'wifi', effectiveType: '4g' } })).toBe(false)
    expect(isLikelyMeteredConnection({})).toBe(false)
  })
})

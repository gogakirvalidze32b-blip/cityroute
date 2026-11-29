// Offline map download, verification and versioning (PWA Stage 4C).
//
// Rules:
// - Download only when the user explicitly starts it; tiles go into a dedicated,
//   versioned Cache Storage cache (`cityroute-map-<id>`) that the service worker
//   serves CacheFirst. Offline audio (`cityroute-voice-*`) and all other caches are
//   never touched.
// - Every tile is checked against the manifest (byte size + SHA-256) before it is
//   stored. "Ready" requires ALL manifest tiles to be stored AND a verification
//   marker written after a full pass — never just "the requests finished".
// - Interrupted downloads resume: verified tiles already in the cache are skipped.
// - Older map versions are removed only after the new one has been fully verified.
import {
  OFFLINE_MAP_CACHE_NAME,
  OFFLINE_MAP_CACHE_PREFIX,
  getOfflineMapSource,
  offlineMapManifestUrl,
  offlineMapTileUrl,
  type OfflineMapSource,
} from '@/lib/offline-map-config'

export type ManifestTile = [z: number, x: number, y: number, bytes: number, sha256: string]

export type OfflineMapManifest = {
  schema: 1
  id: string
  version: string
  tileCount: number
  totalBytes: number
  minZoom: number
  maxNativeZoom: number
  tiles: ManifestTile[]
  attribution?: { text: string }
}

export type OfflineMapStatus =
  | { state: 'not-configured' }
  | { state: 'unsupported' }
  | { state: 'missing'; total: number | null; totalBytes: number | null }
  | { state: 'partial'; stored: number; total: number; totalBytes: number }
  | { state: 'ready'; total: number; totalBytes: number; verifiedAt: string }

export type DownloadProgress = { done: number; total: number; bytes: number; totalBytes: number }

export class OfflineMapError extends Error {
  constructor(
    public readonly code: 'manifest' | 'storage' | 'network' | 'integrity' | 'aborted' | 'busy' | 'unsupported' | 'not-configured',
    message: string,
  ) {
    super(message)
    this.name = 'OfflineMapError'
  }
}

const VERIFIED_KEY = '__cityroute-verified__'
const DOWNLOAD_CONCURRENCY = 4
const STORAGE_HEADROOM = 1.25

function verifiedMarkerUrl(source: OfflineMapSource): string {
  return `${source.baseUrl}/${source.mapId}/${VERIFIED_KEY}`
}

function cacheApi(): CacheStorage | null {
  return typeof caches === 'undefined' ? null : caches
}

/** Strict manifest validation: wrong version or malformed data is never accepted. */
export function parseOfflineMapManifest(value: unknown, expectedId: string): OfflineMapManifest {
  const m = value as Partial<OfflineMapManifest> | null
  const fail = (why: string): never => {
    throw new OfflineMapError('manifest', `Invalid offline map manifest: ${why}`)
  }
  if (!m || typeof m !== 'object') fail('not an object')
  if (m!.schema !== 1) fail('unsupported schema')
  if (m!.id !== expectedId) fail(`expected ${expectedId}, got ${String(m!.id)}`)
  if (!Array.isArray(m!.tiles) || m!.tiles.length === 0) fail('no tiles')
  if (m!.tileCount !== m!.tiles!.length) fail('tileCount mismatch')
  let sum = 0
  const seen = new Set<string>()
  for (const t of m!.tiles!) {
    if (
      !Array.isArray(t) || t.length !== 5 ||
      !t.slice(0, 4).every((n) => typeof n === 'number' && Number.isInteger(n) && n >= 0) ||
      typeof t[4] !== 'string' || !/^[0-9a-f]{64}$/.test(t[4]) || t[3] <= 0
    ) fail('bad tile entry')
    const key = `${t[0]}/${t[1]}/${t[2]}`
    if (seen.has(key)) fail(`duplicate tile ${key}`)
    seen.add(key)
    sum += t[3]
  }
  if (sum !== m!.totalBytes) fail('totalBytes mismatch')
  return m as OfflineMapManifest
}

async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buffer)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** Reads the manifest stored with the map (works offline), or null. */
async function storedManifest(cache: Cache, source: OfflineMapSource): Promise<OfflineMapManifest | null> {
  const response = await cache.match(offlineMapManifestUrl(source))
  if (!response) return null
  try {
    return parseOfflineMapManifest(await response.json(), source.mapId)
  } catch {
    return null
  }
}

/**
 * Quick status (no downloads, safe to call on every app start, works offline):
 * counts stored tiles against the stored manifest and checks the verification marker.
 */
export async function checkOfflineMap(source: OfflineMapSource | null = getOfflineMapSource()): Promise<OfflineMapStatus> {
  if (!source) return { state: 'not-configured' }
  const storage = cacheApi()
  if (!storage) return { state: 'unsupported' }
  if (!(await storage.has(OFFLINE_MAP_CACHE_NAME))) return { state: 'missing', total: null, totalBytes: null }
  const cache = await storage.open(OFFLINE_MAP_CACHE_NAME)
  const manifest = await storedManifest(cache, source)
  if (!manifest) return { state: 'missing', total: null, totalBytes: null }
  const keys = new Set((await cache.keys()).map((request) => request.url))
  let stored = 0
  for (const [z, x, y] of manifest.tiles) if (keys.has(offlineMapTileUrl(source, z, x, y))) stored += 1
  if (stored === manifest.tileCount) {
    const marker = await cache.match(verifiedMarkerUrl(source))
    const info = marker ? ((await marker.json().catch(() => null)) as { id?: string; tileCount?: number; verifiedAt?: string } | null) : null
    if (info && info.id === manifest.id && info.tileCount === manifest.tileCount && info.verifiedAt) {
      return { state: 'ready', total: manifest.tileCount, totalBytes: manifest.totalBytes, verifiedAt: info.verifiedAt }
    }
  }
  return stored === 0
    ? { state: 'missing', total: manifest.tileCount, totalBytes: manifest.totalBytes }
    : { state: 'partial', stored, total: manifest.tileCount, totalBytes: manifest.totalBytes }
}

/**
 * Full verification: every manifest tile is read back from the cache and its byte
 * size compared. Writes the verification marker only if everything matches;
 * removes the marker otherwise. Returns the number of bad/missing tiles (0 = ready).
 */
export async function verifyOfflineMap(source: OfflineMapSource | null = getOfflineMapSource()): Promise<number> {
  if (!source) throw new OfflineMapError('not-configured', 'Offline map is not configured')
  const storage = cacheApi()
  if (!storage) throw new OfflineMapError('unsupported', 'Cache Storage is not available')
  const cache = await storage.open(OFFLINE_MAP_CACHE_NAME)
  const manifest = await storedManifest(cache, source)
  if (!manifest) return Number.POSITIVE_INFINITY
  let bad = 0
  for (const [z, x, y, bytes] of manifest.tiles) {
    const url = offlineMapTileUrl(source, z, x, y)
    const response = await cache.match(url)
    if (!response || (await response.arrayBuffer()).byteLength !== bytes) {
      bad += 1
      if (response) await cache.delete(url) // let a resume re-download it
    }
  }
  if (bad === 0) {
    const marker = { id: manifest.id, tileCount: manifest.tileCount, totalBytes: manifest.totalBytes, verifiedAt: new Date().toISOString() }
    await cache.put(verifiedMarkerUrl(source), new Response(JSON.stringify(marker), { headers: { 'content-type': 'application/json' } }))
  } else {
    await cache.delete(verifiedMarkerUrl(source))
  }
  return bad
}

export type StorageCheck = { ok: boolean; requiredBytes: number; availableBytes: number | null }

/** Free-space check before downloading (best effort; unknown quota = allowed). */
export async function checkStorageFor(totalBytes: number, alreadyStoredBytes = 0): Promise<StorageCheck> {
  const requiredBytes = Math.ceil(Math.max(0, totalBytes - alreadyStoredBytes) * STORAGE_HEADROOM)
  try {
    const estimate = await navigator.storage?.estimate?.()
    if (!estimate || typeof estimate.quota !== 'number') return { ok: true, requiredBytes, availableBytes: null }
    const availableBytes = estimate.quota - (estimate.usage ?? 0)
    return { ok: availableBytes >= requiredBytes, requiredBytes, availableBytes }
  } catch {
    return { ok: true, requiredBytes, availableBytes: null }
  }
}

/** Removes only OLDER `cityroute-map-*` caches; never the current one, never audio or others. */
export async function removeOutdatedMapCaches(): Promise<string[]> {
  const storage = cacheApi()
  if (!storage) return []
  const outdated = (await storage.keys()).filter((name) => name.startsWith(OFFLINE_MAP_CACHE_PREFIX) && name !== OFFLINE_MAP_CACHE_NAME)
  await Promise.all(outdated.map((name) => storage.delete(name)))
  return outdated
}

/** Deletes the current offline map (the online map keeps working). */
export async function deleteOfflineMap(): Promise<void> {
  await cacheApi()?.delete(OFFLINE_MAP_CACHE_NAME)
}

let activeDownload: Promise<OfflineMapStatus> | null = null

/** True while a download is running in this page (duplicate requests are rejected). */
export function isOfflineMapDownloading(): boolean {
  return activeDownload !== null
}

/**
 * Explicit, user-started download with progress, pause (AbortSignal) and resume.
 * Each tile must match the manifest size and SHA-256 before it is stored.
 */
export function downloadOfflineMap(options: {
  source?: OfflineMapSource | null
  signal?: AbortSignal
  onProgress?: (progress: DownloadProgress) => void
  fetchImpl?: typeof fetch
} = {}): Promise<OfflineMapStatus> {
  if (activeDownload) return Promise.reject(new OfflineMapError('busy', 'Offline map download is already running'))
  activeDownload = runDownload(options).finally(() => {
    activeDownload = null
  })
  return activeDownload
}

async function runDownload({
  source = getOfflineMapSource(),
  signal,
  onProgress,
  fetchImpl = fetch,
}: {
  source?: OfflineMapSource | null
  signal?: AbortSignal
  onProgress?: (progress: DownloadProgress) => void
  fetchImpl?: typeof fetch
}): Promise<OfflineMapStatus> {
  if (!source) throw new OfflineMapError('not-configured', 'Offline map is not configured')
  const storage = cacheApi()
  if (!storage) throw new OfflineMapError('unsupported', 'Cache Storage is not available')
  const throwIfAborted = () => {
    if (signal?.aborted) throw new OfflineMapError('aborted', 'Download paused')
  }

  // 1. Manifest (always from the network for a download; validated strictly).
  let manifestJson: unknown
  try {
    const response = await fetchImpl(offlineMapManifestUrl(source), { cache: 'no-cache', signal })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    manifestJson = await response.json()
  } catch (error) {
    throwIfAborted()
    throw new OfflineMapError('network', `Map manifest could not be downloaded (${(error as Error).message})`)
  }
  const manifest = parseOfflineMapManifest(manifestJson, source.mapId)

  const cache = await storage.open(OFFLINE_MAP_CACHE_NAME)
  const keys = new Set((await cache.keys()).map((request) => request.url))
  const pending = manifest.tiles.filter(([z, x, y]) => !keys.has(offlineMapTileUrl(source, z, x, y)))
  const storedBytes = manifest.totalBytes - pending.reduce((sum, t) => sum + t[3], 0)

  // 2. Free space (only for what is still missing).
  const space = await checkStorageFor(manifest.totalBytes, storedBytes)
  if (!space.ok) {
    throw new OfflineMapError('storage', `Not enough storage: need ${space.requiredBytes} bytes, available ${space.availableBytes}`)
  }

  await cache.delete(verifiedMarkerUrl(source)) // not verified until the full pass below
  await cache.put(offlineMapManifestUrl(source), new Response(JSON.stringify(manifest), { headers: { 'content-type': 'application/json' } }))

  // 3. Tiles (bounded concurrency; every tile verified before storing).
  let done = manifest.tileCount - pending.length
  let bytes = storedBytes
  onProgress?.({ done, total: manifest.tileCount, bytes, totalBytes: manifest.totalBytes })
  let next = 0
  let failure: unknown = null
  const worker = async () => {
    while (next < pending.length && !failure) {
      const [z, x, y, size, hash] = pending[next++]
      try {
        throwIfAborted()
        const url = offlineMapTileUrl(source, z, x, y)
        let response: Response | null = null
        for (let attempt = 1; attempt <= 3; attempt += 1) {
          try {
            response = await fetchImpl(url, { cache: 'no-cache', signal })
            if (response.ok) break
            if (response.status >= 400 && response.status < 500) break // wrong URL/version: no retry
          } catch (error) {
            throwIfAborted()
            if (attempt === 3) throw error
          }
          await new Promise((r) => setTimeout(r, 400 * attempt))
        }
        if (!response || !response.ok) throw new OfflineMapError('network', `Tile ${z}/${x}/${y}: HTTP ${response?.status ?? 'error'}`)
        const body = await response.arrayBuffer()
        if (body.byteLength !== size || (await sha256Hex(body)) !== hash) {
          throw new OfflineMapError('integrity', `Tile ${z}/${x}/${y} failed verification`)
        }
        await cache.put(url, new Response(body, { status: 200, headers: { 'content-type': 'image/webp', 'content-length': String(size) } }))
        done += 1
        bytes += size
        onProgress?.({ done, total: manifest.tileCount, bytes, totalBytes: manifest.totalBytes })
      } catch (error) {
        failure = failure ?? error
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(DOWNLOAD_CONCURRENCY, pending.length) }, worker))
  if (failure) {
    if (failure instanceof OfflineMapError) throw failure
    throwIfAborted()
    throw new OfflineMapError('network', `Map download interrupted (${(failure as Error).message})`)
  }

  // 4. Full verification pass, then (only then) Ready + cleanup of older versions.
  const bad = await verifyOfflineMap(source)
  if (bad !== 0) throw new OfflineMapError('integrity', `${bad} tiles failed verification`)
  await removeOutdatedMapCaches()
  try {
    await navigator.storage?.persist?.()
  } catch {
    /* best effort */
  }
  return checkOfflineMap(source)
}

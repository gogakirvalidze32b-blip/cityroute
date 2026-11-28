// Offline voice instructions (PWA Stage 3).
// The user explicitly downloads all route voice WAVs into a dedicated, versioned
// Cache Storage cache. The service worker serves `/audio/...` from that same cache
// first (CacheFirst + range requests, see vite.config.*), so once downloaded,
// playback never needs the network. Nothing here changes which file plays or when:
// URLs come from the existing audioPublicUrl() + POINT_AUDIO_STEMS / session audio,
// and the GPS/PIN trigger logic is untouched.
import { audioPublicUrl, POINT_AUDIO_STEMS, ROUTE_1_SESSION_AUDIO } from '@/data/route-1-voice'

export const VOICE_CACHE_PREFIX = 'cityroute-voice-'
/** Bump only when the audio files themselves change; old voice caches are then removed. */
export const VOICE_CACHE_VERSION = 'v1'
export const VOICE_CACHE_NAME = `${VOICE_CACHE_PREFIX}${VOICE_CACHE_VERSION}`
/** Approximate total size of all voice files (public/audio, ~9.3 MB). */
export const OFFLINE_AUDIO_APPROX_MB = 9.3

/** Every voice file the routes can play: 3 session sounds + all PIN instruction WAVs. */
export const OFFLINE_AUDIO_URLS: readonly string[] = [
  ...Object.values(ROUTE_1_SESSION_AUDIO).map((file) => audioPublicUrl(file)),
  ...POINT_AUDIO_STEMS.map((stem) => audioPublicUrl(`points/${stem}.wav`)),
]

export type OfflineAudioStatus =
  | { state: 'unsupported' }
  | { state: 'ready'; total: number }
  | { state: 'missing'; total: number; missing: number }

function cacheApi(): CacheStorage | null {
  return typeof caches === 'undefined' ? null : caches
}

function looksLikeAudio(response: Response | undefined): boolean {
  if (!response || !response.ok) return false
  const type = response.headers.get('content-type') ?? ''
  // Some hosts send octet-stream for .wav; reject HTML (an SPA fallback page is not audio).
  return !type.includes('text/html')
}

/** Checks that every voice file is really stored in the offline voice cache. */
export async function checkOfflineAudio(urls: readonly string[] = OFFLINE_AUDIO_URLS): Promise<OfflineAudioStatus> {
  const storage = cacheApi()
  if (!storage) return { state: 'unsupported' }
  const cache = await storage.open(VOICE_CACHE_NAME)
  let missing = 0
  for (const url of urls) {
    if (!looksLikeAudio(await cache.match(url))) missing += 1
  }
  return missing === 0 ? { state: 'ready', total: urls.length } : { state: 'missing', total: urls.length, missing }
}

/** Removes only OLDER versions of the voice cache; never touches any other cache. */
export async function removeOutdatedVoiceCaches(): Promise<string[]> {
  const storage = cacheApi()
  if (!storage) return []
  const names = await storage.keys()
  const outdated = names.filter((name) => name.startsWith(VOICE_CACHE_PREFIX) && name !== VOICE_CACHE_NAME)
  await Promise.all(outdated.map((name) => storage.delete(name)))
  return outdated
}

export type DownloadProgress = { done: number; total: number }

/**
 * Explicit, user-started download of all voice files into the offline cache.
 * Already-stored files are skipped. Fails (without deleting anything) if a file
 * cannot be downloaded, so a later retry continues where it stopped.
 */
export async function downloadOfflineAudio(
  onProgress?: (progress: DownloadProgress) => void,
  urls: readonly string[] = OFFLINE_AUDIO_URLS,
): Promise<OfflineAudioStatus> {
  const storage = cacheApi()
  if (!storage) return { state: 'unsupported' }
  const cache = await storage.open(VOICE_CACHE_NAME)
  let done = 0
  onProgress?.({ done, total: urls.length })
  for (const url of urls) {
    if (!looksLikeAudio(await cache.match(url))) {
      const response = await fetch(url, { cache: 'no-cache' })
      if (!looksLikeAudio(response)) throw new Error(`Voice file could not be downloaded (${response.status})`)
      await cache.put(url, response)
    }
    done += 1
    onProgress?.({ done, total: urls.length })
  }
  const status = await checkOfflineAudio(urls)
  if (status.state === 'ready') {
    await removeOutdatedVoiceCaches()
    // Best effort: ask the browser not to evict offline data under storage pressure.
    try {
      await navigator.storage?.persist?.()
    } catch {
      /* not supported */
    }
  }
  return status
}

/** Deletes the current offline voice cache (frees ~9 MB). Online playback is unaffected. */
export async function deleteOfflineAudio(): Promise<void> {
  const storage = cacheApi()
  if (!storage) return
  await storage.delete(VOICE_CACHE_NAME)
}

type NetworkInformationLike = { saveData?: boolean; type?: string; effectiveType?: string }

/** True when the connection looks like mobile data / data saver (warn before downloading). */
export function isLikelyMeteredConnection(
  nav: { connection?: NetworkInformationLike } | undefined = typeof navigator === 'undefined'
    ? undefined
    : (navigator as Navigator & { connection?: NetworkInformationLike }),
): boolean {
  const connection = nav?.connection
  if (!connection) return false
  return Boolean(
    connection.saveData ||
      connection.type === 'cellular' ||
      (connection.effectiveType && /(^|-)2g|3g/.test(connection.effectiveType)),
  )
}

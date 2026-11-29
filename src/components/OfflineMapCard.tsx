import { useCallback, useEffect, useRef, useState } from 'react'
import { useOnlineStatus } from '@/lib/online-status'
import { isLikelyMeteredConnection } from '@/lib/offline-audio'
import { OFFLINE_MAP_APPROX_MB, getOfflineMapSource } from '@/lib/offline-map-config'
import {
  OfflineMapError,
  checkOfflineMap,
  deleteOfflineMap,
  downloadOfflineMap,
  verifyOfflineMap,
  type DownloadProgress,
  type OfflineMapStatus,
} from '@/lib/offline-map'
import '@/styles/offline-map.css'

function mb(bytes: number | null | undefined): string {
  return bytes ? (bytes / 1048576).toFixed(1) : String(OFFLINE_MAP_APPROX_MB)
}

function errorText(error: unknown): string {
  if (error instanceof OfflineMapError) {
    switch (error.code) {
      case 'aborted': return 'ჩამოტვირთვა შეჩერდა. „გაგრძელება" განაგრძობს იქიდან, სადაც შეჩერდა.'
      case 'storage': return 'მოწყობილობაზე საკმარისი ადგილი არ არის. გაათავისუფლე მეხსიერება და სცადე თავიდან.'
      case 'integrity': return 'რუკის ნაწილი დაზიანებული ჩამოვიდა და არ შეინახა. სცადე თავიდან — შენახული ნაწილი არ დაიკარგება.'
      case 'manifest': return 'რუკის ვერსია ვერ დადასტურდა. სცადე მოგვიანებით.'
      case 'busy': return 'ჩამოტვირთვა უკვე მიმდინარეობს.'
      default: return 'რუკის ჩამოტვირთვა ვერ დასრულდა. შეამოწმე ინტერნეტი და სცადე თავიდან — შენახული ნაწილი არ დაიკარგება.'
    }
  }
  return 'რუკის ჩამოტვირთვა ვერ დასრულდა. სცადე თავიდან.'
}

type Props = {
  /**
   * Instead of rendering nothing, explain clearly when the map cannot be downloaded
   * here (no tile host configured yet, or no offline storage in this browser).
   */
  showUnavailable?: boolean
}

function UnavailableMap({ reason }: { reason: 'not-configured' | 'unsupported' }) {
  return (
    <section className="offline-map is-unavailable" aria-labelledby="offline-map-title" data-testid="offline-map-unavailable">
      <div className="offline-map__head">
        <span className="offline-map__icon" aria-hidden="true">🗺️</span>
        <div>
          <h2 id="offline-map-title">მარშრუტის რუკა</h2>
          <p className="offline-map__meta">WebP რუკა · თელავის საგამოცდო ტერიტორია · ~{OFFLINE_MAP_APPROX_MB} MB</p>
          <p className="offline-map__status" role="status">
            {reason === 'not-configured'
              ? 'რუკის ჩამოტვირთვა ჯერ მიუწვდომელია — რუკის სერვერი ჯერ არ არის ჩართული. ინტერნეტის გარეშე მარშრუტი, PIN-ები და GPS მუშაობს, მხოლოდ რუკის ფონი არ გამოჩნდება.'
              : 'ეს ბრაუზერი რუკის ოფლაინ შენახვას ვერ უჭერს მხარს.'}
          </p>
        </div>
      </div>
    </section>
  )
}

/**
 * „მარშრუტის რუკა" — explicit download of the Telavi exam-route map (one map for all
 * routes), with progress, pause/resume, verification and removal. Without a configured
 * tile host it renders nothing, or an explicit "not available yet" card when
 * `showUnavailable` is set. Display + cache only: the map engine, GPS, camera, routes,
 * PINs and audio are not touched.
 */
export function OfflineMapCard({ showUnavailable = false }: Props = {}) {
  const configured = getOfflineMapSource() !== null
  const { online } = useOnlineStatus()
  const [status, setStatus] = useState<OfflineMapStatus | null>(null)
  const [progress, setProgress] = useState<DownloadProgress | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<'download' | 'verify' | 'delete' | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  const refresh = useCallback(async () => {
    try {
      setStatus(await checkOfflineMap())
    } catch (checkError) {
      console.error('Offline map check failed:', checkError)
      setStatus({ state: 'unsupported' })
    }
  }, [])

  useEffect(() => {
    if (configured) void refresh()
    return () => abortRef.current?.abort()
  }, [configured, refresh])

  if (!configured || status?.state === 'not-configured') {
    return showUnavailable ? <UnavailableMap reason="not-configured" /> : null
  }
  if (status?.state === 'unsupported') return showUnavailable ? <UnavailableMap reason="unsupported" /> : null
  if (!status) return null

  async function download() {
    const controller = new AbortController()
    abortRef.current = controller
    setBusy('download')
    setError(null)
    try {
      setStatus(await downloadOfflineMap({ signal: controller.signal, onProgress: setProgress }))
    } catch (downloadError) {
      console.error('Offline map download failed:', downloadError)
      setError(errorText(downloadError))
      await refresh()
    } finally {
      abortRef.current = null
      setBusy(null)
      setProgress(null)
    }
  }

  async function reverify() {
    setBusy('verify')
    setError(null)
    try {
      const bad = await verifyOfflineMap()
      if (bad !== 0) setError('შემოწმებისას რუკის ნაწილი დაზიანებული აღმოჩნდა. დააჭირე „გაგრძელება", რომ აღდგეს.')
    } catch (verifyError) {
      console.error('Offline map verification failed:', verifyError)
      setError('რუკის შემოწმება ვერ მოხერხდა.')
    } finally {
      await refresh()
      setBusy(null)
    }
  }

  async function remove() {
    setBusy('delete')
    setError(null)
    try {
      await deleteOfflineMap()
    } finally {
      await refresh()
      setBusy(null)
    }
  }

  const ready = status.state === 'ready'
  const partial = status.state === 'partial'
  const totalBytes = status.totalBytes
  const percent = progress ? Math.floor((progress.done / progress.total) * 100) : null

  return (
    <section className={`offline-map${ready ? ' is-ready' : ''}`} aria-labelledby="offline-map-title" data-testid="offline-map">
      <div className="offline-map__head">
        <span className="offline-map__icon" aria-hidden="true">{ready ? '✓' : '🗺️'}</span>
        <div>
          <h2 id="offline-map-title">მარშრუტის რუკა</h2>
          <p className="offline-map__meta">
            WebP რუკა · {status.total} ფრაგმენტი · ~{mb(totalBytes)} MB · ოფლაინ გამოსაყენებლად
          </p>
          {ready ? (
            <p className="offline-map__status" role="status">
              მზადაა — თელავის საგამოცდო მარშრუტების რუკა ({status.total} ფრაგმენტი, {mb(status.totalBytes)} MB) შემოწმებულია და
              ინტერნეტის გარეშეც გამოჩნდება.
            </p>
          ) : partial ? (
            <p className="offline-map__status" role="status">
              ნაწილობრივ შენახულია ({status.stored}/{status.total}). რუკა ოფლაინისთვის ჯერ მზად არ არის.
            </p>
          ) : (
            <p className="offline-map__status" role="status">
              არ არის შენახული. თელავის საგამოცდო მარშრუტების რუკა · დაახლოებით {mb(totalBytes)} MB.
            </p>
          )}
        </div>
      </div>

      {busy === 'download' && (
        <div className="offline-map__progress" aria-live="polite">
          <div className="offline-map__bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent ?? 0}>
            <span style={{ width: `${percent ?? 0}%` }} />
          </div>
          <small>
            {progress ? `${progress.done}/${progress.total} · ${mb(progress.bytes)} / ${mb(progress.totalBytes)} MB` : 'მზადდება…'}
          </small>
        </div>
      )}

      {!ready && !online && busy !== 'download' && (
        <p className="offline-map__warning" role="alert">
          ახლა ინტერნეტი არ არის — რუკა ვერ ჩამოიტვირთება. ინტერნეტის გარეშე რუკის ფონი შეიძლება არ გამოჩნდეს (მარშრუტი და GPS მუშაობს).
        </p>
      )}

      {!ready && online && busy !== 'download' && (
        <>
          {isLikelyMeteredConnection() && (
            <p className="offline-map__note">როგორც ჩანს, მობილურ ინტერნეტს იყენებ — სასურველია Wi-Fi (დაახლოებით {mb(totalBytes)} MB).</p>
          )}
          <button type="button" className="offline-map__button" disabled={busy !== null} onClick={() => void download()}>
            <span aria-hidden="true">⬇</span> {partial ? 'ჩამოტვირთვის გაგრძელება' : `ჩამოტვირთვა (~${mb(totalBytes)} MB)`}
          </button>
        </>
      )}

      {busy === 'download' && (
        <button type="button" className="offline-map__secondary" onClick={() => abortRef.current?.abort()}>
          პაუზა
        </button>
      )}

      {ready && (
        <div className="offline-map__actions">
          <button type="button" className="offline-map__link" disabled={busy !== null} onClick={() => void reverify()}>
            {busy === 'verify' ? 'მოწმდება…' : 'გადამოწმება'}
          </button>
          <button type="button" className="offline-map__link" disabled={busy !== null} onClick={() => void remove()}>
            შენახული რუკის წაშლა
          </button>
        </div>
      )}

      {error && <p className="offline-map__warning" role="alert">{error}</p>}
    </section>
  )
}

import { useCallback, useEffect, useRef, useState } from 'react'
import { useOnlineStatus } from '@/lib/online-status'
import type { DownloadProgress } from '@/lib/offline-audio'
import {
  checkOfflineRoute,
  deleteOfflineRoute,
  downloadOfflineRoute,
  routeOfflinePackage,
  type OfflineRouteInput,
  type OfflineRouteStatus,
} from '@/lib/offline-routes'

function mb(bytes: number) {
  return (bytes / 1048576).toFixed(1)
}

function RouteRow({ route }: { route: OfflineRouteInput }) {
  const { online } = useOnlineStatus()
  const pkg = routeOfflinePackage(route)
  // Parents may rebuild route objects on every render: key effects on slug + data version.
  const routeRef = useRef(route)
  routeRef.current = route
  const [status, setStatus] = useState<OfflineRouteStatus | null>(null)
  const [progress, setProgress] = useState<DownloadProgress | null>(null)
  const [busy, setBusy] = useState<'download' | 'delete' | null>(null)
  const [note, setNote] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    try {
      setStatus(await checkOfflineRoute(routeRef.current))
    } catch (error) {
      console.error('Offline route check failed:', error)
      setStatus({ state: 'unsupported' })
    }
  }, [route.slug, pkg.version]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    void refresh()
  }, [refresh])

  async function download() {
    setBusy('download')
    setNote(null)
    try {
      setStatus(await downloadOfflineRoute(route, setProgress))
    } catch (error) {
      console.error('Offline route download failed:', error)
      setNote('ჩამოტვირთვა ვერ დასრულდა. შეამოწმე ინტერნეტი და სცადე თავიდან — უკვე შენახული ფაილები არ დაიკარგება.')
      await refresh()
    } finally {
      setBusy(null)
      setProgress(null)
    }
  }

  async function remove() {
    setBusy('delete')
    setNote(null)
    try {
      const freed = await deleteOfflineRoute(route)
      setNote(freed > 0 ? `წაიშალა — გათავისუფლდა ${mb(freed)} MB.` : 'წაიშალა. საერთო ხმები სხვა ჩამოტვირთულ მარშრუტებს რჩება.')
    } finally {
      await refresh()
      setBusy(null)
    }
  }

  if (!status) return null
  if (status.state === 'unsupported') {
    return (
      <li className="offline-routes__row" data-testid={`offline-route-${route.slug}`}>
        <div className="offline-routes__info"><strong>{route.name_ka}</strong></div>
        <p className="offline-routes__status">ეს ბრაუზერი ოფლაინ შენახვას ვერ უჭერს მხარს.</p>
      </li>
    )
  }

  const percent = busy === 'download' && progress ? Math.floor((progress.done / Math.max(progress.total, 1)) * 100) : null
  const downloaded = status.state === 'downloaded'
  const label: Record<typeof status.state, string> = {
    'not-downloaded': 'არ არის ჩამოტვირთული',
    downloaded: 'ჩამოტვირთულია',
    outdated: 'განახლება ხელმისაწვდომია',
    incomplete: `ნაწილობრივ (${status.total - status.missing}/${status.total})`,
  }

  return (
    <li className={`offline-routes__row${downloaded ? ' is-ready' : ''}`} data-testid={`offline-route-${route.slug}`}>
      <div className="offline-routes__info">
        <strong>{route.name_ka}</strong>
        <span className="offline-routes__meta">{pkg.pinCount} PIN · {pkg.audioUrls.length} ხმა · ~{pkg.approxMB} MB</span>
      </div>
      <span className={`offline-routes__chip offline-routes__chip--${status.state}`} role="status">
        {downloaded ? '✓ ' : ''}{label[status.state]}
      </span>

      {busy === 'download' && (
        <div className="offline-routes__progress" aria-live="polite">
          <div className="offline-routes__bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent ?? 0}>
            <span style={{ width: `${percent ?? 0}%` }} />
          </div>
          <small>{progress ? `${progress.done}/${progress.total}` : 'მზადდება…'}</small>
        </div>
      )}

      <div className="offline-routes__actions">
        {!downloaded && busy !== 'download' && (
          <button
            type="button"
            className="offline-routes__button"
            disabled={busy !== null || !online}
            onClick={() => void download()}
          >
            <span aria-hidden="true">⬇</span> {status.state === 'outdated' ? 'განახლება' : status.state === 'incomplete' ? 'დასრულება' : 'ჩამოტვირთვა'}
          </button>
        )}
        {(downloaded || status.state === 'outdated' || status.state === 'incomplete') && busy !== 'download' && (
          <button type="button" className="offline-routes__link" disabled={busy !== null} onClick={() => void remove()}>
            წაშლა
          </button>
        )}
      </div>

      {!downloaded && !online && busy !== 'download' && (
        <p className="offline-routes__status">ინტერნეტი არ არის — ჩამოტვირთვა ინტერნეტით შეგიძლია.</p>
      )}
      {downloaded && !status.appShellCached && (
        <p className="offline-routes__status">აპის ოფლაინ ქეში ჯერ მზად არ არის — ერთხელ გადატვირთე გვერდი ინტერნეტით.</p>
      )}
      {note && <p className="offline-routes__status" role="status">{note}</p>}
    </li>
  )
}

/**
 * „🗺️ მარშრუტების ჩამოტვირთვა" — each exam route separately for offline use. The route's
 * coordinates, PINs and instruction texts are already part of the app (precached by the
 * service worker); downloading stores that route's voice files in the verified voice cache
 * and records the route version, so a changed route can be updated and deleted safely.
 */
export function OfflineRoutesCard({ routes }: { routes: OfflineRouteInput[] }) {
  if (routes.length === 0) return null
  return (
    <section className="offline-routes" aria-labelledby="offline-routes-title" data-testid="offline-routes">
      <div className="offline-routes__head">
        <span className="offline-routes__icon" aria-hidden="true">🗺️</span>
        <div>
          <h2 id="offline-routes-title">მარშრუტების ჩამოტვირთვა</h2>
          <p className="offline-routes__sub">
            თითოეული მარშრუტი ცალკე: კოორდინატები, PIN-ები, ინსტრუქციები და მისი ხმოვანი ფაილები ოფლაინ გამოსაყენებლად.
          </p>
        </div>
      </div>
      <ul className="offline-routes__list">
        {routes.map((route) => (
          <RouteRow key={route.slug} route={route} />
        ))}
      </ul>
    </section>
  )
}

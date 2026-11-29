import { useCallback, useEffect, useRef, useState } from 'react'
import { useOnlineStatus } from '@/lib/online-status'
import {
  checkAllOfflineRoutes,
  deleteAllOfflineRoutes,
  downloadAllOfflineRoutes,
  routeOfflinePackage,
  type AllRoutesProgress,
  type AllRoutesSummary,
  type OfflineRouteInput,
} from '@/lib/offline-routes'

function mb(bytes: number) {
  return (bytes / 1048576).toFixed(1)
}

type RowState = 'ready' | 'downloading' | 'waiting' | 'not-downloaded' | 'app-pending' | 'outdated' | 'incomplete'

const ROW_LABEL: Record<RowState, string> = {
  ready: '✓ მზადაა',
  downloading: 'იტვირთება…',
  waiting: 'რიგშია',
  'not-downloaded': 'არ არის ჩამოტვირთული',
  'app-pending': 'აპი ჯერ არ არის მზად',
  outdated: 'განახლება საჭიროა',
  incomplete: 'ნაწილობრივ',
}

/** Every route's voice files are stored (whether or not the app shell is ready yet). */
function allFilesStored(summary: AllRoutesSummary | null, routes: OfflineRouteInput[]) {
  return routes.length > 0 && routes.every((r) => {
    const s = summary?.routes[r.slug]?.state
    return s === 'downloaded' || s === 'app-pending'
  })
}

/**
 * „Offline მარშრუტები" — one button downloads every exam route's offline material at once:
 * each route's voice files into the verified voice cache (only missing / changed files) and,
 * when configured, the shared offline map. Route coordinates, PINs and texts already ship in
 * the precached app. Shows overall progress (files, %) and each route's status, a clear
 * "all routes ready" message, and one action to delete everything.
 */
export function OfflineRoutesCard({ routes }: { routes: OfflineRouteInput[] }) {
  const { online } = useOnlineStatus()
  const [summary, setSummary] = useState<AllRoutesSummary | null>(null)
  const [progress, setProgress] = useState<AllRoutesProgress | null>(null)
  const [busy, setBusy] = useState<'download' | 'delete' | null>(null)
  const [note, setNote] = useState<string | null>(null)
  // Parents may rebuild route objects every render: key the check on slugs + data versions.
  const routesRef = useRef(routes)
  routesRef.current = routes
  const routesKey = routes.map((r) => `${r.slug}:${routeOfflinePackage(r).version}`).join('|')

  const refresh = useCallback(async () => {
    try {
      setSummary(await checkAllOfflineRoutes(routesRef.current))
    } catch (error) {
      console.error('Offline routes check failed:', error)
    }
  }, [routesKey]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    void refresh()
  }, [refresh])

  // Re-check once the service worker takes control (the app then works offline).
  useEffect(() => {
    const sw = typeof navigator !== 'undefined' ? navigator.serviceWorker : undefined
    if (!sw?.addEventListener) return
    const onControllerChange = () => void refresh()
    sw.addEventListener('controllerchange', onControllerChange)
    return () => sw.removeEventListener('controllerchange', onControllerChange)
  }, [refresh])

  if (routes.length === 0) return null

  const unsupported = summary?.map === 'unsupported' || Object.values(summary?.routes ?? {}).some((s) => s.state === 'unsupported')

  async function downloadAll() {
    setBusy('download')
    setNote(null)
    try {
      const result = await downloadAllOfflineRoutes(routesRef.current, setProgress)
      setSummary(result)
      if (!result.allReady && !allFilesStored(result, routesRef.current)) setNote('ჩამოტვირთვა ბოლომდე ვერ დასრულდა. სცადე თავიდან — უკვე შენახული ფაილები არ ჩამოიტვირთება ხელახლა.')
    } catch (error) {
      console.error('Offline routes download failed:', error)
      setNote('ჩამოტვირთვა ვერ დასრულდა. შეამოწმე ინტერნეტი და სცადე თავიდან — უკვე შენახული ფაილები არ დაიკარგება.')
      await refresh()
    } finally {
      setBusy(null)
      setProgress(null)
    }
  }

  async function deleteAll() {
    setBusy('delete')
    setNote(null)
    try {
      const freed = await deleteAllOfflineRoutes(routesRef.current)
      setNote(`ოფლაინ მასალები წაიშალა${freed > 0 ? ` — გათავისუფლდა ${mb(freed)} MB` : ''}.`)
    } finally {
      await refresh()
      setBusy(null)
    }
  }

  const allReady = Boolean(summary?.allReady)
  // Files are all stored but the app shell is not offline yet: nothing to download, no "ready".
  const appPending = !allReady && allFilesStored(summary, routes) && Object.values(summary?.routes ?? {}).some((s) => s.state === 'app-pending')
  const anyStored = Object.values(summary?.routes ?? {}).some((s) => s.state !== 'unsupported' && s.state !== 'not-downloaded')
  // A route needs the offline map too (when the app has one): voice files alone are not "ready".
  const mapMissing = summary?.map === 'missing'
  const needsUpdate =
    Object.values(summary?.routes ?? {}).some((s) => s.state === 'outdated' || s.state === 'incomplete') || (mapMissing && anyStored)
  const totalFiles = new Set(routes.flatMap((r) => routeOfflinePackage(r).audioUrls)).size
  const done = progress ? Math.min(progress.done, progress.total) : 0
  const percent = progress && progress.total > 0 ? Math.floor((done / progress.total) * 100) : 0

  function rowState(slug: string): RowState {
    if (busy === 'download' && progress) {
      const state = progress.routes[slug] ?? 'waiting'
      // Voice done but the map is still downloading: the route is not ready yet.
      return state === 'ready' && (progress.map === 'waiting' || progress.map === 'downloading') ? 'downloading' : state
    }
    const s = summary?.routes[slug]
    if (!s || s.state === 'unsupported') return 'not-downloaded'
    if (s.state === 'downloaded') return mapMissing ? 'incomplete' : 'ready'
    return s.state
  }

  return (
    <section className={`offline-routes${allReady ? ' is-ready' : ''}`} aria-labelledby="offline-routes-title" data-testid="offline-routes">
      <div className="offline-routes__head">
        <span className="offline-routes__icon" aria-hidden="true">{allReady ? '✓' : '🗺️'}</span>
        <div>
          <h2 id="offline-routes-title">Offline მარშრუტები</h2>
          <p className="offline-routes__sub">
            ერთი ღილაკით ჩამოიტვირთება ოთხივე მარშრუტის ოფლაინ მასალა: კოორდინატები, PIN-ები, ინსტრუქციები, ხმოვანი ფაილები ({totalFiles} ფაილი){summary && summary.map !== 'not-configured' ? ' და ტელავის რუკა' : ''}.
          </p>
        </div>
      </div>

      <ul className="offline-routes__list" aria-label="მარშრუტების სტატუსი">
        {routes.map((route) => {
          const state = rowState(route.slug)
          return (
            <li key={route.slug} className={`offline-routes__row offline-routes__row--${state}`} data-testid={`offline-route-${route.slug}`}>
              <strong>{route.name_ka}</strong>
              <span className={`offline-routes__chip offline-routes__chip--${state}`}>{ROW_LABEL[state]}</span>
            </li>
          )
        })}
      </ul>

      {busy === 'download' && progress && (
        <div className="offline-routes__progress" aria-live="polite">
          <div className="offline-routes__bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
            <span style={{ width: `${percent}%` }} />
          </div>
          <small>{done}/{progress.total} ფაილი · {percent}%</small>
        </div>
      )}

      {allReady && busy === null && (
        <p className="offline-routes__done" role="status">✓ ოთხივე მარშრუტი მზადაა ოფლაინ გამოყენებისთვის — ინტერნეტის გარეშეც იმუშავებს.</p>
      )}

      {unsupported ? (
        <p className="offline-routes__status">ეს ბრაუზერი ოფლაინ შენახვას ვერ უჭერს მხარს.</p>
      ) : (
        <div className="offline-routes__actions">
          {!allReady && !appPending && (
            <button
              type="button"
              className="offline-routes__button"
              disabled={busy !== null || !online || summary === null}
              onClick={() => void downloadAll()}
            >
              <span aria-hidden="true">⬇</span> {needsUpdate ? 'ყველა აუდიოს და მარშრუტის განახლება' : 'ყველა აუდიოს და მარშრუტის ჩამოტვირთვა'}
            </button>
          )}
          {(allReady || anyStored) && busy !== 'download' && (
            <button type="button" className="offline-routes__link" disabled={busy !== null} onClick={() => void deleteAll()}>
              ყველა ოფლაინ მასალის წაშლა
            </button>
          )}
        </div>
      )}

      {appPending && busy === null && (
        <p className="offline-routes__status" role="status">
          ხმოვანი ფაილები შენახულია, მაგრამ აპი ოფლაინ რეჟიმისთვის ჯერ არ არის მზად. გახსენი გვერდი თავიდან ინტერნეტით.
        </p>
      )}
      {!allReady && !appPending && !online && busy === null && (
        <p className="offline-routes__status">ინტერნეტი არ არის — ჩამოტვირთვა ინტერნეტით შეგიძლია.</p>
      )}
      {summary?.map === 'missing' && !allReady && (
        <p className="offline-routes__status">რუკის ფონიც ჩამოიტვირთება ერთად.</p>
      )}
      {note && <p className="offline-routes__status" role="status">{note}</p>}
    </section>
  )
}

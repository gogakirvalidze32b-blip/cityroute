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

type RowState = 'ready' | 'downloading' | 'waiting' | 'not-downloaded' | 'outdated' | 'incomplete'

const ROW_LABEL: Record<RowState, string> = {
  ready: '✓ მზადაა',
  downloading: 'იტვირთება…',
  waiting: 'რიგშია',
  'not-downloaded': 'არ არის ჩამოტვირთული',
  outdated: 'განახლება საჭიროა',
  incomplete: 'ნაწილობრივ',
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

  if (routes.length === 0) return null

  const unsupported = summary?.map === 'unsupported' || Object.values(summary?.routes ?? {}).some((s) => s.state === 'unsupported')

  async function downloadAll() {
    setBusy('download')
    setNote(null)
    try {
      const result = await downloadAllOfflineRoutes(routesRef.current, setProgress)
      setSummary(result)
      if (!result.allReady) setNote('ჩამოტვირთვა ბოლომდე ვერ დასრულდა. სცადე თავიდან — უკვე შენახული ფაილები არ ჩამოიტვირთება ხელახლა.')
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
  const anyStored = Object.values(summary?.routes ?? {}).some((s) => s.state !== 'unsupported' && s.state !== 'not-downloaded')
  const needsUpdate = Object.values(summary?.routes ?? {}).some((s) => s.state === 'outdated' || s.state === 'incomplete')
  const totalFiles = new Set(routes.flatMap((r) => routeOfflinePackage(r).audioUrls)).size
  const done = progress ? Math.min(progress.done, progress.total) : 0
  const percent = progress && progress.total > 0 ? Math.floor((done / progress.total) * 100) : 0

  function rowState(slug: string): RowState {
    if (busy === 'download' && progress) return progress.routes[slug] ?? 'waiting'
    const s = summary?.routes[slug]
    if (!s || s.state === 'unsupported') return 'not-downloaded'
    return s.state === 'downloaded' ? 'ready' : s.state
  }

  return (
    <section className={`offline-routes${allReady ? ' is-ready' : ''}`} aria-labelledby="offline-routes-title" data-testid="offline-routes">
      <div className="offline-routes__head">
        <span className="offline-routes__icon" aria-hidden="true">{allReady ? '✓' : '🗺️'}</span>
        <div>
          <h2 id="offline-routes-title">Offline მარშრუტები</h2>
          <p className="offline-routes__sub">
            {allReady
              ? `ჩამოტვირთულია ოთხივე მარშრუტის ოფლაინ მასალა: კოორდინატები, PIN-ები, ინსტრუქციები და ხმოვანი ფაილები (${totalFiles} ფაილი).`
              : `ერთი ღილაკით ჩამოიტვირთება ოთხივე მარშრუტის ოფლაინ მასალა: კოორდინატები, PIN-ები, ინსტრუქციები და ხმოვანი ფაილები (${totalFiles} ფაილი).`}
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
        <p className="offline-routes__done" role="status">
          ✓ ოთხივე მარშრუტი და ხმოვანი ფაილები მზადაა ოფლაინ გამოყენებისთვის — ინტერნეტის გარეშეც იმუშავებს.
        </p>
      )}

      {unsupported ? (
        <p className="offline-routes__status">ეს ბრაუზერი ოფლაინ შენახვას ვერ უჭერს მხარს.</p>
      ) : (
        <div className="offline-routes__actions">
          {!allReady && (
            <button
              type="button"
              className="offline-routes__button"
              disabled={busy !== null || !online || summary === null}
              onClick={() => void downloadAll()}
            >
              <span aria-hidden="true">⬇</span>{' '}
              {needsUpdate
                ? 'ყველა მარშრუტის და ხმოვანი ფაილების განახლება'
                : 'ყველა მარშრუტის და ხმოვანი ფაილების ჩამოტვირთვა'}
            </button>
          )}
          {(allReady || anyStored) && busy !== 'download' && (
            <button type="button" className="offline-routes__link" disabled={busy !== null} onClick={() => void deleteAll()}>
              ყველა ოფლაინ მასალის წაშლა
            </button>
          )}
        </div>
      )}

      {!allReady && !online && busy === null && (
        <p className="offline-routes__status">ინტერნეტი არ არის — ჩამოტვირთვა ინტერნეტით შეგიძლია.</p>
      )}
      {summary?.map === 'missing' && !allReady && (
        <p className="offline-routes__status">რუკის ფონიც ჩამოიტვირთება ერთად.</p>
      )}
      {note && <p className="offline-routes__status" role="status">{note}</p>}
    </section>
  )
}

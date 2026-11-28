import { useCallback, useEffect, useState } from 'react'
import { useOnlineStatus } from '@/lib/online-status'
import {
  checkOfflineAudio,
  deleteOfflineAudio,
  downloadOfflineAudio,
  isLikelyMeteredConnection,
  OFFLINE_AUDIO_APPROX_MB,
  type DownloadProgress,
  type OfflineAudioStatus,
} from '@/lib/offline-audio'
import '@/styles/offline-audio.css'

type Props = {
  /** Explain clearly (instead of rendering nothing) when this browser cannot store audio offline. */
  showUnavailable?: boolean
}

/**
 * „ხმოვანი ინსტრუქციები" — shows whether all route voice instructions (one shared set of
 * WAV files used by every route) are stored on this device, and lets the user download
 * them for offline use or remove them. Nothing is downloaded automatically. Display +
 * cache only: navigation, GPS, the instruction texts, their order and the audio trigger
 * logic are not touched.
 */
export function OfflineAudioCard({ showUnavailable = false }: Props = {}) {
  const { online } = useOnlineStatus()
  const [status, setStatus] = useState<OfflineAudioStatus | null>(null)
  const [progress, setProgress] = useState<DownloadProgress | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const refresh = useCallback(async () => {
    try {
      setStatus(await checkOfflineAudio())
    } catch (checkError) {
      console.error('Offline audio check failed:', checkError)
      setStatus({ state: 'unsupported' })
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  async function download() {
    setBusy(true)
    setError(null)
    try {
      setStatus(await downloadOfflineAudio(setProgress))
    } catch (downloadError) {
      console.error('Offline audio download failed:', downloadError)
      setError('ხმების ჩამოტვირთვა ვერ დასრულდა. შეამოწმე ინტერნეტი და სცადე თავიდან — უკვე ჩამოტვირთული ფაილები შენახულია.')
      await refresh()
    } finally {
      setBusy(false)
      setProgress(null)
    }
  }

  async function remove() {
    setBusy(true)
    setError(null)
    try {
      await deleteOfflineAudio()
    } finally {
      await refresh()
      setBusy(false)
    }
  }

  if (status?.state === 'unsupported' && showUnavailable) {
    return (
      <section className="offline-audio is-unavailable" aria-labelledby="offline-audio-title" data-testid="offline-audio-unavailable">
        <div className="offline-audio__head">
          <span className="offline-audio__icon" aria-hidden="true">🔊</span>
          <div>
            <h2 id="offline-audio-title">ხმოვანი ინსტრუქციები</h2>
            <p className="offline-audio__status" role="status">ეს ბრაუზერი ხმოვანი ინსტრუქციების ოფლაინ შენახვას ვერ უჭერს მხარს.</p>
          </div>
        </div>
      </section>
    )
  }
  if (!status || status.state === 'unsupported') return null

  const ready = status.state === 'ready'
  const metered = isLikelyMeteredConnection()
  const percent = busy && progress ? Math.floor((progress.done / progress.total) * 100) : null

  return (
    <section className={`offline-audio${ready ? ' is-ready' : ''}`} aria-labelledby="offline-audio-title" data-testid="offline-audio">
      <div className="offline-audio__head">
        <span className="offline-audio__icon" aria-hidden="true">{ready ? '✓' : '🔊'}</span>
        <div>
          <h2 id="offline-audio-title">ხმოვანი ინსტრუქციები</h2>
          <p className="offline-audio__meta">
            WAV · {status.total} ფაილი · ~{OFFLINE_AUDIO_APPROX_MB} MB · ოფლაინ გამოსაყენებლად
          </p>
          {ready ? (
            <p className="offline-audio__status" role="status">
              მზადაა — ყველა ხმოვანი მითითება ({status.total}) შენახულია ამ მოწყობილობაზე და ინტერნეტის გარეშეც გაისმება.
            </p>
          ) : (
            <p className="offline-audio__status" role="status">
              არ არის მომზადებული ({status.total - status.missing}/{status.total}). ინტერნეტის გარეშე ხმოვანი მითითებები
              შეიძლება არ გაისმას.
            </p>
          )}
        </div>
      </div>

      {!ready && !online && (
        <p className="offline-audio__warning" role="alert">
          ახლა ინტერნეტი არ არის — მარშრუტის დაწყებამდე ხმები ვერ ჩამოიტვირთება. სასურველია ჩამოტვირთვა Wi-Fi-ით.
        </p>
      )}

      {!ready && online && (
        <>
          {metered && (
            <p className="offline-audio__note">
              როგორც ჩანს, მობილურ ინტერნეტს იყენებ — ჩამოტვირთვა დაახლოებით {OFFLINE_AUDIO_APPROX_MB} MB-ია.
            </p>
          )}
          {busy && (
            <div className="offline-audio__progress" aria-live="polite">
              <div className="offline-audio__bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent ?? 0}>
                <span style={{ width: `${percent ?? 0}%` }} />
              </div>
            </div>
          )}
          <button type="button" className="offline-audio__button" disabled={busy} onClick={() => void download()}>
            <span aria-hidden="true">⬇</span>{' '}
            {busy && progress
              ? `იტვირთება… ${progress.done}/${progress.total}`
              : `ჩამოტვირთვა ოფლაინისთვის (~${OFFLINE_AUDIO_APPROX_MB} MB)`}
          </button>
        </>
      )}

      {ready && (
        <button type="button" className="offline-audio__link" disabled={busy} onClick={() => void remove()}>
          შენახული ხმების წაშლა
        </button>
      )}

      {error && <p className="offline-audio__warning" role="alert">{error}</p>}
    </section>
  )
}

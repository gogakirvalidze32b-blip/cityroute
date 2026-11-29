import { AndroidInstallSteps } from '@/components/AndroidInstallSteps'
import { useAndroidInstall } from '@/hooks/useAndroidInstall'
import { installPlatform } from '@/lib/pwa-install'

/**
 * „📲 CityRoute-ის ინსტალაცია" tile inside Offline Materials — Android only. One button:
 * the browser's native install prompt via the shared `useAndroidInstall` (existing PWA
 * logic, incl. waiting for a late `beforeinstallprompt`); short steps only when the browser
 * offers no direct prompt. When the app is installed (running as the app, installed from
 * this browser, or just accepted in the prompt) it shows „აპი უკვე დაინსტალირებულია".
 */
export function OfflineInstallCard() {
  const { androidInstallable, androidBrowser, busy, install, stepsOpen, closeSteps } = useAndroidInstall()

  if (installPlatform() !== 'android') return null

  if (!androidInstallable) {
    return (
      <section className="offline-install is-ready" aria-labelledby="offline-install-title" data-testid="offline-install">
        <div className="offline-install__head">
          <span className="offline-install__icon" aria-hidden="true">✓</span>
          <div>
            <h2 id="offline-install-title">CityRoute-ის ინსტალაცია</h2>
            <p className="offline-install__status" role="status">აპი უკვე დაინსტალირებულია — გახსენი ის მთავარი ეკრანიდან ან აპებიდან.</p>
          </div>
        </div>
      </section>
    )
  }

  return (
    <section className="offline-install" aria-labelledby="offline-install-title" data-testid="offline-install">
      <div className="offline-install__head">
        <span className="offline-install__icon" aria-hidden="true">📲</span>
        <div>
          <h2 id="offline-install-title">CityRoute-ის ინსტალაცია</h2>
          <p className="offline-install__meta">PWA ვებ-აპი · Android</p>
          <p className="offline-install__status">დააინსტალირე აპი ტელეფონში სწრაფი და მარტივი გამოყენებისთვის.</p>
        </div>
      </div>
      <button type="button" className="offline-install__button" disabled={busy} onClick={() => void install()}>
        <span aria-hidden="true">⬇</span> {busy ? 'მზადდება…' : 'აპის ინსტალაცია'}
      </button>
      {stepsOpen && <AndroidInstallSteps browser={androidBrowser} onClose={closeSteps} />}
    </section>
  )
}

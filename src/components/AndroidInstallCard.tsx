import { AndroidInstallSteps } from '@/components/AndroidInstallSteps'
import { useAndroidInstall } from '@/hooks/useAndroidInstall'
import '@/styles/install-app.css'
import '@/styles/android-install.css'

/**
 * Always-visible „📲 აპის ინსტალაცია" banner under the routes-page header — Android only
 * (phone, tablet, Android car / large monitor; detected from the browser/device, never from
 * screen size). One tap opens the browser's official PWA install prompt (shared
 * `useAndroidInstall` → existing `promptPwaInstall`). Short browser-specific steps appear
 * only when the browser offers no direct prompt. Hidden once installed or when running as
 * the installed app; no success message is shown — after an accepted install it disappears.
 */
export function AndroidInstallCard() {
  const { androidInstallable, androidBrowser, busy, install, stepsOpen, closeSteps } = useAndroidInstall()

  if (!androidInstallable) return null

  return (
    <section className="android-install" aria-label="CityRoute აპის ინსტალაცია" data-testid="android-install">
      <button type="button" className="android-install__button" disabled={busy} onClick={() => void install()}>
        <span className="android-install__icon" aria-hidden="true">📲</span>
        <span className="android-install__label">{busy ? 'მზადდება…' : 'აპის ინსტალაცია'}</span>
      </button>
      <p className="android-install__foot">Android ტელეფონებისა და Android მონიტორებისთვის · მუშაობს ონლაინ და ოფლაინ</p>
      {stepsOpen && <AndroidInstallSteps browser={androidBrowser} onClose={closeSteps} />}
    </section>
  )
}

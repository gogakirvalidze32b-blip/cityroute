import { useState } from 'react'
import { usePwaInstall, waitForInstallPrompt } from '@/lib/pwa-install'
import { ANDROID_BROWSER_NAME, ANDROID_INSTALL_STEPS } from '@/lib/pwa-install-steps'
import '@/styles/install-app.css'
import '@/styles/android-install.css'

/** How long a tap waits for Chrome's late `beforeinstallprompt` before showing the steps. */
const PROMPT_WAIT_MS = 2500

/**
 * Always-visible „📲 აპის ინსტალაცია" banner under the routes-page header — Android only
 * (phone, tablet, Android car / large monitor; detected from the browser/device, never from
 * screen size). One tap opens the browser's official PWA install prompt (the existing
 * `promptPwaInstall`). Short browser-specific steps appear only when the browser offers no
 * direct prompt. Hidden once installed or when running as the installed app; no success
 * message is shown — after an accepted install the banner simply disappears.
 */
export function AndroidInstallCard() {
  const { androidInstallable, canPrompt, androidBrowser, promptInstall } = usePwaInstall()
  const [busy, setBusy] = useState(false)
  const [instructionsOpen, setInstructionsOpen] = useState(false)

  if (!androidInstallable) return null

  async function install() {
    setBusy(true)
    try {
      const promptReady = canPrompt || (await waitForInstallPrompt(PROMPT_WAIT_MS))
      if (!promptReady) {
        setInstructionsOpen(true)
        return
      }
      const outcome = await promptInstall()
      if (outcome === 'unavailable') setInstructionsOpen(true)
    } catch (error) {
      console.error('PWA install prompt failed:', error)
      setInstructionsOpen(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="android-install" aria-label="CityRoute აპის ინსტალაცია" data-testid="android-install">
      <button type="button" className="android-install__button" disabled={busy} onClick={() => void install()}>
        <span className="android-install__icon" aria-hidden="true">📲</span>
        <span className="android-install__label">{busy ? 'მზადდება…' : 'აპის ინსტალაცია'}</span>
      </button>
      <p className="android-install__foot">Android ტელეფონებისა და Android მონიტორებისთვის · მუშაობს ონლაინ და ოფლაინ</p>

      {instructionsOpen && (
        <div className="install-app__backdrop" onClick={() => setInstructionsOpen(false)}>
          <div
            className="install-app__dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="android-install-steps-title"
            onClick={(event) => event.stopPropagation()}
          >
            <h2 id="android-install-steps-title">CityRoute-ის ინსტალაცია — {ANDROID_BROWSER_NAME[androidBrowser]}</h2>
            <ol className="install-app__steps">
              {ANDROID_INSTALL_STEPS[androidBrowser].map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
            <p className="install-app__note">
              თუ CityRoute უკვე დაყენებულია, გახსენი ის აპებიდან. ოფლაინ მუშაობისთვის რუკა და ხმები წინასწარ ჩამოტვირთე „ოფლაინ მასალებიდან“.
            </p>
            <button type="button" className="install-app__button" onClick={() => setInstructionsOpen(false)}>
              გასაგებია
            </button>
          </div>
        </div>
      )}
    </section>
  )
}

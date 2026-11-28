import { useState } from 'react'
import { usePwaInstall } from '@/lib/pwa-install'
import '@/styles/install-app.css'

type Props = {
  className?: string
  /** Limit where this button appears (e.g. iPhone/iPad only where an Android block exists). */
  platforms?: ReadonlyArray<'android' | 'ios'>
}

const PWA_NOTE = 'ეს არის PWA ვებ-აპის ინსტალაცია — არა Play Store-ის ან App Store-ის ოფიციალური აპლიკაცია.'

/**
 * „📲 CityRoute-ის ინსტალაცია" — mobile devices only, and only while the app is not
 * installed: the native install dialog on Android (phone, tablet, Android monitor / TV),
 * step-by-step instructions on iPhone / iPad (Share → Add to Home Screen).
 * Desktop and laptop browsers never see it.
 */
export function InstallAppButton({ className = '', platforms = ['android', 'ios'] }: Props) {
  const state = usePwaInstall()
  const canPrompt = state.canPrompt && platforms.includes('android')
  const showIosInstructions = state.showIosInstructions && platforms.includes('ios')
  const { promptInstall } = state
  const [iosOpen, setIosOpen] = useState(false)
  const [busy, setBusy] = useState(false)

  if (!canPrompt && !showIosInstructions) return null

  async function install() {
    setBusy(true)
    try {
      await promptInstall()
    } catch (error) {
      console.error('PWA install prompt failed:', error)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={`install-app ${className}`.trim()} data-testid="install-app">
      <button
        type="button"
        className="install-app__button"
        disabled={busy}
        onClick={canPrompt ? () => void install() : () => setIosOpen(true)}
      >
        <span aria-hidden="true">📲</span> CityRoute-ის ინსტალაცია
      </button>
      <p className="install-app__pwa">{PWA_NOTE}</p>

      {iosOpen && (
        <div className="install-app__backdrop" onClick={() => setIosOpen(false)}>
          <div
            className="install-app__dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="install-app-ios-title"
            onClick={(event) => event.stopPropagation()}
          >
            <h2 id="install-app-ios-title">CityRoute-ის ინსტალაცია iPhone / iPad-ზე</h2>
            <ol className="install-app__steps">
              <li>გახსენი ეს გვერდი <strong>Safari</strong>-ში.</li>
              <li>
                დააჭირე <strong>Share</strong> (გაზიარების) ღილაკს <span aria-hidden="true">(⬆ ყუთი ისრით)</span> —
                iPhone-ზე ეკრანის ქვემოთ, iPad-ზე ზემოთ.
              </li>
              <li>
                აირჩიე <strong>„Add to Home Screen“</strong> (მთავარ ეკრანზე დამატება).
              </li>
              <li>
                დააჭირე <strong>„Add“</strong> — CityRoute გამოჩნდება მთავარ ეკრანზე.
              </li>
            </ol>
            <p className="install-app__note">{PWA_NOTE}</p>
            <p className="install-app__note">
              მთავარი ეკრანიდან გახსნისას CityRoute სრულ ეკრანზე იმუშავებს. GPS და ხმა მუშაობს, როცა აპი ღიაა და ეკრანი ჩართულია.
            </p>
            <button type="button" className="install-app__button" onClick={() => setIosOpen(false)}>
              გასაგებია
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

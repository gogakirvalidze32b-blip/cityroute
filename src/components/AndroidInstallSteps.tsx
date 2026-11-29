import type { AndroidBrowser } from '@/lib/pwa-install'
import { ANDROID_BROWSER_NAME, ANDROID_INSTALL_STEPS } from '@/lib/pwa-install-steps'
import '@/styles/install-app.css'

/** Short browser-specific install steps (only when the browser offers no direct prompt). */
export function AndroidInstallSteps({ browser, onClose }: { browser: AndroidBrowser; onClose: () => void }) {
  return (
    <div className="install-app__backdrop" onClick={onClose}>
      <div
        className="install-app__dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="android-install-steps-title"
        onClick={(event) => event.stopPropagation()}
      >
        <h2 id="android-install-steps-title">CityRoute-ის ინსტალაცია — {ANDROID_BROWSER_NAME[browser]}</h2>
        <ol className="install-app__steps">
          {ANDROID_INSTALL_STEPS[browser].map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
        <p className="install-app__note">
          თუ CityRoute უკვე დაყენებულია, გახსენი ის აპებიდან. ოფლაინ მუშაობისთვის რუკა და ხმები წინასწარ ჩამოტვირთე „ოფლაინ მასალებიდან“.
        </p>
        <button type="button" className="install-app__button" onClick={onClose}>
          გასაგებია
        </button>
      </div>
    </div>
  )
}

import { useAndroidInstall } from '@/hooks/useAndroidInstall'
import { installPlatform } from '@/lib/pwa-install'

/** Public install page on the main site (same page the link previews point to). */
export const INSTALL_PAGE_URL = 'https://cityroute.ge/install'

/** One short line for iPhone/iPad (iOS has no install prompt: Safari → Share → Add to Home Screen). */
export const IPHONE_INSTALL_NOTE = 'iPhone: გახსენი Safari-ში → გაზიარება ⬆ → „Add to Home Screen“.'

/**
 * „📲 CityRoute-ის ინსტალაცია" — the only install UI on the routes page, inside Offline
 * Materials. Android: one button that opens the browser's own install prompt directly
 * (shared `useAndroidInstall`, incl. waiting for a late `beforeinstallprompt`), no step
 * list. iPhone/iPad: one short line, since iOS offers no install prompt.
 */
export function OfflineInstallCard() {
  const { androidInstallable, busy, install, stepsOpen } = useAndroidInstall()
  const platform = installPlatform()

  if (platform !== 'android' && platform !== 'ios') return null

  if (platform === 'android' && !androidInstallable) {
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
          <p className="offline-install__status">დააინსტალირე აპი ტელეფონში სწრაფი და მარტივი გამოყენებისთვის.</p>
        </div>
      </div>
      {platform === 'android' && (
        <>
          <button type="button" className="offline-install__button" disabled={busy} onClick={() => void install()}>
            <span aria-hidden="true">⬇</span> {busy ? 'მზადდება…' : 'აპის ინსტალაცია (Android)'}
          </button>
          {stepsOpen && (
            <p className="offline-install__status" role="status">
              ეს ბრაუზერი პირდაპირ ინსტალაციას არ გვთავაზობს — გახსენი cityroute.ge Google Chrome-ში.
            </p>
          )}
        </>
      )}
      <p className="offline-install__ios">{IPHONE_INSTALL_NOTE}</p>
      <a className="offline-install__link" href={INSTALL_PAGE_URL}>
        ინსტალაციის გვერდი: cityroute.ge/install
      </a>
    </section>
  )
}

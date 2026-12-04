import { OfflineInstallCard } from '@/components/OfflineInstallCard'
import { OfflineRoutesCard } from '@/components/OfflineRoutesCard'
import type { OfflineRouteInput } from '@/lib/offline-routes'
import '@/styles/offline-materials.css'

/**
 * „📦 ოფლაინ მასალები" on the routes page:
 *   1. top — the Android app-install card (existing install logic);
 *   2. below — all four routes offline with one button (each route's voice files in the
 *      verified voice cache, only missing/changed files, plus the shared offline map when
 *      configured; route coordinates/PINs/texts ship in the precached app).
 * Collapsed by default so the one-screen routes menu keeps fitting every device; the cards
 * stay mounted (their status checks run) and the page scrolls only while open.
 */
export function OfflineMaterialsSection({
  routes = [],
  openOnMount = false,
  showInstallButtonWhenUnavailable = false,
}: {
  routes?: OfflineRouteInput[]
  openOnMount?: boolean
  showInstallButtonWhenUnavailable?: boolean
}) {
  return (
    <details
      id="offline-panel"
      className="offline-materials"
      data-testid="offline-materials"
      open={openOnMount}
    >
      <summary className="offline-materials__summary">
        <span className="offline-materials__badge" aria-hidden="true">📦</span>
        <span className="offline-materials__titles">
          <strong id="offline-materials-title">ოფლაინ მასალები</strong>
          <span>აპის ინსტალაცია, ოთხივე მარშრუტი და ხმოვანი მითითებები ინტერნეტის გარეშე გამოსაყენებლად.</span>
        </span>
        <span className="offline-materials__chevron" aria-hidden="true">▾</span>
      </summary>

      <div className="offline-materials__body" role="group" aria-labelledby="offline-materials-title">
        <div className="offline-materials__stack">
          {/* 1. Top: App install (Android). 2. Below: all routes offline with one button. */}
          <OfflineInstallCard showInstallButtonWhenUnavailable={showInstallButtonWhenUnavailable} />
          <OfflineRoutesCard routes={routes} />
        </div>
        <p className="offline-materials__note">
          ფაილები ინახება აპში ოფლაინ გამოსაყენებლად — ცალკე ფაილად ტელეფონზე არ ჩნდება.
        </p>
      </div>
    </details>
  )
}

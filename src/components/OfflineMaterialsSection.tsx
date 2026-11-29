import { OfflineAudioCard } from '@/components/OfflineAudioCard'
import { OfflineInstallCard } from '@/components/OfflineInstallCard'
import { OfflineMapCard } from '@/components/OfflineMapCard'
import { OfflineRoutesCard } from '@/components/OfflineRoutesCard'
import type { OfflineRouteInput } from '@/lib/offline-routes'
import '@/styles/offline-audio.css'
import '@/styles/offline-map.css'
import '@/styles/offline-materials.css'

/**
 * „📦 ოფლაინ მასალები" on the routes page: the real offline downloads in one place.
 * Both items are the existing verified downloaders (map tiles and voice WAVs are stored
 * in the app's offline cache, which is what the app reads without internet). One map and
 * one voice set cover every exam route, so there is a single download per material.
 * The map shows an explicit "not available yet" state until its tile host is configured.
 * Per-route downloads (that route's voice files + version) sit alongside.
 *
 * Collapsed by default so the one-screen routes menu keeps fitting every device; the
 * cards stay mounted (their status checks run) and the page scrolls only while open.
 */
export function OfflineMaterialsSection({ routes = [] }: { routes?: OfflineRouteInput[] }) {
  return (
    <details className="offline-materials" data-testid="offline-materials">
      <summary className="offline-materials__summary">
        <span className="offline-materials__badge" aria-hidden="true">📦</span>
        <span className="offline-materials__titles">
          <strong id="offline-materials-title">ოფლაინ მასალები</strong>
          <span>რუკა და ხმოვანი ინსტრუქციები ჩამოტვირთე, რათა ინტერნეტის გარეშეც გამოიყენო.</span>
        </span>
        <span className="offline-materials__chevron" aria-hidden="true">▾</span>
      </summary>

      <div className="offline-materials__body" role="group" aria-labelledby="offline-materials-title">
        <div className="offline-materials__grid">
          <OfflineInstallCard />
          <OfflineRoutesCard routes={routes} />
          <OfflineMapCard showUnavailable />
          <OfflineAudioCard showUnavailable />
        </div>
        <p className="offline-materials__note">
          ერთი რუკა და ერთი ხმოვანი ნაკრები ყველა საგამოცდო მარშრუტისთვისაა. ფაილები ინახება აპში ოფლაინ
          გამოსაყენებლად — ცალკე ფაილად ტელეფონზე არ ჩნდება.
        </p>
      </div>
    </details>
  )
}

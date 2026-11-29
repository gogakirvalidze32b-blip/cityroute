import { useState, useEffect } from 'react'
import { useOnlineStatus } from '@/lib/online-status'
import '@/styles/connection-status.css'

/**
 * Small connection notice at the bottom of every page (PWA Stage 2A), above the exam dock.
 * Offline: a persistent, plain-language notice of what still works and what
 * needs the internet. Back online: a short "connection restored" notice.
 * Display only — it never touches access, sessions, GPS, routes, map or audio,
 * and it does not block taps on the map or controls underneath.
 */
export function ConnectionStatusBanner() {
  const { online, justRestored } = useOnlineStatus()
  const [detailsOpen, setDetailsOpen] = useState(false)

  useEffect(() => {
    if (online) setDetailsOpen(false)
  }, [online])

  if (online && !justRestored) return null

  if (!online) {
    return (
      <div className="conn-status conn-status--offline" role="status" aria-live="polite" data-testid="connection-status">
        <div className="conn-status__pill">
          <span className="conn-status__dot" aria-hidden="true" />
          <strong>ინტერნეტთან კავშირი არ არის</strong>
          <button
            type="button"
            className="conn-status__more"
            aria-expanded={detailsOpen}
            onClick={() => setDetailsOpen((open) => !open)}
          >
            {detailsOpen ? 'დამალვა' : 'დეტალები'}
          </button>
        </div>
        {detailsOpen && (
          <div className="conn-status__details">
            <p>
              უკვე გახსნილი მარშრუტი და GPS აგრძელებს მუშაობას. ინტერნეტის დაბრუნებისთანავე CityRoute კავშირს
              ავტომატურად აღადგენს.
            </p>
            <p>
              ინტერნეტი საჭიროა: შესვლისთვის, გეგმისა და გადახდის შემოწმებისთვის, მხარდაჭერის ჩატისთვის და რუკის ახალი
              უბნებისთვის.
            </p>
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="conn-status conn-status--restored" role="status" aria-live="polite" data-testid="connection-status">
      <div className="conn-status__pill">
        <span className="conn-status__dot" aria-hidden="true" />
        <strong>კავშირი აღდგა</strong>
      </div>
    </div>
  )
}

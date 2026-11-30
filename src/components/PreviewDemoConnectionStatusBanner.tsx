import { useEffect, useState } from 'react'
import '@/styles/connection-status.css'

const CONNECTIVITY_CHECK_URL = 'https://cityroute.ge/favicon.svg'
const CONNECTIVITY_CHECK_INTERVAL_MS = 5_000
const CONNECTIVITY_CHECK_TIMEOUT_MS = 4_000
const RESTORED_NOTICE_MS = 4_000

export function PreviewDemoConnectionStatusBanner() {
  const [browserOnline, setBrowserOnline] = useState(() => navigator.onLine)
  const [internetReachable, setInternetReachable] = useState<boolean | null>(null)

  useEffect(() => {
    let active = true
    let checking = false
    let checkTimeout: number | undefined
    let activeController: AbortController | undefined

    const checkConnectivity = async () => {
      if (!active || checking) return
      checking = true

      if (!navigator.onLine) {
        setBrowserOnline(false)
        setInternetReachable(false)
        checking = false
        return
      }

      setBrowserOnline(true)
      const controller = new AbortController()
      activeController = controller
      checkTimeout = window.setTimeout(
        () => controller.abort(),
        CONNECTIVITY_CHECK_TIMEOUT_MS,
      )

      try {
        await fetch(CONNECTIVITY_CHECK_URL, {
          method: 'HEAD',
          mode: 'no-cors',
          cache: 'no-store',
          signal: controller.signal,
        })
        if (active) setInternetReachable(true)
      } catch {
        if (active) setInternetReachable(false)
      } finally {
        if (checkTimeout !== undefined) window.clearTimeout(checkTimeout)
        activeController = undefined
        checking = false
      }
    }

    const handleOffline = () => setBrowserOnline(false)
    const handleOnline = () => void checkConnectivity()
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') void checkConnectivity()
    }

    window.addEventListener('offline', handleOffline)
    window.addEventListener('online', handleOnline)
    document.addEventListener('visibilitychange', handleVisibilityChange)
    const interval = window.setInterval(
      () => void checkConnectivity(),
      CONNECTIVITY_CHECK_INTERVAL_MS,
    )
    void checkConnectivity()

    return () => {
      active = false
      window.removeEventListener('offline', handleOffline)
      window.removeEventListener('online', handleOnline)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      window.clearInterval(interval)
      if (checkTimeout !== undefined) window.clearTimeout(checkTimeout)
      activeController?.abort()
    }
  }, [])

  if (!browserOnline || internetReachable !== false) return null

  return (
    <div
      className="conn-status conn-status--offline"
      role="status"
      aria-live="polite"
      data-testid="connection-status"
    >
      <div className="conn-status__pill">
        <span className="conn-status__dot" aria-hidden="true" />
        <strong>ინტერნეტთან კავშირი არ არის</strong>
        <span>DEMO</span>
      </div>
    </div>
  )
}

// Browser connectivity status for UI messaging only (PWA Stage 2A).
// It never changes access, sessions, licensing or any app behaviour; it only
// tells the user when the internet is gone and when it is back.
import { useEffect, useRef, useState } from 'react'

/** How long the "connection restored" state stays visible. */
export const RESTORED_NOTICE_MS = 4000

export type OnlineStatus = {
  /** `navigator.onLine` (true when unknown). */
  online: boolean
  /** True for RESTORED_NOTICE_MS after going from offline back to online. */
  justRestored: boolean
}

function readOnline(): boolean {
  return typeof navigator === 'undefined' || navigator.onLine !== false
}

export function useOnlineStatus(restoredMs = RESTORED_NOTICE_MS): OnlineStatus {
  const [online, setOnline] = useState(readOnline)
  const [justRestored, setJustRestored] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    const clearTimer = () => {
      if (timer.current) clearTimeout(timer.current)
      timer.current = null
    }
    const goOffline = () => {
      clearTimer()
      setJustRestored(false)
      setOnline(false)
    }
    const goOnline = () => {
      setOnline((wasOnline) => {
        if (!wasOnline) {
          setJustRestored(true)
          clearTimer()
          timer.current = setTimeout(() => setJustRestored(false), restoredMs)
        }
        return true
      })
    }
    window.addEventListener('offline', goOffline)
    window.addEventListener('online', goOnline)
    // Re-sync in case the state changed before this effect ran.
    if (!readOnline()) goOffline()
    return () => {
      window.removeEventListener('offline', goOffline)
      window.removeEventListener('online', goOnline)
      clearTimer()
    }
  }, [restoredMs])

  return { online, justRestored }
}

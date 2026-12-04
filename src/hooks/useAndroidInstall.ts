import { useCallback, useState } from 'react'
import { usePwaInstall, waitForInstallPrompt } from '@/lib/pwa-install'

/** How long a tap waits for Chrome's late `beforeinstallprompt` before showing the steps. */
export const PROMPT_WAIT_MS = 2500

/**
 * The single Android install action shared by every install UI on the routes page
 * (header banner, Offline Materials card). Wraps the existing PWA install logic:
 * the captured `beforeinstallprompt` → `promptPwaInstall()`; if the prompt has not
 * arrived yet it waits briefly (`waitForInstallPrompt`); short browser steps are
 * requested only when the browser offers no direct prompt.
 */
export function useAndroidInstall() {
  const { androidInstallable, canPrompt, androidBrowser, standalone, promptInstall } = usePwaInstall()
  const [busy, setBusy] = useState(false)
  const [stepsOpen, setStepsOpen] = useState(false)

  const install = useCallback(async () => {
    setBusy(true)
    try {
      const promptReady = canPrompt || (await waitForInstallPrompt(PROMPT_WAIT_MS))
      if (!promptReady) {
        setStepsOpen(true)
        return
      }
      const outcome = await promptInstall()
      if (outcome === 'unavailable') setStepsOpen(true)
    } catch (error) {
      console.error('PWA install prompt failed:', error)
      setStepsOpen(true)
    } finally {
      setBusy(false)
    }
  }, [canPrompt, promptInstall])

  const closeSteps = useCallback(() => setStepsOpen(false), [])

  return { androidInstallable, androidBrowser, canPrompt, standalone, busy, install, stepsOpen, closeSteps }
}

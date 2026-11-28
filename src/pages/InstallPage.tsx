import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { installPlatform, usePwaInstall, waitForInstallPrompt } from '@/lib/pwa-install'
import { ANDROID_BROWSER_NAME, ANDROID_INSTALL_STEPS, IOS_INSTALL_STEPS, PWA_NOTE } from '@/lib/pwa-install-steps'
import '@/styles/install-app.css'
import '@/styles/install-page.css'

/** How long a tap waits for Chrome's late `beforeinstallprompt` before showing steps. */
const PROMPT_WAIT_MS = 2500

type View = 'install' | 'installed' | 'just-installed' | 'desktop'

/**
 * Public `/install` page: open the link → one big button → the browser's own install
 * prompt (existing PWA logic: captured `beforeinstallprompt` + `promptPwaInstall`).
 * Short steps appear only when the browser offers no direct prompt (some Android
 * browsers) or has no install API (iPhone / iPad). Shows when the app is already installed.
 */
export function InstallPage() {
  const { canPrompt, showIosInstructions, androidInstallable, androidBrowser, standalone, promptInstall } = usePwaInstall()
  const platform = installPlatform()
  const [busy, setBusy] = useState(false)
  const [steps, setSteps] = useState<null | { title: string; items: readonly string[] }>(null)
  const [accepted, setAccepted] = useState(false)
  const [shareNote, setShareNote] = useState<string | null>(null)

  useEffect(() => {
    const previous = document.title
    document.title = 'CityRoute — აპის ინსტალაცია'
    return () => {
      document.title = previous
    }
  }, [])

  const view: View = accepted
    ? 'just-installed'
    : standalone
      ? 'installed'
      : platform === 'android'
        ? androidInstallable ? 'install' : 'installed'
        : platform === 'ios'
          ? showIosInstructions ? 'install' : 'installed'
          : 'desktop'

  async function install() {
    if (platform === 'ios') {
      setSteps({ title: 'ინსტალაცია iPhone / iPad-ზე', items: IOS_INSTALL_STEPS })
      return
    }
    setBusy(true)
    try {
      const promptReady = canPrompt || (await waitForInstallPrompt(PROMPT_WAIT_MS))
      const outcome = promptReady ? await promptInstall() : 'unavailable'
      if (outcome === 'accepted') setAccepted(true)
      else if (outcome === 'unavailable') {
        setSteps({ title: `ინსტალაცია — ${ANDROID_BROWSER_NAME[androidBrowser]}`, items: ANDROID_INSTALL_STEPS[androidBrowser] })
      }
    } catch (error) {
      console.error('PWA install prompt failed:', error)
      setSteps({ title: `ინსტალაცია — ${ANDROID_BROWSER_NAME[androidBrowser]}`, items: ANDROID_INSTALL_STEPS[androidBrowser] })
    } finally {
      setBusy(false)
    }
  }

  const link = `${window.location.origin}/install`

  async function share() {
    setShareNote(null)
    const data = { title: 'CityRoute', text: 'დააინსტალირე CityRoute და გამოიყენე მარტივად.', url: link }
    try {
      if (typeof navigator.share === 'function') {
        await navigator.share(data)
        return
      }
      await navigator.clipboard.writeText(link)
      setShareNote('ბმული დაკოპირდა.')
    } catch (error) {
      if ((error as { name?: string })?.name === 'AbortError') return
      setShareNote(link)
    }
  }

  return (
    <main className="install-page" data-testid="install-page">
      <div className="install-page__card">
        <img className="install-page__logo" src="/favicon.svg" alt="" width={96} height={96} />
        <h1 className="install-page__name">CityRoute</h1>

        {view === 'install' && (
          <>
            <p className="install-page__text">დააინსტალირე CityRoute და გამოიყენე მარტივად.</p>
            <button type="button" className="install-page__button" disabled={busy} onClick={() => void install()}>
              <span aria-hidden="true">📲</span> {busy ? 'მზადდება…' : 'აპის ინსტალაცია'}
            </button>
          </>
        )}

        {view === 'just-installed' && (
          <p className="install-page__state" role="status">
            ✓ CityRoute დაინსტალირდა — გახსენი ის აპების სიიდან ან მთავარი ეკრანიდან.
          </p>
        )}

        {view === 'installed' && (
          <>
            <p className="install-page__state" role="status">✓ CityRoute უკვე დაინსტალირებულია ამ მოწყობილობაზე.</p>
            <Link to="/" className="install-page__open">გახსენი CityRoute</Link>
          </>
        )}

        {view === 'desktop' && (
          <p className="install-page__state" role="status">
            ინსტალაცია ხელმისაწვდომია Android ტელეფონებზე, Android მონიტორებზე და iPhone / iPad-ზე. გახსენი ეს ბმული
            ტელეფონზე: <strong>{link.replace(/^https?:\/\//, '')}</strong>
          </p>
        )}

        <p className="install-page__note">{PWA_NOTE}</p>
        <button type="button" className="install-page__share" onClick={() => void share()}>
          🔗 ბმულის გაზიარება
        </button>
        {shareNote && <p className="install-page__share-note" role="status">{shareNote}</p>}
      </div>

      {steps && (
        <div className="install-app__backdrop" onClick={() => setSteps(null)}>
          <div
            className="install-app__dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="install-page-steps-title"
            onClick={(event) => event.stopPropagation()}
          >
            <h2 id="install-page-steps-title">{steps.title}</h2>
            <ol className="install-app__steps">
              {steps.items.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ol>
            <button type="button" className="install-app__button" onClick={() => setSteps(null)}>
              გასაგებია
            </button>
          </div>
        </div>
      )}
    </main>
  )
}

// PWA install support. Mobile devices only: Android (phone / tablet / Android monitor
// or TV) gets the native install dialog via a captured `beforeinstallprompt` (it fires
// once, often before React mounts); iPhone / iPad get "Share → Add to Home Screen"
// instructions (iOS has no install event). Desktop and laptops: nothing is shown.
// Pure browser feature detection; touches no app data, auth or offline logic.
import { useEffect, useState } from 'react'

/** Chrome/Edge/Samsung Internet event (not in the TS DOM lib). */
export type BeforeInstallPromptEvent = Event & {
  readonly platforms?: string[]
  prompt: () => Promise<void>
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform?: string }>
}

type Listener = () => void

let deferredPrompt: BeforeInstallPromptEvent | null = null
let installed = false
let started = false
const listeners = new Set<Listener>()

/**
 * Remembers in this browser that the app was installed from it (appinstalled / accepted
 * prompt), so the Android install block does not ask again from a browser tab. A later
 * `beforeinstallprompt` proves the app is NOT installed (e.g. uninstalled) and clears it.
 */
const INSTALLED_FLAG_KEY = 'cityroute-pwa-installed'

function readInstalledFlag(): boolean {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(INSTALLED_FLAG_KEY) === '1'
  } catch {
    return false
  }
}

function writeInstalledFlag(value: boolean) {
  try {
    if (value) window.localStorage.setItem(INSTALLED_FLAG_KEY, '1')
    else window.localStorage.removeItem(INSTALLED_FLAG_KEY)
  } catch {
    /* storage unavailable: the block may show again, which is harmless */
  }
}

function notify() {
  for (const listener of listeners) listener()
}

/** Call once at startup (main.tsx). Safe to call more than once. */
export function startPwaInstallCapture(target: Window | undefined = typeof window === 'undefined' ? undefined : window) {
  if (!target || started) return
  started = true
  target.addEventListener('beforeinstallprompt', (event) => {
    // Install is offered only on Android (phone / tablet / Android monitor or TV).
    // Desktop and laptop browsers keep their own default behaviour untouched.
    if (installPlatform() !== 'android') return
    event.preventDefault() // keep it for our own button instead of the mini-infobar
    deferredPrompt = event as BeforeInstallPromptEvent
    writeInstalledFlag(false) // the browser offers installation: it is not installed
    notify()
  })
  target.addEventListener('appinstalled', () => {
    installed = true
    deferredPrompt = null
    writeInstalledFlag(true)
    notify()
  })
}

export function isStandaloneDisplay(win: Window | undefined = typeof window === 'undefined' ? undefined : window): boolean {
  if (!win) return false
  const iosStandalone = (win.navigator as Navigator & { standalone?: boolean }).standalone === true
  const media = typeof win.matchMedia === 'function'
    ? win.matchMedia('(display-mode: standalone)').matches || win.matchMedia('(display-mode: fullscreen)').matches
    : false
  return iosStandalone || media
}

/** iPhone / iPod / iPad (incl. iPadOS that reports itself as Mac with touch). */
export function isIosDevice(nav: Pick<Navigator, 'userAgent' | 'maxTouchPoints'> | undefined =
  typeof navigator === 'undefined' ? undefined : navigator): boolean {
  if (!nav) return false
  const ua = nav.userAgent || ''
  return /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && (nav.maxTouchPoints ?? 0) > 1)
}

type DeviceNavigator = Pick<Navigator, 'userAgent' | 'maxTouchPoints'> & {
  userAgentData?: { platform?: string; mobile?: boolean }
}

/**
 * Android phone, tablet, or Android-based monitor / TV / smart display.
 * Large Android tablets often request the desktop site ("X11; Linux x86_64" user agent);
 * those are recognised by UA client hints (platform "Android") or, as a fallback, by a
 * Linux user agent with a coarse (touch) pointer that is not a Chromebook.
 */
export function isAndroidDevice(
  nav: DeviceNavigator | undefined = typeof navigator === 'undefined' ? undefined : (navigator as DeviceNavigator),
  matchMedia: ((query: string) => { matches: boolean }) | undefined =
    typeof window === 'undefined' || typeof window.matchMedia !== 'function' ? undefined : window.matchMedia.bind(window),
): boolean {
  if (!nav) return false
  const ua = nav.userAgent || ''
  if (/Android/i.test(ua) || nav.userAgentData?.platform === 'Android') return true
  const desktopModeAndroid =
    /\bLinux\b/i.test(ua) &&
    !/CrOS|Windows|Macintosh/i.test(ua) &&
    (nav.maxTouchPoints ?? 0) > 1 &&
    Boolean(matchMedia?.('(any-pointer: coarse)').matches)
  return desktopModeAndroid
}

/** Where the install feature is offered at all; null = desktop / laptop (hidden). */
export function installPlatform(): 'android' | 'ios' | null {
  if (isIosDevice()) return 'ios'
  if (isAndroidDevice()) return 'android'
  return null
}

export type AndroidBrowser = 'chrome' | 'samsung' | 'firefox' | 'edge' | 'opera' | 'other'

/** Which Android browser is in use, for the matching manual install instructions. */
export function detectAndroidBrowser(ua: string = typeof navigator === 'undefined' ? '' : navigator.userAgent): AndroidBrowser {
  if (/SamsungBrowser/i.test(ua)) return 'samsung'
  if (/EdgA|Edg\//i.test(ua)) return 'edge'
  if (/OPR\/|Opera/i.test(ua)) return 'opera'
  if (/Firefox|FxiOS/i.test(ua)) return 'firefox'
  if (/Chrome\//i.test(ua)) return 'chrome'
  return 'other'
}

export type PwaInstallState = {
  /** Native install dialog available (Android Chrome / Samsung Internet / Edge). */
  canPrompt: boolean
  /** iOS/iPadOS browser tab: show "Add to Home Screen" instructions. */
  showIosInstructions: boolean
  /** Already running as an installed app. */
  standalone: boolean
  /**
   * Android browser tab where the app is not known to be installed: offer installation
   * (native prompt when `canPrompt`, otherwise browser-specific instructions).
   */
  androidInstallable: boolean
  androidBrowser: AndroidBrowser
}

export function getPwaInstallState(): PwaInstallState {
  const standalone = installed || isStandaloneDisplay()
  const platform = installPlatform()
  const androidInstallable = !standalone && platform === 'android' && (deferredPrompt !== null || !readInstalledFlag())
  return {
    canPrompt: !standalone && platform === 'android' && deferredPrompt !== null,
    showIosInstructions: !standalone && platform === 'ios',
    standalone,
    androidInstallable,
    androidBrowser: detectAndroidBrowser(),
  }
}

/**
 * Chrome may raise `beforeinstallprompt` a moment after the page loads. When the user taps
 * install before that, wait briefly for the real prompt instead of falling back at once.
 * Resolves true as soon as a prompt is available, false after `timeoutMs`.
 */
export function waitForInstallPrompt(timeoutMs: number): Promise<boolean> {
  if (deferredPrompt) return Promise.resolve(true)
  return new Promise((resolve) => {
    const listener = () => {
      if (!deferredPrompt) return
      listeners.delete(listener)
      clearTimeout(timer)
      resolve(true)
    }
    const timer = setTimeout(() => {
      listeners.delete(listener)
      resolve(deferredPrompt !== null)
    }, timeoutMs)
    listeners.add(listener)
  })
}

/** Opens the native install dialog. Returns the user's choice, or 'unavailable'. */
export async function promptPwaInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
  const event = deferredPrompt
  if (!event) return 'unavailable'
  deferredPrompt = null // a prompt can only be used once
  notify()
  await event.prompt()
  const choice = await event.userChoice
  if (choice.outcome === 'accepted') {
    installed = true
    writeInstalledFlag(true)
  }
  notify()
  return choice.outcome
}

export function usePwaInstall(): PwaInstallState & { promptInstall: typeof promptPwaInstall } {
  const [state, setState] = useState(getPwaInstallState)
  useEffect(() => {
    const update = () => setState(getPwaInstallState())
    listeners.add(update)
    update()
    return () => {
      listeners.delete(update)
    }
  }, [])
  return { ...state, promptInstall: promptPwaInstall }
}

/** Test helper: resets module state. */
export function resetPwaInstallForTests() {
  deferredPrompt = null
  installed = false
  started = false
  listeners.clear()
  writeInstalledFlag(false)
}

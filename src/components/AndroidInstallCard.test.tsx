import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AndroidInstallCard } from './AndroidInstallCard'
import { InstallAppButton } from './InstallAppButton'
import { detectAndroidBrowser, resetPwaInstallForTests, startPwaInstallCapture } from '@/lib/pwa-install'

const UA = {
  androidChrome: 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36',
  androidTablet: 'Mozilla/5.0 (Linux; Android 13; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
  androidMonitor: 'Mozilla/5.0 (Linux; Android 12; CarDisplay 1920x1080) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
  androidDesktopMode: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
  samsung: 'Mozilla/5.0 (Linux; Android 13; SM-S911B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/23.0 Chrome/115.0 Mobile Safari/537.36',
  firefoxAndroid: 'Mozilla/5.0 (Android 13; Mobile; rv:121.0) Gecko/121.0 Firefox/121.0',
  windows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
  linux: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
  chromebook: 'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1',
  ipad: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15',
}

function setDevice(ua: string, touch = 5) {
  vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(ua)
  vi.spyOn(window.navigator, 'maxTouchPoints', 'get').mockReturnValue(touch)
}

function setMedia({ standalone = false, coarse = false } = {}) {
  window.matchMedia = vi.fn((query: string) => ({
    matches: (standalone && query.includes('standalone')) || (coarse && query.includes('coarse')),
    media: query, onchange: null, addListener: vi.fn(), removeListener: vi.fn(),
    addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
  })) as unknown as typeof window.matchMedia
}

function fireInstallPrompt(outcome: 'accepted' | 'dismissed' = 'accepted') {
  const prompt = vi.fn(async () => {})
  const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt, userChoice: Promise.resolve({ outcome }) })
  act(() => { window.dispatchEvent(event) })
  return prompt
}

describe('AndroidInstallCard (routes page)', () => {
  beforeEach(() => {
    resetPwaInstallForTests()
    setMedia()
    startPwaInstallCapture(window)
  })
  afterEach(() => vi.restoreAllMocks())

  it.each([
    ['Android phone', UA.androidChrome, 5, false],
    ['Android tablet', UA.androidTablet, 5, false],
    ['Android car / large monitor (1920×1080, Android UA)', UA.androidMonitor, 10, false],
    ['Android tablet in desktop-site mode (touch, coarse pointer)', UA.androidDesktopMode, 10, true],
  ])('%s: always shows the ready install banner with one prominent button', (_name, ua, touch, coarse) => {
    setMedia({ coarse })
    setDevice(ua, touch)
    render(<AndroidInstallCard />)
    const block = screen.getByRole('region', { name: 'CityRoute აპის ინსტალაცია' })
    expect(within(block).getAllByRole('button')).toHaveLength(1)
    const button = within(block).getByRole('button', { name: 'აპის ინსტალაცია' })
    expect(button).toBeEnabled()
    expect(button).toHaveTextContent('📲')
    expect(block).toHaveTextContent('Android ტელეფონებისა და Android მონიტორებისთვის · მუშაობს ონლაინ და ოფლაინ')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('a prompt that arrives after the tap still opens the real browser install dialog (no instructions)', async () => {
    setDevice(UA.androidChrome)
    render(<AndroidInstallCard />)
    fireEvent.click(screen.getByRole('button', { name: /აპის ინსტალაცია/ }))
    const prompt = fireInstallPrompt('accepted')
    await waitFor(() => expect(prompt).toHaveBeenCalledOnce())
    expect(screen.queryByRole('dialog')).toBeNull()
    await waitFor(() => expect(screen.queryByTestId('android-install')).toBeNull())
  })

  it.each([
    ['Windows PC', UA.windows, 0, false],
    ['Windows touch laptop', UA.windows, 10, true],
    ['Mac', UA.mac, 0, false],
    ['Linux desktop', UA.linux, 0, false],
    ['Chromebook with touch', UA.chromebook, 10, true],
    ['iPhone', UA.iphone, 5, true],
    ['iPad', UA.ipad, 5, true],
  ])('%s: never shows the block, even with a 1920×1080 screen or a browser install event', (_name, ua, touch, coarse) => {
    setMedia({ coarse })
    setDevice(ua, touch)
    render(<AndroidInstallCard />)
    fireInstallPrompt()
    expect(screen.queryByTestId('android-install')).toBeNull()
  })

  it('uses the real browser prompt when available; accepted → block disappears (no fake success text)', async () => {
    setDevice(UA.androidChrome)
    render(<AndroidInstallCard />)
    const prompt = fireInstallPrompt('accepted')
    fireEvent.click(screen.getByRole('button', { name: /აპის ინსტალაცია/ }))
    await waitFor(() => expect(prompt).toHaveBeenCalledOnce())
    await waitFor(() => expect(screen.queryByTestId('android-install')).toBeNull())
    expect(screen.queryByText(/წარმატ|დაინსტალირდა/)).toBeNull()
  })

  it('dismissed prompt: the block stays, nothing claims success', async () => {
    setDevice(UA.androidChrome)
    render(<AndroidInstallCard />)
    const prompt = fireInstallPrompt('dismissed')
    fireEvent.click(screen.getByRole('button', { name: /აპის ინსტალაცია/ }))
    await waitFor(() => expect(prompt).toHaveBeenCalledOnce())
    expect(await screen.findByTestId('android-install')).toBeInTheDocument()
    expect(screen.queryByText(/წარმატ|დაინსტალირდა/)).toBeNull()
  })

  it.each([
    ['Chrome', UA.androidChrome, 'Chrome', '⋮'],
    ['Samsung Internet', UA.samsung, 'Samsung Internet', 'Home screen'],
    ['Firefox', UA.firefoxAndroid, 'Firefox', 'Install'],
  ])('no prompt in %s (after a short wait): shows that browser\'s short install steps', async (_name, ua, title, stepText) => {
    setDevice(ua)
    render(<AndroidInstallCard />)
    fireEvent.click(screen.getByRole('button', { name: /აპის ინსტალაცია/ }))
    expect(screen.queryByRole('dialog')).toBeNull()
    const dialog = await screen.findByRole('dialog', { name: `CityRoute-ის ინსტალაცია — ${title}` }, { timeout: 4000 })
    expect(within(dialog).getAllByRole('listitem')).toHaveLength(2)
    expect(dialog).toHaveTextContent(stepText)
    expect(dialog).toHaveTextContent('უკვე დაყენებულია')
    fireEvent.click(within(dialog).getByRole('button', { name: 'გასაგებია' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('hidden when running as the installed app (standalone)', () => {
    setMedia({ standalone: true })
    setDevice(UA.androidChrome)
    render(<AndroidInstallCard />)
    expect(screen.queryByTestId('android-install')).toBeNull()
  })

  it('remembers an install from this browser, and shows again if the browser offers install (uninstalled)', async () => {
    setDevice(UA.androidChrome)
    const first = render(<AndroidInstallCard />)
    act(() => { window.dispatchEvent(new Event('appinstalled')) })
    expect(screen.queryByTestId('android-install')).toBeNull()
    first.unmount()

    // New page load in the same browser (module state reset, flag kept).
    resetPwaInstallForTests()
    window.localStorage.setItem('cityroute-pwa-installed', '1')
    startPwaInstallCapture(window)
    render(<AndroidInstallCard />)
    expect(screen.queryByTestId('android-install')).toBeNull()
    fireInstallPrompt()
    expect(await screen.findByTestId('android-install')).toBeInTheDocument()
    expect(window.localStorage.getItem('cityroute-pwa-installed')).toBeNull()
  })

  it('footer InstallAppButton limited to iPhone/iPad does not duplicate install on Android', () => {
    setDevice(UA.androidChrome)
    render(<InstallAppButton platforms={['ios']} />)
    fireInstallPrompt()
    expect(screen.queryByTestId('install-app')).toBeNull()
  })

  it('detects the Android browser from the user agent', () => {
    expect(detectAndroidBrowser(UA.androidChrome)).toBe('chrome')
    expect(detectAndroidBrowser(UA.samsung)).toBe('samsung')
    expect(detectAndroidBrowser(UA.firefoxAndroid)).toBe('firefox')
    expect(detectAndroidBrowser('Mozilla/5.0 (Linux; Android 13) Chrome/120 Mobile Safari/537.36 EdgA/120')).toBe('edge')
    expect(detectAndroidBrowser('Mozilla/5.0 (Linux; Android 13) Chrome/120 Mobile Safari/537.36 OPR/79')).toBe('opera')
    expect(detectAndroidBrowser('Mozilla/5.0 (Linux; Android 13; wv) AppleWebKit/537.36')).toBe('other')
  })
})

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { InstallAppButton } from './InstallAppButton'
import { resetPwaInstallForTests, startPwaInstallCapture } from '@/lib/pwa-install'

const UA = {
  androidPhone: 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36',
  androidTablet: 'Mozilla/5.0 (Linux; Android 13; SM-X710) AppleWebKit/537.36 Chrome/120 Safari/537.36',
  // Large Android tablets / displays in Chrome's default "desktop site" mode.
  androidDesktopMode: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120 Safari/537.36',
  androidTv: 'Mozilla/5.0 (Linux; Android 12; BRAVIA 4K VH2 Build/STT1.211025.001) AppleWebKit/537.36 Chrome/120 Safari/537.36',
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1',
  ipadOs: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15',
  windows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36',
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120 Safari/537.36',
  linuxDesktop: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120 Safari/537.36',
  chromebook: 'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 Chrome/120 Safari/537.36',
}

function setDevice(ua: string, touch = 5) {
  vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(ua)
  vi.spyOn(window.navigator, 'maxTouchPoints', 'get').mockReturnValue(touch)
}

function setMedia({ standalone = false, coarse = false } = {}) {
  window.matchMedia = vi.fn((query: string) => ({
    matches: (standalone && query.includes('standalone')) || (coarse && query.includes('coarse')),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })) as unknown as typeof window.matchMedia
}

function fireInstallPrompt(outcome: 'accepted' | 'dismissed' = 'accepted') {
  const prompt = vi.fn(async () => {})
  const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
    prompt,
    userChoice: Promise.resolve({ outcome }),
  })
  act(() => {
    window.dispatchEvent(event)
  })
  return { prompt, event }
}

describe('InstallAppButton (mobile devices only)', () => {
  beforeEach(() => {
    resetPwaInstallForTests()
    setMedia()
    startPwaInstallCapture(window)
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('renders nothing on Android until the browser offers installation', () => {
    setDevice(UA.androidPhone)
    render(<InstallAppButton />)
    expect(screen.queryByTestId('install-app')).toBeNull()
  })

  it.each([
    ['Android phone', UA.androidPhone, false],
    ['Android tablet', UA.androidTablet, false],
    ['Android TV / monitor', UA.androidTv, false],
    ['Android tablet in desktop-site mode', UA.androidDesktopMode, true],
  ])('%s: "📲 CityRoute-ის ინსტალაცია" opens the native PWA dialog only on click', async (_name, ua, coarse) => {
    setMedia({ coarse })
    setDevice(ua)
    render(<InstallAppButton />)
    const { prompt, event } = fireInstallPrompt('accepted')
    expect(event.defaultPrevented).toBe(true)
    const button = await screen.findByRole('button', { name: /CityRoute-ის ინსტალაცია/ })
    expect(screen.getByText(/PWA ვებ-აპის ინსტალაცია — არა Play Store-ის ან App Store-ის/)).toBeInTheDocument()
    expect(prompt).not.toHaveBeenCalled()
    fireEvent.click(button)
    await waitFor(() => expect(prompt).toHaveBeenCalledOnce())
    await waitFor(() => expect(screen.queryByTestId('install-app')).toBeNull())
  })

  it.each([
    ['iPhone', UA.iphone],
    ['iPad (iPadOS reports Mac + touch)', UA.ipadOs],
  ])('%s: shows Share → Add to Home Screen instructions and the PWA note', (_name, ua) => {
    setDevice(ua)
    render(<InstallAppButton />)
    fireEvent.click(screen.getByRole('button', { name: /CityRoute-ის ინსტალაცია/ }))
    const dialog = screen.getByRole('dialog', { name: 'CityRoute-ის ინსტალაცია iPhone / iPad-ზე' })
    expect(dialog).toHaveTextContent('Safari')
    expect(dialog).toHaveTextContent('Share')
    expect(dialog).toHaveTextContent('Add to Home Screen')
    expect(dialog).toHaveTextContent('არა Play Store-ის ან App Store-ის ოფიციალური აპლიკაცია')
    fireEvent.click(screen.getByRole('button', { name: 'გასაგებია' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it.each([
    ['Windows PC', UA.windows, 0, false],
    ['Windows touch laptop', UA.windows, 10, true],
    ['Mac', UA.mac, 0, false],
    ['Linux desktop (mouse)', UA.linuxDesktop, 0, false],
    ['Chromebook with touch', UA.chromebook, 10, true],
  ])('%s: never shows install and leaves the browser install event alone', (_name, ua, touch, coarse) => {
    setMedia({ coarse })
    setDevice(ua, touch)
    render(<InstallAppButton />)
    const { event } = fireInstallPrompt()
    expect(event.defaultPrevented).toBe(false)
    expect(screen.queryByTestId('install-app')).toBeNull()
  })

  it.each([
    ['iPhone', UA.iphone],
    ['Android', UA.androidPhone],
  ])('stays hidden when already installed (standalone) on %s', (_name, ua) => {
    setMedia({ standalone: true })
    setDevice(ua)
    render(<InstallAppButton />)
    fireInstallPrompt()
    expect(screen.queryByTestId('install-app')).toBeNull()
  })
})

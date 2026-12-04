import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/offline-audio', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/offline-audio')>()),
  checkOfflineAudio: async () => ({ state: 'missing', total: 30, missing: 30 }),
}))

import { OfflineInstallCard } from './OfflineInstallCard'
import { OfflineMaterialsSection } from './OfflineMaterialsSection'
import { resetPwaInstallForTests, startPwaInstallCapture } from '@/lib/pwa-install'

const UA = {
  android: 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36',
  samsung: 'Mozilla/5.0 (Linux; Android 13; SM-S911B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/23.0 Chrome/115.0 Mobile Safari/537.36',
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1',
  windows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
}

function setDevice(ua: string, touch = 5) {
  vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(ua)
  vi.spyOn(window.navigator, 'maxTouchPoints', 'get').mockReturnValue(touch)
}
function setStandalone(on: boolean) {
  window.matchMedia = vi.fn((query: string) => ({
    matches: on && query.includes('standalone'), media: query, onchange: null, addListener: vi.fn(), removeListener: vi.fn(),
    addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
  })) as unknown as typeof window.matchMedia
}
function fireInstallPrompt(outcome: 'accepted' | 'dismissed' = 'accepted') {
  const prompt = vi.fn(async () => {})
  const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt, userChoice: Promise.resolve({ outcome }) })
  act(() => { window.dispatchEvent(event) })
  return prompt
}

describe('OfflineInstallCard (Offline Materials)', () => {
  beforeEach(() => {
    resetPwaInstallForTests()
    setStandalone(false)
    startPwaInstallCapture(window)
  })
  afterEach(() => vi.restoreAllMocks())

  it('Android: title, short text and exactly one install button', () => {
    setDevice(UA.android)
    render(<OfflineInstallCard />)
    const card = screen.getByTestId('offline-install')
    expect(within(card).getByRole('heading', { name: 'CityRoute-ის ინსტალაცია' })).toBeInTheDocument()
    expect(card).toHaveTextContent('დააინსტალირე აპი ტელეფონში სწრაფი და მარტივი გამოყენებისთვის.')
    expect(within(card).getAllByRole('button')).toHaveLength(1)
    expect(within(card).getByRole('button', { name: /აპის ინსტალაცია/ })).toBeEnabled()
    expect(within(card).getByRole('link', { name: /cityroute\.ge\/install/ })).toHaveAttribute('href', 'https://cityroute.ge/install')
  })

  it('one tap calls the real prompt(); after acceptance the card switches to "already installed"', async () => {
    setDevice(UA.android)
    render(<OfflineInstallCard />)
    const prompt = fireInstallPrompt('accepted')
    fireEvent.click(screen.getByRole('button', { name: /აპის ინსტალაცია/ }))
    await waitFor(() => expect(prompt).toHaveBeenCalledOnce())
    expect(await screen.findByText(/აპი უკვე დაინსტალირებულია/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /აპის ინსტალაცია/ })).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('uses a prompt that arrives just after the tap (existing wait) — no instructions', async () => {
    setDevice(UA.android)
    render(<OfflineInstallCard />)
    fireEvent.click(screen.getByRole('button', { name: /აპის ინსტალაცია/ }))
    const prompt = fireInstallPrompt('dismissed')
    await waitFor(() => expect(prompt).toHaveBeenCalledOnce())
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByRole('button', { name: /აპის ინსტალაცია/ })).toBeInTheDocument()
  })

  it('Android card says Android and also carries the one-line iPhone note', () => {
    setDevice(UA.android)
    render(<OfflineInstallCard />)
    const card = screen.getByTestId('offline-install')
    expect(within(card).getByRole('button', { name: /აპის ინსტალაცია \(Android\)/ })).toBeInTheDocument()
    expect(card).toHaveTextContent('iPhone: გახსენი Safari-ში → გაზიარება ⬆ → „Add to Home Screen“.')
  })

  it('no direct prompt in this browser: one short line, never a step dialog', async () => {
    setDevice(UA.samsung)
    render(<OfflineInstallCard />)
    fireEvent.click(screen.getByRole('button', { name: /აპის ინსტალაცია/ }))
    expect(await screen.findByText(/პირდაპირ ინსტალაციას არ გვთავაზობს/, undefined, { timeout: 4000 })).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('already installed (running as the app): shows the installed state', () => {
    setStandalone(true)
    setDevice(UA.android)
    render(<OfflineInstallCard />)
    expect(screen.getByText(/აპი უკვე დაინსტალირებულია/)).toBeInTheDocument()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('iPhone: the card shows the iPhone note and no install button (iOS has no prompt)', () => {
    setDevice(UA.iphone)
    render(<OfflineInstallCard />)
    const card = screen.getByTestId('offline-install')
    expect(card).toHaveTextContent('iPhone: გახსენი Safari-ში')
    expect(within(card).queryByRole('button')).toBeNull()
  })

  it('Windows desktop: no install card unless explicitly shown by the Preview menu', () => {
    setDevice(UA.windows, 0)
    render(<OfflineInstallCard />)
    fireInstallPrompt()
    expect(screen.queryByTestId('offline-install')).toBeNull()
  })

  it('keeps the existing Android install action visible while offline', () => {
    setDevice(UA.android)
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false)
    render(<OfflineInstallCard />)
    expect(screen.getByRole('button', { name: /აპის ინსტალაცია \(Android\)/ })).toBeEnabled()
  })

  it('shows an install control in the Preview Offline section when the desktop prompt is unavailable', () => {
    setDevice(UA.windows, 0)
    render(<OfflineMaterialsSection showInstallButtonWhenUnavailable />)
    expect(screen.getByRole('button', { name: 'Install' })).toBeEnabled()
  })

  it('sits at the top of the Offline Materials section', () => {
    setDevice(UA.android)
    render(<OfflineMaterialsSection />)
    const stack = screen.getByTestId('offline-materials').querySelector('.offline-materials__stack')!
    expect((stack.firstElementChild as HTMLElement).dataset.testid).toBe('offline-install')
  })
})

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { InstallPage } from './InstallPage'
import { resetPwaInstallForTests, startPwaInstallCapture } from '@/lib/pwa-install'
// eslint-disable-next-line import/extensions
import { installPageHtml } from '../../vite-plugins/install-page-meta.js'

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
const renderPage = () => render(<MemoryRouter><InstallPage /></MemoryRouter>)

describe('/install page', () => {
  beforeEach(() => {
    resetPwaInstallForTests()
    setStandalone(false)
    startPwaInstallCapture(window)
  })
  afterEach(() => vi.restoreAllMocks())

  it('shows logo, name, the short text and exactly one big install button', () => {
    setDevice(UA.android)
    renderPage()
    expect(screen.getByRole('heading', { name: 'CityRoute' })).toBeInTheDocument()
    expect(screen.getByText('დააინსტალირე CityRoute და გამოიყენე მარტივად.')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /აპის ინსტალაცია/ })).toHaveLength(1)
    expect(document.title).toBe('CityRoute — აპის ინსტალაცია')
  })

  it('Android: one tap calls the real browser prompt(); accepted → installed state (from the browser result)', async () => {
    setDevice(UA.android)
    renderPage()
    const prompt = fireInstallPrompt('accepted')
    fireEvent.click(screen.getByRole('button', { name: /აპის ინსტალაცია/ }))
    await waitFor(() => expect(prompt).toHaveBeenCalledOnce())
    expect(await screen.findByText(/CityRoute დაინსტალირდა/)).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('Android: a prompt arriving right after the tap is still used (no instructions)', async () => {
    setDevice(UA.android)
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: /აპის ინსტალაცია/ }))
    const prompt = fireInstallPrompt('dismissed')
    await waitFor(() => expect(prompt).toHaveBeenCalledOnce())
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByRole('button', { name: /აპის ინსტალაცია/ })).toBeInTheDocument()
  })

  it('Android without a direct prompt: only then shows two short steps for that browser', async () => {
    setDevice(UA.samsung)
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: /აპის ინსტალაცია/ }))
    const dialog = await screen.findByRole('dialog', { name: 'ინსტალაცია — Samsung Internet' }, { timeout: 4000 })
    expect(within(dialog).getAllByRole('listitem')).toHaveLength(2)
  })

  it('iPhone / iPad: the button shows the Share → Add to Home Screen steps', () => {
    setDevice(UA.iphone)
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: /აპის ინსტალაცია/ }))
    const dialog = screen.getByRole('dialog', { name: 'ინსტალაცია iPhone / iPad-ზე' })
    expect(dialog).toHaveTextContent('Add to Home Screen')
  })

  it('already installed (running as the app): shows the installed state, no install button', () => {
    setStandalone(true)
    setDevice(UA.android)
    renderPage()
    expect(screen.getByText(/უკვე დაინსტალირებულია/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /აპის ინსტალაცია/ })).toBeNull()
    expect(screen.getByRole('link', { name: 'გახსენი CityRoute' })).toHaveAttribute('href', '/')
  })

  it('installed earlier from this browser (remembered): installed state on Android', () => {
    window.localStorage.setItem('cityroute-pwa-installed', '1')
    setDevice(UA.android)
    renderPage()
    expect(screen.getByText(/უკვე დაინსტალირებულია/)).toBeInTheDocument()
  })

  it('desktop: no install button, says where installation works, no cityroute.ge/install text', () => {
    setDevice(UA.windows, 0)
    renderPage()
    expect(screen.queryByRole('button', { name: /აპის ინსტალაცია/ })).toBeNull()
    expect(screen.getByText(/ინსტალაცია ხელმისაწვდომია Android ტელეფონებზე/)).toBeInTheDocument()
    expect(screen.queryByText(/\/install/)).toBeNull()
  })

  it('share: copies the /install link when the system share sheet is unavailable', async () => {
    setDevice(UA.android)
    const writeText = vi.fn(async () => {})
    Object.defineProperty(navigator, 'share', { value: undefined, configurable: true })
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: /ბმულის გაზიარება/ }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/install`))
    expect(await screen.findByText('ბმული დაკოპირდა.')).toBeInTheDocument()
  })
})

describe('link previews (Open Graph)', () => {
  const index = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8')

  it('index.html carries absolute og:image, title, description and a large Twitter card', () => {
    expect(index).toMatch(/<meta property="og:image" content="https:\/\/cityroute\.ge\/og-cityroute\.png" \/>/)
    expect(index).toMatch(/<meta property="og:title" content="CityRoute — საგამოცდო მარშრუტები" \/>/)
    expect(index).toMatch(/<meta name="twitter:card" content="summary_large_image" \/>/)
  })

  it('the build copy for /install swaps only the preview tags, title and description', () => {
    const html = installPageHtml(index)
    expect(html).toMatch(/og:url" content="https:\/\/cityroute\.ge\/install"/)
    expect(html).toMatch(/og:image" content="https:\/\/cityroute\.ge\/og-install\.png"/)
    expect(html).toMatch(/<title>CityRoute — აპის ინსტალაცია<\/title>/)
    expect(html).not.toMatch(/og-cityroute\.png/)
    // Everything else (app shell, scripts, icons) stays identical.
    expect(html).toContain('<div id="root"></div>')
    expect(html).toContain('/icons/apple-touch-icon.png')
  })

  it('the preview images exist at 1200×630', () => {
    for (const file of ['og-cityroute.png', 'og-install.png']) {
      const png = readFileSync(resolve(process.cwd(), 'public', file))
      expect(png.readUInt32BE(16)).toBe(1200)
      expect(png.readUInt32BE(20)).toBe(630)
    }
  })
})

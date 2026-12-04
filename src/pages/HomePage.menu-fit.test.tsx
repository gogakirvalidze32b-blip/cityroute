/**
 * The automatic home menu stays compact; manual route selection remains usable on
 * short Android landscape viewports.
 * (happy-dom has no real layout engine, so we assert structure + CSS rules rather than pixels.)
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { HomePage } from './HomePage'
import { detectExamLayoutMode } from '@/hooks/useExamLayoutMode'

const homeState = vi.hoisted(() => ({
  profile: {
    subscription_status: 'active',
    subscription_plan: 'car_1',
    device_slots: 1,
  } as {
    subscription_status: string
    subscription_plan: string | null
    subscription_expires_at?: string
    device_slots: number
  },
  entitlement: null as null | {
    source: 'trial' | 'paid' | 'legacy' | 'inactive'
    trialExpiresAt?: string | null
  },
  entitlementStatusUnavailable: false,
  hasAccess: true,
  deviceBlocked: null as string | null,
  signOut: vi.fn(),
}))

vi.mock('@/context/AuthContext', () => ({
  useAuth: () => homeState,
}))

vi.mock('@/hooks/useRoutes', () => ({
  useRoutes: () => ({
    source: 'local',
    routes: [
      { id: '1', slug: 'route-1', name_ka: 'მარშრუტი 1', license_category: 'B', official_label: null },
      { id: '2', slug: 'route-2', name_ka: 'მარშრუტი 2', license_category: 'B', official_label: null },
      { id: '3', slug: 'route-3', name_ka: 'მარშრუტი 3', license_category: 'B', official_label: null },
      { id: '4', slug: 'route-4', name_ka: 'მარშრუტი 4', license_category: 'B', official_label: null },
      { id: '5', slug: 'route-5', name_ka: 'C/D კატეგორია', license_category: 'C,D', official_label: null },
    ],
  }),
}))

vi.mock('@/components/support/SupportLinks', () => ({
  SupportButton: () => <button type="button">მხარდაჭერა</button>,
  SupportFooterLinks: () => <div>links</div>,
}))

vi.mock('@/components/AppBrand', () => ({
  AppBrand: () => <div>CityRoute</div>,
}))

function setViewport(width: number, height: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: height })
  Object.defineProperty(document.documentElement, 'clientWidth', { configurable: true, value: width })
  Object.defineProperty(document.documentElement, 'clientHeight', { configurable: true, value: height })
}

function renderHome() {
  return render(
    <MemoryRouter>
      <HomePage />
    </MemoryRouter>,
  )
}

describe('HomePage outer menu fit (Android landscape)', () => {
  beforeEach(() => {
    cleanup()
    homeState.profile = {
      subscription_status: 'active',
      subscription_plan: 'car_1',
      device_slots: 1,
    }
    homeState.hasAccess = true
    homeState.entitlement = null
    homeState.entitlementStatusUnavailable = false
    homeState.deviceBlocked = null
  })
  afterEach(() => {
    cleanup()
    setViewport(1024, 768)
  })

  it.each([
    [320, 568],
    [360, 640],
    [393, 851],
    [412, 915],
    [1024, 600],
    [800, 480],
    [1280, 720],
    [390, 844],
    [390, 700],
    [1440, 900],
  ])('keeps the four route choices and footer actions available for %i×%i', (width, height) => {
    setViewport(width, height)
    renderHome()

    expect(screen.getByTestId('home-route-list')).toBeTruthy()
    expect(screen.getByTestId('home-route-card-route-1')).toBeTruthy()
    expect(screen.getByTestId('home-route-card-route-2')).toBeTruthy()
    expect(screen.getByTestId('home-route-card-route-3')).toBeTruthy()
    expect(screen.getByTestId('home-route-card-route-4')).toBeTruthy()
    expect(screen.queryAllByTestId(/^home-route-card-/)).toHaveLength(4)
    expect(screen.queryByText('C/D კატეგორია')).toBeNull()
    expect(screen.queryByRole('button', { name: 'PIN-ის არჩევა ავტომატურად' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'PIN-ის არჩევა ხელით' })).toBeNull()
    expect(screen.getByRole('button', { name: 'გასვლა' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'მხარდაჭერა' })).toBeTruthy()
  })

  it('keeps laptop detection for tall wide desktops', () => {
    setViewport(1440, 900)
    expect(detectExamLayoutMode()).toBe('laptop')
    renderHome()
    expect(document.querySelector('.home-page--laptop')).toBeTruthy()
  })

  it('shows a small Rules & Terms link (no consent checkbox) that opens the terms window', () => {
    renderHome()
    const link = screen.getByRole('button', { name: 'წესები და პირობები' })
    expect(screen.queryByTestId('terms-dialog')).toBeNull()
    expect(document.querySelector('[data-testid="login-terms-consent"]')).toBeNull()
    // No bottom footer panel (contacts / public links) on the signed-in page.
    expect(document.querySelector('.public-site-footer')).toBeNull()
    // The phone is not shown outside the terms…
    expect(screen.queryByRole('link', { name: '579 15 59 75' })).toBeNull()
    fireEvent.click(link)
    expect(screen.getByTestId('terms-dialog')).toBeTruthy()
    expect(screen.getByText('1. ინფორმაცია CityRoute-ის შესახებ')).toBeTruthy()
    // …only in their contact section.
    expect(screen.getByRole('link', { name: '579 15 59 75' }).getAttribute('href')).toBe('tel:579155975')
    // Both the ✕ and the button at the end of the text close it.
    const closeButtons = screen.getAllByRole('button', { name: 'დახურვა' })
    expect(closeButtons).toHaveLength(2)
    fireEvent.click(closeButtons[1]!)
    expect(screen.queryByTestId('terms-dialog')).toBeNull()
  })

  it('offers active trial users a path to pay before their trial expires', () => {
    homeState.profile = {
      subscription_status: 'trial',
      subscription_plan: 'premium',
      subscription_expires_at: new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString(),
      device_slots: 1,
    }
    homeState.entitlement = { source: 'trial' }
    renderHome()

    expect(screen.getByTestId('home-early-payment').getAttribute('href')).toBe(
      '/choose-plan?earlyPayment=1',
    )
  })

  it('marks typical car monitors with a non-laptop layout class', () => {
    setViewport(1024, 600)
    expect(detectExamLayoutMode()).toBe('tablet')
    renderHome()
    expect(document.querySelector('.home-page--tablet')).toBeTruthy()
    expect(document.querySelector('.home-page--laptop')).toBeNull()
  })

  it('opens the offline materials panel from the main menu', () => {
    renderHome()
    const menuButton = screen.getByRole('button', { name: 'მენიუს გახსნა' })
    expect(menuButton).toHaveClass('home-menu__toggle--labeled')
    expect(menuButton).toHaveTextContent('მენიუ')
    fireEvent.click(menuButton)
    fireEvent.click(screen.getByRole('button', { name: '⬇️ ოფლაინ პანელი' }))

    expect((document.getElementById('offline-panel') as HTMLDetailsElement).open).toBe(true)
    expect(screen.getByRole('navigation', { name: 'მთავარი მენიუ' })).toBeTruthy()
    expect(screen.getByTestId('home-menu-offline-content')).toBeTruthy()
    expect(screen.getByTestId('offline-install')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Install' })).toBeEnabled()
  })

  it('ships vertical adaptive home CSS that fits the screenshot stack in dvh', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/index.css'), 'utf8')
    expect(css).toMatch(/max-height:\s*100dvh/)
    expect(css).toMatch(/\.home-page \.route-list[\s\S]*flex-direction:\s*column/)
    expect(css).toMatch(/\.home-page \.route-list[\s\S]*flex-wrap:\s*nowrap/)
    expect(css).toMatch(/@media \(orientation: landscape\) and \(max-height: 620px\)/)
    expect(css).toMatch(/@media \(orientation: landscape\) and \(max-height: 500px\)/)
    expect(css).not.toMatch(/\.home-page \.route-card[\s\S]*flex:\s*1 1 calc\(50%/)
  })

  it('aligns the Preview header and cards to the centered Demo column', () => {
    renderHome()
    const header = document.querySelector('.home-page--preview .home-header')
    expect(header).toHaveClass('home-header--preview')

    const css = readFileSync(resolve(process.cwd(), 'src/styles/home-page.css'), 'utf8')
    expect(css).toMatch(/\.home-page \.home-header--preview\s*\{[^}]*width:\s*min\(100%, 42rem\)/)
    expect(css).toMatch(/\.home-page \.home-header--preview > \.home-menu\s*\{[^}]*position:\s*absolute[^}]*right:\s*0[^}]*transform:\s*none/)
    expect(css).toMatch(/\.home-menu__panel\s*\{[^}]*position:\s*fixed[^}]*z-index:\s*1100/)
    expect(css).toMatch(/\.home-page--preview \.route-card__icon\s*\{\s*display:\s*none/)
  })
})

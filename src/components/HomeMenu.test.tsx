import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { HomeMenu } from './HomeMenu'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1024 })
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 768 })
  Object.defineProperty(document.documentElement, 'clientWidth', { configurable: true, value: 1024 })
  Object.defineProperty(document.documentElement, 'clientHeight', { configurable: true, value: 768 })
})

describe('HomeMenu', () => {
  it('opens the menu with the requested items in order and routes the existing destinations', () => {
    render(
      <MemoryRouter>
        <HomeMenu />
      </MemoryRouter>,
    )

    const toggle = screen.getByRole('button', { name: 'მენიუს გახსნა' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(toggle)

    const menu = screen.getByRole('navigation', { name: 'მთავარი მენიუ' })
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(Array.from(menu.querySelectorAll('[data-menu-item]')).map((item) => item.getAttribute('data-menu-item'))).toEqual([
      '👤 ჩემი პროფილი',
      '⬇️ ოფლაინ პანელი',
      '⚙️ პარამეტრები',
      '❔ დახმარება / Support',
    ])
    expect(within(menu).getByRole('link', { name: '👤 ჩემი პროფილი' })).toHaveAttribute('href', '/profile')
    expect(within(menu).getByRole('link', { name: '❔ დახმარება / Support' })).toHaveAttribute('href', '/support')
  })

  it('shows offline materials under the offline menu item without closing the menu', () => {
    render(
      <MemoryRouter>
        <HomeMenu offlineContent={<div data-testid="offline-materials-content">Offline content</div>} />
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'მენიუს გახსნა' }))
    const offlineButton = screen.getByRole('button', { name: '⬇️ ოფლაინ პანელი' })
    fireEvent.click(offlineButton)

    expect(offlineButton).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByTestId('offline-materials-content')).toBeTruthy()
    expect(screen.getByRole('navigation', { name: 'მთავარი მენიუ' })).toBeTruthy()
    fireEvent.click(offlineButton)
    expect(screen.queryByTestId('offline-materials-content')).toBeNull()
  })

  it('shows a small placeholder notice for settings', () => {
    render(
      <MemoryRouter>
        <HomeMenu />
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'მენიუს გახსნა' }))
    fireEvent.click(screen.getByRole('button', { name: '⚙️ პარამეტრები' }))
    expect(screen.getByRole('status')).toHaveTextContent('პარამეტრების გვერდი მალე დაემატება')
  })

  it('keeps demo menu actions inside the demo and offers profile and registration routes', () => {
    render(
      <MemoryRouter>
        <HomeMenu demo />
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'მენიუს გახსნა' }))
    expect(screen.getByRole('link', { name: '👤 ჩემი პროფილი' })).toHaveAttribute(
      'href',
      '/preview-demo/profile',
    )
    expect(screen.getByRole('link', { name: '✉️ DEMO რეგისტრაცია' })).toHaveAttribute(
      'href',
      '/preview-demo/register',
    )
  })

  it('opens to the right when there is room and closes on outside click or toggle', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1200 })
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 })
    Object.defineProperty(document.documentElement, 'clientWidth', { configurable: true, value: 1200 })
    Object.defineProperty(document.documentElement, 'clientHeight', { configurable: true, value: 800 })

    render(
      <MemoryRouter>
        <HomeMenu />
      </MemoryRouter>,
    )

    const toggle = screen.getByRole('button', { name: 'მენიუს გახსნა' })
    vi.spyOn(toggle, 'getBoundingClientRect').mockReturnValue(new DOMRect(800, 20, 80, 44))
    fireEvent.click(toggle)

    const menu = screen.getByRole('navigation', { name: 'მთავარი მენიუ' })
    expect(menu).toHaveStyle({ left: '888px', top: '72px', width: '300px' })
    expect(toggle).toHaveAttribute('aria-expanded', 'true')

    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('navigation', { name: 'მთავარი მენიუ' })).toBeNull()
    expect(toggle).toHaveAttribute('aria-expanded', 'false')

    fireEvent.click(toggle)
    expect(screen.getByRole('navigation', { name: 'მთავარი მენიუ' })).toBeTruthy()
    fireEvent.click(toggle)
    expect(screen.queryByRole('navigation', { name: 'მთავარი მენიუ' })).toBeNull()
  })

  it('keeps the dropdown within a narrow viewport', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 })
    Object.defineProperty(document.documentElement, 'clientWidth', { configurable: true, value: 390 })

    render(
      <MemoryRouter>
        <HomeMenu />
      </MemoryRouter>,
    )

    const toggle = screen.getByRole('button', { name: 'მენიუს გახსნა' })
    vi.spyOn(toggle, 'getBoundingClientRect').mockReturnValue(new DOMRect(300, 20, 44, 44))
    fireEvent.click(toggle)

    const menu = screen.getByRole('navigation', { name: 'მთავარი მენიუ' })
    expect(menu).toHaveStyle({ left: '26px', width: '352px' })
    expect(26 + 352).toBeLessThanOrEqual(390)
  })
})

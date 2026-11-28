import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ConnectionStatusBanner } from './ConnectionStatusBanner'
import { RESTORED_NOTICE_MS } from '@/lib/online-status'
import { friendlyNetworkError } from '@/pages/LoginPage'

let onLine = true

function goOffline() {
  onLine = false
  act(() => {
    window.dispatchEvent(new Event('offline'))
  })
}

function goOnline() {
  onLine = true
  act(() => {
    window.dispatchEvent(new Event('online'))
  })
}

describe('ConnectionStatusBanner (Stage 2A)', () => {
  beforeEach(() => {
    onLine = true
    vi.spyOn(window.navigator, 'onLine', 'get').mockImplementation(() => onLine)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('shows nothing while online', () => {
    render(<ConnectionStatusBanner />)
    expect(screen.queryByTestId('connection-status')).toBeNull()
  })

  it('shows a persistent connection-lost notice with plain-language details', () => {
    render(<ConnectionStatusBanner />)
    goOffline()
    expect(screen.getByRole('status')).toHaveTextContent('ინტერნეტთან კავშირი არ არის')
    fireEvent.click(screen.getByRole('button', { name: 'დეტალები' }))
    expect(screen.getByText(/უკვე გახსნილი მარშრუტი და GPS აგრძელებს მუშაობას/)).toBeTruthy()
    expect(screen.getByText(/ინტერნეტი საჭიროა: შესვლისთვის/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'დამალვა' }))
    expect(screen.queryByText(/ინტერნეტი საჭიროა/)).toBeNull()
  })

  it('starts in the offline state when the page opens without internet', () => {
    onLine = false
    render(<ConnectionStatusBanner />)
    expect(screen.getByRole('status')).toHaveTextContent('ინტერნეტთან კავშირი არ არის')
  })

  it('shows "კავშირი აღდგა" after reconnecting, then hides it', () => {
    vi.useFakeTimers()
    render(<ConnectionStatusBanner />)
    goOffline()
    goOnline()
    expect(screen.getByRole('status')).toHaveTextContent('კავშირი აღდგა')
    act(() => {
      vi.advanceTimersByTime(RESTORED_NOTICE_MS + 10)
    })
    expect(screen.queryByTestId('connection-status')).toBeNull()
  })

  it('does not show a restored notice for an online event without a prior offline state', () => {
    render(<ConnectionStatusBanner />)
    goOnline()
    expect(screen.queryByTestId('connection-status')).toBeNull()
  })
})

describe('friendly offline login message (display only)', () => {
  afterEach(() => vi.restoreAllMocks())

  it('replaces raw network errors and keeps real auth errors unchanged', () => {
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(true)
    expect(friendlyNetworkError(null)).toBeNull()
    expect(friendlyNetworkError('Invalid login credentials')).toBe('Invalid login credentials')
    expect(friendlyNetworkError('TypeError: Failed to fetch')).toMatch(/ინტერნეტთან კავშირი არ არის/)
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false)
    expect(friendlyNetworkError('Invalid login credentials')).toMatch(/ინტერნეტთან კავშირი არ არის/)
  })
})

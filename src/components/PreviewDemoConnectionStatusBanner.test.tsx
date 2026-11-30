import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PreviewDemoConnectionStatusBanner } from './PreviewDemoConnectionStatusBanner'

let onLine = true

describe('PreviewDemoConnectionStatusBanner', () => {
  beforeEach(() => {
    onLine = true
    vi.spyOn(window.navigator, 'onLine', 'get').mockImplementation(() => onLine)
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({}))
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('shows offline when the internet probe fails despite navigator.onLine being true', async () => {
    vi.mocked(fetch).mockRejectedValue(new TypeError('Failed to fetch'))

    render(<PreviewDemoConnectionStatusBanner />)

    expect(await screen.findByTestId('connection-status')).toHaveTextContent(
      'ინტერნეტთან კავშირი არ არის',
    )
    expect(fetch).toHaveBeenCalledWith(
      'https://cityroute.ge/favicon.svg',
      expect.objectContaining({ method: 'HEAD', mode: 'no-cors', cache: 'no-store' }),
    )
  })

  it('clears the Demo-only notice after internet reachability returns', async () => {
    vi.useFakeTimers()
    vi.mocked(fetch)
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValue(new Response(null, { status: 204 }))

    render(<PreviewDemoConnectionStatusBanner />)

    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(screen.getByTestId('connection-status')).toHaveTextContent(
      'ინტერნეტთან კავშირი არ არის',
    )

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000)
    })
    expect(screen.queryByTestId('connection-status')).toBeNull()
  })
})

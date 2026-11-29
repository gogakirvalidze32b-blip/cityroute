import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TELAVI_ROUTES_FALLBACK } from '@/data/telavi-routes'

const lib = vi.hoisted(() => ({
  check: vi.fn(async (_route: { slug: string }) => ({ state: 'not-downloaded', total: 12, missing: 12, appShellCached: true }) as unknown),
  download: vi.fn(async (_route: unknown, onProgress?: (p: { done: number; total: number }) => void) => {
    onProgress?.({ done: 6, total: 12 })
    return { state: 'downloaded', total: 12, missing: 0, appShellCached: true }
  }),
  remove: vi.fn(async () => 2_097_152),
}))
vi.mock('@/lib/offline-routes', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/offline-routes')>()),
  checkOfflineRoute: lib.check,
  downloadOfflineRoute: lib.download,
  deleteOfflineRoute: lib.remove,
}))

import { OfflineRoutesCard } from './OfflineRoutesCard'

const routes = TELAVI_ROUTES_FALLBACK.filter((r) => ['route-1', 'route-2'].includes(r.slug))

describe('OfflineRoutesCard', () => {
  beforeEach(() => vi.clearAllMocks())

  it('lists every route separately with PIN/voice counts and its own download button', async () => {
    render(<OfflineRoutesCard routes={routes} />)
    for (const route of routes) {
      const row = await screen.findByTestId(`offline-route-${route.slug}`)
      expect(row).toHaveTextContent(route.name_ka)
      expect(row).toHaveTextContent(`${route.pins.length} PIN`)
      expect(row).toHaveTextContent('არ არის ჩამოტვირთული')
      expect(within(row).getByRole('button', { name: /ჩამოტვირთვა/ })).toBeEnabled()
    }
  })

  it('downloads one route with progress and then shows "ჩამოტვირთულია"', async () => {
    render(<OfflineRoutesCard routes={routes} />)
    const row = await screen.findByTestId('offline-route-route-2')
    fireEvent.click(within(row).getByRole('button', { name: /ჩამოტვირთვა/ }))
    await waitFor(() => expect(lib.download).toHaveBeenCalledOnce())
    expect(lib.download.mock.calls[0][0]).toMatchObject({ slug: 'route-2' })
    expect(await within(row).findByText(/ჩამოტვირთულია/)).toBeInTheDocument()
    expect(within(row).getByRole('button', { name: 'წაშლა' })).toBeInTheDocument()
    // The other route is untouched.
    expect(await screen.findByTestId('offline-route-route-1')).toHaveTextContent('არ არის ჩამოტვირთული')
  })

  it('a changed route offers "განახლება"; delete frees space and reports it', async () => {
    lib.check.mockImplementation(async (route: { slug: string }) =>
      route.slug === 'route-1'
        ? { state: 'outdated', total: 30, missing: 0, appShellCached: true }
        : { state: 'downloaded', total: 12, missing: 0, appShellCached: true })
    render(<OfflineRoutesCard routes={routes} />)
    const outdated = await screen.findByTestId('offline-route-route-1')
    expect(await within(outdated).findByText('განახლება ხელმისაწვდომია')).toBeInTheDocument()
    expect(within(outdated).getByRole('button', { name: /განახლება/ })).toBeInTheDocument()

    const done = await screen.findByTestId('offline-route-route-2')
    lib.check.mockImplementation(async () => ({ state: 'not-downloaded', total: 12, missing: 12, appShellCached: true }))
    fireEvent.click(await within(done).findByRole('button', { name: 'წაშლა' }))
    await waitFor(() => expect(lib.remove).toHaveBeenCalledOnce())
    expect(await within(done).findByText(/გათავისუფლდა 2\.0 MB/)).toBeInTheDocument()
  })

  it('offline: no download possible, says so (downloaded routes keep working)', async () => {
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    render(<OfflineRoutesCard routes={routes} />)
    const row = await screen.findByTestId('offline-route-route-2')
    expect(within(row).getByRole('button', { name: /ჩამოტვირთვა/ })).toBeDisabled()
    expect(row).toHaveTextContent('ინტერნეტი არ არის')
    onLine.mockRestore()
  })
})

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TELAVI_ROUTES_FALLBACK } from '@/data/telavi-routes'
import { selectableRoutes } from '@/data/selectable-routes'

const routes = selectableRoutes(TELAVI_ROUTES_FALLBACK)
const slugs = routes.map((r) => r.slug)
const statusAll = (state: string) =>
  Object.fromEntries(slugs.map((s) => [s, { state, total: 10, missing: state === 'downloaded' ? 0 : 10, appShellCached: true }]))

const lib = vi.hoisted(() => ({
  check: vi.fn(),
  downloadAll: vi.fn(),
  deleteAll: vi.fn(async () => 9_751_756),
}))
vi.mock('@/lib/offline-routes', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/offline-routes')>()),
  checkAllOfflineRoutes: lib.check,
  downloadAllOfflineRoutes: lib.downloadAll,
  deleteAllOfflineRoutes: lib.deleteAll,
}))

import { OfflineRoutesCard } from './OfflineRoutesCard'

describe('OfflineRoutesCard — all routes with one button', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    lib.check.mockResolvedValue({ routes: statusAll('not-downloaded'), allReady: false, map: 'not-configured' })
  })

  it('has exactly one download button and a status row for each of the four routes', async () => {
    render(<OfflineRoutesCard routes={routes} />)
    const card = await screen.findByTestId('offline-routes')
    expect(routes).toHaveLength(4)
    await waitFor(() => expect(within(card).getAllByRole('button')).toHaveLength(1))
    expect(within(card).getByRole('button', { name: /^ყველა მარშრუტის და ხმოვანი ფაილების ჩამოტვირთვა$/ })).toBeEnabled()
    for (const route of routes) {
      expect(within(card).getByTestId(`offline-route-${route.slug}`)).toHaveTextContent(route.name_ka)
      expect(within(card).getByTestId(`offline-route-${route.slug}`)).toHaveTextContent('არ არის ჩამოტვირთული')
    }
  })

  it('shows overall progress (files, %) and per-route status during the download, then "all four ready"', async () => {
    let finish!: (value: unknown) => void
    lib.downloadAll.mockImplementation((_routes: unknown, onProgress: (p: unknown) => void) => {
      onProgress({ done: 20, total: 40, routes: { [slugs[0]]: 'ready', [slugs[1]]: 'downloading', [slugs[2]]: 'waiting', [slugs[3]]: 'waiting' }, map: 'not-configured' })
      return new Promise((resolve) => { finish = resolve })
    })
    render(<OfflineRoutesCard routes={routes} />)
    const card = await screen.findByTestId('offline-routes')
    fireEvent.click(await within(card).findByRole('button', { name: /^ყველა მარშრუტის და ხმოვანი ფაილების ჩამოტვირთვა$/ }))
    expect(await within(card).findByText('20/40 ფაილი · 50%')).toBeInTheDocument()
    expect(within(card).getByTestId(`offline-route-${slugs[0]}`)).toHaveTextContent('მზადაა')
    expect(within(card).getByTestId(`offline-route-${slugs[1]}`)).toHaveTextContent('იტვირთება')
    expect(within(card).getByTestId(`offline-route-${slugs[2]}`)).toHaveTextContent('რიგშია')

    finish({ routes: statusAll('downloaded'), allReady: true, map: 'not-configured' })
    expect(await within(card).findByText(/ოთხივე მარშრუტი და ხმოვანი ფაილები მზადაა ოფლაინ გამოყენებისთვის/)).toBeInTheDocument()
    expect(within(card).getByText(/^ჩამოტვირთულია ოთხივე მარშრუტის ოფლაინ მასალა/)).toBeInTheDocument()
    for (const slug of slugs) expect(within(card).getByTestId(`offline-route-${slug}`)).toHaveTextContent('მზადაა')
    expect(within(card).queryByRole('button', { name: /^ყველა მარშრუტის და ხმოვანი ფაილების ჩამოტვირთვა$/ })).toBeNull()
    expect(within(card).getByRole('button', { name: 'ყველა ოფლაინ მასალის წაშლა' })).toBeInTheDocument()
  })

  it('changed routes offer one update button; delete-all removes everything and reports freed space', async () => {
    lib.check.mockResolvedValueOnce({ routes: { ...statusAll('downloaded'), [slugs[2]]: { state: 'outdated', total: 10, missing: 0, appShellCached: true } }, allReady: false, map: 'not-configured' })
    render(<OfflineRoutesCard routes={routes} />)
    const card = await screen.findByTestId('offline-routes')
    expect(await within(card).findByRole('button', { name: /^ყველა მარშრუტის და ხმოვანი ფაილების განახლება$/ })).toBeInTheDocument()
    expect(within(card).getByTestId(`offline-route-${slugs[2]}`)).toHaveTextContent('განახლება საჭიროა')
    fireEvent.click(within(card).getByRole('button', { name: 'ყველა ოფლაინ მასალის წაშლა' }))
    await waitFor(() => expect(lib.deleteAll).toHaveBeenCalledOnce())
    expect(await within(card).findByText(/გათავისუფლდა 9\.3 MB/)).toBeInTheDocument()
  })

  it('offline: the button is disabled and says why', async () => {
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    render(<OfflineRoutesCard routes={routes} />)
    const card = await screen.findByTestId('offline-routes')
    await waitFor(() => expect(within(card).getByRole('button', { name: /^ყველა მარშრუტის და ხმოვანი ფაილების ჩამოტვირთვა$/ })).toBeDisabled())
    expect(card).toHaveTextContent('ინტერნეტი არ არის')
    onLine.mockRestore()
  })
})

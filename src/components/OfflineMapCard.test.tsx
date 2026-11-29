import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OfflineMapCard } from './OfflineMapCard'

const map = vi.hoisted(() => ({
  configured: true,
  check: vi.fn(),
  download: vi.fn(),
  verify: vi.fn(async () => 0),
  remove: vi.fn(async () => {}),
}))

vi.mock('@/lib/offline-map-config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/offline-map-config')>()),
  getOfflineMapSource: () => (map.configured ? { baseUrl: 'https://tiles.example.test/cityroute-map', mapId: 'telavi-v1' } : null),
}))
vi.mock('@/lib/offline-map', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/offline-map')>()),
  checkOfflineMap: map.check,
  downloadOfflineMap: map.download,
  verifyOfflineMap: map.verify,
  deleteOfflineMap: map.remove,
}))

let onLine = true

describe('OfflineMapCard', () => {
  beforeEach(() => {
    onLine = true
    map.configured = true
    vi.spyOn(window.navigator, 'onLine', 'get').mockImplementation(() => onLine)
    map.check.mockReset()
    map.download.mockReset()
    map.verify.mockClear()
    map.remove.mockClear()
  })
  afterEach(() => vi.restoreAllMocks())

  it('renders nothing while no offline map host is configured (current state)', () => {
    map.configured = false
    render(<OfflineMapCard />)
    expect(screen.queryByTestId('offline-map')).toBeNull()
    expect(map.check).not.toHaveBeenCalled()
  })

  it('shows not-stored status with size and downloads nothing on load', async () => {
    map.check.mockResolvedValue({ state: 'missing', total: null, totalBytes: null })
    render(<OfflineMapCard />)
    expect(await screen.findByText(/არ არის შენახული.*11.1 MB/)).toBeTruthy()
    expect(map.download).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: /ჩამოტვირთვა \(~11.1 MB\)/ })).toBeTruthy()
  })

  it('shows progress while downloading and Ready only from the verified result', async () => {
    map.check.mockResolvedValue({ state: 'missing', total: 1484, totalBytes: 11611096 })
    let finish!: (v: unknown) => void
    map.download.mockImplementation(({ onProgress }: { onProgress: (p: unknown) => void }) => {
      onProgress({ done: 742, total: 1484, bytes: 5805548, totalBytes: 11611096 })
      return new Promise((resolve) => { finish = resolve })
    })
    render(<OfflineMapCard />)
    fireEvent.click(await screen.findByRole('button', { name: /ჩამოტვირთვა/ }))
    expect(await screen.findByRole('progressbar')).toHaveAttribute('aria-valuenow', '50')
    expect(screen.getByText(/742\/1484/)).toBeTruthy()
    expect(screen.queryByText(/მზადაა/)).toBeNull()
    finish({ state: 'ready', total: 1484, totalBytes: 11611096, verifiedAt: '2026-11-28T00:00:00Z' })
    expect(await screen.findByText(/მზადაა — თელავის საგამოცდო მარშრუტების რუკა \(1484 ფრაგმენტი/)).toBeTruthy()
  })

  it('pause aborts the download and offers to continue', async () => {
    map.check.mockResolvedValueOnce({ state: 'missing', total: 1484, totalBytes: 11611096 })
      .mockResolvedValue({ state: 'partial', stored: 300, total: 1484, totalBytes: 11611096 })
    map.download.mockImplementation(({ signal }: { signal: AbortSignal }) => new Promise((_, reject) => {
      signal.addEventListener('abort', async () => {
        const { OfflineMapError } = await import('@/lib/offline-map')
        reject(new OfflineMapError('aborted', 'paused'))
      })
    }))
    render(<OfflineMapCard />)
    fireEvent.click(await screen.findByRole('button', { name: /ჩამოტვირთვა/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'პაუზა' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('ჩამოტვირთვა შეჩერდა')
    expect(await screen.findByText(/ნაწილობრივ შენახულია \(300\/1484\)/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'ჩამოტვირთვის გაგრძელება' })).toBeTruthy()
  })

  it('warns when offline and the map is not stored (no download button)', async () => {
    onLine = false
    map.check.mockResolvedValue({ state: 'partial', stored: 10, total: 1484, totalBytes: 11611096 })
    render(<OfflineMapCard />)
    expect(await screen.findByRole('alert')).toHaveTextContent('ახლა ინტერნეტი არ არის')
    expect(screen.queryByRole('button', { name: /ჩამოტვირთვ/ })).toBeNull()
  })

  it('maps storage errors to a clear message', async () => {
    map.check.mockResolvedValue({ state: 'missing', total: 1484, totalBytes: 11611096 })
    const { OfflineMapError } = await import('@/lib/offline-map')
    map.download.mockRejectedValue(new OfflineMapError('storage', 'full'))
    render(<OfflineMapCard />)
    fireEvent.click(await screen.findByRole('button', { name: /ჩამოტვირთვა/ }))
    expect(await screen.findByRole('alert')).toHaveTextContent('საკმარისი ადგილი არ არის')
  })

  it('when Ready: re-verify and delete only via explicit buttons', async () => {
    map.check.mockResolvedValueOnce({ state: 'ready', total: 1484, totalBytes: 11611096, verifiedAt: 'x' })
      .mockResolvedValueOnce({ state: 'ready', total: 1484, totalBytes: 11611096, verifiedAt: 'y' })
      .mockResolvedValue({ state: 'missing', total: null, totalBytes: null })
    render(<OfflineMapCard />)
    fireEvent.click(await screen.findByRole('button', { name: 'გადამოწმება' }))
    await waitFor(() => expect(map.verify).toHaveBeenCalledOnce())
    fireEvent.click(await screen.findByRole('button', { name: 'შენახული რუკის წაშლა' }))
    await waitFor(() => expect(map.remove).toHaveBeenCalledOnce())
    expect(await screen.findByText(/არ არის შენახული/)).toBeTruthy()
  })
})

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const audio = vi.hoisted(() => ({
  check: vi.fn(async () => ({ state: 'missing', total: 30, missing: 30 }) as unknown),
  download: vi.fn(async (onProgress?: (p: { done: number; total: number }) => void) => {
    onProgress?.({ done: 30, total: 30 })
    return { state: 'ready', total: 30, missing: 0 }
  }),
  remove: vi.fn(async () => {}),
}))
vi.mock('@/lib/offline-audio', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/offline-audio')>()),
  checkOfflineAudio: audio.check,
  downloadOfflineAudio: audio.download,
  deleteOfflineAudio: audio.remove,
  isLikelyMeteredConnection: () => false,
}))

const mapConfig = vi.hoisted(() => ({ configured: false }))
vi.mock('@/lib/offline-map-config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/offline-map-config')>()
  return {
    ...actual,
    getOfflineMapSource: () => (mapConfig.configured ? { baseUrl: 'https://tiles.example.test/cityroute-map', mapId: 'telavi-v1' } : null),
  }
})
const map = vi.hoisted(() => ({
  check: vi.fn(async () => ({ state: 'missing', total: 1484, stored: 0, totalBytes: 11_611_096 }) as unknown),
}))
vi.mock('@/lib/offline-map', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/offline-map')>()),
  checkOfflineMap: map.check,
}))

import { OfflineMaterialsSection } from './OfflineMaterialsSection'
import { OfflineMapCard } from './OfflineMapCard'

describe('OfflineMaterialsSection (routes page)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mapConfig.configured = false
  })

  it('is a compact collapsed section that still loads the real statuses', async () => {
    render(<OfflineMaterialsSection />)
    const section = screen.getByTestId('offline-materials')
    expect(section.tagName).toBe('DETAILS')
    expect(section).not.toHaveAttribute('open')
    expect(screen.getByText('ოფლაინ მასალები')).toBeInTheDocument()
    expect(screen.getByText(/ინტერნეტის გარეშეც გამოიყენო/)).toBeInTheDocument()
    await waitFor(() => expect(audio.check).toHaveBeenCalled())
  })

  it('without a tile host: the map says it is not available yet and offers no download button', async () => {
    render(<OfflineMaterialsSection />)
    fireEvent.click(screen.getByText('ოფლაინ მასალები'))
    const mapCard = await screen.findByTestId('offline-map-unavailable')
    expect(mapCard).toHaveTextContent('მარშრუტის რუკა')
    expect(mapCard).toHaveTextContent('ჯერ მიუწვდომელია')
    expect(within(mapCard).queryByRole('button')).toBeNull()
    expect(map.check).not.toHaveBeenCalled()
  })

  it('voice instructions: shows format and size and really downloads through the existing downloader', async () => {
    render(<OfflineMaterialsSection />)
    const card = await screen.findByTestId('offline-audio')
    expect(card).toHaveTextContent('ხმოვანი ინსტრუქციები')
    expect(card).toHaveTextContent('WAV · 30 ფაილი · ~9.3 MB · ოფლაინ გამოსაყენებლად')
    fireEvent.click(within(card).getByRole('button', { name: /ჩამოტვირთვა ოფლაინისთვის/ }))
    await waitFor(() => expect(audio.download).toHaveBeenCalledOnce())
    expect(await screen.findByText(/მზადაა — ყველა ხმოვანი მითითება \(30\)/)).toBeInTheDocument()
  })

  it('with a tile host: the map card shows format, tiles and size with a real download button', async () => {
    mapConfig.configured = true
    render(<OfflineMaterialsSection />)
    const card = await screen.findByTestId('offline-map')
    expect(card).toHaveTextContent('მარშრუტის რუკა')
    expect(card).toHaveTextContent('WebP რუკა · 1484 ფრაგმენტი · ~11.1 MB')
    expect(within(card).getByRole('button', { name: /ჩამოტვირთვა \(~11\.1 MB\)/ })).toBeInTheDocument()
  })

  it('explains when the browser cannot store audio offline (no fake button)', async () => {
    audio.check.mockResolvedValueOnce({ state: 'unsupported' })
    render(<OfflineMaterialsSection />)
    const card = await screen.findByTestId('offline-audio-unavailable')
    expect(card).toHaveTextContent('ვერ უჭერს მხარს')
    expect(within(card).queryByRole('button')).toBeNull()
  })

  it('OfflineMapCard keeps rendering nothing by default when no tile host is configured', () => {
    const { container } = render(<OfflineMapCard />)
    expect(container).toBeEmptyDOMElement()
  })
})

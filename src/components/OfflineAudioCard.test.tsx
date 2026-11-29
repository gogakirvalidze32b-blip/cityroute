import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OfflineAudioCard } from './OfflineAudioCard'

const audio = vi.hoisted(() => ({
  check: vi.fn(),
  download: vi.fn(),
  remove: vi.fn(async () => {}),
  metered: vi.fn(() => false),
}))

vi.mock('@/lib/offline-audio', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/offline-audio')>()),
  checkOfflineAudio: audio.check,
  downloadOfflineAudio: audio.download,
  deleteOfflineAudio: audio.remove,
  isLikelyMeteredConnection: audio.metered,
}))

let onLine = true

describe('OfflineAudioCard', () => {
  beforeEach(() => {
    onLine = true
    vi.spyOn(window.navigator, 'onLine', 'get').mockImplementation(() => onLine)
    audio.check.mockReset()
    audio.download.mockReset()
    audio.remove.mockClear()
    audio.metered.mockReturnValue(false)
  })
  afterEach(() => vi.restoreAllMocks())

  it('does not download anything on load and offers an explicit download', async () => {
    audio.check.mockResolvedValue({ state: 'missing', total: 30, missing: 30 })
    render(<OfflineAudioCard />)
    expect(await screen.findByText(/არ არის მომზადებული \(0\/30\)/)).toBeTruthy()
    expect(audio.download).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: /ჩამოტვირთვა ოფლაინისთვის \(~9.3 MB\)/ })).toBeTruthy()
  })

  it('downloads on click and then shows ready', async () => {
    audio.check.mockResolvedValue({ state: 'missing', total: 30, missing: 30 })
    audio.download.mockImplementation(async (onProgress: (p: { done: number; total: number }) => void) => {
      onProgress({ done: 30, total: 30 })
      return { state: 'ready', total: 30 }
    })
    render(<OfflineAudioCard />)
    fireEvent.click(await screen.findByRole('button', { name: /ჩამოტვირთვა ოფლაინისთვის/ }))
    expect(await screen.findByText(/მზადაა — ყველა ხმოვანი მითითება \(30\)/)).toBeTruthy()
    expect(audio.download).toHaveBeenCalledOnce()
  })

  it('warns on mobile data before downloading', async () => {
    audio.check.mockResolvedValue({ state: 'missing', total: 30, missing: 30 })
    audio.metered.mockReturnValue(true)
    render(<OfflineAudioCard />)
    expect(await screen.findByText(/მობილურ ინტერნეტს იყენებ/)).toBeTruthy()
  })

  it('warns clearly when offline and the voices are not stored', async () => {
    onLine = false
    audio.check.mockResolvedValue({ state: 'missing', total: 30, missing: 4 })
    render(<OfflineAudioCard />)
    expect(await screen.findByRole('alert')).toHaveTextContent('ახლა ინტერნეტი არ არის')
    expect(screen.queryByRole('button', { name: /ჩამოტვირთვა/ })).toBeNull()
  })

  it('shows a download error and keeps the card usable', async () => {
    audio.check.mockResolvedValue({ state: 'missing', total: 30, missing: 30 })
    audio.download.mockRejectedValue(new Error('network'))
    render(<OfflineAudioCard />)
    fireEvent.click(await screen.findByRole('button', { name: /ჩამოტვირთვა ოფლაინისთვის/ }))
    expect(await screen.findByRole('alert')).toHaveTextContent('ხმების ჩამოტვირთვა ვერ დასრულდა')
    await waitFor(() => expect(screen.getByRole('button', { name: /ჩამოტვირთვა ოფლაინისთვის/ })).toBeEnabled())
  })

  it('can remove stored voices when ready', async () => {
    audio.check.mockResolvedValueOnce({ state: 'ready', total: 30 }).mockResolvedValue({ state: 'missing', total: 30, missing: 30 })
    render(<OfflineAudioCard />)
    fireEvent.click(await screen.findByRole('button', { name: 'შენახული ხმების წაშლა' }))
    await waitFor(() => expect(audio.remove).toHaveBeenCalledOnce())
    expect(await screen.findByText(/არ არის მომზადებული/)).toBeTruthy()
  })

  it('renders nothing where Cache Storage is not supported', async () => {
    audio.check.mockResolvedValue({ state: 'unsupported' })
    render(<OfflineAudioCard />)
    await waitFor(() => expect(audio.check).toHaveBeenCalled())
    expect(screen.queryByTestId('offline-audio')).toBeNull()
  })
})

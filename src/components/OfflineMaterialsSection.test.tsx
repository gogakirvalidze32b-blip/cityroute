import { render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TELAVI_ROUTES_FALLBACK } from '@/data/telavi-routes'
import { selectableRoutes } from '@/data/selectable-routes'

vi.mock('@/lib/offline-routes', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/offline-routes')>()),
  checkAllOfflineRoutes: vi.fn(async () => ({ routes: {}, allReady: false, map: 'not-configured' })),
}))

import { OfflineMaterialsSection } from './OfflineMaterialsSection'
import { OfflineMapCard } from './OfflineMapCard'
import { resetPwaInstallForTests, startPwaInstallCapture } from '@/lib/pwa-install'

const routes = selectableRoutes(TELAVI_ROUTES_FALLBACK)
const ANDROID = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36'

describe('OfflineMaterialsSection (routes page)', () => {
  beforeEach(() => {
    resetPwaInstallForTests()
    startPwaInstallCapture(window)
  })
  afterEach(() => vi.restoreAllMocks())

  it('is a compact collapsed section', () => {
    render(<OfflineMaterialsSection routes={routes} />)
    const section = screen.getByTestId('offline-materials')
    expect(section.tagName).toBe('DETAILS')
    expect(section).not.toHaveAttribute('open')
    expect(screen.getByText('ოფლაინ მასალები')).toBeInTheDocument()
  })

  it('Android: App Install on top, all-routes offline download below — nothing else', async () => {
    vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(ANDROID)
    render(<OfflineMaterialsSection routes={routes} />)
    const stack = screen.getByTestId('offline-materials').querySelector('.offline-materials__stack') as HTMLElement
    await waitFor(() => expect(within(stack).getByTestId('offline-routes')).toBeInTheDocument())
    const cards = [...stack.children].map((el) => (el as HTMLElement).dataset.testid)
    expect(cards).toEqual(['offline-install', 'offline-routes'])
    expect(within(stack).queryByTestId('offline-audio')).toBeNull()
    expect(within(stack).queryByTestId('offline-map')).toBeNull()
  })

  it('desktop / iPhone: only the all-routes download (install card is Android only)', async () => {
    render(<OfflineMaterialsSection routes={routes} />)
    const stack = screen.getByTestId('offline-materials').querySelector('.offline-materials__stack') as HTMLElement
    await waitFor(() => expect(within(stack).getByTestId('offline-routes')).toBeInTheDocument())
    expect(within(stack).queryByTestId('offline-install')).toBeNull()
  })

  it('OfflineMapCard keeps rendering nothing by default when no tile host is configured', () => {
    const { container } = render(<OfflineMapCard />)
    expect(container).toBeEmptyDOMElement()
  })
})

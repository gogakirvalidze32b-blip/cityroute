import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from '@/App'
import { createExamSession } from '@/lib/exam-session'
import { clearActiveExam, saveActiveExam } from '@/lib/exam-persistence'
import { TELAVI_ROUTES_FALLBACK } from '@/data/telavi-routes'

const supabase = vi.hoisted(() => ({
  getSupabase: vi.fn(() => {
    throw new Error('Supabase must not be used by Preview Demo')
  }),
  isSupabaseConfigured: true,
}))

vi.mock('@/lib/supabase', () => supabase)
vi.mock('@/hooks/useExamLayoutMode', () => ({ useExamLayoutMode: () => 'laptop' }))
vi.mock('@/components/RoutePreviewMap', () => ({
  RoutePreviewMap: ({
    route,
    selectedPinOrder,
    onPinSelect,
    offlineMaps,
  }: {
    route: { slug: string }
    selectedPinOrder?: number | null
    onPinSelect?: (order: number) => void
    offlineMaps?: boolean
  }) => (
    <div data-testid="demo-route-map" data-offline={String(offlineMaps)} data-route={route.slug}>
      <output data-testid="selected-demo-pin">{selectedPinOrder ?? ''}</output>
      <button type="button" onClick={() => onPinSelect?.(2)}>PIN 2 map marker</button>
    </div>
  ),
}))
vi.mock('@/components/ExamLiveMap', () => ({ ExamLiveMap: () => null }))
vi.mock('@/lib/audio', () => ({
  audioEngine: {
    play: vi.fn(() => Promise.resolve(true)),
    playDetailed: vi.fn(() => Promise.resolve('played')),
    unlock: vi.fn(),
    isBusy: vi.fn(() => false),
    stopAll: vi.fn(),
    preload: vi.fn(),
    preloadAll: vi.fn(),
    setVolume: vi.fn(),
  },
}))
vi.mock('@/lib/gps', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/gps')>()
  return {
    ...actual,
    hasGpsConsent: vi.fn(() => true),
    shouldAutoStartGps: vi.fn(() => Promise.resolve(false)),
    getGpsEnvironmentIssue: vi.fn(() => null),
    requestWakeLock: vi.fn(() => Promise.resolve(() => {})),
    watchGps: vi.fn(() => () => {}),
  }
})

const externalFetch = vi.fn()
const externalWebSocket = vi.fn()

beforeEach(() => {
  window.history.replaceState({}, '', '/preview-demo')
  localStorage.clear()
  supabase.getSupabase.mockClear()
  vi.stubGlobal('fetch', externalFetch)
  vi.stubGlobal('WebSocket', externalWebSocket)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  localStorage.clear()
  externalFetch.mockReset()
  externalWebSocket.mockReset()
})

function expectNoExternalApiCalls() {
  expect(
    externalFetch.mock.calls.every(([url]) => url === 'https://cityroute.ge/favicon.svg'),
  ).toBe(true)
}

describe('isolated Preview Demo mode', () => {
  it('opens the local demo from the root URL without entering the authenticated app', async () => {
    window.history.replaceState({}, '', '/')

    render(<App />)

    expect(await screen.findByTestId('demo-route-list')).toBeTruthy()
    expect(window.location.pathname).toBe('/preview-demo')
    expect(screen.queryByRole('heading', { name: 'შესვლა' })).toBeNull()
  })

  it('renders only four local routes and makes no external API connections', async () => {
    render(<App />)

    expect(await screen.findByTestId('demo-route-list')).toBeTruthy()
    expect(screen.getAllByTestId(/^demo-route-card-/)).toHaveLength(4)
    expect(screen.queryByTestId('demo-route-card-route-5')).toBeNull()
    expect(screen.getByText(/სინთეზური მომხმარებელი/)).toBeTruthy()
    const menuButton = screen.getByRole('button', { name: 'მენიუს გახსნა' })
    expect(menuButton.closest('.home-header')).toHaveClass('home-header--demo')
    fireEvent.click(screen.getByRole('button', { name: 'მენიუს გახსნა' }))
    expect(screen.getByRole('link', { name: '✉️ DEMO რეგისტრაცია' })).toHaveAttribute(
      'href',
      '/preview-demo/register',
    )
    fireEvent.click(screen.getByRole('button', { name: '⬇️ ოფლაინ პანელი' }))
    expect(screen.getByTestId('home-menu-offline-content')).toBeTruthy()
    expect(screen.getByTestId('offline-materials')).toHaveAttribute('open')
    expect(screen.getByTestId('offline-install')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Install' })).toBeEnabled()

    fireEvent.click(screen.getByTestId('demo-route-card-route-2'))

    expect(await screen.findByTestId('preview-gps-demo-panel')).toBeTruthy()
    expect(screen.getByLabelText('DEMO მარშრუტი')).toHaveValue('route-2')
    expect(screen.getByRole('button', { name: 'PLAY' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'PAUSE' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'RESET DEMO' })).toBeEnabled()

    expect(await screen.findByTestId('demo-route-map')).toHaveAttribute('data-offline', 'true')
    expect(screen.getByRole('button', { name: 'PIN-ის არჩევა ავტომატურად' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(screen.getByRole('button', { name: 'PIN-ის არჩევა ხელით' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    expect(screen.queryByText('SESSION DIAGNOSTIC')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'PIN-ის არჩევა ხელით' }))
    fireEvent.click(screen.getByRole('button', { name: 'PIN 2 map marker' }))
    expect(screen.getByTestId('selected-demo-pin')).toHaveTextContent('2')

    const controls = screen.getByRole('button', { name: 'PIN-ის არჩევა ხელით' })
    const start = screen.getByRole('button', { name: /გამოცდის დაწყება/ })
    expect(controls.compareDocumentPosition(start) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    await waitFor(() => {
      expect(supabase.getSupabase).not.toHaveBeenCalled()
      expectNoExternalApiCalls()
      expect(externalWebSocket).not.toHaveBeenCalled()
    })

    expect(screen.queryByRole('button', { name: /მხარდაჭერა|გასვლა/ })).toBeNull()
    expect(screen.queryByText(/გადახდა|Premium-ის შეძენა/i)).toBeNull()
  })

  it('opens the demo-only profile page without authenticating or leaving demo mode', async () => {
    window.history.replaceState({}, '', '/preview-demo')

    render(<App />)

    fireEvent.click(screen.getByRole('button', { name: 'მენიუს გახსნა' }))
    fireEvent.click(screen.getByRole('link', { name: '👤 ჩემი პროფილი' }))

    expect(await screen.findByTestId('demo-profile-page')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'ჩემი პროფილი' })).toBeTruthy()
    expect(screen.getByRole('status')).toHaveTextContent('ეს მხოლოდ ვიზუალური გადახედვაა')
    expect(supabase.getSupabase).not.toHaveBeenCalled()
    expectNoExternalApiCalls()
  })

  it('shows the small Rules & Terms link on the demo home; the number is inside the terms', async () => {
    render(<App />)

    expect(await screen.findByTestId('demo-route-list')).toBeTruthy()
    expect(screen.queryByRole('link', { name: '579 15 59 75' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'წესები და პირობები' }))
    expect(screen.getByTestId('terms-dialog')).toBeTruthy()
    expect(screen.getByRole('link', { name: '579 15 59 75' })).toHaveAttribute('href', 'tel:579155975')
  })

  it('previews the real Login screen (terms link, no consent) without signing in or calling the backend', async () => {
    window.history.replaceState({}, '', '/preview-demo/login')

    render(<App />)

    const submit = await screen.findByRole('button', { name: /^შესვლა/ })
    expect(submit).toBeEnabled()
    expect(screen.queryByTestId('terms-consent')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'წესები და პირობები' }))
    expect(screen.getByTestId('terms-dialog')).toBeTruthy()
    fireEvent.click(screen.getAllByRole('button', { name: 'დახურვა' })[1]!)

    fireEvent.change(screen.getByPlaceholderText('ელფოსტა'), { target: { value: 'demo@example.com' } })
    fireEvent.change(screen.getByPlaceholderText('პაროლი'), { target: { value: 'x' } })
    fireEvent.click(submit)
    expect(await screen.findByText(/DEMO: ეს მხოლოდ გადახედვაა/)).toBeTruthy()
    expect(localStorage.getItem('cityroute-remember-email')).toBeNull()
    expect(supabase.getSupabase).not.toHaveBeenCalled()
    expectNoExternalApiCalls()
  })

  it('previews registration with a visible demo OTP and never calls Supabase', async () => {
    window.history.replaceState({}, '', '/preview-demo/register')

    render(<App />)

    expect(await screen.findByRole('heading', { name: 'ინსტრუქტორის რეგისტრაცია' })).toBeTruthy()
    expect(screen.getByTestId('demo-register-back')).toHaveAttribute('href', '/preview-demo')
    fireEvent.click(screen.getByText('წესებსა და პირობებს'))
    fireEvent.click(screen.getByRole('button', { name: 'წავიკითხე' }))
    fireEvent.click(screen.getByTestId('terms-consent'))

    fireEvent.change(screen.getByLabelText('სახელი'), { target: { value: 'ნინო' } })
    fireEvent.change(screen.getByLabelText('გვარი'), { target: { value: 'ბერიძე' } })
    fireEvent.change(screen.getByLabelText('მობილურის ნომერი'), { target: { value: '+995 555 12 34 56' } })
    fireEvent.change(screen.getByRole('combobox', { name: 'ქალაქი' }), { target: { value: 'რუსთავი' } })
    fireEvent.change(screen.getByLabelText('ელფოსტა'), { target: { value: 'nino@example.ge' } })
    const passwords = document.querySelectorAll<HTMLInputElement>('input[autocomplete="new-password"]')
    fireEvent.change(passwords[0], { target: { value: 'secret1' } })
    fireEvent.change(passwords[1], { target: { value: 'secret1' } })
    fireEvent.click(screen.getByRole('button', { name: 'შემდეგი ნაბიჯი' }))

    fireEvent.click(screen.getByRole('button', { name: /ელფოსტით დადასტურება/ }))
    fireEvent.click(screen.getByRole('button', { name: 'კოდის გაგზავნა და გაგრძელება' }))
    expect(await screen.findByRole('heading', { name: 'შეიყვანეთ კოდი' })).toBeTruthy()
    expect(screen.getByRole('note').textContent).toContain('DEMO კოდი: 123456')
    expect(screen.getByText(/რეალური ელფოსტა არ იგზავნება/)).toBeTruthy()

    for (let index = 0; index < 6; index += 1) {
      fireEvent.change(screen.getByLabelText(`კოდის ციფრი ${index + 1}`), {
        target: { value: '000000'[index] },
      })
    }
    fireEvent.click(screen.getByRole('button', { name: 'კოდის დადასტურება' }))
    expect(await screen.findByText(/DEMO კოდი არასწორია/)).toBeTruthy()

    for (let index = 0; index < 6; index += 1) {
      fireEvent.change(screen.getByLabelText(`კოდის ციფრი ${index + 1}`), {
        target: { value: '123456'[index] },
      })
    }
    fireEvent.click(screen.getByRole('button', { name: 'კოდის დადასტურება' }))
    expect(await screen.findByRole('heading', { name: 'DEMO ეტაპი დასრულდა' })).toBeTruthy()
    expect(screen.getByRole('status').textContent).toContain('ანგარიში არ შექმნილა')
    expect(supabase.getSupabase).not.toHaveBeenCalled()
  })

  it('keeps demo route saves separate from production localStorage keys', async () => {
    localStorage.setItem('cityroute-active-exam:route-1', JSON.stringify({
      routeId: 'live-route-1',
      routeSlug: 'route-1',
      routeName: 'Production exam',
      phase: 'active',
      savedAt: Date.now(),
    }))
    window.history.replaceState({}, '', '/preview-demo/route/route-1')

    render(<App />)

    expect(await screen.findByRole('button', { name: 'PIN-ის არჩევა ავტომატურად' })).toBeTruthy()
    expect(localStorage.getItem('cityroute-active-exam:route-1')).toContain('Production exam')
    expect(supabase.getSupabase).not.toHaveBeenCalled()
    expectNoExternalApiCalls()
    expect(externalWebSocket).not.toHaveBeenCalled()
  })

  it('restores an active demo route from refresh and allows explicit leave without the exit alert', async () => {
    const route = TELAVI_ROUTES_FALLBACK.find((candidate) => candidate.slug === 'route-1')!
    saveActiveExam({
      routeId: route.id,
      routeSlug: route.slug,
      routeName: route.name_ka,
      phase: 'active',
      exam: createExamSession(route.id, route.name_ka),
      userPos: null,
      heading: 0,
      speedKmh: 0,
      elapsedMs: 0,
      triggeredPins: [],
      triggeredSortOrders: [],
      savedAt: Date.now(),
    }, {}, 'preview-demo-user')
    window.history.replaceState({}, '', '/preview-demo/route/route-1')

    render(<App />)

    await waitFor(() => {
      expect(document.querySelector('.exam-session--active')).toBeTruthy()
    })
    expect(window.location.pathname).toBe('/preview-demo/route/route-1')
    expect(screen.queryByText(/გთხოვთ,?\s*დაასრულოთ/)).toBeNull()

    // Explicit leave (history / menu) must not trap the user or show the removed alert.
    window.history.pushState({}, '', '/preview-demo')
    window.dispatchEvent(new PopStateEvent('popstate'))

    await waitFor(() => {
      expect(window.location.pathname).toBe('/preview-demo')
    })
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByText(/გთხოვთ,?\s*დაასრულოთ/)).toBeNull()

    clearActiveExam(route.id, route.slug, route.name_ka, 'preview-demo-user')
  })
})

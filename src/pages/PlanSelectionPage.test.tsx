// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PlanSelectionPage } from './PlanSelectionPage'

const packageState = vi.hoisted(() => ({
  load: vi.fn(async () => [
    { subscription_plan: 'premium', device_slots: 1, price_amount: 119, currency: 'GEL', sort_order: 1 },
    { subscription_plan: 'premium', device_slots: 2, price_amount: 199, currency: 'GEL', sort_order: 2 },
  ]),
}))

const state = vi.hoisted(() => ({
  selectPlan: vi.fn(async () => null as string | null),
  signOut: vi.fn(async () => {}),
  refreshProfile: vi.fn(async () => {}),
  auth: {
    user: { id: 'user-1' as string } as { id: string } | null,
    loading: false,
    hasAccess: true,
    needsPlanSelection: true,
    deviceBlocked: null as string | null,
    entitlementStatusUnavailable: false,
    entitlement: null as null | {
      source: 'trial' | 'paid' | 'legacy' | 'inactive'
      paymentStatus: string | null
      paymentAmount: number | null
      paymentCurrency: string | null
      deviceLimit: number
      accessActive: boolean
      trialExpiresAt?: string | null
    },
    profile: null as null | {
      subscription_status: string
      subscription_plan: string | null
      subscription_expires_at: string | null
      device_slots: number
      subscription_payment_id?: string | null
    },
  },
}))

vi.mock('@/lib/device-slot-packages', () => ({
  loadDeviceSlotPackages: packageState.load,
}))

const schoolState = vi.hoisted(() => ({
  packages: vi.fn(async () => [
    { car_count: 5, price_amount: null, currency: 'GEL', duration_days: 30, sort_order: 1 },
    { car_count: 10, price_amount: null, currency: 'GEL', duration_days: 30, sort_order: 2 },
  ]),
  school: vi.fn(async () => null as null | Record<string, unknown>),
}))

vi.mock('@/lib/driving-school', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/driving-school')>()),
  loadDrivingSchoolPackages: schoolState.packages,
  loadMyDrivingSchool: schoolState.school,
}))

vi.mock('@/context/AuthContext', () => ({
  useAuth: () => ({
    ...state.auth,
    selectPlan: state.selectPlan,
    signOut: state.signOut,
    refreshProfile: state.refreshProfile,
  }),
}))

vi.mock('@/components/PaymentButton', () => ({
  PaymentButton: ({ deviceSlots }: { deviceSlots: number }) => (
    <button type="button">Pay for {deviceSlots}</button>
  ),
}))

vi.mock('@/lib/support/useSupportUnread', () => ({
  useSupportUnread: () => 0,
}))

describe('Premium package selection', () => {
  beforeEach(() => {
    packageState.load.mockReset()
    packageState.load.mockResolvedValue([
      { subscription_plan: 'premium', device_slots: 1, price_amount: 119, currency: 'GEL', sort_order: 1 },
      { subscription_plan: 'premium', device_slots: 2, price_amount: 199, currency: 'GEL', sort_order: 2 },
    ])
    schoolState.packages.mockClear()
    schoolState.school.mockClear()
    state.selectPlan.mockClear()
    state.signOut.mockClear()
    state.refreshProfile.mockClear()
    state.auth = {
      user: { id: 'user-1' },
      loading: false,
      hasAccess: true,
      needsPlanSelection: true,
      deviceBlocked: null,
      entitlementStatusUnavailable: false,
      entitlement: null,
      profile: null,
    }
  })

  it('preserves selected package pricing and the Admin Trial first-pick path', async () => {
    state.auth = {
      ...state.auth,
      entitlement: {
        source: 'trial',
        paymentStatus: null,
        paymentAmount: null,
        paymentCurrency: null,
        deviceLimit: 1,
        accessActive: true,
        trialExpiresAt: new Date(Date.now() + 3 * 86_400_000).toISOString(),
      },
      profile: {
        subscription_status: 'trial',
        subscription_plan: null,
        subscription_expires_at: null,
        device_slots: 1,
      },
    }
    render(
      <MemoryRouter initialEntries={['/plans']}>
        <Routes>
          <Route path="/plans" element={<PlanSelectionPage />} />
          <Route path="/" element={<h1>Home</h1>} />
        </Routes>
      </MemoryRouter>,
    )

    fireEvent.click(await screen.findByRole('radio', { name: /2 მანქანა/ }))
    expect(screen.getAllByText(/199/).length).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: 'Pay for 2' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'მარშრუტებზე გადასვლა' }))
    await waitFor(() => expect(state.selectPlan).toHaveBeenCalledWith('premium', 2))
    expect(await screen.findByRole('heading', { name: 'Home' })).toBeTruthy()
  })

  it('shows the Trial activation message next to the existing Support Chat and no automatic Trial button', async () => {
    render(
      <MemoryRouter initialEntries={['/plans']}>
        <Routes>
          <Route path="/plans" element={<PlanSelectionPage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(screen.getByTestId('trial-activation-support')).toHaveTextContent(
      'საცდელი ვერსიის გააქტიურებისთვის დაუკავშირდით ადმინისტრატორს.',
    )
    expect(screen.getByRole('link', { name: '💬 დახმარება / Support' })).toHaveAttribute('href', '/support')
    expect(screen.queryByRole('button', { name: /უფასო|12 საათ/ })).toBeNull()
    expect(screen.queryByText(/12[- ]?საათ/)).toBeNull()
    expect(screen.queryByRole('button', { name: 'მარშრუტებზე გადასვლა' })).toBeNull()
    await screen.findByRole('radio', { name: /1 მანქანა/ })
    expect(state.selectPlan).not.toHaveBeenCalled()
  })

  it('hides the Trial activation message while an Admin Trial is active', async () => {
    state.auth = {
      ...state.auth,
      entitlement: {
        source: 'trial',
        paymentStatus: null,
        paymentAmount: null,
        paymentCurrency: null,
        deviceLimit: 1,
        accessActive: true,
        trialExpiresAt: new Date(Date.now() + 3 * 86_400_000).toISOString(),
      },
      profile: {
        subscription_status: 'trial',
        subscription_plan: null,
        subscription_expires_at: null,
        device_slots: 1,
      },
    }
    render(
      <MemoryRouter initialEntries={['/plans']}>
        <Routes>
          <Route path="/plans" element={<PlanSelectionPage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(screen.getByText('საცდელი ვერსია აქტიურია', { selector: 'strong' })).toBeTruthy()
    expect(screen.queryByTestId('trial-activation-support')).toBeNull()
    await screen.findByRole('radio', { name: /1 მანქანა/ })
  })

  it('shows only the active 1- and 2-device catalog packages', async () => {
    render(
      <MemoryRouter initialEntries={['/plans']}>
        <Routes>
          <Route path="/plans" element={<PlanSelectionPage />} />
          <Route path="/" element={<h1>Home</h1>} />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByRole('radio', { name: /1 მანქანა/ })).toBeTruthy()
    expect(screen.getByRole('radio', { name: /2 მანქანა/ })).toBeTruthy()
    expect(screen.queryByRole('radio', { name: /3 მანქანა|5 მანქანა/ })).toBeNull()
    expect(screen.getAllByText('119 ₾')).toHaveLength(2)
    expect(screen.getAllByText('199 ₾')).toHaveLength(1)
  })

  it('opens on the ინსტრუქტორი category with the 1 car 119 ₾ / 2 cars 199 ₾ BOG packages', async () => {
    render(
      <MemoryRouter initialEntries={['/plans']}>
        <Routes>
          <Route path="/plans" element={<PlanSelectionPage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(screen.getByRole('tab', { name: 'ინსტრუქტორი' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tab', { name: 'ავტოსკოლა' })).toHaveAttribute('aria-selected', 'false')
    expect(await screen.findByRole('radio', { name: /1 მანქანა/ })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('button', { name: 'Pay for 1' })).toBeTruthy()
    expect(schoolState.packages).not.toHaveBeenCalled()
  })

  it('shows 5/10-car driving-school packages as not purchasable and keeps the 2-car selection on return', async () => {
    schoolState.packages.mockClear()
    render(
      <MemoryRouter initialEntries={['/plans']}>
        <Routes>
          <Route path="/plans" element={<PlanSelectionPage />} />
        </Routes>
      </MemoryRouter>,
    )

    fireEvent.click(await screen.findByRole('radio', { name: /2 მანქანა/ }))
    fireEvent.click(screen.getByRole('tab', { name: 'ავტოსკოლა' }))

    expect(screen.getByRole('radio', { name: /5 მანქანა/ })).toBeTruthy()
    expect(screen.getByRole('radio', { name: /10 მანქანა/ })).toBeTruthy()
    expect(screen.getAllByText('ფასი დაზუსტდება').length).toBeGreaterThan(0)
    expect(screen.queryByRole('button', { name: /Pay for/ })).toBeNull()
    expect(screen.queryByText('119 ₾')).toBeNull()
    expect(screen.queryByText(/199 ₾/)).toBeNull()
    expect(await screen.findByRole('link', { name: 'ავტოსკოლის რეგისტრაცია' })).toHaveAttribute('href', '/driving-school')
    expect(screen.getByRole('button', { name: 'ფასი დაზუსტდება' })).toBeDisabled()
    expect(schoolState.school).toHaveBeenCalledWith('user-1')

    fireEvent.click(screen.getByRole('tab', { name: 'ინსტრუქტორი' }))
    expect(screen.getByRole('radio', { name: /2 მანქანა/ })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('button', { name: 'Pay for 2' })).toBeTruthy()
    expect(packageState.load).toHaveBeenCalledOnce()
  })

  it('does not unlock a priced school package for a Pending school', async () => {
    schoolState.packages.mockResolvedValueOnce([
      { car_count: 5, price_amount: 400, currency: 'GEL', duration_days: 30, sort_order: 1 },
      { car_count: 10, price_amount: null, currency: 'GEL', duration_days: 30, sort_order: 2 },
    ])
    schoolState.school.mockResolvedValueOnce({ id: 's1', name: 'სკოლა', status: 'pending', review_note: null })
    render(
      <MemoryRouter initialEntries={['/plans']}>
        <Routes>
          <Route path="/plans" element={<PlanSelectionPage />} />
        </Routes>
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('tab', { name: 'ავტოსკოლა' }))
    expect(await screen.findByText('განხილვაშია')).toBeTruthy()
    expect(screen.getByText('400 ₾')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'საჭიროა დადასტურებული ავტოსკოლა' })).toBeDisabled()
    expect(screen.queryByRole('link', { name: 'შეძენის მოთხოვნა' })).toBeNull()
  })

  it('shows only the small Rules & Terms link at the bottom, without the footer panel', () => {
    render(
      <MemoryRouter initialEntries={['/plans']}>
        <Routes>
          <Route path="/plans" element={<PlanSelectionPage />} />
        </Routes>
      </MemoryRouter>,
    )
    expect(screen.getByTestId('home-terms')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'წესები და პირობები' })).toBeTruthy()
    expect(screen.queryByRole('link', { name: 'support@cityroute.ge' })).toBeNull()
    expect(document.querySelector('.public-site-footer')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'წესები და პირობები' }))
    expect(screen.getByTestId('terms-dialog')).toBeTruthy()
  })

  it('keeps the user on plan selection when the secure plan RPC rejects the trial choice', async () => {
    state.selectPlan.mockResolvedValue('This session is no longer active; sign in again')
    state.auth = {
      ...state.auth,
      entitlement: {
        source: 'trial',
        paymentStatus: null,
        paymentAmount: null,
        paymentCurrency: null,
        deviceLimit: 1,
        accessActive: true,
        trialExpiresAt: new Date(Date.now() + 3 * 86_400_000).toISOString(),
      },
      profile: {
        subscription_status: 'trial',
        subscription_plan: null,
        subscription_expires_at: null,
        device_slots: 1,
      },
    }
    render(
      <MemoryRouter initialEntries={['/plans']}>
        <Routes>
          <Route path="/plans" element={<PlanSelectionPage />} />
          <Route path="/" element={<h1>Home</h1>} />
        </Routes>
      </MemoryRouter>,
    )

    await screen.findByRole('radio', { name: /1 მანქანა/ })
    fireEvent.click(screen.getByRole('button', { name: 'მარშრუტებზე გადასვლა' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This session is no longer active; sign in again',
    )
    expect(screen.queryByRole('heading', { name: 'Home' })).toBeNull()
    expect(state.selectPlan).toHaveBeenCalledWith('premium', 1)
  })

  it('lets an active trial open early payment, return to routes, and sign out', async () => {
    state.auth = {
      user: { id: 'user-1' },
      loading: false,
      hasAccess: true,
      needsPlanSelection: false,
      deviceBlocked: null,
      entitlementStatusUnavailable: false,
      entitlement: {
        source: 'trial',
        paymentStatus: null,
        paymentAmount: null,
        paymentCurrency: null,
        deviceLimit: 1,
        accessActive: true,
      },
      profile: {
        subscription_status: 'trial',
        subscription_plan: 'premium',
        subscription_expires_at: new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString(),
        device_slots: 1,
      },
    }
    render(
      <MemoryRouter initialEntries={['/plans?earlyPayment=1']}>
        <Routes>
          <Route path="/plans" element={<PlanSelectionPage />} />
          <Route path="/" element={<h1>Home</h1>} />
          <Route path="/login" element={<h1>Login</h1>} />
        </Routes>
      </MemoryRouter>,
    )

    expect(screen.getByText(/Premium-ის შეძენა შეგიძლია Trial-ის დასრულებამდე/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /მარშრუტებზე გადასვლა/ }))
    expect(await screen.findByRole('heading', { name: 'Home' })).toBeTruthy()
  })

  it('signs out from plan selection and returns to login', async () => {
    render(
      <MemoryRouter initialEntries={['/plans']}>
        <Routes>
          <Route path="/plans" element={<PlanSelectionPage />} />
          <Route path="/login" element={<h1>Login</h1>} />
        </Routes>
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'ანგარიშიდან გასვლა' }))
    expect(await screen.findByRole('heading', { name: 'Login' })).toBeTruthy()
    expect(state.signOut).toHaveBeenCalledOnce()
  })

  it('keeps a blocked session on the plan screen and allows a safe sign-out', async () => {
    state.auth = {
      user: { id: 'user-1' },
      loading: false,
      hasAccess: false,
      needsPlanSelection: false,
      deviceBlocked: 'session limit reached',
      entitlementStatusUnavailable: false,
      entitlement: {
        source: 'paid',
        paymentStatus: 'success',
        paymentAmount: 99,
        paymentCurrency: 'GEL',
        deviceLimit: 1,
        accessActive: false,
      },
      profile: null,
    }
    render(
      <MemoryRouter initialEntries={['/plans']}>
        <Routes>
          <Route path="/plans" element={<PlanSelectionPage />} />
          <Route path="/login" element={<h1>Login</h1>} />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByRole('alert')).toHaveTextContent('session limit reached')
    fireEvent.click(screen.getByRole('button', { name: 'ანგარიშიდან გასვლა' }))
    expect(await screen.findByRole('heading', { name: 'Login' })).toBeTruthy()
    expect(state.signOut).toHaveBeenCalledOnce()
  })

  it('shows active Premium separately from a blocked device session and offers a safe retry', async () => {
    state.auth = {
      user: { id: 'user-1' },
      loading: false,
      hasAccess: false,
      needsPlanSelection: false,
      deviceBlocked: 'session limit reached',
      entitlementStatusUnavailable: false,
      entitlement: {
        source: 'paid',
        paymentStatus: 'success',
        paymentAmount: 99,
        paymentCurrency: 'GEL',
        deviceLimit: 1,
        accessActive: false,
      },
      profile: {
        subscription_status: 'active',
        subscription_plan: 'premium',
        subscription_expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
        device_slots: 1,
        subscription_payment_id: 'verified-payment-1',
      },
    }

    render(
      <MemoryRouter initialEntries={['/plans']}>
        <Routes>
          <Route path="/plans" element={<PlanSelectionPage />} />
          <Route path="/login" element={<h1>Login</h1>} />
        </Routes>
      </MemoryRouter>,
    )

    expect(screen.getByText('გადახდილი Premium აქტიურია')).toBeTruthy()
    expect(screen.getByRole('alert')).toHaveTextContent('გამოწერა აქტიურია')
    expect(screen.queryByText('საცდელი პერიოდი დასრულებულია')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'სესიის ხელახლა შემოწმება' }))
    await waitFor(() => expect(state.refreshProfile).toHaveBeenCalledOnce())
  })

  it('explains a blocked session check as a missing connection when offline (display only)', async () => {
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false)
    state.auth = {
      user: { id: 'user-1' },
      loading: false,
      hasAccess: false,
      needsPlanSelection: false,
      deviceBlocked: 'სესიის აქტივობის განახლება ვერ მოხერხდა. წვდომა დროებით შეზღუდულია.',
      entitlementStatusUnavailable: false,
      entitlement: null,
      profile: null,
    }
    render(
      <MemoryRouter initialEntries={['/plans']}>
        <Routes>
          <Route path="/plans" element={<PlanSelectionPage />} />
        </Routes>
      </MemoryRouter>,
    )
    expect(screen.getByText(/ინტერნეტთან კავშირი არ არის — სესიის შემოწმება ვერ ხერხდება/)).toBeTruthy()
    expect(screen.getAllByRole('alert')[0]).toHaveTextContent('სესიის აქტივობის განახლება ვერ მოხერხდა')
    vi.restoreAllMocks()
  })

  it('returns an active lifetime legacy subscription to the routes page', () => {
    state.auth = {
      user: { id: 'user-1' },
      loading: false,
      hasAccess: true,
      needsPlanSelection: false,
      deviceBlocked: null,
      entitlementStatusUnavailable: false,
      entitlement: {
        source: 'legacy',
        paymentStatus: null,
        paymentAmount: null,
        paymentCurrency: null,
        deviceLimit: 1,
        accessActive: true,
      },
      profile: {
        subscription_status: 'active',
        subscription_plan: 'premium',
        subscription_expires_at: null,
        device_slots: 1,
        subscription_payment_id: null,
      },
    }

    render(
      <MemoryRouter initialEntries={['/plans']}>
        <Routes>
          <Route path="/plans" element={<PlanSelectionPage />} />
          <Route path="/" element={<h1>Home</h1>} />
        </Routes>
      </MemoryRouter>,
    )

    expect(screen.getByRole('heading', { name: 'Home' })).toBeTruthy()
    expect(screen.queryByText('ძველი გამოწერა აქტიურია')).toBeNull()
    expect(screen.queryByText('გადახდილი Premium აქტიურია')).toBeNull()
  })

  it('does not label a profile with a failed linked payment as Paid Premium', () => {
    state.auth = {
      user: { id: 'user-1' },
      loading: false,
      hasAccess: false,
      needsPlanSelection: false,
      deviceBlocked: null,
      entitlementStatusUnavailable: false,
      entitlement: {
        source: 'inactive',
        paymentStatus: 'failed',
        paymentAmount: 99,
        paymentCurrency: 'GEL',
        deviceLimit: 1,
        accessActive: false,
      },
      profile: {
        subscription_status: 'active',
        subscription_plan: 'premium',
        subscription_expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
        device_slots: 1,
        subscription_payment_id: 'failed-payment',
      },
    }

    render(
      <MemoryRouter initialEntries={['/plans']}>
        <Routes>
          <Route path="/plans" element={<PlanSelectionPage />} />
          <Route path="/" element={<h1>Home</h1>} />
        </Routes>
      </MemoryRouter>,
    )

    expect(screen.getByText('გადახდა ვერ დადასტურდა')).toBeTruthy()
    expect(screen.queryByText('გადახდილი Premium აქტიურია')).toBeNull()
  })

  it('does not infer Trial or Premium from the profile when the server snapshot RPC is unavailable', () => {
    state.auth = {
      user: { id: 'user-1' },
      loading: false,
      hasAccess: true,
      needsPlanSelection: false,
      deviceBlocked: null,
      entitlementStatusUnavailable: true,
      entitlement: null,
      profile: {
        subscription_status: 'trial',
        subscription_plan: 'premium',
        subscription_expires_at: new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString(),
        device_slots: 1,
      },
    }

    render(
      <MemoryRouter initialEntries={['/plans']}>
        <Routes>
          <Route path="/plans" element={<PlanSelectionPage />} />
          <Route path="/" element={<h1>Home</h1>} />
        </Routes>
      </MemoryRouter>,
    )

    expect(screen.getByText('გეგმის სტატუსი სერვერზე ვერ მოწმდება')).toBeTruthy()
    expect(screen.queryByText('უფასო Trial აქტიურია')).toBeNull()
    expect(screen.queryByText('გადახდილი Premium აქტიურია')).toBeNull()
    expect(screen.queryByText('12 საათიანი უფასო წვდომის დაწყება')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'მარშრუტებზე გადასვლა' }))
    expect(screen.getByRole('heading', { name: 'Home' })).toBeTruthy()
  })
})

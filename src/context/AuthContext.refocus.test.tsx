/**
 * Tab refocus (Return): supabase-js re-emits SIGNED_IN for the SAME user. That must not flip the
 * app to "loading" (which unmounts the active exam), must fail closed when a fresh profile fetch
 * fails, and SIGNED_OUT / a different user must still be handled.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, act, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { AuthProvider, TRIAL_ENTITLEMENT_REFRESH_MS, useAuth } from './AuthContext'
import { ProtectedRoute } from '@/components/ProtectedRoute'

type Cb = (event: string, session: unknown) => void
const h = vi.hoisted(() => ({
  cb: null as null | ((event: string, session: unknown) => void),
  profileFetch: null as null | (() => Promise<{ data: unknown; error: unknown }>),
  authSession: { user: { id: 'u1' }, access_token: 'token-u1' } as unknown,
  authSessionError: null as unknown,
  sessionResponse: { status: 'active', access_active: true } as unknown,
  sessionError: null as unknown,
  entitlementResponse: {
    status: 'ok',
    entitlement: 'legacy',
    payment_status: null,
    payment_amount: null,
    payment_currency: null,
    device_limit: 2,
    access_active: true,
  } as unknown,
  entitlementError: null as unknown,
  activeSessionResponse: true as unknown,
  activeSessionError: null as unknown,
  presenceResponse: { status: 'active' } as unknown,
  presenceError: null as unknown,
  heartbeatResponse: { status: 'active' } as unknown,
  heartbeatError: null as unknown,
  accessResponse: true as unknown,
  accessError: null as unknown,
  planError: null as unknown,
  serverModel: null as null | ((name: string) => { data: unknown; error: unknown } | undefined),
  currentDeviceSession: 'session-A',
  deactivateError: null as unknown,
  deactivateHttpStatus: 204,
  deactivateResponse: { status: 'deactivated', deactivated_sessions: 1 } as unknown,
  deactivateWait: null as null | (() => Promise<{ data: unknown; error: unknown }>),
  examTabRevocationError: null as unknown,
  examTabRevocationWait: null as null | (() => Promise<void>),
  signOutCallback: false,
  signOutOptions: null as unknown,
  signOut: null as null | (() => Promise<void>),
  rpcCalls: [] as string[],
  rpcArgs: [] as Array<{ name: string; args: unknown }>,
  realtimeCallback: null as null | (() => void),
  realtimeStatusCallback: null as null | ((status: string) => void),
  events: [] as string[],
  flow: [] as string[],
  profileUpdates: [] as unknown[],
}))

vi.mock('@/lib/supabase', () => ({
  isSupabaseConfigured: true,
  getSupabase: () => ({
    auth: {
      getSession: async () => {
        h.flow.push('getSession')
        return { data: { session: h.authSession }, error: h.authSessionError }
      },
      signOut: async (options: unknown) => {
        h.events.push('local signOut')
        h.signOutOptions = options
        h.authSession = null
        if (h.signOutCallback) h.cb?.('SIGNED_OUT', null)
        return { error: null }
      },
      onAuthStateChange: (cb: Cb) => {
        h.cb = cb
        return { data: { subscription: { unsubscribe() {} } } }
      },
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: () => {
            h.flow.push('profile')
            return h.profileFetch!()
          },
        }),
      }),
      update: (values: unknown) => {
        h.profileUpdates.push(values)
        return { eq: async () => ({ error: null }) }
      },
    }),
    rpc: async (name: string, args: unknown) => {
      h.rpcCalls.push(name)
      h.rpcArgs.push({ name, args })
      if (name === 'activate_current_session') h.flow.push('activate')
      const modelled = h.serverModel?.(name)
      if (modelled) return modelled
      if (name === 'deactivate_current_session') {
        h.events.push('deactivate_current_session')
        return h.deactivateWait ? h.deactivateWait() : {
          data: h.deactivateResponse,
          error: h.deactivateError,
          status: h.deactivateHttpStatus,
        }
      }
      if (name === 'has_current_active_session') {
        return { data: h.activeSessionError ? null : h.activeSessionResponse, error: h.activeSessionError, status: 200 }
      }
      if (name === 'heartbeat_current_session') {
        return { data: h.heartbeatResponse, error: h.heartbeatError, status: 200 }
      }
      if (name === 'presence_current_session') {
        return { data: h.presenceResponse, error: h.presenceError, status: 200 }
      }
      if (name === 'has_active_access') {
        return { data: h.accessResponse, error: h.accessError }
      }
      if (name === 'get_current_account_entitlement') {
        h.flow.push('entitlement')
        return { data: h.entitlementResponse, error: h.entitlementError }
      }
      if (name === 'select_subscription_plan') {
        return {
          data: h.planError ? null : { status: 'ok', plan: 'premium' },
          error: h.planError,
        }
      }
      return { data: h.sessionResponse, error: h.sessionError }
    },
    channel: () => {
      const channel = {
        on: (_event: string, _filter: unknown, callback: () => void) => {
          h.realtimeCallback = callback
          return channel
        },
        subscribe: (callback?: (status: string) => void) => {
          h.realtimeStatusCallback = callback ?? null
          callback?.('SUBSCRIBED')
          return channel
        },
      }
      return channel
    },
    removeChannel: async () => {
      h.realtimeCallback = null
      return 'ok'
    },
  }),
}))
vi.mock('@/lib/exam-session-edge', () => ({
  revokeExamTab: async () => {
    h.events.push('exam_tab_revoke')
    if (h.examTabRevocationWait) await h.examTabRevocationWait()
    if (h.examTabRevocationError) throw h.examTabRevocationError
  },
}))

const profile = (id: string) => ({
  id,
  subscription_status: 'active',
  subscription_expires_at: new Date(Date.now() + 86_400_000).toISOString(),
  subscription_plan: 'full',
})

it('denies access when the authoritative entitlement snapshot cannot be loaded', async () => {
  h.profileFetch = async () => ({ data: profile('u1'), error: null })
  h.entitlementError = { message: 'snapshot unavailable' }
  vi.spyOn(console, 'error').mockImplementation(() => {})
  render(
    <AuthProvider>
      <Gate />
      <EntitlementProbe />
    </AuthProvider>,
  )

  await waitFor(() => expect(screen.getByTestId('s').textContent).toContain('noaccess:u1'))
  expect(screen.getByTestId('s').textContent).toContain(
    'გამოწერისა და გადახდის სტატუსი სერვერიდან ვერ ჩაიტვირთა',
  )
  expect(screen.getByTestId('entitlement').textContent).toContain('no-entitlement')
})

const seen: boolean[] = []
let mounts = 0
let unmounts = 0
import { useEffect, useState } from 'react'
function Probe() {
  const { loading, hasAccess, user, deviceBlocked } = useAuth()
  seen.push(loading)
  return (
    <div data-testid="s">
      {loading ? 'loading' : hasAccess ? 'access' : 'noaccess'}:{user?.id ?? 'none'}
      {deviceBlocked && <span>{deviceBlocked}</span>}
    </div>
  )
}
function EntitlementProbe() {
  const { profile, entitlement, entitlementStatusUnavailable, hasAccess } = useAuth()
  return (
    <>
    <div data-testid="entitlement">
      {profile?.subscription_status}:{profile?.subscription_expires_at}:{profile?.subscription_plan ?? 'no-plan'}:
      {entitlement?.source ?? 'no-entitlement'}:{entitlement?.paymentStatus ?? 'no-payment'}:
      {entitlement?.deviceLimit ?? 'no-limit'}:{hasAccess ? 'access' : 'denied'}
    </div>
    <output data-testid="entitlement-status">
      {entitlementStatusUnavailable ? 'unknown' : 'verified'}
    </output>
    </>
  )
}
function TrialAccessProbe() {
    const { hasAccess, adminTrialAccess, needsPlanSelection, features } = useAuth()
    return (
      <output data-testid="trial-access">
        {hasAccess ? 'access' : 'denied'}:{adminTrialAccess ? 'admin-trial' : 'regular'}:
        {needsPlanSelection ? 'needs-plan' : 'ready'}:
        {features.mapNav ? 'map-enabled' : 'map-disabled'}
      </output>
    )
}
function Child() {
  useEffect(() => {
    mounts++
    return () => { unmounts++ }
  }, [])
  return null
}
function SignOutProbe() {
  const { signOut, signOutWarning } = useAuth()
  useEffect(() => {
    h.signOut = signOut
  }, [signOut])
  return <output data-testid="sign-out-warning">{signOutWarning}</output>
}
function RefreshProfileProbe() {
  const { refreshProfile } = useAuth()
  return <button onClick={() => void refreshProfile()}>Refresh profile</button>
}
function PlanSelector() {
  const { selectPlan } = useAuth()
  const [error, setError] = useState<string | null>(null)
  return (
    <>
      <button onClick={() => void selectPlan('premium').then(setError)}>Save Premium plan</button>
      {error && <output data-testid="plan-error">{error}</output>}
    </>
  )
}
function Gate() {
  const { loading } = useAuth()
  return loading ? <p>loading</p> : <><Child /><Probe /><SignOutProbe /></>
}

const tick = () => act(async () => { await new Promise((r) => setTimeout(r, 20)) })

describe('AuthContext – tab refocus', () => {
  beforeEach(() => {
    seen.length = 0
    mounts = 0
    unmounts = 0
    localStorage.clear()
    h.cb = null
    h.authSession = { user: { id: 'u1' }, access_token: 'token-u1' }
    h.authSessionError = null
    h.sessionResponse = { status: 'active', access_active: true }
    h.sessionError = null
    h.entitlementResponse = {
      status: 'ok',
      entitlement: 'legacy',
      payment_status: null,
      payment_amount: null,
      payment_currency: null,
      device_limit: 2,
      access_active: true,
    }
    h.entitlementError = null
    h.activeSessionResponse = true
    h.activeSessionError = null
    h.presenceResponse = { status: 'active' }
    h.presenceError = null
    h.heartbeatResponse = { status: 'active' }
    h.heartbeatError = null
    h.accessResponse = true
    h.accessError = null
    h.planError = null
    h.deactivateError = null
    h.deactivateHttpStatus = 204
    h.deactivateResponse = { status: 'deactivated', deactivated_sessions: 1 }
    h.deactivateWait = null
    h.examTabRevocationError = null
    h.examTabRevocationWait = null
    h.serverModel = null
    h.signOutCallback = false
    h.signOutOptions = null
    h.signOut = null
    h.rpcCalls.length = 0
    h.rpcArgs.length = 0
    h.realtimeCallback = null
    h.realtimeStatusCallback = null
    h.events.length = 0
    h.flow.length = 0
    h.profileUpdates.length = 0
  })

  it('activates the current Auth session before loading profile and entitlement', async () => {
    h.profileFetch = async () => ({
      data: { ...profile('u1'), subscription_status: 'trial' },
      error: null,
    })
    render(
      <AuthProvider>
        <Gate />
        <EntitlementProbe />
      </AuthProvider>,
    )

    await waitFor(() => expect(screen.getByTestId('s').textContent).toBe('access:u1'))

    const activationIndex = h.flow.indexOf('activate')
    const profileIndex = h.flow.indexOf('profile')
    const entitlementIndex = h.flow.indexOf('entitlement')
    expect(activationIndex).toBeGreaterThan(-1)
    expect(activationIndex).toBeLessThan(profileIndex)
    expect(profileIndex).toBeLessThan(entitlementIndex)
    expect(h.rpcCalls[0]).toBe('activate_current_session')
    expect(screen.getByTestId('entitlement').textContent).toContain('trial:')
  })

  it('uses the active server Trial expiry instead of an expired profile expiry', async () => {
    const trialExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
    h.profileFetch = async () => ({
      data: {
        ...profile('u1'),
        subscription_status: 'trial',
        subscription_plan: null,
        subscription_expires_at: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
      },
      error: null,
    })
    h.entitlementResponse = {
      status: 'ok',
      entitlement: 'trial',
      payment_status: null,
      payment_amount: null,
      payment_currency: null,
      device_limit: 1,
      access_active: true,
      trial_expires_at: trialExpiresAt,
      admin_trial: true,
    }

    render(
      <AuthProvider>
        <Gate />
        <TrialAccessProbe />
      </AuthProvider>,
    )

    await waitFor(() => {
      expect(screen.getByTestId('trial-access').textContent).toContain(
        'access:admin-trial:ready:map-enabled',
      )
    })
    expect(h.rpcCalls).toContain('get_current_account_entitlement')
  })

  it('does not mark the ordinary 12-hour Trial as an Admin Trial override', async () => {
    const trialExpiresAt = new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString()
    h.profileFetch = async () => ({
      data: {
        ...profile('u1'),
        subscription_status: 'trial',
        subscription_plan: null,
        subscription_expires_at: trialExpiresAt,
      },
      error: null,
    })
    h.entitlementResponse = {
      status: 'ok',
      entitlement: 'trial',
      payment_status: null,
      payment_amount: null,
      payment_currency: null,
      device_limit: 1,
      access_active: true,
      trial_expires_at: trialExpiresAt,
      admin_trial: false,
    }

    render(
      <AuthProvider>
        <Gate />
        <TrialAccessProbe />
      </AuthProvider>,
    )

    await waitFor(() => {
      expect(screen.getByTestId('trial-access').textContent).toContain(
        'access:regular:needs-plan:map-enabled',
      )
    })
  })

  it('allows an active Admin Trial for an expired profile without changing profile status', async () => {
    const trialExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
    h.profileFetch = async () => ({
      data: {
        ...profile('u1'),
        subscription_status: 'expired',
        subscription_plan: null,
        subscription_expires_at: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
      },
      error: null,
    })
    h.entitlementResponse = {
      status: 'ok',
      entitlement: 'trial',
      payment_status: null,
      payment_amount: null,
      payment_currency: null,
      device_limit: 1,
      access_active: true,
      trial_expires_at: trialExpiresAt,
      admin_trial: true,
    }

    render(
      <AuthProvider>
        <Gate />
        <TrialAccessProbe />
        <EntitlementProbe />
      </AuthProvider>,
    )

    await waitFor(() => {
      expect(screen.getByTestId('trial-access').textContent).toContain(
        'access:admin-trial:ready:map-enabled',
      )
    })
    expect(screen.getByTestId('entitlement').textContent).toContain('expired:')
  })

  it('refreshes Trial grants and revocations in an already signed-in account', async () => {
    const trialExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
    const intervalSpy = vi.spyOn(window, 'setInterval')
    h.profileFetch = async () => ({
      data: {
        ...profile('u1'),
        subscription_status: 'trial',
        subscription_plan: null,
        subscription_expires_at: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
      },
      error: null,
    })
    h.entitlementResponse = {
      status: 'ok',
      entitlement: 'inactive',
      payment_status: null,
      payment_amount: null,
      payment_currency: null,
      device_limit: 1,
      access_active: false,
    }

    try {
      render(
        <AuthProvider>
          <Gate />
          <TrialAccessProbe />
        </AuthProvider>,
      )

      await waitFor(() => expect(screen.getByTestId('s').textContent).toBe('noaccess:u1'))
      // Polling was reduced from 5 s to 60 s; the server still locks access on its own at once.
      expect(TRIAL_ENTITLEMENT_REFRESH_MS).toBe(60_000)
      const poll = intervalSpy.mock.calls.find(([, delay]) => delay === TRIAL_ENTITLEMENT_REFRESH_MS)?.[0]
      expect(typeof poll).toBe('function')

      h.entitlementResponse = {
        status: 'ok',
        entitlement: 'trial',
        payment_status: null,
        payment_amount: null,
        payment_currency: null,
        device_limit: 1,
        access_active: true,
        trial_expires_at: trialExpiresAt,
        admin_trial: true,
      }
      await act(async () => {
        if (typeof poll === 'function') poll()
        await new Promise((resolve) => setTimeout(resolve, 0))
      })
      await waitFor(() => {
        expect(screen.getByTestId('trial-access').textContent).toContain(
          'access:admin-trial:ready:map-enabled',
        )
      })
      const currentPoll = intervalSpy.mock.calls
        .filter(([, delay]) => delay === TRIAL_ENTITLEMENT_REFRESH_MS)
        .map(([callback]) => callback)
        .slice(-1)[0]

      h.entitlementResponse = {
        status: 'ok',
        entitlement: 'inactive',
        payment_status: null,
        payment_amount: null,
        payment_currency: null,
        device_limit: 1,
        access_active: false,
      }
      await act(async () => {
        if (typeof currentPoll === 'function') currentPoll()
        await new Promise((resolve) => setTimeout(resolve, 0))
      })
      await waitFor(() => expect(screen.getByTestId('s').textContent).toBe('noaccess:u1'))
    } finally {
      intervalSpy.mockRestore()
    }
  })

  it('re-checks a revoked Trial as soon as the tab becomes visible again', async () => {
    h.profileFetch = async () => ({
      data: {
        ...profile('u1'),
        subscription_status: 'trial',
        subscription_plan: null,
        subscription_expires_at: null,
      },
      error: null,
    })
    h.entitlementResponse = {
      status: 'ok',
      entitlement: 'trial',
      payment_status: null,
      payment_amount: null,
      payment_currency: null,
      device_limit: 1,
      access_active: true,
      trial_expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      admin_trial: true,
    }

    render(
      <AuthProvider>
        <Gate />
      </AuthProvider>,
    )
    await waitFor(() => expect(screen.getByTestId('s').textContent).toBe('access:u1'))

    h.entitlementResponse = {
      status: 'ok',
      entitlement: 'inactive',
      payment_status: null,
      payment_amount: null,
      payment_currency: null,
      device_limit: 1,
      access_active: false,
    }
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    await waitFor(() => expect(screen.getByTestId('s').textContent).toBe('noaccess:u1'))
  })

  it('reads the server exam_start_allowed flag and does not trust a malformed value', async () => {
    function ExamStartProbe() {
      const { entitlement } = useAuth()
      const value = entitlement?.examStartAllowed
      return <output data-testid="exam-start">{value === undefined ? 'unset' : String(value)}</output>
    }
    h.profileFetch = async () => ({
      data: { ...profile('u1'), subscription_status: 'trial', subscription_plan: null, subscription_expires_at: null },
      error: null,
    })
    h.entitlementResponse = {
      status: 'ok',
      entitlement: 'trial',
      payment_status: null,
      payment_amount: null,
      payment_currency: null,
      device_limit: 1,
      access_active: true,
      trial_expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      admin_trial: true,
      exam_start_allowed: false,
    }
    const first = render(
      <AuthProvider>
        <ExamStartProbe />
      </AuthProvider>,
    )
    await waitFor(() => expect(screen.getByTestId('exam-start').textContent).toBe('false'))
    first.unmount()

    h.entitlementResponse = { ...(h.entitlementResponse as object), exam_start_allowed: 'yes' }
    render(
      <AuthProvider>
        <ExamStartProbe />
      </AuthProvider>,
    )
    await waitFor(() => expect(screen.getByTestId('exam-start').textContent).toBe('unset'))
  })

  it('sends an activity heartbeat and reactivates an idle session when the user returns', async () => {
    h.profileFetch = async () => ({ data: profile('u1'), error: null })
    h.heartbeatResponse = { status: 'inactive' }
    render(
      <AuthProvider>
        <Gate />
        <EntitlementProbe />
      </AuthProvider>,
    )

    await waitFor(() => expect(screen.getByTestId('s').textContent).toBe('access:u1'))
    h.rpcCalls.length = 0

    await act(async () => {
      window.dispatchEvent(new Event('pointerdown'))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    await waitFor(() => {
      expect(h.rpcCalls).toContain('heartbeat_current_session')
      expect(h.rpcCalls).toContain('activate_current_session')
      expect(screen.getByTestId('s').textContent).toBe('access:u1')
    })
  })

  it('loads paid Premium only after the current session is activated', async () => {
    h.profileFetch = async () => ({
      data: { ...profile('u1'), subscription_status: 'active', subscription_plan: 'premium' },
      error: null,
    })
    h.entitlementResponse = {
      status: 'ok',
      entitlement: 'paid',
      payment_status: 'verified',
      payment_amount: 9900,
      payment_currency: 'GEL',
      device_limit: 1,
      access_active: true,
    }
    render(
      <AuthProvider>
        <Gate />
        <EntitlementProbe />
        <TrialAccessProbe />
      </AuthProvider>,
    )

    await waitFor(() => expect(screen.getByTestId('s').textContent).toBe('access:u1'))
    expect(h.flow.indexOf('activate')).toBeLessThan(h.flow.indexOf('profile'))
    expect(h.flow.indexOf('profile')).toBeLessThan(h.flow.indexOf('entitlement'))
    expect(screen.getByTestId('entitlement').textContent).toContain('paid:verified:1:access')
    expect(screen.getByTestId('trial-access').textContent).toContain(
      'access:regular:ready:map-enabled',
    )
  })

  it('grants active legacy Premium access when the expiry is NULL', async () => {
    h.profileFetch = async () => ({
      data: {
        ...profile('u1'),
        subscription_status: 'active',
        subscription_plan: 'premium',
        subscription_expires_at: null,
        subscription_payment_id: null,
      },
      error: null,
    })
    h.entitlementResponse = {
      status: 'ok',
      entitlement: 'legacy',
      payment_status: null,
      payment_amount: null,
      payment_currency: null,
      device_limit: 1,
      access_active: true,
    }

    render(
      <AuthProvider>
        <Gate />
        <EntitlementProbe />
      </AuthProvider>,
    )

    await waitFor(() => expect(screen.getByTestId('s').textContent).toBe('access:u1'))
    expect(screen.getByTestId('entitlement').textContent).toContain(
      'active::premium:legacy:no-payment:1:access',
    )
  })

  it('saves the Trial plan through its session-guarded RPC without directly updating profiles', async () => {
    h.profileFetch = async () => ({
      data: {
        ...profile('u1'),
        subscription_status: 'trial',
        device_slots: 2,
      },
      error: null,
    })
    render(<AuthProvider><Gate /><PlanSelector /></AuthProvider>)
    await tick()
    await tick()

    await act(async () => { screen.getByRole('button', { name: 'Save Premium plan' }).click() })

    expect(h.rpcArgs).toContainEqual({
      name: 'select_subscription_plan',
      args: { chosen: 'premium' },
    })
    expect(h.profileUpdates).toEqual([])
    expect(localStorage.getItem('cityroute-plan-u1')).toBeNull()
  })

  it('does not cache a plan or fall back to a profiles update when the secure RPC is rejected', async () => {
    h.profileFetch = async () => ({
      data: {
        ...profile('u1'),
        subscription_status: 'trial',
        subscription_plan: null,
        device_slots: 1,
      },
      error: null,
    })
    h.planError = { message: 'This session is no longer active; sign in again' }
    render(<AuthProvider><Gate /><PlanSelector /></AuthProvider>)
    await tick()
    await tick()

    await act(async () => { screen.getByRole('button', { name: 'Save Premium plan' }).click() })

    expect(await screen.findByTestId('plan-error')).toHaveTextContent(
      'This session is no longer active; sign in again',
    )
    expect(localStorage.getItem('cityroute-plan-u1')).toBeNull()
    expect(h.rpcArgs).toContainEqual({
      name: 'select_subscription_plan',
      args: { chosen: 'premium' },
    })
    expect(h.profileUpdates).toEqual([])
  })

  it('does not use a cached local plan as Premium entitlement', async () => {
    localStorage.setItem('cityroute-plan-u1', 'premium')
    h.profileFetch = async () => ({
      data: {
        ...profile('u1'),
        subscription_status: 'expired',
        subscription_plan: null,
      },
      error: null,
    })
    h.sessionResponse = { status: 'active', access_active: false }
    h.accessResponse = false
    render(
      <AuthProvider>
        <Gate />
        <EntitlementProbe />
      </AuthProvider>,
    )
    await tick()
    await tick()

    expect(screen.getByTestId('entitlement').textContent).toContain('expired:')
    expect(screen.getByTestId('entitlement').textContent).toContain(
      ':no-plan:legacy:no-payment:2:denied',
    )
    expect(screen.getByTestId('s').textContent).toBe('noaccess:u1')
  })

  it('preserves existing session access but marks entitlement unknown when the snapshot RPC is not installed', async () => {
    h.profileFetch = async () => ({
      data: {
        ...profile('u1'),
        subscription_status: 'trial',
      },
      error: null,
    })
    h.entitlementError = {
      code: 'PGRST202',
      message: 'Could not find function public.get_current_account_entitlement in schema cache',
    }
    render(
      <AuthProvider>
        <Gate />
        <EntitlementProbe />
      </AuthProvider>,
    )
    await tick()
    await tick()

    expect(screen.getByTestId('s').textContent).toBe('access:u1')
    expect(screen.getByTestId('entitlement').textContent).toContain(':no-entitlement:')
    expect(screen.getByTestId('entitlement-status').textContent).toBe('unknown')
    expect(h.rpcCalls).toContain('has_active_access')
    expect(h.rpcCalls).not.toContain('deactivate_current_session')
  })

  it('SIGNED_IN for the same user does NOT unmount the app subtree', async () => {
    h.profileFetch = async () => ({ data: profile('u1'), error: null })
    render(<AuthProvider><Gate /></AuthProvider>)
    await tick(); await tick()
    expect(screen.getByTestId('s').textContent).toBe('access:u1')
    expect(mounts).toBe(1)

    // Real networks are not instant: the refocus profile fetch takes a while.
    h.profileFetch = async () => {
      await new Promise((r) => setTimeout(r, 30))
      return { data: profile('u1'), error: null }
    }
    for (const ev of ['SIGNED_IN', 'TOKEN_REFRESHED', 'SIGNED_IN']) {
      await act(async () => { h.cb!(ev, { user: { id: 'u1' } }) })
      await act(async () => { await new Promise((r) => setTimeout(r, 10)) }) // mid-fetch
      expect(screen.queryByText('loading')).toBeNull()
      await tick(); await tick()
    }
    expect(screen.getByTestId('s').textContent).toBe('access:u1')
    expect(mounts).toBe(1)
    expect(unmounts).toBe(0)
    expect(h.rpcCalls).not.toContain('deactivate_current_session')
  })

  it('denies access and clears stale profile data when a BACKGROUND profile fetch fails', async () => {
    h.profileFetch = async () => ({ data: profile('u1'), error: null })
    render(<AuthProvider><Gate /><EntitlementProbe /></AuthProvider>)
    await tick(); await tick()
    h.profileFetch = async () => ({ data: null, error: new Error('network') })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await act(async () => { h.cb!('SIGNED_IN', { user: { id: 'u1' } }) })
    await tick()
    expect(screen.getByTestId('s').textContent).toContain('noaccess:u1')
    expect(screen.getByTestId('s').textContent).toContain('ანგარიშის მონაცემები სერვერიდან ვერ ჩაიტვირთა')
    expect(screen.getByTestId('entitlement').textContent).toContain(
      'no-entitlement:no-payment:no-limit:denied',
    )
    expect(unmounts).toBe(0)
  })

  it('SIGNED_OUT still clears the user and profile', async () => {
    h.profileFetch = async () => ({ data: profile('u1'), error: null })
    render(<AuthProvider><Gate /></AuthProvider>)
    await tick(); await tick()
    await act(async () => { h.cb!('SIGNED_OUT', null) })
    await tick()
    expect(screen.getByTestId('s').textContent).toBe('noaccess:none')
  })

  it('a DIFFERENT user still goes through the full loading path', async () => {
    h.profileFetch = async () => ({ data: profile('u1'), error: null })
    render(<AuthProvider><Gate /></AuthProvider>)
    await tick(); await tick()
    h.authSession = { user: { id: 'u2' }, access_token: 'token-u2' }
    h.profileFetch = async () => { await new Promise((r) => setTimeout(r, 30)); return { data: profile('u2'), error: null } }
    await act(async () => { h.cb!('SIGNED_IN', { user: { id: 'u2' } }) })
    await act(async () => { await new Promise((r) => setTimeout(r, 5)) })
    expect(screen.getByText('loading')).toBeTruthy()
    await tick(); await tick(); await tick()
    expect(screen.getByTestId('s').textContent).toBe('access:u2')
  })

  it('revokes trial access when the 12-hour window expires without a profile refetch', async () => {
    h.profileFetch = async () => ({
      data: {
        ...profile('u1'),
        subscription_status: 'trial',
        subscription_plan: 'premium',
        subscription_expires_at: new Date(Date.now() + 120).toISOString(),
      },
      error: null,
    })
    render(<AuthProvider><Gate /></AuthProvider>)

    await waitFor(() => expect(screen.getByTestId('s').textContent).toBe('access:u1'))
    await waitFor(
      () => expect(screen.getByTestId('s').textContent).toBe('noaccess:u1'),
      { timeout: 1000 },
    )
  })

  it('denies access and shows the server reason when session activation is blocked', async () => {
    h.profileFetch = async () => ({ data: profile('u1'), error: null })
    h.sessionResponse = { status: 'blocked', message: 'device limit reached' }
    render(
      <AuthProvider>
        <Gate />
        <EntitlementProbe />
        <RefreshProfileProbe />
      </AuthProvider>,
    )

    await waitFor(() => expect(screen.getByTestId('s').textContent).toContain('noaccess:u1'))
    expect(screen.getByTestId('s').textContent).toContain('device limit reached')
    expect(screen.getByTestId('entitlement').textContent).toContain('no-entitlement')
    expect(screen.getByTestId('entitlement').textContent).toContain(':denied')
    expect(h.rpcCalls).toEqual(['activate_current_session'])
    expect(h.flow).not.toContain('profile')
    expect(h.flow).not.toContain('entitlement')

    h.sessionResponse = { status: 'active', access_active: true }
    await act(async () => { screen.getByRole('button', { name: 'Refresh profile' }).click() })
    await waitFor(() => expect(screen.getByTestId('s').textContent).toBe('access:u1'))
    expect(screen.getByTestId('entitlement').textContent).toContain('active:')
  })

  it('clears loaded entitlement when a refreshed activation is blocked', async () => {
    h.profileFetch = async () => ({
      data: {
        ...profile('u1'),
        subscription_status: 'active',
        subscription_plan: 'premium',
      },
      error: null,
    })
    render(
      <AuthProvider>
        <Gate />
        <EntitlementProbe />
        <RefreshProfileProbe />
      </AuthProvider>,
    )
    await tick()
    await tick()
    expect(screen.getByTestId('entitlement').textContent).toContain('active:')

    h.sessionResponse = { status: 'blocked', message: 'device limit reached' }
    await act(async () => { screen.getByRole('button', { name: 'Refresh profile' }).click() })
    await tick()

    expect(screen.getByTestId('entitlement').textContent).toContain('no-entitlement')
    expect(screen.getByTestId('s').textContent).toContain('device limit reached')
    expect(h.flow.slice(-1)).toEqual(['activate'])
  })

  it('denies access when session activation returns an RPC error', async () => {
    h.profileFetch = async () => ({ data: profile('u1'), error: null })
    h.sessionError = { message: 'network unavailable' }
    vi.spyOn(console, 'error').mockImplementation(() => {})
    render(<AuthProvider><Gate /></AuthProvider>)

    await waitFor(() => expect(screen.getByTestId('s').textContent).toContain('noaccess:u1'))
    expect(screen.getByTestId('s').textContent).toContain(
      'სესიის გააქტიურება ვერ მოხერხდა: network unavailable',
    )
    expect(h.rpcCalls).toEqual(['activate_current_session'])
    expect(h.flow).not.toContain('profile')
    expect(h.flow).not.toContain('entitlement')
  })

  it('denies access when session activation returns an unexpected response', async () => {
    h.profileFetch = async () => ({ data: profile('u1'), error: null })
    h.sessionResponse = { status: 'unknown' }
    vi.spyOn(console, 'error').mockImplementation(() => {})
    render(<AuthProvider><Gate /></AuthProvider>)

    await waitFor(() => expect(screen.getByTestId('s').textContent).toContain('noaccess:u1'))
    expect(h.flow).not.toContain('profile')
    expect(h.flow).not.toContain('entitlement')
  })

  it('does not activate or load account data when the current Auth session belongs to another user', async () => {
    h.profileFetch = async () => ({ data: profile('u1'), error: null })
    render(<AuthProvider><Gate /></AuthProvider>)
    await tick()
    await tick()

    h.authSession = { user: { id: 'u2' }, access_token: 'token-u2' }
    await act(async () => { h.cb!('SIGNED_IN', { user: { id: 'u1' } }) })
    await tick()

    expect(h.rpcCalls.filter((name) => name === 'activate_current_session')).toHaveLength(1)
    expect(h.flow.slice(-1)).toEqual(['getSession'])
    expect(screen.getByTestId('s').textContent).toContain(
      'მოქმედი Auth სესია ვერ დადასტურდა',
    )
  })

  it('deactivates the session before signing out locally', async () => {
    h.profileFetch = async () => ({ data: profile('u1'), error: null })
    const diagnostic = vi.spyOn(console, 'info').mockImplementation(() => {})
    render(<AuthProvider><Gate /></AuthProvider>)
    await tick(); await tick()

    await act(async () => { await h.signOut?.() })

    expect(h.rpcCalls).toContain('deactivate_current_session')
    expect(h.rpcArgs).toContainEqual({ name: 'deactivate_current_session', args: undefined })
    expect(h.events).toEqual(['exam_tab_revoke', 'deactivate_current_session', 'local signOut'])
    expect(h.signOutOptions).toEqual({ scope: 'local' })
    expect(screen.getByTestId('sign-out-warning')).toBeEmptyDOMElement()
    expect(diagnostic).toHaveBeenCalledWith(
      'Device session logout diagnostic',
      expect.objectContaining({
        outcome: 'success',
        httpStatus: 204,
        responseShape: {
          type: 'object',
          fields: { deactivated_sessions: 'number', status: 'string' },
        },
        jwtSessionMatchesActiveSession: true,
      }),
    )
    expect(JSON.stringify(diagnostic.mock.calls)).not.toContain('token-u1')
  })

  it('clears authorized UI while waiting for current-device server revocation', async () => {
    h.profileFetch = async () => ({ data: profile('u1'), error: null })
    let resolveRevocation: ((result: { data: unknown; error: unknown }) => void) | null = null
    h.deactivateWait = () => new Promise((resolve) => { resolveRevocation = resolve })
    render(<AuthProvider><Gate /></AuthProvider>)
    await tick()
    await tick()

    let pendingSignOut: Promise<void> | undefined
    await act(async () => {
      pendingSignOut = h.signOut?.()
      await Promise.resolve()
    })

    expect(screen.getByTestId('s').textContent).toBe('noaccess:none')
    expect(h.signOutOptions).toBeNull()

    await act(async () => {
      resolveRevocation?.({
        data: { status: 'deactivated', deactivated_sessions: 1 },
        error: null,
      })
      await pendingSignOut
    })
    expect(h.signOutOptions).toEqual({ scope: 'local' })
    expect(screen.getByTestId('sign-out-warning')).toBeEmptyDOMElement()
  })

  it('signs out locally when tab revocation times out', async () => {
    h.profileFetch = async () => ({ data: profile('u1'), error: null })
    h.examTabRevocationWait = () => new Promise(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    render(<AuthProvider><Gate /></AuthProvider>)
    await tick()
    await tick()

    let pendingSignOut: Promise<void> | undefined
    await act(async () => {
      pendingSignOut = h.signOut?.()
      await Promise.resolve()
    })
    expect(screen.getByTestId('s').textContent).toBe('noaccess:none')

    await act(async () => { await pendingSignOut })
    expect(h.signOutOptions).toEqual({ scope: 'local' })
    expect(screen.getByTestId('s').textContent).toBe('noaccess:none')
    expect(screen.getByTestId('sign-out-warning')).toHaveTextContent(
      'Exam tab-ის გაუქმება ვერ დადასტურდა',
    )
  }, 10_000)

  it('signs out locally when tab revocation fails', async () => {
    h.profileFetch = async () => ({ data: profile('u1'), error: null })
    h.examTabRevocationError = new Error('revocation unavailable')
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    render(<AuthProvider><Gate /></AuthProvider>)
    await tick()
    await tick()

    await act(async () => { await h.signOut?.() })

    expect(h.signOutOptions).toEqual({ scope: 'local' })
    expect(screen.getByTestId('s').textContent).toBe('noaccess:none')
    expect(screen.getByTestId('sign-out-warning')).toHaveTextContent(
      'Exam tab-ის გაუქმება ვერ დადასტურდა',
    )
  })

  it('does not restore stale authenticated UI after completed sign-out', async () => {
    h.profileFetch = async () => ({ data: profile('u1'), error: null })
    h.signOutCallback = true
    render(<AuthProvider><Gate /></AuthProvider>)
    await tick()
    await tick()

    await act(async () => { await h.signOut?.() })
    await act(async () => { h.cb?.('SIGNED_IN', { user: { id: 'u1' } }) })
    await tick()

    expect(screen.getByTestId('s').textContent).toBe('noaccess:none')
    expect(h.rpcCalls.filter((name) => name === 'activate_current_session')).toHaveLength(1)
  })

  it('warns when the server reports an inactive session without confirming revocation', async () => {
    h.profileFetch = async () => ({ data: profile('u1'), error: null })
    h.deactivateResponse = { status: 'inactive', deactivated_sessions: 0 }
    render(<AuthProvider><Gate /></AuthProvider>)
    await tick(); await tick()

    await act(async () => { await h.signOut?.() })

    expect(h.signOutOptions).toEqual({ scope: 'local' })
    expect(screen.getByTestId('sign-out-warning')).toHaveTextContent(
      'ამ მოწყობილობის სესიის გაუქმება სერვერზე ვერ დადასტურდა',
    )
  })

  it('confirms a 204 logout response by checking the server revocation state', async () => {
    h.profileFetch = async () => ({ data: profile('u1'), error: null })
    h.deactivateResponse = null
    h.presenceResponse = { status: 'revoked' }
    render(<AuthProvider><Gate /></AuthProvider>)
    await tick(); await tick()

    await act(async () => { await h.signOut?.() })

    expect(h.rpcCalls).toContain('presence_current_session')
    expect(h.signOutOptions).toEqual({ scope: 'local' })
    expect(screen.getByTestId('sign-out-warning')).toBeEmptyDOMElement()
  })

  it('signs out locally and warns when server-side session deactivation fails', async () => {
    h.profileFetch = async () => ({ data: profile('u1'), error: null })
    h.deactivateError = { code: '42501', message: 'permission denied' }
    h.deactivateHttpStatus = 403
    h.deactivateResponse = null
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const diagnostic = vi.spyOn(console, 'warn').mockImplementation(() => {})
    render(<AuthProvider><Gate /></AuthProvider>)
    await tick(); await tick()

    await act(async () => { await h.signOut?.() })

    expect(h.rpcCalls).toContain('deactivate_current_session')
    expect(h.signOutOptions).toEqual({ scope: 'local' })
    expect(screen.getByTestId('sign-out-warning')).toHaveTextContent(
      'ამ მოწყობილობის სესიის გაუქმება სერვერზე ვერ დადასტურდა',
    )
    expect(screen.getByTestId('sign-out-warning')).toHaveTextContent(
      'შემდეგი შესვლისას წვდომა ხელახლა შემოწმდება',
    )
    expect(diagnostic).toHaveBeenCalledWith(
      'Device session logout diagnostic',
      expect.objectContaining({
        outcome: 'rpc_error',
        httpStatus: 403,
        error: { code: '42501', message: 'permission denied' },
        jwtSessionMatchesActiveSession: true,
        responseShape: { type: 'null' },
      }),
    )
  })

  it('classifies a session deactivation timeout separately', async () => {
    h.profileFetch = async () => ({ data: profile('u1'), error: null })
    h.deactivateWait = () => new Promise(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const diagnostic = vi.spyOn(console, 'warn').mockImplementation(() => {})
    render(<AuthProvider><Gate /></AuthProvider>)
    await tick(); await tick()

    await act(async () => { await h.signOut?.() })

    expect(h.signOutOptions).toEqual({ scope: 'local' })
    expect(diagnostic).toHaveBeenCalledWith(
      'Device session logout diagnostic',
      expect.objectContaining({
        outcome: 'timeout',
        httpStatus: null,
        error: {
          code: null,
          message: 'Session revocation timed out',
        },
        responseShape: null,
        jwtSessionMatchesActiveSession: true,
      }),
    )
  }, 10000)

  it('requests current-device session revocation before local logout', async () => {
    h.profileFetch = async () => ({ data: profile('u1'), error: null })
    render(<AuthProvider><Gate /></AuthProvider>)
    await tick(); await tick()

    await act(async () => { await h.signOut?.() })

    expect(h.rpcArgs.find(({ name }) => name === 'deactivate_current_session')).toEqual({
      name: 'deactivate_current_session',
      args: undefined,
    })
    expect(h.signOutOptions).toEqual({ scope: 'local' })
    expect(h.events).toEqual(['exam_tab_revoke', 'deactivate_current_session', 'local signOut'])
  })

  it('warns and signs out locally for an unexpected RPC response', async () => {
    h.profileFetch = async () => ({ data: profile('u1'), error: null })
    h.deactivateResponse = { status: 'unknown' }
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const diagnostic = vi.spyOn(console, 'warn').mockImplementation(() => {})
    render(<AuthProvider><Gate /></AuthProvider>)
    await tick(); await tick()

    await act(async () => { await h.signOut?.() })

    expect(h.signOutOptions).toEqual({ scope: 'local' })
    expect(screen.getByTestId('sign-out-warning')).toHaveTextContent(
      'ამ მოწყობილობის სესიის გაუქმება სერვერზე ვერ დადასტურდა',
    )
    expect(diagnostic).toHaveBeenCalledWith(
      'Device session logout diagnostic',
      expect.objectContaining({
        outcome: 'malformed_response',
        httpStatus: 204,
        error: {
          code: 'MALFORMED_RESPONSE',
          message: 'Unexpected deactivate_current_session response',
        },
        responseShape: {
          type: 'object',
          fields: { status: 'string' },
        },
        jwtSessionMatchesActiveSession: true,
      }),
    )
  })

  it('redirects to login when the activity heartbeat confirms that another device revoked the session', async () => {
    h.profileFetch = async () => ({ data: profile('u1'), error: null })
    h.signOutCallback = true
    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/protected']}>
          <Routes>
            <Route path="/login" element={<p>Login page</p>} />
            <Route element={<ProtectedRoute />}>
              <Route path="/protected" element={<p>Protected page</p>} />
            </Route>
          </Routes>
        </MemoryRouter>
        <EntitlementProbe />
        <SignOutProbe />
      </AuthProvider>,
    )
    await tick()
    await tick()

    h.activeSessionResponse = false
    h.heartbeatResponse = { status: 'revoked' }
    h.presenceResponse = { status: 'revoked' }
    await act(async () => {
      window.dispatchEvent(new Event('pointerdown'))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    await waitFor(() => expect(screen.getByText('Login page')).toBeTruthy(), { timeout: 5000 })

    expect(h.signOutOptions).toEqual({ scope: 'local' })
    expect(h.rpcCalls).toContain('heartbeat_current_session')
    expect(screen.getByTestId('entitlement').textContent).toContain('no-plan:no-entitlement')
    expect(screen.getByTestId('sign-out-warning')).toHaveTextContent(
      'თქვენი სესია დასრულებულია. გთხოვთ, ხელახლა შეხვიდეთ.',
    )
    expect(h.rpcCalls).not.toContain('deactivate_current_session')
  })

  it('signs the old device out through background polling after a 99 GEL takeover, without user activity', async () => {
    h.profileFetch = async () => ({ data: profile('u1'), error: null })
    h.signOutCallback = true
    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/protected']}>
          <Routes>
            <Route path="/login" element={<p>Login page</p>} />
            <Route element={<ProtectedRoute />}>
              <Route path="/protected" element={<p>Protected page</p>} />
            </Route>
          </Routes>
        </MemoryRouter>
        <EntitlementProbe />
      </AuthProvider>,
    )
    await tick()
    await tick()
    expect(screen.getByText('Protected page')).toBeTruthy()

    h.activeSessionResponse = false
    h.heartbeatResponse = { status: 'revoked' }
    h.presenceResponse = { status: 'revoked' }
    h.rpcCalls.length = 0

    await waitFor(() => expect(screen.getByText('Login page')).toBeTruthy(), { timeout: 8000 })
    expect(h.signOutOptions).toEqual({ scope: 'local' })
    expect(h.rpcCalls).not.toContain('activate_current_session')
    expect(h.rpcCalls).not.toContain('deactivate_current_session')
  }, 15000)

  it('signs the revoked device out immediately after a Realtime notification', async () => {
    h.profileFetch = async () => ({ data: profile('u1'), error: null })
    h.signOutCallback = true
    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/protected']}>
          <Routes>
            <Route path="/login" element={<p>Login page</p>} />
            <Route element={<ProtectedRoute />}>
              <Route path="/protected" element={<p>Protected page</p>} />
            </Route>
          </Routes>
        </MemoryRouter>
        <EntitlementProbe />
      </AuthProvider>,
    )
    await tick()
    await tick()
    expect(screen.getByText('Protected page')).toBeTruthy()
    expect(h.realtimeCallback).toBeTypeOf('function')

    h.presenceResponse = { status: 'revoked' }
    await act(async () => {
      h.realtimeCallback?.()
      await Promise.resolve()
    })

    await waitFor(() => expect(screen.getByText('Login page')).toBeTruthy())
    expect(h.rpcCalls).toContain('presence_current_session')
    expect(h.signOutOptions).toEqual({ scope: 'local' })
  })

  it('does not report the revocation channel unavailable after intentional cleanup', async () => {
    h.profileFetch = async () => ({ data: profile('u1'), error: null })
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { unmount } = render(
      <AuthProvider>
        <Gate />
        <EntitlementProbe />
      </AuthProvider>,
    )
    await waitFor(() => expect(h.realtimeStatusCallback).toBeTypeOf('function'))

    unmount()
    h.realtimeStatusCallback?.('CLOSED')

    expect(warning).not.toHaveBeenCalledWith(
      'Session revocation realtime channel unavailable; polling remains active.',
    )
  })

  it('does not sign out a device whose slot was only released by idleness', async () => {
    h.profileFetch = async () => ({ data: profile('u1'), error: null })
    h.heartbeatResponse = { status: 'inactive' }
    h.presenceResponse = { status: 'inactive' }
    render(
      <AuthProvider>
        <Gate />
        <EntitlementProbe />
      </AuthProvider>,
    )
    await waitFor(() => expect(screen.getByTestId('s').textContent).toBe('access:u1'))

    h.activeSessionResponse = false
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
      await new Promise((resolve) => setTimeout(resolve, 20))
    })

    expect(h.signOutOptions).toBeNull()
    expect(h.rpcCalls).not.toContain('deactivate_current_session')
  })

  describe('99 GEL single-device takeover between two real device sessions', () => {
    // Mirrors the server contract of activate_current_session for a 1-slot plan.
    function createOneSlotServer() {
      const active = new Set<string>()
      const revoked = new Set<string>()
      const takeover = (sessionId: string) => {
        if (revoked.has(sessionId)) return false
        if (active.has(sessionId)) return true
        for (const id of active) revoked.add(id)
        active.clear()
        active.add(sessionId)
        return true
      }
      h.serverModel = (name) => {
        const sessionId = h.currentDeviceSession
        if (name === 'activate_current_session') {
          return takeover(sessionId)
            ? { data: { status: 'active', device_limit: 1, access_active: true }, error: null }
            : { data: { status: 'blocked', message: 'ეს სესია გასულია. ხელახლა შედით.' }, error: null }
        }
        if (name === 'has_current_active_session') return { data: active.has(sessionId), error: null }
        if (name === 'heartbeat_current_session' || name === 'presence_current_session') {
          return {
            data: { status: revoked.has(sessionId) ? 'revoked' : active.has(sessionId) ? 'active' : 'inactive' },
            error: null,
          }
        }
        return undefined
      }
      return { login: takeover, isActive: (id: string) => active.has(id) }
    }

    const renderDevice = (sessionId: string) => {
      h.currentDeviceSession = sessionId
      h.authSession = { user: { id: 'u1' }, access_token: 'token-u1' }
      h.signOutCallback = true
      h.signOutOptions = null
      return render(
        <AuthProvider>
          <MemoryRouter initialEntries={['/protected']}>
            <Routes>
              <Route path="/login" element={<p>Login page</p>} />
              <Route element={<ProtectedRoute />}>
                <Route path="/protected" element={<p>Protected page</p>} />
              </Route>
            </Routes>
          </MemoryRouter>
        </AuthProvider>,
      )
    }

    it('A → B: B is active at once and A signs itself out without refresh or logout', async () => {
      h.profileFetch = async () => ({ data: profile('u1'), error: null })
      const server = createOneSlotServer()
      renderDevice('session-A')
      await waitFor(() => expect(screen.getByText('Protected page')).toBeTruthy())

      expect(server.login('session-B')).toBe(true)
      expect(server.isActive('session-B')).toBe(true)
      expect(server.isActive('session-A')).toBe(false)

      await waitFor(() => expect(screen.getByText('Login page')).toBeTruthy(), { timeout: 8000 })
      expect(h.signOutOptions).toEqual({ scope: 'local' })
      expect(h.rpcCalls).not.toContain('deactivate_current_session')
    }, 15000)

    it('A → B → A: the returning device becomes active and B is signed out', async () => {
      h.profileFetch = async () => ({ data: profile('u1'), error: null })
      const server = createOneSlotServer()
      const deviceA = renderDevice('session-A')
      await waitFor(() => expect(screen.getByText('Protected page')).toBeTruthy())
      server.login('session-B')
      await waitFor(() => expect(screen.getByText('Login page')).toBeTruthy(), { timeout: 8000 })
      deviceA.unmount()

      const deviceB = renderDevice('session-B')
      await waitFor(() => expect(screen.getByText('Protected page')).toBeTruthy())
      expect(server.isActive('session-B')).toBe(true)

      // A signs in again with a brand-new Auth session.
      server.login('session-A2')
      await waitFor(() => expect(screen.getByText('Login page')).toBeTruthy(), { timeout: 8000 })
      deviceB.unmount()

      renderDevice('session-A2')
      await waitFor(() => expect(screen.getByText('Protected page')).toBeTruthy())
      expect(server.isActive('session-A2')).toBe(true)
      expect(server.isActive('session-B')).toBe(false)
    }, 30000)

    it('signs the old device out even while its tab is hidden in the background', async () => {
      h.profileFetch = async () => ({ data: profile('u1'), error: null })
      const server = createOneSlotServer()
      renderDevice('session-A')
      await waitFor(() => expect(screen.getByText('Protected page')).toBeTruthy())

      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
      try {
        server.login('session-B')
        await waitFor(() => expect(screen.getByText('Login page')).toBeTruthy(), { timeout: 8000 })
      } finally {
        Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
      }
      expect(h.signOutOptions).toEqual({ scope: 'local' })
    }, 15000)
  })

  describe('device presence, closed tabs and temporary network failures', () => {
    const load = async () => {
      await act(async () => { await vi.advanceTimersByTimeAsync(200) })
      await act(async () => { await vi.advanceTimersByTimeAsync(200) })
    }
    const text = () => screen.getByTestId('s').textContent
    const elapse = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

    // Models activate/has_current/presence for a plan with `limit` device slots.
    // presenceMissing models a database that has migration 026 but not 027.
    function createSlotServer(limit: number, presenceMissing = false) {
      const active = new Set<string>()
      const revoked = new Set<string>()
      const login = (sessionId: string) => {
        if (revoked.has(sessionId)) return false
        if (active.has(sessionId)) return true
        if (limit === 1) {
          for (const id of active) revoked.add(id)
          active.clear()
        } else if (active.size >= limit) {
          return false
        }
        active.add(sessionId)
        return true
      }
      h.serverModel = (name) => {
        const sessionId = h.currentDeviceSession
        if (name === 'activate_current_session') {
          return login(sessionId)
            ? { data: { status: 'active', device_limit: limit, access_active: true }, error: null }
            : {
              data: {
                status: 'blocked',
                message: `ამ ანგარიშზე ერთდროულად მაქსიმუმ ${limit} მოწყობილობა შეიძლება იყოს აქტიური.`,
              },
              error: null,
            }
        }
        if (name === 'has_current_active_session') return { data: active.has(sessionId), error: null }
        if (name === 'presence_current_session' && presenceMissing) {
          return { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.presence_current_session' } }
        }
        if (name === 'heartbeat_current_session' || name === 'presence_current_session') {
          return {
            data: { status: revoked.has(sessionId) ? 'revoked' : active.has(sessionId) ? 'active' : 'inactive' },
            error: null,
          }
        }
        return undefined
      }
      return {
        login,
        // A closed tab stops sending presence; the server frees its registry row.
        release: (id: string) => { active.delete(id) },
        isActive: (id: string) => active.has(id),
      }
    }

    const renderDevice = (sessionId: string) => {
      h.currentDeviceSession = sessionId
      h.authSession = { user: { id: 'u1' }, access_token: 'token-u1' }
      h.signOutCallback = true
      h.signOutOptions = null
      return render(
        <AuthProvider>
          <MemoryRouter initialEntries={['/protected']}>
            <Routes>
              <Route path="/login" element={<p>Login page</p>} />
              <Route element={<ProtectedRoute />}>
                <Route path="/protected" element={<p>Protected page</p>} />
              </Route>
              <Route path="*" element={<p>Blocked page</p>} />
            </Routes>
          </MemoryRouter>
        </AuthProvider>,
      )
    }

    beforeEach(() => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      h.profileFetch = async () => ({ data: profile('u1'), error: null })
    })
    afterEach(() => {
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
      vi.useRealTimers()
    })

    it('sends a presence ping every 30 seconds, also while the tab is hidden', async () => {
      render(<AuthProvider><Gate /></AuthProvider>)
      await load()
      expect(text()).toBe('access:u1')

      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
      h.rpcCalls.length = 0
      await elapse(30_000)
      expect(h.rpcCalls.filter((name) => name === 'presence_current_session')).toHaveLength(1)
      await elapse(30_000)
      expect(h.rpcCalls.filter((name) => name === 'presence_current_session')).toHaveLength(2)
      expect(h.rpcCalls).not.toContain('heartbeat_current_session')
      expect(text()).toBe('access:u1')
    })

    it('signs the device out when its presence ping reports a revoked session', async () => {
      renderDevice('session-A')
      await load()
      expect(screen.getByText('Protected page')).toBeTruthy()

      h.presenceResponse = { status: 'revoked' }
      await elapse(30_000)
      expect(screen.getByText('Login page')).toBeTruthy()
      expect(h.signOutOptions).toEqual({ scope: 'local' })
    })

    it('does not block an active device when presence pings fail temporarily', async () => {
      render(<AuthProvider><Gate /></AuthProvider>)
      await load()
      h.presenceError = { message: 'TypeError: Failed to fetch' }
      await elapse(65_000)
      expect(h.rpcCalls.filter((name) => name === 'presence_current_session').length).toBeGreaterThan(1)
      expect(text()).toBe('access:u1')
      expect(h.signOutOptions).toBeNull()
    })

    it('without an offline snapshot: keeps access through a short outage and denies it after the grace period', async () => {
      render(<AuthProvider><Gate /></AuthProvider>)
      await load()
      localStorage.removeItem('cityroute-offline-auth-v1')

      vi.spyOn(console, 'warn').mockImplementation(() => {})
      h.activeSessionError = { message: 'TypeError: Failed to fetch' }
      h.presenceError = { message: 'TypeError: Failed to fetch' }
      await elapse(31_000)
      expect(text()).toBe('access:u1')
      await elapse(30_000)
      expect(text()).toBe('access:u1')
      expect(h.signOutOptions).toBeNull()

      await elapse(35_000)
      await elapse(35_000)
      expect(text()).toContain('noaccess:u1')
      expect(h.signOutOptions).toBeNull()
    })

    it('does not treat a temporary heartbeat network failure as inactive or revoked', async () => {
      render(<AuthProvider><Gate /></AuthProvider>)
      await load()
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      h.heartbeatError = { message: 'TypeError: Failed to fetch' }
      await act(async () => {
        window.dispatchEvent(new Event('pointerdown'))
        await vi.advanceTimersByTimeAsync(100)
      })
      expect(h.rpcCalls).toContain('heartbeat_current_session')
      expect(text()).toBe('access:u1')
      expect(h.rpcCalls).not.toContain('deactivate_current_session')
    })

    it('179 GEL: A and B work together, C is blocked and neither A nor B is signed out', async () => {
      const server = createSlotServer(2)
      renderDevice('session-A')
      await load()
      expect(screen.getByText('Protected page')).toBeTruthy()

      expect(server.login('session-B')).toBe(true)
      expect(server.login('session-C')).toBe(false)
      await elapse(65_000)

      expect(screen.getByText('Protected page')).toBeTruthy()
      expect(server.isActive('session-A')).toBe(true)
      expect(server.isActive('session-B')).toBe(true)
      expect(server.isActive('session-C')).toBe(false)
      expect(h.signOutOptions).toBeNull()
    })

    it('shows the device limit when C is denied and preserves A and B', async () => {
      const server = createSlotServer(2)
      expect(server.login('session-A')).toBe(true)
      expect(server.login('session-B')).toBe(true)
      h.currentDeviceSession = 'session-C'
      h.signOutCallback = true

      render(<AuthProvider><Gate /></AuthProvider>)
      await load()

      expect(text()).toContain('მაქსიმუმ 2 მოწყობილობა')
      expect(text()).toContain('noaccess:u1')
      expect(server.isActive('session-A')).toBe(true)
      expect(server.isActive('session-B')).toBe(true)
      expect(server.isActive('session-C')).toBe(false)
      expect(h.signOutOptions).toBeNull()
    })

    it('179 GEL: C is blocked, then admitted after A closes, while B stays active', async () => {
      const server = createSlotServer(2)
      h.currentDeviceSession = 'session-A'
      const deviceA = render(<AuthProvider><Gate /></AuthProvider>)
      await load()
      expect(text()).toBe('access:u1')
      server.login('session-B')
      deviceA.unmount()

      h.currentDeviceSession = 'session-C'
      const deviceC = render(<AuthProvider><Gate /></AuthProvider>)
      await load()
      expect(text()).toContain('noaccess:u1')
      expect(server.isActive('session-A')).toBe(true)
      expect(server.isActive('session-B')).toBe(true)
      deviceC.unmount()

      server.release('session-A')
      render(<AuthProvider><Gate /></AuthProvider>)
      await load()
      expect(text()).toBe('access:u1')
      expect(server.isActive('session-B')).toBe(true)
      expect(server.isActive('session-C')).toBe(true)
    })
    it('99 GEL: a new device is admitted once the closed device left a stale slot', async () => {
      const server = createSlotServer(1)
      const deviceA = renderDevice('session-A')
      await load()
      deviceA.unmount()
      server.release('session-A')

      renderDevice('session-B')
      await load()
      expect(screen.getByText('Protected page')).toBeTruthy()
      expect(server.isActive('session-B')).toBe(true)
    })

    it('falls back to heartbeat_current_session when presence_current_session is missing (PGRST202)', async () => {
      renderDevice('session-A')
      await load()
      expect(screen.getByText('Protected page')).toBeTruthy()

      h.presenceError = { code: 'PGRST202', message: 'Could not find the function public.presence_current_session' }
      h.heartbeatResponse = { status: 'revoked' }
      h.rpcCalls.length = 0
      await elapse(30_000)
      expect(h.rpcCalls).toContain('presence_current_session')
      expect(h.rpcCalls).toContain('heartbeat_current_session')
      expect(screen.getByText('Login page')).toBeTruthy()
      expect(h.signOutOptions).toEqual({ scope: 'local' })
    })

    it('does not fall back to heartbeat for other presence RPC errors', async () => {
      renderDevice('session-A')
      await load()
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      h.presenceError = { code: 'PGRST301', message: 'JWT expired' }
      h.heartbeatResponse = { status: 'revoked' }
      h.rpcCalls.length = 0
      await elapse(65_000)
      expect(h.rpcCalls).toContain('presence_current_session')
      expect(h.rpcCalls).not.toContain('heartbeat_current_session')
      expect(screen.getByText('Protected page')).toBeTruthy()
      expect(h.signOutOptions).toBeNull()
    })

    it('a network failure on the presence RPC is neither a fallback trigger nor a logout or block', async () => {
      render(<AuthProvider><Gate /></AuthProvider>)
      await load()
      h.presenceError = new TypeError('Failed to fetch')
      h.rpcCalls.length = 0
      await elapse(65_000)
      expect(h.rpcCalls).not.toContain('heartbeat_current_session')
      expect(text()).toBe('access:u1')
      expect(h.signOutOptions).toBeNull()
    })

    it('99 GEL on a database without migration 027: A → B → A still takes over automatically', async () => {
      const server = createSlotServer(1, true)
      const deviceA = renderDevice('session-A')
      await load()
      server.login('session-B')
      await elapse(10_000)
      expect(screen.getByText('Login page')).toBeTruthy()
      expect(h.rpcCalls).toContain('heartbeat_current_session')
      deviceA.unmount()

      const deviceB = renderDevice('session-B')
      await load()
      expect(screen.getByText('Protected page')).toBeTruthy()
      server.login('session-A2')
      await elapse(10_000)
      expect(screen.getByText('Login page')).toBeTruthy()
      deviceB.unmount()

      renderDevice('session-A2')
      await load()
      expect(screen.getByText('Protected page')).toBeTruthy()
      expect(server.isActive('session-B')).toBe(false)
    })

    it('179 GEL on a database without migration 027: A and B stay active and C is blocked', async () => {
      const server = createSlotServer(2, true)
      renderDevice('session-A')
      await load()
      server.login('session-B')
      expect(server.login('session-C')).toBe(false)
      await elapse(65_000)
      expect(screen.getByText('Protected page')).toBeTruthy()
      expect(server.isActive('session-A')).toBe(true)
      expect(server.isActive('session-B')).toBe(true)
      expect(h.signOutOptions).toBeNull()
    })
    it('99 GEL: A → B → A takes over each time without refresh or logout', async () => {
      const server = createSlotServer(1)
      const deviceA = renderDevice('session-A')
      await load()
      server.login('session-B')
      await elapse(10_000)
      expect(screen.getByText('Login page')).toBeTruthy()
      deviceA.unmount()

      const deviceB = renderDevice('session-B')
      await load()
      expect(screen.getByText('Protected page')).toBeTruthy()
      server.login('session-A2')
      await elapse(10_000)
      expect(screen.getByText('Login page')).toBeTruthy()
      deviceB.unmount()

      renderDevice('session-A2')
      await load()
      expect(screen.getByText('Protected page')).toBeTruthy()
      expect(server.isActive('session-B')).toBe(false)
    })

    describe('24 h offline sign-in grace', () => {
      const SNAPSHOT_KEY = 'cityroute-offline-auth-v1'
      const goOffline = () => {
        const offline = { message: 'TypeError: Failed to fetch' }
        h.activeSessionError = offline
        h.presenceError = offline
        h.heartbeatError = offline
        h.sessionError = offline
        h.entitlementError = offline
        h.profileFetch = async () => ({ data: null, error: offline })
      }
      const goOnline = () => {
        h.activeSessionError = null
        h.presenceError = null
        h.heartbeatError = null
        h.sessionError = null
        h.entitlementError = null
        h.profileFetch = async () => ({ data: profile('u1'), error: null })
      }

      it('stores the snapshot only after a fully successful online check', async () => {
        render(<AuthProvider><Gate /></AuthProvider>)
        await load()
        expect(text()).toBe('access:u1')
        const snapshot = JSON.parse(localStorage.getItem(SNAPSHOT_KEY) ?? 'null')
        expect(snapshot).toMatchObject({ version: 1, userId: 'u1', profile: { id: 'u1' } })
        expect(snapshot.entitlement).toMatchObject({ accessActive: true })
      })

      it('keeps access offline past the 90 s grace with a valid snapshot, and re-verifies when the network returns', async () => {
        render(<AuthProvider><Gate /></AuthProvider>)
        await load()
        vi.spyOn(console, 'warn').mockImplementation(() => {})
        vi.spyOn(console, 'error').mockImplementation(() => {})
        goOffline()
        await elapse(5 * 60_000)
        expect(text()).toBe('access:u1')
        expect(h.signOutOptions).toBeNull()

        goOnline()
        h.flow.length = 0
        await act(async () => {
          window.dispatchEvent(new Event('online'))
          await vi.advanceTimersByTimeAsync(200)
        })
        expect(h.flow).toContain('activate')
        expect(text()).toBe('access:u1')
      })

      it('opens offline (cold start) for a user verified on this device less than 24 h ago', async () => {
        const first = render(<AuthProvider><Gate /></AuthProvider>)
        await load()
        first.unmount()
        vi.spyOn(console, 'error').mockImplementation(() => {})
        goOffline()
        render(<AuthProvider><Gate /></AuthProvider>)
        await load()
        expect(text()).toBe('access:u1')
      })

      it('does not open offline without a snapshot (never verified on this device)', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {})
        goOffline()
        render(<AuthProvider><Gate /></AuthProvider>)
        await load()
        expect(text()).toContain('noaccess:u1')
      })

      it('ends offline access 24 h after the last successful check', async () => {
        h.profileFetch = async () => ({
          data: { ...profile('u1'), subscription_expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString() },
          error: null,
        })
        render(<AuthProvider><Gate /></AuthProvider>)
        await load()
        vi.spyOn(console, 'warn').mockImplementation(() => {})
        vi.spyOn(console, 'error').mockImplementation(() => {})
        goOffline()
        await elapse(23 * 60 * 60_000)
        expect(text()).toBe('access:u1')
        await elapse(61 * 60_000)
        expect(text()).toContain('noaccess:u1')
        expect(text()).toContain('ოფლაინ წვდომის ვადა ამოიწურა')
      })

      it('ends offline access at the subscription expiry when that comes first', async () => {
        h.profileFetch = async () => ({
          data: { ...profile('u1'), subscription_expires_at: new Date(Date.now() + 3 * 60 * 60_000).toISOString() },
          error: null,
        })
        render(<AuthProvider><Gate /></AuthProvider>)
        await load()
        vi.spyOn(console, 'warn').mockImplementation(() => {})
        vi.spyOn(console, 'error').mockImplementation(() => {})
        goOffline()
        await elapse(2 * 60 * 60_000)
        expect(text()).toBe('access:u1')
        await elapse(61 * 60_000)
        expect(text()).toContain('noaccess:u1')
      })

      it('a server refusal (device blocked) erases the snapshot: no offline access afterwards', async () => {
        const first = render(<AuthProvider><Gate /></AuthProvider>)
        await load()
        first.unmount()
        expect(localStorage.getItem(SNAPSHOT_KEY)).not.toBeNull()

        h.sessionResponse = { status: 'blocked', message: 'ამ ანგარიშზე ერთდროულად მაქსიმუმ 1 მოწყობილობა' }
        const blocked = render(<AuthProvider><Gate /></AuthProvider>)
        await load()
        expect(text()).toContain('noaccess:u1')
        expect(localStorage.getItem(SNAPSHOT_KEY)).toBeNull()
        blocked.unmount()

        vi.spyOn(console, 'error').mockImplementation(() => {})
        goOffline()
        render(<AuthProvider><Gate /></AuthProvider>)
        await load()
        expect(text()).toContain('noaccess:u1')
      })

      it('a revoked session erases the snapshot', async () => {
        render(<AuthProvider><Gate /></AuthProvider>)
        await load()
        expect(localStorage.getItem(SNAPSHOT_KEY)).not.toBeNull()
        h.presenceResponse = { status: 'revoked' }
        await elapse(30_000)
        expect(localStorage.getItem(SNAPSHOT_KEY)).toBeNull()
      })

      it('inactive entitlement is never stored for offline use', async () => {
        h.entitlementResponse = { ...(h.entitlementResponse as object), access_active: false, entitlement: 'inactive' }
        render(<AuthProvider><Gate /></AuthProvider>)
        await load()
        expect(localStorage.getItem(SNAPSHOT_KEY)).toBeNull()
      })
    })  })})

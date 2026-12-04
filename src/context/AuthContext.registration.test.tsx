// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const signUp = vi.fn()
const verifyOtp = vi.fn()
const resend = vi.fn()
const signOut = vi.fn()

vi.mock('@/lib/supabase', () => ({
  isSupabaseConfigured: true,
  getSupabase: () => ({
    auth: {
      signUp,
      verifyOtp,
      resend,
      signOut,
      getSession: async () => ({ data: { session: null }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }),
    },
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
      }),
    }),
    rpc: async () => ({ data: null, error: null }),
  }),
}))

vi.mock('@/lib/device', () => ({
  getDeviceFingerprint: () => 'test-device',
  getExamTabId: () => 'test-tab',
}))

vi.mock('@/lib/exam-session-edge', () => ({
  revokeExamTab: async () => undefined,
}))

async function renderAuth() {
  const { AuthProvider, useAuth } = await import('./AuthContext')
  const React = await import('react')
  const { render } = await import('@testing-library/react')
  let api: ReturnType<typeof useAuth> | null = null
  function Probe() {
    api = useAuth()
    return null
  }
  const view = render(React.createElement(AuthProvider, null, React.createElement(Probe)))
  return { api: () => api!, view }
}

describe('AuthContext email registration', () => {
  beforeEach(() => {
    signUp.mockReset().mockResolvedValue({
      data: { user: { identities: [{ provider: 'email' }], email_confirmed_at: null }, session: null },
      error: null,
    })
    verifyOtp.mockReset().mockResolvedValue({
      data: { user: null, session: null },
      error: { message: 'Token has expired or is invalid', status: 400, code: 'otp_expired' },
    })
    resend.mockReset().mockResolvedValue({
      error: { message: 'Email rate limit exceeded', status: 429, code: 'over_email_send_rate_limit' },
    })
    signOut.mockReset().mockResolvedValue({ error: null })
  })

  afterEach(async () => {
    const { cleanup } = await import('@testing-library/react')
    cleanup()
  })

  it('starts Supabase signup with all profile metadata and requires confirmation', async () => {
    const { api } = await renderAuth()
    let result: Awaited<ReturnType<ReturnType<typeof api>['signUp']>> | undefined

    await (await import('@testing-library/react')).act(async () => {
      result = await api().signUp('nino@example.ge', 'secret1', {
        first_name: 'Nino',
        last_name: 'Beridze',
        phone: '+995555123456',
        city: 'რუსთავი',
      })
    })

    expect(result).toEqual({ status: 'sent' })
    expect(api().user).toBeNull()
    expect(signUp).toHaveBeenCalledWith({
      email: 'nino@example.ge',
      password: 'secret1',
      options: {
        data: {
          first_name: 'Nino',
          last_name: 'Beridze',
          phone: '+995555123456',
          city: 'რუსთავი',
          full_name: 'Nino Beridze',
        },
      },
    })
  })

  it('rejects auto-confirmed signup sessions instead of entering the app', async () => {
    signUp.mockResolvedValueOnce({
      data: {
        user: { identities: [{ provider: 'email' }], email_confirmed_at: '2026-12-01T00:00:00Z' },
        session: { access_token: 'test-token' },
      },
      error: null,
    })
    const { api } = await renderAuth()
    let result: Awaited<ReturnType<ReturnType<typeof api>['signUp']>> | undefined

    await (await import('@testing-library/react')).act(async () => {
      result = await api().signUp('nino@example.ge', 'secret1', {
        first_name: 'Nino',
        last_name: 'Beridze',
        phone: '+995555123456',
        city: 'რუსთავი',
      })
    })

    expect(result).toMatchObject({ status: 'error' })
    expect(result?.status === 'error' && result.message).toContain('Email confirmation გამორთულია')
    expect(signOut).toHaveBeenCalledWith({ scope: 'local' })
  })

  it('reports duplicate emails from both Supabase error and empty-identity responses', async () => {
    signUp
      .mockResolvedValueOnce({
        data: { user: { identities: [], email_confirmed_at: null }, session: null },
        error: null,
      })
      .mockResolvedValueOnce({
        data: { user: null, session: null },
        error: { message: 'User already registered', status: 422, code: 'email_exists' },
      })
    const { api } = await renderAuth()
    const metadata = {
      first_name: 'Nino',
      last_name: 'Beridze',
      phone: '+995555123456',
      city: 'რუსთავი',
    }

    let firstResult: Awaited<ReturnType<ReturnType<typeof api>['signUp']>> | undefined
    let secondResult: Awaited<ReturnType<ReturnType<typeof api>['signUp']>> | undefined
    await (await import('@testing-library/react')).act(async () => {
      firstResult = await api().signUp('nino@example.ge', 'secret1', metadata)
      secondResult = await api().signUp('nino@example.ge', 'secret1', metadata)
    })

    expect(firstResult).toEqual({ status: 'duplicate' })
    expect(secondResult).toEqual({ status: 'duplicate' })
  })

  it('verifies signup OTP with Supabase and maps invalid or expired codes', async () => {
    const { api } = await renderAuth()
    let result: string | null | undefined

    await (await import('@testing-library/react')).act(async () => {
      result = await api().verifySignupOtp('nino@example.ge', '123456')
    })

    expect(verifyOtp).toHaveBeenCalledWith({
      email: 'nino@example.ge',
      token: '123456',
      type: 'signup',
    })
    expect(result).toContain('არასწორია ან ვადაგასულია')
  })

  it('establishes the Supabase session only after a confirmed signup OTP', async () => {
    const user = {
      id: 'registration-user',
      email: 'nino@example.ge',
      created_at: '2026-12-01T00:00:00Z',
      email_confirmed_at: '2026-12-01T00:01:00Z',
      user_metadata: { full_name: 'Nino Beridze' },
    }
    const session = {
      access_token: 'confirmed-session-token',
      refresh_token: 'refresh-token',
      token_type: 'bearer',
      expires_in: 3600,
      user,
    }
    verifyOtp.mockResolvedValueOnce({ data: { user, session }, error: null })
    const { api } = await renderAuth()
    let result: string | null | undefined

    await (await import('@testing-library/react')).act(async () => {
      await api().signUp('nino@example.ge', 'secret1', {
        first_name: 'Nino',
        last_name: 'Beridze',
        phone: '+995555123456',
        city: 'რუსთავი',
      })
      result = await api().verifySignupOtp('nino@example.ge', '123456')
    })

    expect(result).toBeNull()
    expect(api().user?.email).toBe('nino@example.ge')
  })

  it('uses Supabase signup resend and surfaces provider rate limiting', async () => {
    const { api } = await renderAuth()
    let result: string | null | undefined

    await (await import('@testing-library/react')).act(async () => {
      result = await api().resendSignupOtp('nino@example.ge')
    })

    expect(resend).toHaveBeenCalledWith({ type: 'signup', email: 'nino@example.ge' })
    expect(result).toContain('ძალიან ბევრი მოთხოვნა')
  })
})

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { adminListActiveTrialUsers, adminTerminateTrialAccess } from './trial-access-admin'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('@/lib/supabase', () => ({
  getSupabase: () => ({ rpc }),
}))

describe('Trial admin list RPC', () => {
  beforeEach(() => {
    rpc.mockReset()
    rpc.mockResolvedValue({
      data: [{
        profile_id: 'aaaaaaaa-0000-4000-8000-000000000001',
        full_name: 'Nino',
        email: 'nino@example.ge',
        started_at: '2026-12-01T10:00:00Z',
        expires_at: '2026-12-02T10:00:00Z',
      }],
      error: null,
    })
  })

  describe('Trial termination RPC', () => {
    beforeEach(() => {
      rpc.mockReset()
      rpc.mockResolvedValue({
        data: {
          status: 'found',
          profile_id: 'aaaaaaaa-0000-4000-8000-000000000001',
          full_name: 'Nino',
          email: 'nino@example.ge',
          trial_status: 'TERMINATED',
          expires_at: null,
          termination_id: 7,
          terminated_at: '2026-12-03T10:00:00Z',
        },
        error: null,
      })
    })

    it('calls the admin-only termination RPC with normalized email and reason', async () => {
      await expect(adminTerminateTrialAccess(' NINO@EXAMPLE.GE ', 'Account termination request')).resolves.toMatchObject({
        profileId: 'aaaaaaaa-0000-4000-8000-000000000001',
        email: 'nino@example.ge',
        status: 'TERMINATED',
        terminationId: 7,
        terminatedAt: '2026-12-03T10:00:00Z',
      })
      expect(rpc).toHaveBeenCalledWith('admin_terminate_trial_access', {
        p_email: 'nino@example.ge',
        p_reason: 'Account termination request',
      })
    })

    it('rejects a missing reason before calling Supabase', async () => {
      await expect(adminTerminateTrialAccess('nino@example.ge', 'no')).rejects.toThrow(
        'მიუთითეთ შეწყვეტის მიზეზი',
      )
      expect(rpc).not.toHaveBeenCalled()
    })

    it('reports a user removed between lookup and termination', async () => {
      rpc.mockResolvedValueOnce({ data: { status: 'not_found' }, error: null })
      await expect(adminTerminateTrialAccess('nino@example.ge', 'Requested by admin')).rejects.toThrow(
        'User not found',
      )
    })

    it('surfaces Supabase errors and rejects a non-terminated response', async () => {
      rpc.mockResolvedValueOnce({ data: null, error: { message: 'permission denied', code: '42501' } })
      await expect(adminTerminateTrialAccess('nino@example.ge', 'Requested by admin')).rejects.toMatchObject({
        code: '42501',
      })

      rpc.mockResolvedValueOnce({
        data: {
          status: 'found',
          profile_id: 'aaaaaaaa-0000-4000-8000-000000000001',
          full_name: 'Nino',
          email: 'nino@example.ge',
          trial_status: 'ACTIVE',
          expires_at: '2026-12-04T10:00:00Z',
        },
        error: null,
      })
      await expect(adminTerminateTrialAccess('nino@example.ge', 'Requested by admin')).rejects.toThrow(
        'Invalid admin_terminate_trial_access response',
      )
    })
  })

  it('loads all active trials through the admin-only listing RPC', async () => {
    await expect(adminListActiveTrialUsers()).resolves.toEqual([{
      profileId: 'aaaaaaaa-0000-4000-8000-000000000001',
      fullName: 'Nino',
      email: 'nino@example.ge',
      startedAt: '2026-12-01T10:00:00Z',
      expiresAt: '2026-12-02T10:00:00Z',
    }])
    expect(rpc).toHaveBeenCalledWith('admin_list_active_trial_users', { p_search: null })
  })
})

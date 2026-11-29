import { beforeEach, describe, expect, it, vi } from 'vitest'

const client = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ getSupabase: () => client }))

import {
  adminExtendPremium,
  adminListPremiumExtensionAudit,
  adminListPremiumUsers,
  expiryBucket,
  extensionBlocker,
  matchesFilter,
  matchesSearch,
  premiumExtensionErrorMessage,
  previewNewExpiry,
  remainingDays,
  validatePremiumExtension,
  type PremiumUserRow,
} from './premium-extension-admin'

const PROFILE = '2e8ebba5-c0eb-40c3-ba8c-057f54bbe2b0'
const NOW = new Date(2026, 10, 28, 12, 0, 0) // local noon, 28 Nov 2026
const at = (hoursFromNow: number) => new Date(NOW.getTime() + hoursFromNow * 3_600_000).toISOString()

function row(over: Partial<PremiumUserRow> = {}): PremiumUserRow {
  return {
    profile_id: PROFILE, full_name: 'გიორგი', email: 'giorgi@example.com', subscription_status: 'active',
    subscription_plan: 'premium', entitlement: 'paid', started_at: at(-24 * 28), expires_at: at(24 * 20),
    payment_status: 'success', payment_amount: 99, payment_currency: 'GEL', payment_provider: 'bog',
    device_slots: 1, device_limit: 2, devices_in_use: 1, extendable: true, last_extension_at: null, ...over,
  }
}

describe('expiry helpers (real dates, injectable now)', () => {
  it('buckets: expired, today, ≤3 days, ≤7 days, active, none', () => {
    expect(expiryBucket(at(-1), NOW)).toBe('expired')
    expect(expiryBucket(at(6), NOW)).toBe('today') // 18:00 same day
    expect(expiryBucket(at(13), NOW)).toBe('within3') // tomorrow 01:00
    expect(expiryBucket(at(24 * 3), NOW)).toBe('within3')
    expect(expiryBucket(at(24 * 5), NOW)).toBe('within7')
    expect(expiryBucket(at(24 * 8), NOW)).toBe('active')
    expect(expiryBucket(null, NOW)).toBe('none')
  })

  it('remaining days and the new-expiry preview mirror the RPC rule greatest(expiry, now) + days', () => {
    expect(remainingDays(at(24 * 20 + 5), NOW)).toBe(20)
    expect(remainingDays(at(5), NOW)).toBe(0)
    expect(remainingDays(at(-7 * 24 - 1), NOW)).toBe(-7)
    expect(remainingDays(at(-5), NOW)).toBe(0)
    expect(remainingDays(null, NOW)).toBeNull()
    expect(previewNewExpiry(at(-24 * 10), 30, NOW)?.getTime()).toBe(NOW.getTime() + 30 * 86_400_000)
    expect(previewNewExpiry(at(24 * 10), 30, NOW)?.getTime()).toBe(new Date(at(24 * 40)).getTime())
  })

  it('filters are cumulative (today ⊂ 3 ⊂ 7) and status-aware', () => {
    const today = row({ expires_at: at(6) })
    const in5 = row({ expires_at: at(24 * 5) })
    const expired = row({ entitlement: 'expired', expires_at: at(-5) })
    expect(matchesFilter(today, 'today', NOW)).toBe(true)
    expect(matchesFilter(today, 'within3', NOW)).toBe(true)
    expect(matchesFilter(today, 'within7', NOW)).toBe(true)
    expect(matchesFilter(in5, 'within3', NOW)).toBe(false)
    expect(matchesFilter(in5, 'within7', NOW)).toBe(true)
    expect(matchesFilter(expired, 'expired', NOW)).toBe(true)
    expect(matchesFilter(expired, 'active', NOW)).toBe(false)
    expect(matchesFilter(expired, 'within7', NOW)).toBe(false)
    expect(matchesFilter(row({ entitlement: 'legacy' }), 'active', NOW)).toBe(true)
  })

  it('search matches e-mail, name or exact id', () => {
    expect(matchesSearch(row(), 'GIORGI@')).toBe(true)
    expect(matchesSearch(row(), 'გიორ')).toBe(true)
    expect(matchesSearch(row(), PROFILE)).toBe(true)
    expect(matchesSearch(row(), 'nobody')).toBe(false)
  })

  it('blocks trial, non-premium, no-expiry and unverified-payment accounts in the UI', () => {
    expect(extensionBlocker(row())).toBeNull()
    expect(extensionBlocker(row({ entitlement: 'expired', expires_at: at(-5) }))).toBeNull()
    expect(extensionBlocker(row({ subscription_status: 'trial', subscription_plan: null }))).toMatch(/Trial/)
    expect(extensionBlocker(row({ subscription_plan: 'full' }))).toMatch(/მხოლოდ არსებულ Premium/)
    expect(extensionBlocker(row({ expires_at: null }))).toMatch(/ვადა არ აქვს/)
    expect(extensionBlocker(row({ entitlement: 'unverified' }))).toMatch(/გადახდა/)
  })

  it('validates input like the RPC', () => {
    expect(validatePremiumExtension(PROFILE, 30, 'goodwill')).toBeNull()
    expect(validatePremiumExtension('x', 30, 'goodwill')).toMatch(/აირჩიეთ/)
    expect(validatePremiumExtension(PROFILE, 0, 'goodwill')).toMatch(/1-დან 90/)
    expect(validatePremiumExtension(PROFILE, 91, 'goodwill')).toMatch(/1-დან 90/)
    expect(validatePremiumExtension(PROFILE, 30, '  ab ')).toMatch(/5-დან 500/)
  })
})

describe('RPC client (no direct table access)', () => {
  beforeEach(() => vi.clearAllMocks())

  it('lists users through admin_list_premium_users and normalises numeric amounts', async () => {
    client.rpc.mockResolvedValue({ data: [{ ...row(), payment_amount: '99.00' }], error: null })
    const rows = await adminListPremiumUsers('  giorgi ')
    expect(client.rpc).toHaveBeenCalledWith('admin_list_premium_users', { p_search: 'giorgi', p_limit: 500 })
    expect(rows[0].payment_amount).toBe(99)
    await adminListPremiumUsers()
    expect(client.rpc).toHaveBeenLastCalledWith('admin_list_premium_users', { p_search: null, p_limit: 500 })
    expect(client.from).not.toHaveBeenCalled()
  })

  it('reads the audit through admin_list_premium_extension_audit', async () => {
    client.rpc.mockResolvedValue({ data: [], error: null })
    await adminListPremiumExtensionAudit(PROFILE)
    expect(client.rpc).toHaveBeenCalledWith('admin_list_premium_extension_audit', { p_limit: 200, p_profile_id: PROFILE })
    expect(client.from).not.toHaveBeenCalled()
  })

  it('extends only through admin_extend_premium with trimmed values and validates the response', async () => {
    client.rpc.mockResolvedValue({
      data: { status: 'extended', audit_id: 3, previous_expires_at: 'a', new_expires_at: 'b', days: 30 },
      error: null,
    })
    await expect(adminExtendPremium(` ${PROFILE} `, 30, ' reason here ')).resolves.toEqual({
      auditId: 3, previousExpiresAt: 'a', newExpiresAt: 'b', days: 30,
    })
    expect(client.rpc).toHaveBeenCalledWith('admin_extend_premium', { p_profile_id: PROFILE, p_days: 30, p_reason: 'reason here' })
    client.rpc.mockClear()
    await expect(adminExtendPremium(PROFILE, 91, 'goodwill')).rejects.toThrow()
    expect(client.rpc).not.toHaveBeenCalled()
    client.rpc.mockResolvedValue({ data: { status: 'ok' }, error: null })
    await expect(adminExtendPremium(PROFILE, 30, 'goodwill')).rejects.toThrow('Invalid admin_extend_premium response')
  })

  it('maps database errors to Georgian messages', () => {
    expect(premiumExtensionErrorMessage({ code: 'PGRST202', message: 'x' })).toMatch(/039 და 040/)
    expect(premiumExtensionErrorMessage({ message: 'Only an active support admin may list Premium users' })).toMatch(/ადმინისტრატორისთვის/)
    expect(premiumExtensionErrorMessage({ message: 'Extension would not restore access: x' })).toMatch(/არ აღადგენს/)
    expect(premiumExtensionErrorMessage(new Error('boom'))).toMatch(/ვერ შესრულდა/)
  })
})

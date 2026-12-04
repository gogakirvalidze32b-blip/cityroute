import { describe, expect, it } from 'vitest'
import {
  OFFLINE_AUTH_GRACE_MS,
  OFFLINE_AUTH_STORAGE_KEY,
  checkOfflineAuth,
  clearOfflineAuthSnapshot,
  offlineAccessUntil,
  readStoredAuthSession,
  saveOfflineAuthSnapshot,
} from './offline-auth'
import type { Profile } from '@/types/database'

const HOUR = 3_600_000
const T0 = Date.UTC(2026, 10, 29, 10, 0, 0)

function memoryStorage() {
  const data = new Map<string, string>()
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
    data,
  }
}

function profile(over: Partial<Profile> = {}): Profile {
  return {
    id: 'u1',
    subscription_status: 'active',
    subscription_plan: 'premium',
    subscription_expires_at: new Date(T0 + 30 * 24 * HOUR).toISOString(),
    ...over,
  } as Profile
}

const ENT = { source: 'paid' as const, paymentStatus: 'success', paymentAmount: 99, paymentCurrency: 'GEL', deviceLimit: 1, accessActive: true }

describe('offline sign-in snapshot', () => {
  it('saves an active, entitled account and allows offline use up to 24 h', () => {
    const s = memoryStorage()
    expect(saveOfflineAuthSnapshot({ userId: 'u1', deviceFingerprint: 'fp-1', profile: profile(), entitlement: ENT, now: T0 }, s)).toBe(true)
    const ok = checkOfflineAuth('u1', 'fp-1', { now: T0 + 23 * HOUR, storage: s })
    expect(ok).toMatchObject({ ok: true, until: T0 + OFFLINE_AUTH_GRACE_MS })
    expect(checkOfflineAuth('u1', 'fp-1', { now: T0 + 24 * HOUR, storage: s })).toEqual({ ok: false, reason: 'grace-expired' })
  })

  it('never stores inactive, expired or unentitled accounts (and erases an older snapshot)', () => {
    const s = memoryStorage()
    saveOfflineAuthSnapshot({ userId: 'u1', deviceFingerprint: 'fp', profile: profile(), entitlement: ENT, now: T0 }, s)
    expect(saveOfflineAuthSnapshot({ userId: 'u1', deviceFingerprint: 'fp', profile: profile(), entitlement: { ...ENT, accessActive: false }, now: T0 }, s)).toBe(false)
    expect(s.data.has(OFFLINE_AUTH_STORAGE_KEY)).toBe(false)
    expect(saveOfflineAuthSnapshot({ userId: 'u1', deviceFingerprint: 'fp', profile: profile({ subscription_expires_at: new Date(T0 - 1).toISOString() }), entitlement: ENT, now: T0 }, s)).toBe(false)
    expect(saveOfflineAuthSnapshot({ userId: 'u1', deviceFingerprint: 'fp', profile: profile({ subscription_status: 'expired' as Profile['subscription_status'] }), entitlement: null, now: T0 }, s)).toBe(false)
    expect(saveOfflineAuthSnapshot({ userId: 'u1', deviceFingerprint: 'fp', profile: profile({ id: 'u2' }), entitlement: ENT, now: T0 }, s)).toBe(false)
  })

  it('ends at the Premium/Trial expiry when it comes before the 24 h grace', () => {
    const s = memoryStorage()
    const p = profile({ subscription_status: 'trial', subscription_expires_at: new Date(T0 + 5 * HOUR).toISOString() })
    saveOfflineAuthSnapshot({ userId: 'u1', deviceFingerprint: 'fp', profile: p, entitlement: { ...ENT, source: 'trial' }, now: T0 }, s)
    expect(offlineAccessUntil({ verifiedAt: T0, profile: p })).toBe(T0 + 5 * HOUR)
    expect(checkOfflineAuth('u1', 'fp', { now: T0 + 4 * HOUR, storage: s }).ok).toBe(true)
    expect(checkOfflineAuth('u1', 'fp', { now: T0 + 5 * HOUR, storage: s })).toEqual({ ok: false, reason: 'subscription-expired' })
  })

  it('uses an active admin Trial expiry when the profile Trial expiry has elapsed', () => {
    const s = memoryStorage()
    const profileExpiry = new Date(T0 - 1).toISOString()
    const adminExpiry = new Date(T0 + 5 * HOUR).toISOString()
    const p = profile({
      subscription_status: 'expired',
      subscription_expires_at: profileExpiry,
    })
    const entitlement = {
      ...ENT,
      source: 'trial' as const,
      trialExpiresAt: adminExpiry,
    }

    expect(
      saveOfflineAuthSnapshot({
        userId: 'u1',
        deviceFingerprint: 'fp',
        profile: p,
        entitlement,
        now: T0,
      }, s),
    ).toBe(true)
    expect(
      offlineAccessUntil({ verifiedAt: T0, profile: p, entitlement }),
    ).toBe(T0 + 5 * HOUR)
    expect(checkOfflineAuth('u1', 'fp', { now: T0 + 4 * HOUR, storage: s }).ok).toBe(true)
    expect(
      checkOfflineAuth('u1', 'fp', { now: T0 + 5 * HOUR, storage: s }),
    ).toEqual({ ok: false, reason: 'subscription-expired' })
  })

  it('is bound to the same user and the same device fingerprint', () => {
    const s = memoryStorage()
    saveOfflineAuthSnapshot({ userId: 'u1', deviceFingerprint: 'fp-1', profile: profile(), entitlement: ENT, now: T0 }, s)
    expect(checkOfflineAuth('u2', 'fp-1', { now: T0 + HOUR, storage: s })).toEqual({ ok: false, reason: 'other-user' })
    expect(checkOfflineAuth('u1', 'fp-2', { now: T0 + HOUR, storage: s })).toEqual({ ok: false, reason: 'other-device' })
  })

  it('a clock set backwards erases the snapshot; normal use moves lastSeenAt forward', () => {
    const s = memoryStorage()
    saveOfflineAuthSnapshot({ userId: 'u1', deviceFingerprint: 'fp', profile: profile(), entitlement: ENT, now: T0 }, s)
    expect(checkOfflineAuth('u1', 'fp', { now: T0 + 10 * HOUR, storage: s }).ok).toBe(true)
    expect(JSON.parse(s.getItem(OFFLINE_AUTH_STORAGE_KEY)!).lastSeenAt).toBe(T0 + 10 * HOUR)
    // Winding the clock back to T0+2h (to stretch the grace) is detected.
    expect(checkOfflineAuth('u1', 'fp', { now: T0 + 2 * HOUR, storage: s })).toEqual({ ok: false, reason: 'clock' })
    expect(s.data.has(OFFLINE_AUTH_STORAGE_KEY)).toBe(false)
  })

  it('rejects malformed or foreign data and can be cleared', () => {
    const s = memoryStorage()
    s.setItem(OFFLINE_AUTH_STORAGE_KEY, '{not json')
    expect(checkOfflineAuth('u1', 'fp', { now: T0, storage: s })).toEqual({ ok: false, reason: 'none' })
    s.setItem(OFFLINE_AUTH_STORAGE_KEY, JSON.stringify({ version: 2, userId: 'u1' }))
    expect(checkOfflineAuth('u1', 'fp', { now: T0, storage: s }).ok).toBe(false)
    saveOfflineAuthSnapshot({ userId: 'u1', deviceFingerprint: 'fp', profile: profile(), entitlement: ENT, now: T0 }, s)
    clearOfflineAuthSnapshot(s)
    expect(checkOfflineAuth('u1', 'fp', { now: T0, storage: s })).toEqual({ ok: false, reason: 'none' })
  })

  it('reads the stored Supabase session for the project (user id only needed)', () => {
    const s = memoryStorage()
    s.setItem('sb-abcdefgh-auth-token', JSON.stringify({ access_token: 'x', user: { id: 'u1' } }))
    expect(readStoredAuthSession('https://abcdefgh.supabase.co', s)?.userId).toBe('u1')
    expect(readStoredAuthSession('https://other.supabase.co', s)).toBeNull()
    expect(readStoredAuthSession(undefined, s)).toBeNull()
  })
})

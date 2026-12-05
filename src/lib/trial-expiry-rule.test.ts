import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  accessLabel,
  isAccessActive,
  isAccessActiveAt,
  isTrialFamilyStatus,
  trialExpiryOf,
  type Profile,
} from '@/types/database'
import { isTrialActive } from '@/lib/plan-features'

const NOW = Date.parse('2026-12-04T12:00:00Z')
const HOUR = 60 * 60 * 1000

function profile(overrides: Partial<Profile>): Profile {
  return {
    id: 'u-1',
    full_name: 'Test',
    subscription_status: 'trial',
    subscription_plan: null,
    subscription_expires_at: null,
    device_slots: 1,
    subscription_payment_id: null,
    ...overrides,
  } as Profile
}

const iso = (offsetMs: number) => new Date(NOW + offsetMs).toISOString()

describe('single Trial expiry rule (no automatic Trial)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('treats trial / expired / cancelled as the Trial family only', () => {
    expect(isTrialFamilyStatus('trial')).toBe(true)
    expect(isTrialFamilyStatus('expired')).toBe(true)
    expect(isTrialFamilyStatus('cancelled')).toBe(true)
    expect(isTrialFamilyStatus('active')).toBe(false)
    expect(isTrialFamilyStatus(null)).toBe(false)
    expect(isTrialFamilyStatus(undefined)).toBe(false)
  })

  it('gives a new account (status trial, no expiry) no access and no Trial', () => {
    const fresh = profile({ subscription_expires_at: null })
    expect(trialExpiryOf(fresh)).toBeNull()
    expect(isAccessActive(fresh)).toBe(false)
    expect(isTrialActive(fresh)).toBe(false)
    expect(accessLabel(fresh)).toBe('საცდელი ვერსია არ არის აქტიური')
  })

  it('prefers the server Trial expiry over the profile value, including an explicit null', () => {
    const legacy = profile({ subscription_expires_at: iso(2 * HOUR) })
    expect(trialExpiryOf(legacy)).toBe(iso(2 * HOUR))
    expect(trialExpiryOf(legacy, iso(3 * 24 * HOUR))).toBe(iso(3 * 24 * HOUR))
    // The server said "no Trial" (e.g. Admin disable): the old profile window must not count.
    expect(trialExpiryOf(legacy, null)).toBeNull()
    expect(isAccessActive(legacy, null)).toBe(false)
  })

  it('lets expired / cancelled accounts in only with a server-confirmed Admin Trial', () => {
    const expired = profile({ subscription_status: 'expired', subscription_expires_at: iso(5 * HOUR) })
    expect(trialExpiryOf(expired)).toBeNull()
    expect(isAccessActive(expired)).toBe(false)
    expect(isAccessActive(expired, iso(HOUR))).toBe(true)
    expect(isTrialActive(expired, iso(HOUR))).toBe(true)

    const cancelled = profile({ subscription_status: 'cancelled' })
    expect(isAccessActive(cancelled, iso(HOUR))).toBe(true)
    expect(isAccessActive(cancelled, iso(-HOUR))).toBe(false)
  })

  it('ends access exactly at the expiry instant and ignores invalid dates', () => {
    const p = profile({})
    const expiry = iso(HOUR)
    expect(isAccessActiveAt(p, NOW + HOUR - 1, expiry)).toBe(true)
    expect(isAccessActiveAt(p, NOW + HOUR, expiry)).toBe(false)
    expect(isAccessActiveAt(p, NOW, 'not-a-date')).toBe(false)
    expect(isAccessActiveAt(null, NOW, expiry)).toBe(false)
  })

  it('keeps Premium independent from the Trial expiry', () => {
    const premium = profile({ subscription_status: 'active', subscription_plan: 'premium', subscription_expires_at: null })
    expect(trialExpiryOf(premium, iso(-HOUR))).toBeNull()
    expect(isAccessActive(premium, null)).toBe(true)
    expect(isTrialActive(premium, iso(HOUR))).toBe(false)
    const ended = profile({ subscription_status: 'active', subscription_expires_at: iso(-HOUR) })
    expect(isAccessActive(ended)).toBe(false)
  })

  it('labels the remaining Admin Trial time in days or hours, and an ended Trial', () => {
    const p = profile({ subscription_plan: 'premium' })
    expect(accessLabel(p, iso(3 * 24 * HOUR + 2 * HOUR))).toBe('საცდელი: 3 დღე 2 სთ დარჩა')
    expect(accessLabel(p, iso(5 * HOUR + 30 * 60 * 1000))).toBe('საცდელი: 5 სთ 30 წთ დარჩა')
    expect(accessLabel(p, iso(-60 * 1000))).toBe('საცდელი პერიოდი დასრულებულია')
    expect(accessLabel(profile({}), iso(HOUR))).toContain('აირჩიე პაკეტი')
    expect(accessLabel(profile({ subscription_status: 'expired' }))).toBe('გამოწერა არ არის აქტიური')
  })

  it('never shows a 12-hour Trial text in any label', () => {
    for (const label of [
      accessLabel(profile({})),
      accessLabel(profile({}), iso(12 * HOUR)),
      accessLabel(profile({ subscription_status: 'expired' }), iso(HOUR)),
    ]) {
      expect(label).not.toMatch(/12[- ]?საათ/)
    }
  })
})

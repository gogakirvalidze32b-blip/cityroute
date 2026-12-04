// Offline sign-in grace (24 h) for a user who was verified online on THIS device.
//
// After a fully successful online check (device session activated, profile and entitlement
// loaded, access active) the result is stored locally. If the app is later opened, or keeps
// running, while the network is unavailable, that snapshot may grant access until
//   min(last successful check + 24 h, subscription/trial expiry).
// It never applies when the server answered (blocked / revoked / inactive), only when the
// server could not be reached. Any explicit server refusal, sign-out or revocation erases it.
//
// This is a client-side convenience gate, not a security boundary: the device owner controls
// localStorage and the clock. Server data stays protected by RLS and the server checks run
// again as soon as the network returns. Content usable offline is what this device already
// holds (bundled routes, downloaded voice and map tiles).
import type { Profile } from '@/types/database'

export const OFFLINE_AUTH_GRACE_MS = 24 * 60 * 60 * 1000
/** Tolerated clock jitter before a backwards clock jump invalidates the snapshot. */
export const OFFLINE_AUTH_CLOCK_SKEW_MS = 5 * 60 * 1000
export const OFFLINE_AUTH_STORAGE_KEY = 'cityroute-offline-auth-v1'

export type OfflineEntitlement = {
  source: 'trial' | 'paid' | 'legacy' | 'inactive'
  paymentStatus: string | null
  paymentAmount: number | null
  paymentCurrency: string | null
  deviceLimit: number
  accessActive: boolean
  trialExpiresAt?: string | null
  adminTrial?: boolean
}

export type OfflineAuthSnapshot = {
  version: 1
  userId: string
  deviceFingerprint: string
  /** Last successful online verification (epoch ms). */
  verifiedAt: number
  /** Latest time this snapshot was seen in use (epoch ms) — detects clocks set backwards. */
  lastSeenAt: number
  profile: Profile
  entitlement: OfflineEntitlement | null
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

function defaultStorage(): StorageLike | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    return null
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Same rule as isAccessActive(), evaluated at `now`. */
export function profileAccessActiveAt(
  profile: Profile,
  now: number,
  trialExpiresAt?: string | null,
): boolean {
  const expiresAt =
    (profile.subscription_status === 'trial' ||
      profile.subscription_status === 'expired' ||
      profile.subscription_status === 'cancelled') &&
    trialExpiresAt !== undefined
    ? trialExpiresAt
    : profile.subscription_expires_at
  const expiry = expiresAt === null ? null : new Date(expiresAt).getTime()
  if (
    (profile.subscription_status === 'expired' || profile.subscription_status === 'cancelled') &&
    (trialExpiresAt === undefined || trialExpiresAt === null)
  ) return false
  if (profile.subscription_status === 'active') return expiry === null || (Number.isFinite(expiry) && (expiry as number) > now)
  if (
    profile.subscription_status === 'trial' ||
    profile.subscription_status === 'expired' ||
    profile.subscription_status === 'cancelled'
  ) {
    return expiry !== null && Number.isFinite(expiry) && expiry > now
  }
  return false
}

/** When offline access ends: min(verifiedAt + 24 h, the effective subscription expiry). */
export function offlineAccessUntil(
  snapshot: Pick<OfflineAuthSnapshot, 'verifiedAt' | 'profile'> &
    Partial<Pick<OfflineAuthSnapshot, 'entitlement'>>,
): number {
  const graceEnd = snapshot.verifiedAt + OFFLINE_AUTH_GRACE_MS
  const trialExpiresAt = snapshot.entitlement?.source === 'trial'
    ? snapshot.entitlement.trialExpiresAt
    : undefined
  const expiresAt =
    (snapshot.profile.subscription_status === 'trial' ||
      snapshot.profile.subscription_status === 'expired' ||
      snapshot.profile.subscription_status === 'cancelled') &&
    trialExpiresAt !== undefined
    ? trialExpiresAt
    : snapshot.profile.subscription_expires_at
  const expiry = expiresAt === null ? Number.POSITIVE_INFINITY : new Date(expiresAt).getTime()
  return Math.min(graceEnd, Number.isFinite(expiry) ? expiry : graceEnd)
}

function parseSnapshot(raw: string | null): OfflineAuthSnapshot | null {
  if (!raw) return null
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return null
  }
  if (
    !isRecord(value) ||
    value.version !== 1 ||
    typeof value.userId !== 'string' ||
    typeof value.deviceFingerprint !== 'string' ||
    typeof value.verifiedAt !== 'number' ||
    typeof value.lastSeenAt !== 'number' ||
    !isRecord(value.profile) ||
    value.profile.id !== value.userId ||
    !(value.entitlement === null || isRecord(value.entitlement))
  ) {
    return null
  }
  return value as unknown as OfflineAuthSnapshot
}

/**
 * Stores the result of a fully successful online check. Only an active, entitled account is
 * stored; anything else erases the snapshot instead.
 */
export function saveOfflineAuthSnapshot(
  input: { userId: string; deviceFingerprint: string; profile: Profile; entitlement: OfflineEntitlement | null; now?: number },
  storage: StorageLike | null = defaultStorage(),
): boolean {
  const now = input.now ?? Date.now()
  if (
    !storage ||
    input.profile.id !== input.userId ||
    !profileAccessActiveAt(
      input.profile,
      now,
      input.entitlement?.source === 'trial' ? input.entitlement.trialExpiresAt : undefined,
    ) ||
    (input.entitlement !== null && !input.entitlement.accessActive)
  ) {
    clearOfflineAuthSnapshot(storage)
    return false
  }
  const snapshot: OfflineAuthSnapshot = {
    version: 1,
    userId: input.userId,
    deviceFingerprint: input.deviceFingerprint,
    verifiedAt: now,
    lastSeenAt: now,
    profile: input.profile,
    entitlement: input.entitlement,
  }
  try {
    storage.setItem(OFFLINE_AUTH_STORAGE_KEY, JSON.stringify(snapshot))
    return true
  } catch {
    return false
  }
}

export function clearOfflineAuthSnapshot(storage: StorageLike | null = defaultStorage()): void {
  try {
    storage?.removeItem(OFFLINE_AUTH_STORAGE_KEY)
  } catch {
    /* storage unavailable: nothing stored either */
  }
}

export type OfflineAuthCheck =
  | { ok: true; snapshot: OfflineAuthSnapshot; until: number }
  | { ok: false; reason: 'none' | 'other-user' | 'other-device' | 'clock' | 'grace-expired' | 'subscription-expired' | 'not-entitled' }

/**
 * Validates the stored snapshot for offline use right now. A backwards clock jump erases it;
 * a valid use moves `lastSeenAt` forward.
 */
export function checkOfflineAuth(
  userId: string,
  deviceFingerprint: string,
  options: { now?: number; storage?: StorageLike | null; touch?: boolean } = {},
): OfflineAuthCheck {
  const storage = options.storage === undefined ? defaultStorage() : options.storage
  const now = options.now ?? Date.now()
  let raw: string | null = null
  try {
    raw = storage?.getItem(OFFLINE_AUTH_STORAGE_KEY) ?? null
  } catch {
    raw = null
  }
  const snapshot = parseSnapshot(raw)
  if (!snapshot) return { ok: false, reason: 'none' }
  if (snapshot.userId !== userId) return { ok: false, reason: 'other-user' }
  if (snapshot.deviceFingerprint !== deviceFingerprint) return { ok: false, reason: 'other-device' }
  if (now + OFFLINE_AUTH_CLOCK_SKEW_MS < Math.max(snapshot.verifiedAt, snapshot.lastSeenAt)) {
    clearOfflineAuthSnapshot(storage)
    return { ok: false, reason: 'clock' }
  }
  if (snapshot.entitlement !== null && !snapshot.entitlement.accessActive) return { ok: false, reason: 'not-entitled' }
  const trialExpiresAt = snapshot.entitlement?.source === 'trial'
    ? snapshot.entitlement.trialExpiresAt
    : undefined
  if (!profileAccessActiveAt(snapshot.profile, now, trialExpiresAt)) {
    return { ok: false, reason: 'subscription-expired' }
  }
  const until = offlineAccessUntil(snapshot)
  if (now >= until) return { ok: false, reason: 'grace-expired' }
  if (options.touch !== false && now > snapshot.lastSeenAt) {
    try {
      storage?.setItem(OFFLINE_AUTH_STORAGE_KEY, JSON.stringify({ ...snapshot, lastSeenAt: now }))
    } catch {
      /* best effort */
    }
  }
  return { ok: true, snapshot, until }
}

/** Supabase JS keeps the session in localStorage under sb-<project-ref>-auth-token. */
export function readStoredAuthSession(
  supabaseUrl: string | undefined,
  storage: StorageLike | null = defaultStorage(),
): { userId: string; raw: Record<string, unknown> } | null {
  if (!supabaseUrl || !storage) return null
  let ref: string
  try {
    ref = new URL(supabaseUrl).hostname.split('.')[0]
  } catch {
    return null
  }
  try {
    const value: unknown = JSON.parse(storage.getItem(`sb-${ref}-auth-token`) ?? 'null')
    if (!isRecord(value) || !isRecord(value.user) || typeof value.user.id !== 'string') return null
    return { userId: value.user.id, raw: value }
  } catch {
    return null
  }
}

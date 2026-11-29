// Support Admin "Premium management" data access (migrations 039 + 040).
// Uses the signed-in admin's own Supabase client only:
//   * reads   -> admin_list_premium_users / admin_list_premium_extension_audit
//                (STABLE SECURITY DEFINER, re-check is_support_admin()).
//   * write   -> admin_extend_premium (039), which enforces every rule again.
// Never uses a service-role key and never writes tables directly.
import { getSupabase } from '@/lib/supabase'

export const PREMIUM_EXTENSION_MIN_DAYS = 1
export const PREMIUM_EXTENSION_MAX_DAYS = 90
export const PREMIUM_EXTENSION_DEFAULT_DAYS = 30
export const PREMIUM_EXTENSION_PRESET_DAYS = [7, 15, 30, 60, 90] as const
export const PREMIUM_EXTENSION_REASON_MIN = 5
export const PREMIUM_EXTENSION_REASON_MAX = 500

const DAY_MS = 86_400_000
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type PremiumEntitlement = 'paid' | 'legacy' | 'unverified' | 'expired' | 'inactive'

export type PremiumUserRow = {
  profile_id: string
  full_name: string | null
  email: string | null
  subscription_status: string
  subscription_plan: string | null
  entitlement: PremiumEntitlement
  started_at: string | null
  expires_at: string | null
  payment_status: string | null
  payment_amount: number | null
  payment_currency: string | null
  payment_provider: string | null
  device_slots: number
  device_limit: number
  devices_in_use: number
  extendable: boolean
  last_extension_at: string | null
}

export type PremiumExtensionAuditRow = {
  id: number
  profile_id: string
  profile_email: string | null
  profile_full_name: string | null
  granted_by: string
  granted_by_email: string | null
  days: number
  reason: string
  previous_expires_at: string
  new_expires_at: string
  created_at: string
}

export type PremiumExtensionResult = {
  auditId: number
  previousExpiresAt: string
  newExpiresAt: string
  days: number
}

// ---------------------------------------------------------------------------
// Pure helpers (all derived from real expiry/entitlement data; `now` injectable)
// ---------------------------------------------------------------------------

/** Urgency bucket used for colours and filters. */
export type ExpiryBucket = 'expired' | 'today' | 'within3' | 'within7' | 'active' | 'none'

export function expiryBucket(expiresAt: string | null, now = new Date()): ExpiryBucket {
  if (!expiresAt) return 'none'
  const expiry = new Date(expiresAt)
  if (Number.isNaN(expiry.getTime())) return 'none'
  if (expiry.getTime() <= now.getTime()) return 'expired'
  const endOfToday = new Date(now)
  endOfToday.setHours(23, 59, 59, 999)
  if (expiry.getTime() <= endOfToday.getTime()) return 'today'
  if (expiry.getTime() - now.getTime() <= 3 * DAY_MS) return 'within3'
  if (expiry.getTime() - now.getTime() <= 7 * DAY_MS) return 'within7'
  return 'active'
}

/** Whole days left (floor; 0 = less than a day). Negative = whole days since expiry; 0 for under a day ago. */
export function remainingDays(expiresAt: string | null, now = new Date()): number | null {
  if (!expiresAt) return null
  const expiry = new Date(expiresAt).getTime()
  if (Number.isNaN(expiry)) return null
  const diff = expiry - now.getTime()
  const whole = Math.floor(Math.abs(diff) / DAY_MS)
  return diff > 0 || whole === 0 ? whole : -whole
}

/** Mirrors admin_extend_premium: greatest(current expiry, now) + days. The RPC's value is final. */
export function previewNewExpiry(expiresAt: string | null, days: number, now = new Date()): Date | null {
  if (!expiresAt) return null
  const base = Math.max(new Date(expiresAt).getTime(), now.getTime())
  if (Number.isNaN(base)) return null
  return new Date(base + days * DAY_MS)
}

export type PremiumStatus = 'active' | 'expired' | 'unverified' | 'inactive'

export function premiumStatus(row: Pick<PremiumUserRow, 'entitlement'>): PremiumStatus {
  if (row.entitlement === 'paid' || row.entitlement === 'legacy') return 'active'
  if (row.entitlement === 'expired') return 'expired'
  if (row.entitlement === 'unverified') return 'unverified'
  return 'inactive'
}

export type PremiumFilter = 'all' | 'active' | 'today' | 'within3' | 'within7' | 'expired'

/** today ⊂ within3 ⊂ within7 (cumulative); "active" = currently entitled. */
export function matchesFilter(row: PremiumUserRow, filter: PremiumFilter, now = new Date()): boolean {
  if (filter === 'all') return true
  const status = premiumStatus(row)
  if (filter === 'expired') return status === 'expired'
  if (filter === 'active') return status === 'active'
  const bucket = expiryBucket(row.expires_at, now)
  if (status !== 'active' && status !== 'unverified') return false
  if (filter === 'today') return bucket === 'today'
  if (filter === 'within3') return bucket === 'today' || bucket === 'within3'
  return bucket === 'today' || bucket === 'within3' || bucket === 'within7'
}

export function matchesSearch(row: PremiumUserRow, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  return (
    (row.email ?? '').toLowerCase().includes(q) ||
    (row.full_name ?? '').toLowerCase().includes(q) ||
    row.profile_id.toLowerCase() === q
  )
}

/** Why the UI should not offer an extension (null = allowed). The RPC decides finally. */
export function extensionBlocker(row: PremiumUserRow): string | null {
  if (row.subscription_status === 'trial') return 'Trial ანგარიშის გახანგრძლივება შეუძლებელია — საჭიროა გადახდა.'
  if (row.subscription_status !== 'active' || row.subscription_plan !== 'premium') {
    return 'გახანგრძლივება შესაძლებელია მხოლოდ არსებულ Premium ანგარიშზე.'
  }
  if (!row.expires_at) return 'ამ ანგარიშს ვადა არ აქვს — გასახანგრძლივებელი არაფერია.'
  if (row.entitlement === 'unverified') return 'მიბმული გადახდა არ არის ვალიდური — გახანგრძლივება წვდომას არ აღადგენს.'
  return null
}

/** Client-side guard mirroring the RPC's rules; the database enforces them again. */
export function validatePremiumExtension(profileId: string, days: number, reason: string): string | null {
  if (!UUID_RE.test(profileId.trim())) return 'აირჩიეთ მომხმარებელი.'
  if (!Number.isInteger(days) || days < PREMIUM_EXTENSION_MIN_DAYS || days > PREMIUM_EXTENSION_MAX_DAYS) {
    return `დღეების რაოდენობა უნდა იყოს მთელი რიცხვი ${PREMIUM_EXTENSION_MIN_DAYS}-დან ${PREMIUM_EXTENSION_MAX_DAYS}-მდე.`
  }
  const length = reason.trim().length
  if (length < PREMIUM_EXTENSION_REASON_MIN || length > PREMIUM_EXTENSION_REASON_MAX) {
    return `მიზეზი უნდა შეიცავდეს ${PREMIUM_EXTENSION_REASON_MIN}-დან ${PREMIUM_EXTENSION_REASON_MAX} სიმბოლომდე.`
  }
  return null
}

// ---------------------------------------------------------------------------
// RPCs
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function toNumberOrNull(value: unknown): number | null {
  if (value === null || value === undefined) return null
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) ? n : null
}

export async function adminListPremiumUsers(search = ''): Promise<PremiumUserRow[]> {
  const { data, error } = await getSupabase().rpc('admin_list_premium_users', {
    p_search: search.trim() === '' ? null : search.trim(),
    p_limit: 500,
  })
  if (error) throw error
  if (!Array.isArray(data)) throw new Error('Invalid admin_list_premium_users response')
  return data.map((row) => ({
    ...(row as PremiumUserRow),
    payment_amount: toNumberOrNull((row as { payment_amount: unknown }).payment_amount),
  }))
}

export async function adminListPremiumExtensionAudit(profileId?: string, limit = 200): Promise<PremiumExtensionAuditRow[]> {
  const { data, error } = await getSupabase().rpc('admin_list_premium_extension_audit', {
    p_limit: limit,
    p_profile_id: profileId ?? null,
  })
  if (error) throw error
  if (!Array.isArray(data)) throw new Error('Invalid admin_list_premium_extension_audit response')
  return data as PremiumExtensionAuditRow[]
}

export async function adminExtendPremium(profileId: string, days: number, reason: string): Promise<PremiumExtensionResult> {
  const problem = validatePremiumExtension(profileId, days, reason)
  if (problem) throw new Error(problem)
  const { data, error } = await getSupabase().rpc('admin_extend_premium', {
    p_profile_id: profileId.trim(),
    p_days: days,
    p_reason: reason.trim(),
  })
  if (error) throw error
  if (
    !isRecord(data) ||
    data.status !== 'extended' ||
    typeof data.audit_id !== 'number' ||
    typeof data.previous_expires_at !== 'string' ||
    typeof data.new_expires_at !== 'string' ||
    typeof data.days !== 'number'
  ) {
    throw new Error('Invalid admin_extend_premium response')
  }
  return {
    auditId: data.audit_id,
    previousExpiresAt: data.previous_expires_at,
    newExpiresAt: data.new_expires_at,
    days: data.days,
  }
}

export function premiumExtensionErrorMessage(error: unknown): string {
  const record = isRecord(error) ? error : {}
  const message = typeof record.message === 'string' ? record.message : ''
  const code = typeof record.code === 'string' ? record.code : ''
  if (code === 'PGRST202' || code === '42P01' || code === 'PGRST205') {
    return 'Premium-ის მართვა ამ გარემოში ჯერ არ არის ჩართული (საჭიროა მიგრაციები 039 და 040).'
  }
  if (/Only an active support admin/i.test(message)) return 'მოქმედება დაშვებულია მხოლოდ ადმინისტრატორისთვის (საჭიროა აქტიური სესია).'
  if (/cannot extend their own/i.test(message)) return 'საკუთარი ანგარიშის გახანგრძლივება დაუშვებელია.'
  if (/Target profile does not exist/i.test(message)) return 'მომხმარებელი ვერ მოიძებნა.'
  if (/Only an existing Premium account/i.test(message)) {
    return 'გახანგრძლივება შესაძლებელია მხოლოდ არსებულ Premium ანგარიშზე. ახალი გააქტიურება საჭიროებს გადახდას.'
  }
  if (/no expiry date/i.test(message)) return 'ამ ანგარიშს ვადა არ აქვს — გასახანგრძლივებელი არაფერია.'
  if (/would not restore access/i.test(message)) {
    return 'გახანგრძლივება წვდომას არ აღადგენს: მიბმული გადახდა არ არის ვალიდური. ცვლილება არ შესრულდა.'
  }
  if (/Search text is too long/i.test(message)) return 'საძიებო ტექსტი ძალიან გრძელია.'
  if (/1-90 days|5-500/i.test(message)) return 'შეამოწმეთ მომხმარებელი, დღეები (1–90) და მიზეზი (5–500 სიმბოლო).'
  if (/[ა-ჿ]/.test(message)) return message
  return 'მოქმედება ვერ შესრულდა. სცადეთ თავიდან.'
}

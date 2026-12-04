import type { SupabaseClient } from '@supabase/supabase-js'
import { getSupabase } from '@/lib/supabase'

export const TRIAL_ACCESS_DURATIONS = [1, 3, 7] as const
export type TrialAccessDuration = (typeof TRIAL_ACCESS_DURATIONS)[number]
export type TrialAccessStatus = 'LOCKED' | 'ACTIVE' | 'EXPIRED' | 'TERMINATED'

export type TrialAccessRow = {
  profileId: string
  fullName: string | null
  email: string
  status: TrialAccessStatus
  expiresAt: string | null
  terminationId?: number | null
  terminatedAt?: string | null
}

export type ActiveTrialUser = {
  profileId: string
  fullName: string | null
  email: string | null
  startedAt: string
  expiresAt: string
}

function db(): SupabaseClient {
  return getSupabase() as unknown as SupabaseClient
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === 'string'
}

function isNullablePositiveSafeInteger(value: unknown): value is number | null {
  return value === null ||
    (typeof value === 'number' && Number.isSafeInteger(value) && value >= 1)
}

function parseTrialAccessRow(value: unknown): TrialAccessRow | null {
  if (!isRecord(value) || value.status !== 'found') return null
  const profileId = value.profile_id
  const fullName = value.full_name
  const email = value.email
  const status = value.trial_status
  const expiresAt = value.expires_at
  const terminationId = value.termination_id ?? null
  const terminatedAt = value.terminated_at ?? null
  if (
    typeof profileId !== 'string' ||
    typeof email !== 'string' ||
    (status !== 'LOCKED' && status !== 'ACTIVE' && status !== 'EXPIRED' && status !== 'TERMINATED') ||
    !isNullableString(fullName) ||
    !isNullableString(expiresAt) ||
    !isNullablePositiveSafeInteger(terminationId) ||
    !isNullableString(terminatedAt) ||
    (status === 'TERMINATED' && (terminationId === null || terminatedAt === null))
  ) {
    throw new Error('Invalid Trial access response')
  }
  return { profileId, fullName, email, status, expiresAt, terminationId, terminatedAt }
}

function parseActiveTrialUser(value: unknown): ActiveTrialUser {
  if (!isRecord(value)) throw new Error('Invalid active Trial user response')
  const { profile_id: profileId, full_name: fullName, email, started_at: startedAt, expires_at: expiresAt } = value
  if (
    typeof profileId !== 'string' ||
    !isNullableString(fullName) ||
    !isNullableString(email) ||
    typeof startedAt !== 'string' ||
    typeof expiresAt !== 'string'
  ) {
    throw new Error('Invalid active Trial user response')
  }
  return { profileId, fullName, email, startedAt, expiresAt }
}

function normalizeEmail(email: string): string {
  const normalized = email.trim().toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
    throw new Error('შეიყვანეთ მომხმარებლის სწორი ელფოსტა.')
  }
  return normalized
}

export async function adminGetTrialAccess(email: string): Promise<TrialAccessRow | null> {
  const { data, error } = await db().rpc('admin_get_trial_access', {
    p_email: normalizeEmail(email),
  })
  if (error) throw error
  if (!isRecord(data)) throw new Error('Invalid admin_get_trial_access response')
  return parseTrialAccessRow(data)
}

export async function adminListActiveTrialUsers(): Promise<ActiveTrialUser[]> {
  const { data, error } = await db().rpc('admin_list_active_trial_users', { p_search: null })
  if (error) throw error
  if (!Array.isArray(data)) throw new Error('Invalid admin_list_active_trial_users response')
  return data.map(parseActiveTrialUser)
}

export async function adminSetTrialAccess(
  email: string,
  enabled: boolean,
  days: TrialAccessDuration,
): Promise<TrialAccessRow | null> {
  if (!TRIAL_ACCESS_DURATIONS.includes(days)) {
    throw new Error('Trial-ის ხანგრძლივობა უნდა იყოს 1, 3 ან 7 დღე.')
  }
  const { data, error } = await db().rpc('admin_set_trial_access', {
    p_email: normalizeEmail(email),
    p_enabled: enabled,
    p_days: days,
  })
  if (error) throw error
  if (!isRecord(data)) throw new Error('Invalid admin_set_trial_access response')
  return parseTrialAccessRow(data)
}

export async function adminTerminateTrialAccess(email: string, reason: string): Promise<TrialAccessRow> {
  const normalizedReason = reason.trim()
  if (normalizedReason.length < 5 || normalizedReason.length > 500) {
    throw new Error('მიუთითეთ შეწყვეტის მიზეზი (5-500 სიმბოლო).')
  }
  const { data, error } = await db().rpc('admin_terminate_trial_access', {
    p_email: normalizeEmail(email),
    p_reason: normalizedReason,
  })
  if (error) throw error
  if (!isRecord(data)) throw new Error('Invalid admin_terminate_trial_access response')
  if (data.status === 'not_found') throw new Error('User not found')
  const row = parseTrialAccessRow(data)
  if (!row || row.status !== 'TERMINATED' || row.terminationId === null || row.terminationId === undefined) {
    throw new Error('Invalid admin_terminate_trial_access response')
  }
  return row
}

export function trialAccessErrorMessage(error: unknown): string {
  const record = isRecord(error) ? error : {}
  const message = typeof record.message === 'string' ? record.message : ''
  const code = typeof record.code === 'string' ? record.code : ''
  if (code === 'PGRST202' || code === '42883' || code === '42P01' || code === 'PGRST205') {
    return 'Trial-ის მართვა ამ გარემოში ჩართული არ არის (საჭიროა Trial Admin migration).'
  }
  if (/Only an active support admin/i.test(message)) {
    return 'Trial-ის მართვა მხოლოდ მოქმედ ადმინისტრატორს შეუძლია.'
  }
  if (/User not found|not_found/i.test(message)) return 'მომხმარებელი ამ ელფოსტით ვერ მოიძებნა.'
  if (/Trial duration must be/i.test(message)) return 'Trial-ის ხანგრძლივობა უნდა იყოს 1, 3 ან 7 დღე.'
  if (/Trial termination is only allowed/i.test(message)) {
    return 'Trial-ის სრულად შეწყვეტა შესაძლებელია მხოლოდ არააქტიურ, Trial-ზე მყოფ ანგარიშზე.'
  }
  if (/termination reason/i.test(message)) return 'მიუთითეთ შეწყვეტის მიზეზი (5-500 სიმბოლო).'
  if (/[ა-ჿ]/.test(message)) return message
  return 'Trial-ზე წვდომის შეცვლა ვერ მოხერხდა. სცადეთ ხელახლა.'
}

import type { SubscriptionPlan } from '@/data/subscription-plans'
import { isAccessActive, type Profile } from '@/types/database'

export type PlanFeatures = {
  routeAudio: boolean
  mapNav: boolean
  errorPanel: boolean
  canSwitchViews: boolean
}

const FULL_FEATURES: PlanFeatures = {
  routeAudio: true,
  mapNav: true,
  errorPanel: true,
  canSwitchViews: true,
}

const PLAN_MATRIX: Record<SubscriptionPlan, PlanFeatures> = {
  premium: FULL_FEATURES,
}

export function isTrialActive(profile: Profile | null, trialExpiresAt?: string | null): boolean {
  if (!profile) return false
  if (
    profile.subscription_status !== 'trial' &&
    profile.subscription_status !== 'expired' &&
    profile.subscription_status !== 'cancelled'
  ) return false
  const expiresAt = trialExpiresAt === undefined
    ? profile.subscription_expires_at
    : trialExpiresAt
  if (expiresAt === null) return false
  return new Date(expiresAt).getTime() > Date.now()
}

export function needsPlanSelection(profile: Profile | null): boolean {
  if (!profile) return false
  return profile.subscription_plan == null
}

export function resolvePlanFeatures(
  profile: Profile | null,
  trialExpiresAt?: string | null,
): PlanFeatures {
  if (!profile || !isAccessActive(profile, trialExpiresAt)) {
    return {
      routeAudio: false,
      mapNav: false,
      errorPanel: false,
      canSwitchViews: false,
    }
  }

  const plan = profile.subscription_plan ?? 'premium'
  return PLAN_MATRIX[plan]
}

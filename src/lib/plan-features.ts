import type { SubscriptionPlan } from '@/data/subscription-plans'
import { isAccessActive, isTrialFamilyStatus, type Profile } from '@/types/database'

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

/** Trial access right now — the same rule as isAccessActive(), limited to Trial statuses. */
export function isTrialActive(profile: Profile | null, trialExpiresAt?: string | null): boolean {
  return Boolean(profile) && isTrialFamilyStatus(profile?.subscription_status) && isAccessActive(profile, trialExpiresAt)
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

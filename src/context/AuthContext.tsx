import {

  createContext,

  useCallback,

  useContext,

  useEffect,

  useMemo,

  useRef,

  useState,

  type ReactNode,

} from 'react'

import type { Session, User } from '@supabase/supabase-js'

import type { SubscriptionPlan } from '@/data/subscription-plans'

import { getSupabase, isSupabaseConfigured } from '@/lib/supabase'
import { safeNextPath } from '@/lib/auth-redirect'
import { getDeviceFingerprint, getExamTabId } from '@/lib/device'
import { revokeExamTab } from '@/lib/exam-session-edge'
import {
  checkOfflineAuth,
  clearOfflineAuthSnapshot,
  readStoredAuthSession,
  saveOfflineAuthSnapshot,
} from '@/lib/offline-auth'

import {

  needsPlanSelection as profileNeedsPlan,

  resolvePlanFeatures,

  type PlanFeatures,

} from '@/lib/plan-features'

import type { Profile } from '@/types/database'

import { isAccessActive, trialExpiryOf } from '@/types/database'



type AuthState = {

  loading: boolean

  session: Session | null

  user: User | null

  profile: Profile | null
  entitlement: CurrentAccountEntitlement | null
  entitlementStatusUnavailable: boolean

  hasAccess: boolean

  adminTrialAccess: boolean

  needsPlanSelection: boolean

  features: PlanFeatures

  deviceBlocked: string | null

  signOutWarning: string | null

  /** Epoch ms until which access comes from the 24 h offline snapshot; null when verified online. */
  offlineAccessUntil: number | null

  refreshProfile: () => Promise<void>

  selectPlan: (plan: SubscriptionPlan, deviceSlots?: 1 | 2) => Promise<string | null>

  signUp: (
    email: string,
    password: string,
    metadata: RegistrationMetadata,
  ) => Promise<RegistrationSignUpResult>

  verifySignupOtp: (email: string, token: string) => Promise<string | null>

  resendSignupOtp: (email: string) => Promise<string | null>

  signIn: (email: string, password: string) => Promise<string | null>

  /** `redirectPath`: optional allowed post-login path (see safeNextPath); default `/`. */
  signInWithGoogle: (redirectPath?: string | null) => Promise<string | null>

  signOut: () => Promise<void>

}

type RegistrationMetadata = {
  first_name: string
  last_name: string
  phone: string
  city: string
}

type RegistrationSignUpResult =
  | { status: 'sent' }
  | { status: 'duplicate' }
  | { status: 'error'; message: string }

export type CurrentAccountEntitlement = {
  source: 'trial' | 'paid' | 'legacy' | 'inactive'
  paymentStatus: string | null
  paymentAmount: number | null
  paymentCurrency: string | null
  deviceLimit: number
  accessActive: boolean
  trialExpiresAt?: string | null
  adminTrial?: boolean
  /** Server rule (migration 047): may this account start a new exam session? */
  examStartAllowed?: boolean
}



const AuthContext = createContext<AuthState | null>(null)
const EXAM_TAB_REVOCATION_TIMEOUT_MS = 2000

function isEntitlementSource(
  value: unknown,
): value is CurrentAccountEntitlement['source'] {
  return value === 'trial' || value === 'paid' || value === 'legacy' || value === 'inactive'
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === 'string'
}

function isNullableNumber(value: unknown): value is number | null {
  return value === null || typeof value === 'number'
}

function isDuplicateEmailAuthError(error: { message: string; code?: string }): boolean {
  const details = `${error.code ?? ''} ${error.message}`.toLowerCase()
  return (
    details.includes('email_exists') ||
    details.includes('user_already_exists') ||
    (details.includes('already') &&
      (details.includes('email') || details.includes('user')) &&
      (details.includes('registered') || details.includes('exists') || details.includes('in use')))
  )
}

function getRegistrationAuthErrorMessage(
  error: { message: string; status?: number; code?: string },
  operation: 'send' | 'verify' | 'resend',
): string {
  const details = `${error.code ?? ''} ${error.message}`.toLowerCase()
  if (
    error.status === 429 ||
    details.includes('rate limit') ||
    details.includes('too many requests')
  ) {
    return 'ძალიან ბევრი მოთხოვნა გაიგზავნა. ცოტა ხანში სცადეთ ხელახლა.'
  }
  if (operation === 'verify') {
    return 'კოდი არასწორია ან ვადაგასულია. გადაამოწმეთ კოდი ან მოითხოვეთ ახალი.'
  }
  if (details.includes('weak_password')) {
    return 'პაროლი Supabase-ის უსაფრთხოების მოთხოვნებს ვერ აკმაყოფილებს.'
  }
  if (isDuplicateEmailAuthError(error)) return 'ეს ელფოსტა უკვე გამოყენებულია.'
  return operation === 'resend'
    ? 'კოდის ხელახლა გაგზავნა ვერ მოხერხდა. სცადეთ მოგვიანებით.'
    : 'რეგისტრაციის კოდის გაგზავნა ვერ მოხერხდა. გადაამოწმეთ ელფოსტა და სცადეთ ხელახლა.'
}

function getSessionDiagnosticError(error: unknown) {
  const record = isRecord(error) ? error : null
  const message = record && typeof record.message === 'string'
    ? record.message
        .replace(/\bBearer\s+\S+/gi, 'Bearer [REDACTED]')
        .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[REDACTED]')
        .slice(0, 500)
    : error instanceof Error
      ? error.message.slice(0, 500)
      : String(error).slice(0, 500)

  return {
    code: record && typeof record.code === 'string' ? record.code : null,
    message,
  }
}

function getJsonShape(value: unknown) {
  if (Array.isArray(value)) {
    return { type: 'array', length: value.length }
  }
  if (isRecord(value)) {
    return {
      type: 'object',
      fields: Object.fromEntries(
        Object.keys(value)
          .sort()
          .map((key) => [key, Array.isArray(value[key]) ? 'array' : typeof value[key]]),
      ),
    }
  }
  return { type: value === null ? 'null' : typeof value }
}

function isMissingEntitlementRpc(error: unknown): boolean {
  if (!isRecord(error)) return false
  const code = error.code
  const message = typeof error.message === 'string' ? error.message : ''
  return (
    (code === 'PGRST202' || code === '42883') &&
    message.includes('get_current_account_entitlement')
  )
}

async function fetchProfile(userId: string): Promise<Profile | null> {

  const supabase = getSupabase()

  const { data, error } = await supabase.from('profiles').select('*').eq('id', userId).maybeSingle()

  if (error) throw error

  return data

}



type SessionActivation = {
  error: string | null
  accessActive: boolean
  /** The server could not be reached (offline / timeout): offline grace may apply. */
  networkFailure?: boolean
  /** The server answered and refused (blocked / unknown): offline grace must be erased. */
  serverRefused?: boolean
}

/** auth-js keeps the session on retryable (network) refresh failures and reports this error. */
function isRetryableAuthFailure(error: unknown): boolean {
  if (isRecord(error) && (error.name === 'AuthRetryableFetchError' || error.status === 0)) return true
  return isTransientNetworkFailure(error)
}

async function fetchCurrentAccountEntitlement(): Promise<CurrentAccountEntitlement | null> {
  const { data, error } = await getSupabase().rpc('get_current_account_entitlement')
  if (error) {
    if (isMissingEntitlementRpc(error)) return null
    throw error
  }
  if (!isRecord(data)) {
    throw new Error('Invalid get_current_account_entitlement response')
  }
  const source: unknown = data.entitlement
  const paymentStatus: unknown = data.payment_status
  const paymentAmount: unknown = data.payment_amount
  const paymentCurrency: unknown = data.payment_currency
  const deviceLimit: unknown = data.device_limit
  const accessActive: unknown = data.access_active
  const trialExpiresAt: unknown = data.trial_expires_at ?? null
  const adminTrial: unknown = data.admin_trial
  const examStartAllowed: unknown = data.exam_start_allowed
  if (
    data.status !== 'ok' ||
    !isEntitlementSource(source) ||
    typeof deviceLimit !== 'number' ||
    !Number.isInteger(deviceLimit) ||
    deviceLimit < 0 ||
    typeof accessActive !== 'boolean' ||
    !isNullableString(paymentStatus) ||
    !isNullableNumber(paymentAmount) ||
    !isNullableString(paymentCurrency) ||
    !isNullableString(trialExpiresAt) ||
    (adminTrial !== undefined && typeof adminTrial !== 'boolean') ||
    (examStartAllowed !== undefined && typeof examStartAllowed !== 'boolean') ||
    (source === 'trial' &&
      (typeof trialExpiresAt !== 'string' || !Number.isFinite(Date.parse(trialExpiresAt))))
  ) {
    throw new Error('Invalid get_current_account_entitlement response')
  }
  return {
    source,
    paymentStatus,
    paymentAmount,
    paymentCurrency,
    deviceLimit,
    accessActive,
    trialExpiresAt,
    ...(typeof adminTrial === 'boolean' ? { adminTrial } : {}),
    ...(typeof examStartAllowed === 'boolean' ? { examStartAllowed } : {}),
  }
}

const PRESENCE_PING_INTERVAL_MS = 30_000
/** Trial / inactive accounts: how often the screen re-reads the server entitlement. */
export const TRIAL_ENTITLEMENT_REFRESH_MS = 60_000
const NETWORK_GRACE_MS = 90_000

// A failed request is only evidence of a connectivity problem, never of a revoked or inactive session.
// PostgREST answers PGRST202 only when the RPC is absent from its schema cache (database without migration 027).
function isMissingRpcError(error: unknown): boolean {
  return isRecord(error) && error.code === 'PGRST202'
}

const PRESENCE_RPC_RETRY_MS = 300_000

function isTransientNetworkFailure(error: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true
  if (error instanceof TypeError) return true
  const candidate = typeof error === 'object' && error !== null
    ? (error as { message?: unknown; status?: unknown })
    : null
  const status = typeof candidate?.status === 'number' ? candidate.status : null
  if (status === 0 || (status !== null && status >= 502 && status <= 504)) return true
  const message = typeof candidate?.message === 'string' ? candidate.message : ''
  return /failed to fetch|networkerror|network request failed|load failed|timed? ?out/i.test(message)
}

async function activateSession(userId: string): Promise<SessionActivation> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined
  try {
    const supabase = getSupabase()
    const {
      data: { session: currentSession },
      error: authError,
    } = await supabase.auth.getSession()
    if (authError) {
      return {
        error: `მოქმედი Auth სესიის შემოწმება ვერ მოხერხდა: ${authError.message}`,
        accessActive: false,
        networkFailure: isRetryableAuthFailure(authError),
      }
    }
    if (
      !currentSession?.access_token ||
      currentSession.user.id !== userId
    ) {
      return {
        error: 'მოქმედი Auth სესია ვერ დადასტურდა. ხელახლა შედით ანგარიშში.',
        accessActive: false,
      }
    }

    const { data, error } = await Promise.race([
      supabase.rpc('activate_current_session'),
      new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => reject(new Error('timeout')), 3000)
      }),
    ])
    if (error) {
      console.error('activate_current_session RPC failed:', error)
      const networkFailure = isTransientNetworkFailure(error)
      return {
        error: `სესიის გააქტიურება ვერ მოხერხდა: ${error.message}`,
        accessActive: false,
        networkFailure,
        serverRefused: !networkFailure,
      }
    }
    if (typeof data !== 'object' || data === null || Array.isArray(data)) {
      return {
        error: 'სერვერმა სესიის გააქტიურებაზე არასწორი პასუხი დააბრუნა.',
        accessActive: false,
        serverRefused: true,
      }
    }
    if (
      'status' in data &&
      data.status === 'active' &&
      'access_active' in data &&
      typeof data.access_active === 'boolean'
    ) {
      return { error: null, accessActive: data.access_active }
    }
    if (
      'status' in data &&
      data.status === 'blocked' &&
      'message' in data &&
      typeof data.message === 'string'
    ) {
      return { error: data.message, accessActive: false, serverRefused: true }
    }
    return {
      error: 'სერვერმა სესიის გააქტიურებაზე უცნობი სტატუსი დააბრუნა.',
      accessActive: false,
      serverRefused: true,
    }
  } catch (err) {
    console.error('activateSession error:', err)
    const message = err instanceof Error ? err.message : 'უცნობი შეცდომა'
    return {
      error: message === 'timeout'
        ? 'სესიის გააქტიურების პასუხის მიღების დრო ამოიწურა. სცადეთ ხელახლა.'
        : `სესიის გააქტიურება ვერ მოხერხდა: ${message}`,
      accessActive: false,
      networkFailure: message === 'timeout' || isTransientNetworkFailure(err),
    }
  } finally {
    if (timeoutId !== undefined) clearTimeout(timeoutId)
  }
}



async function persistPlan(plan: SubscriptionPlan): Promise<string | null> {

  const supabase = getSupabase()

  const { error: rpcError } = await supabase.rpc('select_subscription_plan', { chosen: plan })

  if (rpcError) return rpcError.message

  return null

}



export function AuthProvider({ children }: { children: ReactNode }) {

  const [loading, setLoading] = useState(true)

  const [session, setSession] = useState<Session | null>(null)

  const [profile, setProfile] = useState<Profile | null>(null)

  const [entitlement, setEntitlement] = useState<CurrentAccountEntitlement | null>(null)

  const [entitlementStatusUnavailable, setEntitlementStatusUnavailable] = useState(false)

  const [profileReady, setProfileReady] = useState(false)

  const [deviceBlocked, setDeviceBlocked] = useState<string | null>(null)

  const [serverAccess, setServerAccess] = useState(false)

  const [signOutWarning, setSignOutWarning] = useState<string | null>(null)

  const [deviceBinding, setDeviceBinding] = useState(false)

  const [trialExpired, setTrialExpired] = useState(false)

  const hasTrialEntitlement =
    entitlement?.source === 'trial' &&
    (profile?.subscription_status === 'trial' ||
      profile?.subscription_status === 'expired' ||
      profile?.subscription_status === 'cancelled')
  const effectiveTrialExpiresAt: string | null | undefined =
    hasTrialEntitlement
      ? entitlement.trialExpiresAt
      : profile
        ? trialExpiryOf(profile)
        : null

  /** Set while access is granted from the offline snapshot (epoch ms when it ends). */
  const [offlineAccessUntilMs, setOfflineAccessUntilMs] = useState<number | null>(null)

  useEffect(() => {
    if (
      !effectiveTrialExpiresAt ||
      (profile?.subscription_status !== 'trial' &&
        profile?.subscription_status !== 'expired' &&
        profile?.subscription_status !== 'cancelled')
    ) {
      setTrialExpired(false)
      return
    }

    const expiresAt = new Date(effectiveTrialExpiresAt).getTime()
    if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
      setTrialExpired(true)
      return
    }

    setTrialExpired(false)
    const timer = window.setTimeout(() => setTrialExpired(true), expiresAt - Date.now())
    return () => window.clearTimeout(timer)
  }, [profile?.subscription_status, effectiveTrialExpiresAt])


  // User id whose profile is currently loaded. Lets a repeated SIGNED_IN / TOKEN_REFRESHED for the
  // SAME user (supabase-js fires it on every tab hidden→visible) refresh silently instead of
  // flipping the app back to "loading" and unmounting the active exam.
  const loadedProfileUserIdRef = useRef<string | null>(null)
  const activatedUserIdRef = useRef<string | null>(null)
  const authLifecycleVersionRef = useRef(0)
  const signedOutLocallyRef = useRef(false)
  const signOutInProgressRef = useRef(false)
  const signupVerificationPendingRef = useRef(false)

  /**
   * Grants access from the offline snapshot when the server cannot be reached. Returns false
   * (and changes nothing) when there is no valid snapshot for this user and device.
   */
  const applyOfflineAccess = useCallback((userId: string): boolean => {
    const check = checkOfflineAuth(userId, getDeviceFingerprint())
    if (!check.ok) return false
    loadedProfileUserIdRef.current = userId
    activatedUserIdRef.current = null // no server heartbeats while offline
    setProfile(check.snapshot.profile)
    setEntitlement(check.snapshot.entitlement)
    setEntitlementStatusUnavailable(check.snapshot.entitlement === null)
    setServerAccess(true)
    setDeviceBlocked(null)
    setOfflineAccessUntilMs(check.until)
    return true
  }, [])

  const loadProfile = useCallback(async (userId: string) => {
    const lifecycleVersion = authLifecycleVersionRef.current
    const isCurrent = () =>
      lifecycleVersion === authLifecycleVersionRef.current && !signedOutLocallyRef.current
    if (!isCurrent()) return

    setDeviceBinding(true)
    try {
      setDeviceBlocked(null)
      const activation = await activateSession(userId)
      if (!isCurrent()) return
      if (activation.error && activation.networkFailure && applyOfflineAccess(userId)) {
        return
      }
      if (activation.error) {
        // The server answered and refused: the last online result is no longer trustworthy.
        if (activation.serverRefused) clearOfflineAuthSnapshot()
        const offlineWindowPassed = activation.networkFailure && (() => {
          const check = checkOfflineAuth(userId, getDeviceFingerprint(), { touch: false })
          if (check.ok === true) return false
          return check.reason === 'grace-expired' || check.reason === 'subscription-expired'
        })()
        if (offlineWindowPassed) {
          activation.error = 'ოფლაინ წვდომის ვადა ამოიწურა. დაუკავშირდით ინტერნეტს, რომ ანგარიში ხელახლა შემოწმდეს.'
        }
        setOfflineAccessUntilMs(null)
        loadedProfileUserIdRef.current = null
        activatedUserIdRef.current = null
        setProfile(null)
        setEntitlement(null)
        setEntitlementStatusUnavailable(false)
        setServerAccess(false)
        setDeviceBlocked(activation.error)
        return
      }

      let currentProfile: Profile | null
      try {
        currentProfile = await fetchProfile(userId)
        if (!isCurrent()) return
        if (!currentProfile) throw new Error('Profile not found')
      } catch (error) {
        if (!isCurrent()) return
        if (isTransientNetworkFailure(error) && applyOfflineAccess(userId)) return
        console.error('Profile loading failed:', error)
        loadedProfileUserIdRef.current = null
        activatedUserIdRef.current = null
        setProfile(null)
        setEntitlement(null)
        setEntitlementStatusUnavailable(false)
        setServerAccess(false)
        setDeviceBlocked('ანგარიშის მონაცემები სერვერიდან ვერ ჩაიტვირთა. სცადეთ ხელახლა.')
        return
      }

      loadedProfileUserIdRef.current = userId
      setProfile(currentProfile)

      let currentEntitlement: CurrentAccountEntitlement | null
      try {
        currentEntitlement = await fetchCurrentAccountEntitlement()
        if (!isCurrent()) return
        setEntitlement(currentEntitlement)
        setEntitlementStatusUnavailable(currentEntitlement === null)
      } catch (error) {
        if (!isCurrent()) return
        if (isTransientNetworkFailure(error) && applyOfflineAccess(userId)) return
        console.error('Account entitlement loading failed:', error)
        activatedUserIdRef.current = null
        setServerAccess(false)
        setEntitlement(null)
        setEntitlementStatusUnavailable(false)
        setDeviceBlocked('გამოწერისა და გადახდის სტატუსი სერვერიდან ვერ ჩაიტვირთა. სცადეთ ხელახლა.')
        return
      }

      activatedUserIdRef.current = userId
      setDeviceBlocked(null)
      setOfflineAccessUntilMs(null)
      const accessGranted =
        activation.accessActive &&
        (currentEntitlement === null || currentEntitlement.accessActive)
      setServerAccess(accessGranted)
      // Remember only a fully verified, entitled result; anything else erases the snapshot.
      if (accessGranted) {
        saveOfflineAuthSnapshot({
          userId,
          deviceFingerprint: getDeviceFingerprint(),
          profile: currentProfile,
          entitlement: currentEntitlement,
        })
      } else {
        clearOfflineAuthSnapshot()
      }
    } finally {
      if (isCurrent()) {
        setDeviceBinding(false)
        setProfileReady(true)
      }
    }
  }, [applyOfflineAccess])



  const refreshProfile = useCallback(async () => {

    if (!session?.user) {

      setProfile(null)

      setEntitlement(null)
      setEntitlementStatusUnavailable(false)

      setDeviceBlocked(null)

      setServerAccess(false)

      setDeviceBinding(false)

      setProfileReady(true)

      return

    }

    setProfileReady(false)

    await loadProfile(session.user.id)

  }, [session?.user, loadProfile])



  useEffect(() => {

    if (!isSupabaseConfigured) {

      setLoading(false)

      setProfileReady(true)

      return

    }



    const supabase = getSupabase()

    let mounted = true



    const finish = () => {

      if (mounted) setLoading(false)

    }



    const safety = window.setTimeout(finish, 5000)
    const initializationVersion = authLifecycleVersionRef.current

    void (async () => {

      try {

        console.log('🔄 AuthContext: Starting auth initialization...')

        const {

          data: { session: loadedSession },
          error: initialSessionError,

        } = await supabase.auth.getSession()

        // Offline cold start with an expired access token: auth-js keeps the session in storage
        // but cannot refresh it. Use the stored session only when a valid offline snapshot exists
        // for that same user on this device; the server check runs again once online.
        let initialSession = loadedSession
        if (!initialSession && initialSessionError && isRetryableAuthFailure(initialSessionError)) {
          const stored = readStoredAuthSession(import.meta.env.VITE_SUPABASE_URL)
          if (stored && checkOfflineAuth(stored.userId, getDeviceFingerprint(), { touch: false }).ok) {
            initialSession = stored.raw as unknown as Session
          }
        }

        console.log('✅ AuthContext: Got session:', initialSession ? 'logged in' : 'not logged in')

        if (
          !mounted ||
          initializationVersion !== authLifecycleVersionRef.current ||
          signedOutLocallyRef.current
        ) return

        setSession(initialSession)

        if (initialSession?.user) {

          console.log('👤 AuthContext: Loading profile for user:', initialSession.user.id)

          await loadProfile(initialSession.user.id)

        } else {

          setProfileReady(true)

        }

      } catch (e) {

        console.error('❌ AuthContext: Error during initialization:', e)

        if (mounted) setProfileReady(true)

      } finally {

        window.clearTimeout(safety)

        finish()

        console.log('✅ AuthContext: Initialization complete')

      }

    })()



    const applyAuthSession = (nextSession: Session | null) => {
      authLifecycleVersionRef.current += 1
      const eventVersion = authLifecycleVersionRef.current
      setSession(nextSession)
      if (nextSession?.user) {
        const nextUserId = nextSession.user.id
        window.setTimeout(() => {
          if (
            !mounted ||
            signedOutLocallyRef.current ||
            authLifecycleVersionRef.current !== eventVersion
          ) return
          if (loadedProfileUserIdRef.current === nextUserId) {

            // Same user, profile already loaded (token refresh / tab refocus): keep the UI mounted.

            void loadProfile(nextUserId)

            return

          }

          setProfileReady(false)

          void loadProfile(nextUserId)

        }, 0)

      } else {

        // Signed out (here, in another tab, or the refresh token was revoked): no offline access.
        clearOfflineAuthSnapshot()
        setOfflineAccessUntilMs(null)
        loadedProfileUserIdRef.current = null
        activatedUserIdRef.current = null
        setProfile(null)
        setEntitlement(null)
        setEntitlementStatusUnavailable(false)

        setDeviceBlocked(null)

        setServerAccess(false)

        setDeviceBinding(false)

        setProfileReady(true)
      }
    }

    const { data: sub } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (event === 'INITIAL_SESSION') return
      if (event === 'SIGNED_OUT') {
        signedOutLocallyRef.current = true
        applyAuthSession(null)
        return
      }
      if (signupVerificationPendingRef.current) return
      if (signOutInProgressRef.current) return
      if (signedOutLocallyRef.current) {
        const signedOutVersion = authLifecycleVersionRef.current
        void supabase.auth.getSession().then(({ data }) => {
          if (
            !mounted ||
            !data.session ||
            signedOutVersion !== authLifecycleVersionRef.current
          ) return
          signedOutLocallyRef.current = false
          applyAuthSession(data.session)
        }).catch((error: unknown) => {
          console.error('Auth session revalidation after sign-out failed:', error)
        })
        return
      }
      applyAuthSession(nextSession)
    })



    return () => {

      mounted = false

      window.clearTimeout(safety)

      sub.subscription.unsubscribe()

    }

  }, [loadProfile])

  useEffect(() => {
    const userId = session?.user.id
    const status = profile?.subscription_status
    const trialEligible =
      status === 'trial' || status === 'expired' || status === 'cancelled'
    const trialSyncNeeded =
      entitlement === null ||
      entitlement.source === 'trial' ||
      entitlement.source === 'inactive'
    if (
      !userId ||
      !profileReady ||
      deviceBinding ||
      !trialEligible ||
      !trialSyncNeeded ||
      !profile
    ) return

    let mounted = true
    const synchronizeTrialEntitlement = async () => {
      if (!mounted || (typeof navigator !== 'undefined' && navigator.onLine === false)) return
      try {
        const currentEntitlement = await fetchCurrentAccountEntitlement()
        if (!mounted || !currentEntitlement) return
        setEntitlement(currentEntitlement)
        setEntitlementStatusUnavailable(false)
        setServerAccess(currentEntitlement.accessActive)
        if (currentEntitlement.accessActive) {
          saveOfflineAuthSnapshot({
            userId,
            deviceFingerprint: getDeviceFingerprint(),
            profile,
            entitlement: currentEntitlement,
          })
        } else {
          clearOfflineAuthSnapshot()
        }
      } catch (error) {
        if (isTransientNetworkFailure(error)) {
          console.warn('Trial entitlement refresh skipped during a temporary network failure:', error)
          return
        }
        console.error('Trial entitlement refresh failed:', error)
      }
    }

    // The server enforces Trial access on every request (RLS + exam-session guard), so an Admin
    // termination blocks data at once; this refresh only updates the screen. A slower interval
    // plus focus / tab-visible refreshes replaces the former 5-second polling.
    const onVisible = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        void synchronizeTrialEntitlement()
      }
    }
    const intervalId = window.setInterval(() => {
      void synchronizeTrialEntitlement()
    }, TRIAL_ENTITLEMENT_REFRESH_MS)
    window.addEventListener('focus', synchronizeTrialEntitlement)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      mounted = false
      window.clearInterval(intervalId)
      window.removeEventListener('focus', synchronizeTrialEntitlement)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [session?.user.id, profileReady, deviceBinding, profile, entitlement?.source])

  // Offline access lifecycle: re-verify with the server as soon as the network is back (and
  // periodically while online, e.g. after a captive portal), and end access exactly when the
  // offline grace or the subscription ends.
  useEffect(() => {
    const userId = session?.user.id
    if (!userId || offlineAccessUntilMs === null) return
    let mounted = true
    const reverify = () => {
      if (!mounted || (typeof navigator !== 'undefined' && navigator.onLine === false)) return
      void loadProfile(userId)
    }
    const expire = () => {
      if (!mounted) return
      if (applyOfflineAccess(userId)) return // still valid (e.g. timer fired early)
      setOfflineAccessUntilMs(null)
      setServerAccess(false)
      setDeviceBlocked('ოფლაინ წვდომის ვადა ამოიწურა. დაუკავშირდით ინტერნეტს, რომ ანგარიში ხელახლა შემოწმდეს.')
    }
    const expiryTimer = window.setTimeout(expire, Math.max(0, offlineAccessUntilMs - Date.now()) + 50)
    const retryTimer = window.setInterval(reverify, 60_000)
    window.addEventListener('online', reverify)
    return () => {
      mounted = false
      window.clearTimeout(expiryTimer)
      window.clearInterval(retryTimer)
      window.removeEventListener('online', reverify)
    }
  }, [session?.user.id, offlineAccessUntilMs, loadProfile, applyOfflineAccess])

  useEffect(() => {
    const userId = session?.user.id
    if (!userId || !profileReady || deviceBinding || activatedUserIdRef.current !== userId) return

    let mounted = true
    let checking = false
    let activityHeartbeatInFlight = false
    let lastActivityHeartbeatAt = 0
    let sessionRevoked = false
    let lastServerContactAt = Date.now()
    let presenceInFlight = false
    let presenceRpcMissingSince = 0
    const supabase = getSupabase()

    // Falls back to heartbeat_current_session (migration 026) only when PostgREST reports the
    // presence RPC as missing. Any other error is returned unchanged and never triggers the fallback.
    const callPresence = async () => {
      if (!presenceRpcMissingSince || Date.now() - presenceRpcMissingSince > PRESENCE_RPC_RETRY_MS) {
        const result = await supabase.rpc('presence_current_session')
        if (!isMissingRpcError(result.error)) {
          presenceRpcMissingSince = 0
          return result
        }
        presenceRpcMissingSince = Date.now()
      }
      return supabase.rpc('heartbeat_current_session')
    }
    const withinNetworkGrace = (error: unknown) =>
      isTransientNetworkFailure(error) && Date.now() - lastServerContactAt < NETWORK_GRACE_MS
    // Past the short network grace: keep access from the 24 h offline snapshot instead of
    // blocking, but only for a network failure and only with a valid snapshot.
    const offlineFallback = (error: unknown) =>
      mounted && isTransientNetworkFailure(error) && applyOfflineAccess(userId)

    const signOutRevokedSession = async () => {
      if (!mounted || sessionRevoked) return
      sessionRevoked = true
      clearOfflineAuthSnapshot()
      setOfflineAccessUntilMs(null)
      activatedUserIdRef.current = null
      setServerAccess(false)
      setDeviceBlocked('თქვენი სესია დასრულებულია. გთხოვთ, ხელახლა შეხვიდეთ.')
      setSignOutWarning('თქვენი სესია დასრულებულია. გთხოვთ, ხელახლა შეხვიდეთ.')

      const { error } = await supabase.auth.signOut({ scope: 'local' })
      if (error) {
        console.error('Local sign out after session revocation failed:', error)
        if (!mounted) return
        loadedProfileUserIdRef.current = null
        setSession(null)
        setProfile(null)
        setEntitlement(null)
        setEntitlementStatusUnavailable(false)
        setServerAccess(false)
        setDeviceBinding(false)
        setProfileReady(true)
      }
    }

    const reactivateCurrentSession = async () => {
      const activation = await activateSession(userId)
      if (!mounted) return
      if (activation.error && activation.networkFailure && applyOfflineAccess(userId)) return
      if (activation.error) {
        if (activation.serverRefused) clearOfflineAuthSnapshot()
        setServerAccess(false)
        setDeviceBlocked(activation.error)
        return
      }
      setServerAccess(activation.accessActive)
      setDeviceBlocked(null)
    }

    const recordCurrentActivity = () => {
      const now = Date.now()
      if (
        !mounted ||
        activityHeartbeatInFlight ||
        document.visibilityState === 'hidden' ||
        now - lastActivityHeartbeatAt < 60_000
      ) return

      activityHeartbeatInFlight = true
      lastActivityHeartbeatAt = now
      void (async () => {
        const { data, error } = await supabase.rpc('heartbeat_current_session')
        if (error) throw error
        if (!isRecord(data) || typeof data.status !== 'string') {
          throw new Error('Unexpected heartbeat_current_session response')
        }
        lastServerContactAt = Date.now()
        if (data.status === 'active') return
        if (data.status === 'revoked') {
          await signOutRevokedSession()
          return
        }
        await reactivateCurrentSession()
      })().catch((error) => {
        if (withinNetworkGrace(error)) {
          console.warn('Current device activity heartbeat skipped during a temporary network failure:', error)
          return
        }
        if (offlineFallback(error)) return
        console.error('Current device activity heartbeat failed:', error)
        if (mounted) {
          setServerAccess(false)
          setDeviceBlocked('სესიის აქტივობის განახლება ვერ მოხერხდა. წვდომა დროებით შეზღუდულია.')
        }
      }).finally(() => {
        activityHeartbeatInFlight = false
      })
    }

    // Liveness signal only: it keeps the slot of an open tab (visible or hidden) but never extends
    // the 30-minute inactivity window, and a failed request never changes access.
    const sendPresence = async () => {
      if (!mounted || sessionRevoked || presenceInFlight) return
      presenceInFlight = true
      try {
        const { data, error } = await callPresence()
        if (!mounted || error || !isRecord(data) || typeof data.status !== 'string') return
        lastServerContactAt = Date.now()
        if (data.status === 'revoked') {
          await signOutRevokedSession()
        } else if (data.status === 'inactive' && document.visibilityState !== 'hidden') {
          await reactivateCurrentSession()
        }
      } catch (error) {
        console.warn('Device presence ping failed:', error)
      } finally {
        presenceInFlight = false
      }
    }

    // presence_current_session reports 'revoked' without extending the 30-minute inactivity window.
    const isSessionRevokedByAnotherDevice = async () => {
      const { data, error } = await callPresence()
      return !error && isRecord(data) && data.status === 'revoked'
    }

    let polling = false
    const pollSessionRevocation = async () => {
      // Runs while the tab is hidden too: the check is read-only and never extends the idle window.
      if (!mounted || checking || polling || sessionRevoked) return
      polling = true
      try {
        const { data, error } = await supabase.rpc('has_current_active_session')
        if (!mounted || error || data !== false) return
        if (await isSessionRevokedByAnotherDevice()) await signOutRevokedSession()
      } catch (error) {
        console.error('Session revocation poll failed:', error)
      } finally {
        polling = false
      }
    }

    let revocationChannel: ReturnType<typeof supabase.channel> | null = null
    if (typeof supabase.channel === 'function') {
      revocationChannel = supabase
        .channel(`device-session-revocation-${userId}`)
        .on(
          'postgres_changes',
          {
            event: 'INSERT',
            schema: 'public',
            table: 'profile_revoked_sessions',
            filter: `profile_id=eq.${userId}`,
          },
          () => {
            if (!mounted || sessionRevoked || signOutInProgressRef.current) return
            void isSessionRevokedByAnotherDevice()
              .then((revoked) => revoked && signOutRevokedSession())
              .catch((error) => {
                console.warn('Realtime session revocation confirmation failed:', error)
              })
          },
        )
        .subscribe((status) => {
          if (!mounted) return
          if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
            console.warn('Session revocation realtime channel unavailable; polling remains active.')
          }
        })
    }

    const validateServerState = async () => {
      if (!mounted || checking || sessionRevoked || document.visibilityState === 'hidden') return
      checking = true
      try {
        const [sessionResult, currentProfile, currentEntitlement] = await Promise.all([
          supabase.rpc('has_current_active_session'),
          fetchProfile(userId),
          fetchCurrentAccountEntitlement(),
        ])

        if (!mounted) return
        if (!currentProfile) throw new Error('Profile not found during revalidation')

        if (!sessionResult.error && sessionResult.data === false && await isSessionRevokedByAnotherDevice()) {
          await signOutRevokedSession()
          return
        }

        if (sessionResult.error && withinNetworkGrace(sessionResult.error)) {
          console.warn('Session revalidation skipped during a temporary network failure:', sessionResult.error)
          return
        }
        if (sessionResult.error && offlineFallback(sessionResult.error)) return

        if (sessionResult.error || sessionResult.data !== true) {
          if (sessionResult.error) console.error('Session revalidation failed:', sessionResult.error)
          setServerAccess(false)
          setEntitlement(currentEntitlement)
          setEntitlementStatusUnavailable(currentEntitlement === null)
          setDeviceBlocked(
            sessionResult.error
              ? 'სესიის სტატუსის გადამოწმება ვერ მოხერხდა. წვდომა დროებით შეზღუდულია.'
              : 'მოწყობილობა უმოქმედობის გამო დროებით გათავისუფლდა. გამოიყენეთ გვერდი წვდომის აღსადგენად.',
          )
          return
        }

        loadedProfileUserIdRef.current = userId
        setProfile(currentProfile)
        setEntitlement(currentEntitlement)
        setEntitlementStatusUnavailable(currentEntitlement === null)
        let accessNow: boolean
        if (currentEntitlement) {
          accessNow = currentEntitlement.accessActive
        } else {
          const { data: existingAccess, error: existingAccessError } = await supabase.rpc(
            'has_active_access',
            { uid: userId },
          )
          if (existingAccessError || typeof existingAccess !== 'boolean') {
            throw existingAccessError ?? new Error('Invalid has_active_access response')
          }
          accessNow = existingAccess
        }
        setServerAccess(accessNow)
        setDeviceBlocked(null)
        setOfflineAccessUntilMs(null)
        lastServerContactAt = Date.now()
        // Keep the offline snapshot fresh during long online sessions (or erase it).
        if (accessNow) {
          saveOfflineAuthSnapshot({
            userId,
            deviceFingerprint: getDeviceFingerprint(),
            profile: currentProfile,
            entitlement: currentEntitlement,
          })
        } else {
          clearOfflineAuthSnapshot()
        }
      } catch (error) {
        if (withinNetworkGrace(error)) {
          console.warn('Server access revalidation skipped during a temporary network failure:', error)
          return
        }
        if (offlineFallback(error)) return
        console.error('Server access revalidation failed:', error)
        if (mounted) {
          loadedProfileUserIdRef.current = null
          setServerAccess(false)
          setProfile(null)
          setEntitlement(null)
          setEntitlementStatusUnavailable(false)
          setDeviceBlocked('სერვერთან კავშირი ვერ მოხერხდა. წვდომა დროებით შეზღუდულია.')
        }
      } finally {
        checking = false
      }
    }

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        recordCurrentActivity()
        void validateServerState()
      }
    }
    const intervalId = window.setInterval(() => void validateServerState(), 30_000)
    const revocationPollId = window.setInterval(() => void pollSessionRevocation(), 5_000)
    const presenceId = window.setInterval(() => void sendPresence(), PRESENCE_PING_INTERVAL_MS)
    window.addEventListener('pointerdown', recordCurrentActivity)
    window.addEventListener('pointermove', recordCurrentActivity)
    window.addEventListener('keydown', recordCurrentActivity)
    window.addEventListener('touchstart', recordCurrentActivity, { passive: true })
    window.addEventListener('wheel', recordCurrentActivity, { passive: true })
    window.addEventListener('focus', recordCurrentActivity)
    window.addEventListener('focus', validateServerState)
    document.addEventListener('visibilitychange', onVisibilityChange)
    void validateServerState()

    return () => {
      mounted = false
      window.clearInterval(intervalId)
      window.clearInterval(revocationPollId)
      window.clearInterval(presenceId)
      window.removeEventListener('pointerdown', recordCurrentActivity)
      window.removeEventListener('pointermove', recordCurrentActivity)
      window.removeEventListener('keydown', recordCurrentActivity)
      window.removeEventListener('touchstart', recordCurrentActivity)
      window.removeEventListener('wheel', recordCurrentActivity)
      window.removeEventListener('focus', recordCurrentActivity)
      window.removeEventListener('focus', validateServerState)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      if (revocationChannel) void supabase.removeChannel(revocationChannel)
    }
  }, [session?.user.id, profileReady, deviceBinding, applyOfflineAccess])



  const signOut = useCallback(async () => {
    const supabase = getSupabase()
    signupVerificationPendingRef.current = false
    signOutInProgressRef.current = true
    signedOutLocallyRef.current = true
    authLifecycleVersionRef.current += 1
    let examTabRevocationFailed = false
    let activeSessionMatch: boolean | null = null
    let activeSessionCheckError: ReturnType<typeof getSessionDiagnosticError> | null = null
    setSignOutWarning(null)
    clearOfflineAuthSnapshot()
    setOfflineAccessUntilMs(null)
    setSession(null)
    setProfile(null)
    setEntitlement(null)
    setEntitlementStatusUnavailable(false)
    setServerAccess(false)
    setDeviceBlocked(null)
    setDeviceBinding(false)
    setProfileReady(true)
    loadedProfileUserIdRef.current = null
    activatedUserIdRef.current = null

    if (session?.user.id) {
      let timeoutId: ReturnType<typeof setTimeout> | undefined
      try {
        await Promise.race([
          revokeExamTab({
            userId: session.user.id,
            deviceId: getDeviceFingerprint(),
            tabId: getExamTabId(),
          }),
          new Promise<never>((_, reject) => {
            timeoutId = setTimeout(
              () => reject(new Error('Exam tab revocation timed out')),
              EXAM_TAB_REVOCATION_TIMEOUT_MS,
            )
          }),
        ])
      } catch {
        examTabRevocationFailed = true
        console.warn('Exam tab revocation could not be confirmed.')
      } finally {
        if (timeoutId !== undefined) clearTimeout(timeoutId)
      }
    }
    let serverSessionsDeactivated = false

    let activeSessionCheckTimeout: ReturnType<typeof setTimeout> | undefined
    try {
      const activeSessionCheck = await Promise.race([
        supabase.rpc('has_current_active_session'),
        new Promise<null>((resolve) => {
          activeSessionCheckTimeout = setTimeout(() => resolve(null), 1500)
        }),
      ])
      if (activeSessionCheck === null) {
        activeSessionCheckError = { code: 'DIAGNOSTIC_TIMEOUT', message: 'Active-session check timed out' }
      } else if (activeSessionCheck.error) {
        activeSessionCheckError = getSessionDiagnosticError(activeSessionCheck.error)
      } else if (typeof activeSessionCheck.data === 'boolean') {
        activeSessionMatch = activeSessionCheck.data
      } else {
        activeSessionCheckError = {
          code: 'MALFORMED_RESPONSE',
          message: 'Unexpected has_current_active_session response',
        }
      }
    } catch (error) {
      activeSessionCheckError = getSessionDiagnosticError(error)
    } finally {
      if (activeSessionCheckTimeout !== undefined) clearTimeout(activeSessionCheckTimeout)
    }

    let revocationTimeout: ReturnType<typeof setTimeout> | undefined
    let revocationTimedOut = false
    let revocationFailure: 'rpc_error' | 'malformed_response' | 'not_deactivated' | null = null
    let responseShape: ReturnType<typeof getJsonShape> | null = null
    let httpStatus: number | null = null
    const revocationStartedAt = performance.now()
    try {
      const response = await Promise.race([
        supabase.rpc('deactivate_current_session'),
        new Promise<never>((_, reject) => {
          revocationTimeout = setTimeout(
            () => {
              revocationTimedOut = true
              reject(new Error('Session revocation timed out'))
            },
            8000,
          )
        }),
      ])
      httpStatus = response.status
      responseShape = getJsonShape(response.data)
      if (response.error) {
        revocationFailure = 'rpc_error'
        throw response.error
      }
      const verifyRevocation = async () => {
        const verification = await supabase.rpc('presence_current_session')
        return !verification.error &&
          isRecord(verification.data) &&
          verification.data.status === 'revoked'
      }
      if (response.status === 204 && response.data === null) {
        if (await verifyRevocation()) {
          serverSessionsDeactivated = true
        } else {
          revocationFailure = 'not_deactivated'
          throw Object.assign(new Error('The server did not confirm revocation of this device session'), {
            code: 'SESSION_NOT_DEACTIVATED',
          })
        }
      } else if (!isRecord(response.data)) {
        revocationFailure = 'malformed_response'
        throw Object.assign(new Error('Unexpected deactivate_current_session response'), {
          code: 'MALFORMED_RESPONSE',
        })
      } else {
        const payload = response.data
        if (
          typeof payload.status !== 'string' ||
          typeof payload.deactivated_sessions !== 'number' ||
          !Number.isInteger(payload.deactivated_sessions) ||
          payload.deactivated_sessions < 0
        ) {
          revocationFailure = 'malformed_response'
          throw Object.assign(new Error('Unexpected deactivate_current_session response'), {
            code: 'MALFORMED_RESPONSE',
          })
        }
        if (
          payload.status === 'deactivated' &&
          payload.deactivated_sessions === 1
        ) {
          serverSessionsDeactivated = true
        } else if (
          payload.status === 'inactive' &&
          payload.deactivated_sessions === 0
        ) {
          if (await verifyRevocation()) {
            serverSessionsDeactivated = true
          } else {
            revocationFailure = 'not_deactivated'
            throw Object.assign(new Error('The server did not confirm revocation of this device session'), {
              code: 'SESSION_NOT_DEACTIVATED',
            })
          }
        } else {
          revocationFailure = 'malformed_response'
          throw Object.assign(new Error('Unexpected deactivate_current_session response'), {
            code: 'MALFORMED_RESPONSE',
          })
        }
      }
      console.info('Device session logout diagnostic', {
        outcome: 'success',
        httpStatus,
        elapsedMs: Math.round(performance.now() - revocationStartedAt),
        responseShape,
        jwtSessionMatchesActiveSession: activeSessionMatch,
        activeSessionCheckError,
      })
    } catch (error) {
      if (revocationTimedOut) {
        console.warn('Device session logout diagnostic', {
          outcome: 'timeout',
          httpStatus,
          elapsedMs: Math.round(performance.now() - revocationStartedAt),
          error: getSessionDiagnosticError(error),
          responseShape,
          jwtSessionMatchesActiveSession: activeSessionMatch,
          activeSessionCheckError,
        })
      } else {
        const outcome = revocationFailure ?? 'rpc_error'
        console.warn('Device session logout diagnostic', {
          outcome,
          httpStatus,
          elapsedMs: Math.round(performance.now() - revocationStartedAt),
          error: outcome === 'malformed_response'
            ? { code: 'MALFORMED_RESPONSE', message: 'Unexpected deactivate_current_session response' }
            : getSessionDiagnosticError(error),
          responseShape,
          jwtSessionMatchesActiveSession: activeSessionMatch,
          activeSessionCheckError,
        })
      }
      console.error('deactivate_current_session RPC failed:', getSessionDiagnosticError(error))
      setSignOutWarning(
        'ანგარიშიდან გახვედით, მაგრამ ამ მოწყობილობის სესიის გაუქმება სერვერზე ვერ დადასტურდა. შემდეგი შესვლისას წვდომა ხელახლა შემოწმდება.',
      )
    } finally {
      if (revocationTimeout !== undefined) clearTimeout(revocationTimeout)
    }

    let signOutError: { message: string } | null
    try {
      const result = await supabase.auth.signOut({ scope: 'local' })
      signOutError = result.error
    } finally {
      signOutInProgressRef.current = false
    }
    if (signOutError) throw signOutError
    if (serverSessionsDeactivated && !examTabRevocationFailed) setSignOutWarning(null)
    if (examTabRevocationFailed) {
      setSignOutWarning(
        'ანგარიშიდან გახვედით, მაგრამ Exam tab-ის გაუქმება ვერ დადასტურდა. მისი წვდომა სერვერზე ვადის გასვლის შემდეგ დაიბლოკება.',
      )
    }
  }, [session?.user.id])



  const signUp = useCallback(async (
    email: string,
    password: string,
    metadata: RegistrationMetadata,
  ): Promise<RegistrationSignUpResult> => {
    const supabase = getSupabase()
    signupVerificationPendingRef.current = true

    try {
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: {
            ...metadata,
            full_name: `${metadata.first_name} ${metadata.last_name}`.trim(),
          },
        },
      })

      if (error) {
        signupVerificationPendingRef.current = false
        if (isDuplicateEmailAuthError(error)) return { status: 'duplicate' }
        return { status: 'error', message: getRegistrationAuthErrorMessage(error, 'send') }
      }

      if (data.user?.identities?.length === 0) {
        signupVerificationPendingRef.current = false
        return { status: 'duplicate' }
      }

      if (data.session || data.user?.email_confirmed_at) {
        if (data.session) {
          let signOutFailed = false
          try {
            const { error: signOutError } = await supabase.auth.signOut({ scope: 'local' })
            signOutFailed = Boolean(signOutError)
          } catch {
            signOutFailed = true
          }
          signedOutLocallyRef.current = true
          if (signOutFailed) {
            return {
              status: 'error',
              message: 'ელფოსტის დადასტურება გამორთულია და სესიის უსაფრთხოდ დახურვა ვერ მოხერხდა. მიმართეთ ადმინისტრატორს.',
            }
          }
        } else {
          signupVerificationPendingRef.current = false
        }
        return {
          status: 'error',
          message: 'Supabase-ში Email confirmation გამორთულია. რეგისტრაციის გასაგრძელებლად ჩართეთ ელფოსტის დადასტურება.',
        }
      }

      if (!data.user) {
        signupVerificationPendingRef.current = false
        return {
          status: 'error',
          message: 'რეგისტრაცია ვერ დაიწყო. სცადეთ მოგვიანებით.',
        }
      }

      return { status: 'sent' }
    } catch {
      signupVerificationPendingRef.current = false
      return {
        status: 'error',
        message: 'სერვერთან დაკავშირება ვერ მოხერხდა. შეამოწმეთ ინტერნეტი და სცადეთ ხელახლა.',
      }
    }
  }, [])

  const verifySignupOtp = useCallback(async (email: string, token: string) => {
    const supabase = getSupabase()
    try {
      const { data, error } = await supabase.auth.verifyOtp({
        email,
        token,
        type: 'signup',
      })
      if (error) return getRegistrationAuthErrorMessage(error, 'verify')
      if (!data.session || !data.user?.email_confirmed_at) {
        if (data.session) await supabase.auth.signOut({ scope: 'local' })
        return 'ელფოსტის დადასტურება ვერ დადასტურდა. მოითხოვეთ ახალი კოდი.'
      }

      signupVerificationPendingRef.current = false
      signedOutLocallyRef.current = false
      setSignOutWarning(null)
      setSession(data.session)
      return null
    } catch {
      return 'კოდის შემოწმება ვერ მოხერხდა. შეამოწმეთ ინტერნეტი და სცადეთ ხელახლა.'
    }
  }, [])

  const resendSignupOtp = useCallback(async (email: string) => {
    const supabase = getSupabase()
    try {
      const { error } = await supabase.auth.resend({ type: 'signup', email })
      return error ? getRegistrationAuthErrorMessage(error, 'resend') : null
    } catch {
      return 'კოდის ხელახლა გაგზავნა ვერ მოხერხდა. შეამოწმეთ ინტერნეტი და სცადეთ ხელახლა.'
    }
  }, [])



  const signIn = useCallback(async (email: string, password: string) => {

    setSignOutWarning(null)
    signupVerificationPendingRef.current = false
    signedOutLocallyRef.current = false
    authLifecycleVersionRef.current += 1

    console.log('🔑 signIn: Starting login for:', email)

    const supabase = getSupabase()

    const { data, error } = await supabase.auth.signInWithPassword({ email, password })

    if (error) {

      console.error('❌ signIn: Login failed:', error)

      console.error('Error details:', { message: error.message, status: error.status, name: error.name })

    } else {

      console.log('✅ signIn: Login successful')

    }

    return error?.message ?? null

  }, [])



  const signInWithGoogle = useCallback(async (redirectPath?: string | null) => {

    setSignOutWarning(null)
    signupVerificationPendingRef.current = false
    signedOutLocallyRef.current = false
    authLifecycleVersionRef.current += 1

    const supabase = getSupabase()
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        // Only allowlisted paths (safeNextPath); anything else keeps the old `/`.
        redirectTo: `${window.location.origin}${safeNextPath(redirectPath) ?? '/'}`,
        queryParams: { prompt: 'select_account' },
      },
    })

    if (error) {
      console.error('❌ signInWithGoogle failed:', error)
      return error.message
    }

    return null

  }, [])



  const selectPlan = useCallback(

    async (plan: SubscriptionPlan, deviceSlots?: 1 | 2) => {

      if (!session?.user) return 'ჯერ შედი ანგარიშში'

      const err = await persistPlan(plan)

      if (err) return err

      setProfile((prev) => (prev
        ? {
            ...prev,
            subscription_plan: plan,
            ...(deviceSlots === 1 || deviceSlots === 2 ? { device_slots: deviceSlots } : {}),
          }
        : prev))

      await refreshProfile()

      return null

    },

    [session?.user, refreshProfile],

  )



  const appReady = !loading && profileReady

  const adminTrialAccess = Boolean(
    hasTrialEntitlement &&
    effectiveTrialExpiresAt &&
    (entitlement?.adminTrial ??
      (profile?.subscription_status !== 'trial' ||
        !profile.subscription_expires_at ||
        Date.parse(effectiveTrialExpiresAt) !== Date.parse(profile.subscription_expires_at))),
  )
  const hasAccess =
    isAccessActive(profile, effectiveTrialExpiresAt) &&
    serverAccess &&
    !deviceBinding &&
    !deviceBlocked &&
    !trialExpired

  const needsPlanSelection = Boolean(
    profile &&
    hasAccess &&
    !adminTrialAccess &&
    profileNeedsPlan(profile),
  )

  const features = useMemo(
    () => resolvePlanFeatures(profile, effectiveTrialExpiresAt),
    [profile, effectiveTrialExpiresAt],
  )



  const value = useMemo<AuthState>(

    () => ({

      loading: !appReady,

      session,

      user: session?.user ?? null,

      profile,

      entitlement,
      entitlementStatusUnavailable,

      hasAccess,

      adminTrialAccess,

      needsPlanSelection,

      features,

      deviceBlocked,

      signOutWarning,

      offlineAccessUntil: offlineAccessUntilMs,

      refreshProfile,

      selectPlan,

      signUp,

      verifySignupOtp,

      resendSignupOtp,

      signIn,

      signInWithGoogle,

      signOut,

    }),

    [

      appReady,

      session,

      profile,

      entitlement,
      entitlementStatusUnavailable,

      hasAccess,

      needsPlanSelection,

      features,

      deviceBlocked,

      signOutWarning,

      offlineAccessUntilMs,

      refreshProfile,

      selectPlan,

      signUp,

      verifySignupOtp,

      resendSignupOtp,

      signIn,

      signInWithGoogle,

      signOut,

    ],

  )



  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>

}



export function useAuth() {

  const ctx = useContext(AuthContext)

  if (!ctx) throw new Error('useAuth must be used within AuthProvider')

  return ctx

}

export function useOptionalAuth() {
  return useContext(AuthContext)
}



export function usePlanFeatures(fallback?: PlanFeatures) {
  const ctx = useContext(AuthContext)
  if (ctx) return ctx.features
  if (fallback) return fallback
  throw new Error('usePlanFeatures must be used within AuthProvider')
}

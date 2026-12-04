import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import { AppBrand } from '@/components/AppBrand'
import { TermsFooterLink } from '@/components/TermsFooterLink'
import { SupportButton } from '@/components/support/SupportLinks'
import { PaymentButton } from '@/components/PaymentButton'
import { DrivingSchoolPackages } from '@/components/DrivingSchoolPackages'
import { useOnlineStatus } from '@/lib/online-status'
import { useAuth } from '@/context/AuthContext'
import { loadDeviceSlotPackages, type DeviceSlotPackage } from '@/lib/device-slot-packages'
import { accessLabel, isAccessActive } from '@/types/database'
import { useEffect, useState } from 'react'
import './subscription-page.css'

export function PlanSelectionPage() {
  const { user, loading, hasAccess, needsPlanSelection, profile, entitlement, entitlementStatusUnavailable, deviceBlocked, refreshProfile, selectPlan, signOut } = useAuth()
  const [devicePackages, setDevicePackages] = useState<DeviceSlotPackage[]>([])
  const [packageCatalogLoading, setPackageCatalogLoading] = useState(true)
  const [packageCatalogError, setPackageCatalogError] = useState<string | null>(null)
  const [deviceSlots, setDeviceSlots] = useState(profile?.device_slots === 2 ? 2 : 1)
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [checkingSession, setCheckingSession] = useState(false)
  const [signOutError, setSignOutError] = useState<string | null>(null)
  // Display-only switch; the instructor (1/2-car) state above is never reset by it.
  const [category, setCategory] = useState<'instructor' | 'school'>('instructor')
  const { online } = useOnlineStatus()
  const navigate = useNavigate()
  const location = useLocation()

  useEffect(() => {
    let cancelled = false
    void loadDeviceSlotPackages()
      .then((packages) => {
        if (cancelled) return
        setDevicePackages(packages)
        setPackageCatalogError(null)
        setDeviceSlots((current) =>
          packages.some((item) => item.device_slots === current)
            ? current
            : packages[0]?.device_slots ?? 1,
        )
      })
      .catch((catalogError: unknown) => {
        if (cancelled) return
        console.error('Device package catalog failed to load:', catalogError)
        setPackageCatalogError('მოწყობილობის პაკეტების ჩატვირთვა ვერ მოხერხდა. სცადე თავიდან.')
      })
      .finally(() => {
        if (!cancelled) setPackageCatalogLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (
      (profile?.device_slots === 1 || profile?.device_slots === 2) &&
      devicePackages.some((item) => item.device_slots === profile.device_slots)
    ) {
      setDeviceSlots(profile.device_slots)
    }
  }, [profile?.device_slots, devicePackages])

  if (!loading && !user) return <Navigate to="/login" replace />

  const chosen = 'premium'
  const isFirstPick = needsPlanSelection
  const trialExpiresAt = entitlement?.source === 'trial' ? entitlement.trialExpiresAt : undefined
  const trialActive =
    entitlement?.source === 'trial' &&
    (profile?.subscription_status === 'trial' ||
      profile?.subscription_status === 'expired' ||
      profile?.subscription_status === 'cancelled') &&
    isAccessActive(profile, trialExpiresAt)
  const activeSubscription =
    profile?.subscription_status === 'active' && isAccessActive(profile)
  const paidSubscriptionActive = activeSubscription && entitlement?.source === 'paid'
  const legacySubscriptionActive = activeSubscription && entitlement?.source === 'legacy'
  const paymentUnverified =
    activeSubscription &&
    entitlement?.source === 'inactive' &&
    entitlement.paymentStatus !== null
  const activeTrial = trialActive && hasAccess
  const earlyPayment = new URLSearchParams(location.search).get('earlyPayment') === '1'
  const selectedPackage = devicePackages.find((item) => item.device_slots === deviceSlots)
  const totalPrice = selectedPackage?.price_amount ?? 0
  const trialDeviceSlots: 1 | 2 = deviceSlots === 2 ? 2 : 1

  if (
    hasAccess &&
    !needsPlanSelection &&
    !entitlementStatusUnavailable &&
    !(earlyPayment && activeTrial)
  ) {
    return <Navigate to="/" replace />
  }

  async function onContinue() {
    setSubmitting(true)
    setError(null)
    try {
      const selectError = await selectPlan('premium', trialDeviceSlots)
      if (selectError) {
        setError(selectError)
        return
      }
      navigate('/')
    } catch (selectError) {
      console.error('Premium trial selection failed:', selectError)
      setError('პაკეტის შენახვა ვერ მოხერხდა. სცადე თავიდან.')
    } finally {
      setSubmitting(false)
    }
  }

  function continueToRoutes() {
    if (isFirstPick) {
      void onContinue()
      return
    }
    navigate('/')
  }

  async function handleSignOut() {
    setSignOutError(null)
    try {
      await signOut()
      navigate('/login', { replace: true })
    } catch (signOutFailure) {
      console.error('Sign out from plan selection failed:', signOutFailure)
      setSignOutError('ანგარიშიდან გასვლა ვერ მოხერხდა. სცადე თავიდან.')
    }
  }

  async function retrySessionCheck() {
    setCheckingSession(true)
    try {
      await refreshProfile()
    } finally {
      setCheckingSession(false)
    }
  }

  return (
    <main className="subscription-page cr-scroll-page">
      <div className="subscription-layout">
        <section className="subscription-intro">
          <AppBrand centered />
          <h1 className="subscription-title">CityRoute <span>Premium</span></h1>
          <p className="subscription-hero__subtitle">მოამზადე მოსწავლე მართვის პრაქტიკული გამოცდისთვის</p>
          <p className="subscription-hero__description">
            CityRoute ინსტრუქტორებს ეხმარება მოსწავლეები ქალაქ თელავში პრაქტიკული მართვის გამოცდისთვის მოამზადონ.
          </p>

          {entitlementStatusUnavailable ? (
            <div className="subscription-status subscription-status--expired" role="status">
              <span className="subscription-status__icon" aria-hidden="true">!</span>
              <div>
                <strong>გეგმის სტატუსი სერვერზე ვერ მოწმდება</strong>
                <p>
                  {hasAccess
                    ? 'მიმდინარე წვდომა შენარჩუნებულია, თუმცა Trial, Premium და გადახდის სტატუსი დაუდასტურებელია.'
                    : 'Trial, Premium და გადახდის სტატუსი ვერ დადასტურდა. გთხოვთ, მოგვიანებით სცადოთ ხელახლა.'}
                </p>
              </div>
            </div>
          ) : trialActive ? (
            <div className="subscription-status subscription-status--trial">
              <span className="subscription-status__icon" aria-hidden="true">12</span>
              <div>
                <strong>უფასო Trial აქტიურია</strong>
                <p>{profile ? accessLabel(profile) : 'Trial რეგისტრაციისას დაიწყო'}</p>
              </div>
            </div>
          ) : paidSubscriptionActive ? (
            <div className="subscription-status subscription-status--active">
              <span className="subscription-status__icon" aria-hidden="true">✓</span>
              <div>
                <strong>გადახდილი Premium აქტიურია</strong>
                <p>{profile ? accessLabel(profile) : 'Premium აქტიურია'}</p>
              </div>
            </div>
          ) : legacySubscriptionActive ? (
            <div className="subscription-status subscription-status--active">
              <span className="subscription-status__icon" aria-hidden="true">✓</span>
              <div>
                <strong>ძველი გამოწერა აქტიურია</strong>
                <p>{profile ? accessLabel(profile) : 'არსებული წვდომა აქტიურია'}</p>
              </div>
            </div>
          ) : paymentUnverified ? (
            <div className="subscription-status subscription-status--expired">
              <span className="subscription-status__icon" aria-hidden="true">!</span>
              <div>
                <strong>გადახდა ვერ დადასტურდა</strong>
                <p>Premium წვდომა ჩაირთვება მხოლოდ წარმატებული გადახდის დადასტურების შემდეგ.</p>
              </div>
            </div>
          ) : (
            <div className="subscription-status subscription-status--expired">
              <span className="subscription-status__icon" aria-hidden="true">↻</span>
              <div>
                <strong>გააქტიურე Premium</strong>
                <p>{profile ? accessLabel(profile) : 'აირჩიე პაკეტი და გააგრძელე'}</p>
              </div>
            </div>
          )}
          {deviceBlocked && (
            <>
              <p className="subscription-error" role="alert">
                {activeSubscription ? 'გამოწერა აქტიურია, მაგრამ სესიის შემოწმება ვერ დასრულდა' : 'მოწყობილობა დაბლოკილია'}:
                {' '}{deviceBlocked}
              </p>
              {!online && (
                // Display only: explain that this is most likely the missing internet connection.
                <p className="subscription-offline-hint" role="status">
                  ინტერნეტთან კავშირი არ არის — სესიის შემოწმება ვერ ხერხდება. კავშირის აღდგენისთანავე სცადე თავიდან.
                </p>
              )}
              {activeSubscription && (
                <button
                  type="button"
                  className="secondary-button"
                  disabled={checkingSession}
                  onClick={() => void retrySessionCheck()}
                >
                  {checkingSession ? 'სესია მოწმდება...' : 'სესიის ხელახლა შემოწმება'}
                </button>
              )}
            </>
          )}
          <ul className="subscription-benefits">
            <li><span aria-hidden="true">✓</span> საგამოცდო მარშრუტები — ქალაქი თელავი</li>
            <li><span aria-hidden="true">✓</span> ხმოვანი მითითებები გზაზე</li>
            <li><span aria-hidden="true">✓</span> მოსწავლის მომზადება რეალურ მარშრუტებზე</li>
            <li><span aria-hidden="true">✓</span> მოსახერხებელი GPS ნავიგაცია</li>
          </ul>

          {activeTrial && (
            <button
              type="button"
              className="subscription-trial-button"
              disabled={submitting}
              onClick={continueToRoutes}
            >
              {submitting ? 'ინახება...' : 'მარშრუტებზე გადასვლა'}
            </button>
          )}
          {entitlementStatusUnavailable && hasAccess && (
            <button
              type="button"
              className="subscription-trial-button"
              onClick={() => navigate('/')}
            >
              მარშრუტებზე გადასვლა
            </button>
          )}
          {earlyPayment && activeTrial && (
            <p className="subscription-early-payment-note">
              Premium-ის შეძენა შეგიძლია Trial-ის დასრულებამდე; მარშრუტებზე წვდომა აქტიური დარჩება.
            </p>
          )}
        </section>

        <section className="subscription-checkout" aria-labelledby="subscription-checkout-title">
          <div className="subscription-checkout__body">
            <div className="subscription-category-tabs" role="tablist" aria-label="პაკეტის კატეგორია">
              <button
                type="button"
                role="tab"
                aria-selected={category === 'instructor'}
                className={`subscription-category-tab${category === 'instructor' ? ' is-selected' : ''}`}
                onClick={() => setCategory('instructor')}
              >
                ინსტრუქტორი
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={category === 'school'}
                className={`subscription-category-tab${category === 'school' ? ' is-selected' : ''}`}
                onClick={() => setCategory('school')}
              >
                ავტოსკოლა
              </button>
            </div>
            {category === 'school' ? (
              <DrivingSchoolPackages userId={user?.id ?? null} />
            ) : (
            <>
            <h2 id="subscription-checkout-title">რამდენი ავტომობილისთვის?</h2>
            <div className="subscription-options" role="radiogroup" aria-label="მანქანების რაოდენობა">
              {devicePackages.map((devicePackage) => {
                const slots = devicePackage.device_slots
                return (
                  <button
                    key={slots}
                    type="button"
                    role="radio"
                    aria-checked={deviceSlots === slots}
                    className={`subscription-option${deviceSlots === slots ? ' is-selected' : ''}`}
                    onClick={() => setDeviceSlots(slots)}
                  >
                    <span className="subscription-option__icon" aria-hidden="true">🚗 × {slots}</span>
                    <span className="subscription-option__copy">
                      <strong>{slots} მანქანა</strong>
                      <small>30 დღე · {slots} მოწყობილობა</small>
                    </span>
                    <span className="subscription-option__price">{devicePackage.price_amount} ₾</span>
                  </button>
                )
              })}
            </div>
            <p className="subscription-disclaimer">
              1 ანგარიში (ერთი ელფოსტა) = მაქსიმუმ {deviceSlots} მოწყობილობა
            </p>
            <div className="subscription-total">
              <span>არჩეული პაკეტი</span>
              <strong>{totalPrice} ₾ <small>/ 30 დღე</small></strong>
            </div>
            {packageCatalogLoading && <p className="session-hint" role="status">პაკეტები იტვირთება...</p>}
            {packageCatalogError && <p className="subscription-error" role="alert">{packageCatalogError}</p>}
            {!packageCatalogLoading && !packageCatalogError && devicePackages.length === 0 && (
              <p className="subscription-error" role="alert">აქტიური მოწყობილობების პაკეტი ვერ მოიძებნა.</p>
            )}
            {error && <p className="subscription-error" role="alert">{error}</p>}
            <PaymentButton
              deviceSlots={deviceSlots}
              onError={setError}
              disabled={packageCatalogLoading || Boolean(packageCatalogError) || !selectedPackage}
            />
            {!entitlementStatusUnavailable && (
              <>
                <p className="subscription-trial-copy">ან გააგრძელე 12-საათიანი უფასო საცდელი პერიოდით:</p>
                <div className="subscription-trial-support" data-testid="trial-activation-support">
                  <p>საცდელი ვერსიის გააქტიურებისთვის დაუკავშირდით ადმინისტრატორს.</p>
                  <SupportButton />
                </div>
                <button
                  type="button"
                  className="subscription-trial-button"
                  disabled={submitting}
                  onClick={() => void onContinue()}
                >
                  {submitting ? 'ინახება...' : '12 საათიანი უფასო წვდომის დაწყება'}
                </button>
              </>
            )}
            </>
            )}
            {signOutError && <p className="subscription-error" role="alert">{signOutError}</p>}
            <button
              type="button"
              className="logout-button subscription-signout"
              onClick={() => void handleSignOut()}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M10 17l5-5-5-5M15 12H3" />
                <path d="M12 3h7a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-7" />
              </svg>
              ანგარიშიდან გასვლა
            </button>
          </div>
        </section>
      </div>
      <TermsFooterLink />
    </main>
  )
}

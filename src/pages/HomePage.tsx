import { Link, Navigate } from 'react-router-dom'
import { useState } from 'react'

import { AppBrand } from '@/components/AppBrand'
import { TermsFooterLink } from '@/components/TermsFooterLink'
import { InstallAppButton } from '@/components/InstallAppButton'
import { OfflineMaterialsSection } from '@/components/OfflineMaterialsSection'
import { AndroidInstallCard } from '@/components/AndroidInstallCard'
import '@/styles/home-page.css'
import { useAuth } from '@/context/AuthContext'
import { SupportButton } from '@/components/support/SupportLinks'

import { accessLabel, routeSourceLabel } from '@/types/database'

import { useExamLayoutMode } from '@/hooks/useExamLayoutMode'
import { useRoutes } from '@/hooks/useRoutes'
import { planName } from '@/data/subscription-plans'
import { selectableRoutes } from '@/data/selectable-routes'
import { PREVIEW_DEMO_AVAILABLE } from '@/lib/preview-demo-feature'

export function HomePage() {
  const { profile, entitlement, entitlementStatusUnavailable, hasAccess, deviceBlocked, signOut } = useAuth()
  const { routes, source } = useRoutes()
  const visibleRoutes = selectableRoutes(routes)
  const layoutMode = useExamLayoutMode()
  const onTrial =
    entitlement?.source === 'trial' &&
    profile?.subscription_status === 'trial' &&
    hasAccess
  const verifiedPlanLabel =
    entitlement?.source === 'paid' || entitlement?.source === 'legacy'
      ? accessLabel(profile)
      : onTrial
        ? accessLabel(profile)
        : null
  const [signOutError, setSignOutError] = useState<string | null>(null)

  async function handleSignOut() {
    setSignOutError(null)
    try {
      await signOut()
    } catch (error) {
      console.error('Sign out failed:', error)
      setSignOutError('ანგარიშიდან გასვლა ვერ მოხერხდა. სცადე თავიდან.')
    }
  }

  if (deviceBlocked) {
    return (
      <div className="page center">
        <h1>მოწყობილობა დაბლოკილია</h1>
        <p>{deviceBlocked}</p>
        <p className="muted">მოწყობილობების ზღვარი განისაზღვრება შეძენილი პაკეტით. თავისუფალი ადგილის გასათავისუფლებლად გამოდი სხვა მოწყობილობიდან.</p>
        <SupportButton />
        {signOutError && <p role="alert">{signOutError}</p>}
        <button type="button" onClick={() => void handleSignOut()}>
          გასვლა
        </button>
      </div>
    )
  }

  if (!hasAccess) return <Navigate to="/choose-plan" replace />

  return (
    <div className={`page home-page home-page--${layoutMode}`}>
      <header className="home-header">
        <AppBrand />
        {PREVIEW_DEMO_AVAILABLE && (
          <Link
            to="/preview-demo"
            className="home-preview-demo-link"
            data-testid="home-preview-demo"
          >
            DEMO · GPS ტესტი
          </Link>
        )}
      </header>

      <AndroidInstallCard />

      <div className="route-list" data-testid="home-route-list">
        {visibleRoutes.map((route, index) => (
          <Link
            key={route.id}
            to={`/route/${route.slug}`}
            className={`route-card route-card--${index + 1}`}
            data-testid={`home-route-card-${route.slug}`}
          >
            <span className="route-card__icon" aria-hidden="true">
              <svg viewBox="0 0 32 32">
                <path d="M12 4 7 28M20 4l5 24M16 7v4m0 5v4m0 5v2" />
              </svg>
            </span>
            <div className="route-card__content">
              <strong className="route-card__name">{route.name_ka}</strong>
              <div className="route-card__tags">
                {route.license_category && (
                  <span className="tag tag--category">
                    {route.license_category === 'B' && '🚗 B კატეგორია'}
                    {route.license_category === 'C' && '🚛 C კატეგორია'}
                    {route.license_category === 'C,D' && '🚛🚌 C+D კატეგორია'}
                  </span>
                )}
                {route.official_label && <span className="tag">{route.official_label}</span>}
              </div>
            </div>
            <span className="chevron">→</span>
          </Link>
        ))}
      </div>

      <OfflineMaterialsSection routes={visibleRoutes} />

      <footer className="home-footer">
        {onTrial && profile && <p className="home-trial">{accessLabel(profile)}</p>}
        {onTrial && (
          <Link
            to="/choose-plan?earlyPayment=1"
            className="home-early-payment"
            data-testid="home-early-payment"
          >
            Premium-ის შეძენა ვადის ამოწურვამდე
          </Link>
        )}
        <p className="muted home-meta">
          {entitlementStatusUnavailable
            ? 'გეგმისა და გადახდის სტატუსი სერვერზე ვერ მოწმდება'
            : verifiedPlanLabel}
          {(entitlementStatusUnavailable || verifiedPlanLabel) && ' · '}
          {!entitlementStatusUnavailable &&
            entitlement?.source !== 'inactive' &&
            profile?.subscription_plan &&
            planName(profile.subscription_plan)}
          {!entitlementStatusUnavailable &&
            entitlement?.source !== 'inactive' &&
            profile?.subscription_plan &&
            ' · '}
          {routeSourceLabel(source)}
        </p>
        <SupportButton />
        {/* Android gets the install block above; this keeps iPhone/iPad instructions. */}
        <InstallAppButton platforms={['ios']} />
        {signOutError && <p role="alert">{signOutError}</p>}
        <button type="button" className="home-signout" onClick={() => void handleSignOut()}>
          გასვლა
        </button>
        <TermsFooterLink />
      </footer>
    </div>
  )
}

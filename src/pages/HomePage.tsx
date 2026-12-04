import { Link, Navigate } from 'react-router-dom'
import { useState } from 'react'

import { AppBrand } from '@/components/AppBrand'
import { TermsFooterLink } from '@/components/TermsFooterLink'
import { OfflineMaterialsSection } from '@/components/OfflineMaterialsSection'
import '@/styles/home-page.css'
import { useAuth } from '@/context/AuthContext'
import { SupportButton } from '@/components/support/SupportLinks'
import { HomeMenu } from '@/components/HomeMenu'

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
  const trialExpiresAt = entitlement?.source === 'trial' ? entitlement.trialExpiresAt : undefined
  const onTrial =
    entitlement?.source === 'trial' &&
    (profile?.subscription_status === 'trial' ||
      profile?.subscription_status === 'expired' ||
      profile?.subscription_status === 'cancelled') &&
    hasAccess
  const verifiedPlanLabel =
    entitlement?.source === 'paid' || entitlement?.source === 'legacy'
      ? accessLabel(profile)
      : onTrial
        ? accessLabel(profile, trialExpiresAt)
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
        <button type="button" className="logout-button" onClick={() => void handleSignOut()}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M10 17l5-5-5-5M15 12H3" />
            <path d="M12 3h7a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-7" />
          </svg>
          გასვლა
        </button>
      </div>
    )
  }

  if (!hasAccess) return <Navigate to="/choose-plan" replace />

  return (
    <div className={`page home-page home-page--preview home-page--${layoutMode}`}>
      <header className="home-header home-header--preview">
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
        <HomeMenu
          label="მენიუ"
          offlineContent={
            <OfflineMaterialsSection
              routes={visibleRoutes}
              openOnMount
              showInstallButtonWhenUnavailable
            />
          }
        />
      </header>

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

      <footer className="home-footer">
        {onTrial && profile && <p className="home-trial">{accessLabel(profile, trialExpiresAt)}</p>}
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
        {signOutError && <p role="alert">{signOutError}</p>}
        <button type="button" className="logout-button" onClick={() => void handleSignOut()}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M10 17l5-5-5-5M15 12H3" />
            <path d="M12 3h7a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-7" />
          </svg>
          გასვლა
        </button>
        <TermsFooterLink />
      </footer>
    </div>
  )
}

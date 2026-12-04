import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, Navigate, Route, Routes, useNavigate, useParams } from 'react-router-dom'
import { AppBrand } from '@/components/AppBrand'
import { HomeMenu } from '@/components/HomeMenu'
import { PreviewDemoConnectionStatusBanner } from '@/components/PreviewDemoConnectionStatusBanner'
import { TermsFooterLink } from '@/components/TermsFooterLink'
import { OfflineMaterialsSection } from '@/components/OfflineMaterialsSection'
import '@/styles/home-page.css'
import { getOfflineMapSource } from '@/lib/offline-map-config'
import { LoginView } from '@/pages/LoginPage'
import { RegisterPage } from '@/pages/RegisterPage'
import '@/pages/profile-page.css'
import { ExamDriveSession } from '@/components/ExamDriveSession'
import { selectableRoutes } from '@/data/selectable-routes'
import { TELAVI_ROUTES_FALLBACK } from '@/data/telavi-routes'
import type { PlanFeatures } from '@/lib/plan-features'
import { hasSavedExamForSlug } from '@/lib/exam-persistence'
import { PreviewGpsDemoPanel } from '@/components/PreviewGpsDemoPanel'
import { createPreviewGpsSource } from '@/lib/preview-gps-source'
import type { PreviewDemoControls } from '@/components/ExamDriveSession'

const DEMO_SCOPE = 'preview-demo-user'
// The demo never loads third-party (OSM) tiles, so it hides the basemap - unless CityRoute's
// own offline tile host is configured, in which case it shows those tiles (Stage 4 test bed).
const DEMO_HIDE_BASEMAP = getOfflineMapSource() === null
const DEMO_FEATURES: PlanFeatures = {
  routeAudio: true,
  mapNav: true,
  errorPanel: true,
  canSwitchViews: true,
}

function PreviewDemoHomePage() {
  const routes = selectableRoutes(TELAVI_ROUTES_FALLBACK)

  return (
    <div className="page home-page">
      <header className="home-header home-header--demo">
        <AppBrand />
        <p className="tag" role="status">DEMO · ადგილობრივი მონაცემები · სინთეზური მომხმარებელი</p>
        <HomeMenu
          demo
          label="მენიუ"
          offlineContent={
            <OfflineMaterialsSection
              routes={routes}
              openOnMount
              showInstallButtonWhenUnavailable
            />
          }
        />
      </header>

      <div className="route-list" data-testid="demo-route-list">
        {routes.map((route, index) => (
          <Link
            key={route.id}
            to={`/preview-demo/route/${route.slug}`}
            className={`route-card route-card--${index + 1}`}
            data-testid={`demo-route-card-${route.slug}`}
          >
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
        <p className="muted home-meta">Demo progress is stored only in this browser.</p>
        <Link to="/preview-demo/login" className="tag" data-testid="demo-login-preview-link">
          DEMO · შესვლის გვერდი
        </Link>
        <TermsFooterLink />
      </footer>
    </div>
  )
}

/** The real Login screen with demo handlers — nothing signs in or touches the backend. */
function PreviewDemoLoginPage() {
  const demoSignIn = useCallback(async () => DEMO_LOGIN_MESSAGE, [])
  return (
    <>
      <LoginView
        signIn={demoSignIn}
        signInWithGoogle={demoSignIn}
        persistCredentials={false}
      />
      <Link to="/preview-demo" className="tag demo-login-back" data-testid="demo-login-back">
        ← DEMO მარშრუტები
      </Link>
    </>
  )
}

function PreviewDemoRegistrationPage() {
  return (
    <>
      <RegisterPage demo />
      <Link to="/preview-demo" className="tag demo-login-back" data-testid="demo-register-back">
        ← DEMO მარშრუტები
      </Link>
    </>
  )
}

function PreviewDemoProfilePage() {
  return (
    <main className="page profile-page" data-testid="demo-profile-page">
      <div className="profile-page__top">
        <Link className="profile-page__back" to="/preview-demo">
          ← DEMO მარშრუტები
        </Link>
      </div>
      <section className="profile-card" aria-labelledby="demo-profile-title">
        <p className="profile-card__eyebrow">DEMO · ადგილობრივი მონაცემები</p>
        <h1 id="demo-profile-title">ჩემი პროფილი</h1>
        <section className="profile-section" aria-labelledby="demo-profile-info-title">
          <h2 id="demo-profile-info-title">ანგარიშის ინფორმაცია</h2>
          <p>DEMO რეჟიმში რეალური ანგარიშის მონაცემები არ იტვირთება.</p>
        </section>
        <p className="home-menu__notice" role="status">
          ეს მხოლოდ ვიზუალური გადახედვაა. პროფილის მონაცემები, პაროლის შეცვლა და გამოწერა არ იცვლება.
        </p>
      </section>
    </main>
  )
}

const DEMO_LOGIN_MESSAGE = 'DEMO: ეს მხოლოდ გადახედვაა — შესვლა არ სრულდება.'

function PreviewDemoRoutePage() {
  const { slug } = useParams<{ slug: string }>()
  const navigate = useNavigate()
  const route = useMemo(
    () => selectableRoutes(TELAVI_ROUTES_FALLBACK).find((item) => item.slug === slug),
    [slug],
  )
  const [navPhase, setNavPhase] = useState<'preview' | 'active' | 'summary'>(() =>
    slug && hasSavedExamForSlug(slug, route?.name_ka, DEMO_SCOPE) ? 'active' : 'preview',
  )
  const [demoControls, setDemoControls] = useState<PreviewDemoControls | null>(null)
  const demoGpsSource = useMemo(() => createPreviewGpsSource(), [slug])
  const receiveDemoControls = useCallback(
    (controls: PreviewDemoControls | null) => setDemoControls(controls),
    [],
  )
  const resumeDriving = Boolean(
    slug && hasSavedExamForSlug(slug, route?.name_ka, DEMO_SCOPE) && navPhase !== 'summary',
  )
  // Keep the route/map shell mounted through Summary so finish does not kick the user off the map.
  const driving = navPhase === 'active' || navPhase === 'summary' || resumeDriving

  useEffect(() => {
    if (!slug || navPhase === 'summary') return
    if (hasSavedExamForSlug(slug, route?.name_ka, DEMO_SCOPE) && navPhase !== 'active') {
      setNavPhase('active')
    }
  }, [slug, route?.name_ka, navPhase])

  if (!route) return <Navigate to="/preview-demo" replace />

  return (
    <div
      className={`route-page route-page--exam${driving ? ' route-page--driving' : ''}${navPhase === 'summary' ? ' route-page--summary' : ''}`}
    >
      <PreviewGpsDemoPanel
        route={route}
        routes={selectableRoutes(TELAVI_ROUTES_FALLBACK)}
        controls={demoControls}
        source={demoGpsSource}
      />
      {navPhase === 'preview' && !resumeDriving && (
        <div className="route-toolbar">
          <Link to="/preview-demo" className="ghost">
            ← მარშრუტები
          </Link>
          <div className="toolbar-title">
            <strong>{route.name_ka}</strong>
            {route.license_category && (
              <span className="tag tag--category">
                {route.license_category === 'B' && '🚗 B'}
                {route.license_category === 'C' && '🚛 C'}
                {route.license_category === 'C,D' && '🚛🚌 C+D'}
              </span>
            )}
          </div>
          <span className="tag tag--exam">DEMO</span>
        </div>
      )}

      <ExamDriveSession
        route={route}
        onPhaseChange={setNavPhase}
        onReturnToMenu={() => navigate('/preview-demo', { replace: true })}
        persistenceScope={DEMO_SCOPE}
        previewGpsSource={demoGpsSource}
        onPreviewDemoControls={receiveDemoControls}
        offlineMaps={DEMO_HIDE_BASEMAP}
        planFeaturesOverride={DEMO_FEATURES}
        debugPanels={false}
      />
    </div>
  )
}

export function PreviewDemoRoutes() {
  return (
    <>
      <PreviewDemoConnectionStatusBanner />
      <Routes>
        <Route path="/preview-demo" element={<PreviewDemoHomePage />} />
        <Route path="/preview-demo/route/:slug" element={<PreviewDemoRoutePage />} />
        <Route path="/preview-demo/login" element={<PreviewDemoLoginPage />} />
        <Route path="/preview-demo/register" element={<PreviewDemoRegistrationPage />} />
        <Route path="/preview-demo/profile" element={<PreviewDemoProfilePage />} />
        <Route path="*" element={<Navigate to="/preview-demo" replace />} />
      </Routes>
    </>
  )
}

import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import type { Session } from '@supabase/supabase-js'
import { AppBrand } from '@/components/AppBrand'
import { getSupabase, isSupabaseConfigured } from '@/lib/supabase'
import './reset-password.css'

const MIN_PASSWORD_LENGTH = 6
const REDIRECT_TO_LOGIN_DELAY_MS = 1500

function getRecoveryErrorMessage(error: unknown): string {
  const record = typeof error === 'object' && error !== null
    ? error as { code?: unknown; message?: unknown; status?: unknown }
    : null
  const code = typeof record?.code === 'string' ? record.code : ''
  const message = typeof record?.message === 'string' ? record.message : ''

  if (/code.?verifier/i.test(message) || code === 'flow_state_not_found') {
    return 'ბმული ამ ბრაუზერში ვერ მოწმდება. მოითხოვეთ ახალი ბმული და გახსენით ის იმავე ბრაუზერში, ან გამოიყენეთ ელფოსტაში მოცემული აღდგენის ბმული.'
  }
  if (
    record?.status === 0 ||
    /failed to fetch|networkerror|network request failed|load failed|timed? ?out/i.test(message)
  ) {
    return 'ბმულის შემოწმება ვერ მოხერხდა ინტერნეტთან კავშირის გამო. შეამოწმეთ კავშირი და სცადეთ თავიდან.'
  }
  return 'ბმული არასწორია ან ვადაგასულია. გთხოვთ მოითხოვოთ ახალი ბმული.'
}

function getPasswordUpdateErrorMessage(error: unknown): string {
  const record = typeof error === 'object' && error !== null
    ? error as { code?: unknown; message?: unknown; status?: unknown }
    : null
  const code = typeof record?.code === 'string' ? record.code : ''
  const message = typeof record?.message === 'string' ? record.message : ''

  if (code === 'weak_password' || /password.*(weak|short|requirements)/i.test(message)) {
    return 'პაროლი არ აკმაყოფილებს უსაფრთხოების მოთხოვნებს. გამოიყენეთ სულ მცირე 6 სიმბოლო.'
  }
  if (
    record?.status === 0 ||
    /failed to fetch|networkerror|network request failed|load failed|timed? ?out/i.test(message)
  ) {
    return 'პაროლის შეცვლა ვერ მოხერხდა ინტერნეტთან კავშირის გამო. შეამოწმეთ კავშირი და სცადეთ თავიდან.'
  }
  return 'პაროლის შეცვლა ვერ მოხერხდა. გთხოვთ სცადოთ თავიდან.'
}

function clearRecoveryParameters() {
  const url = new URL(window.location.href)
  let changed = false

  for (const key of ['code', 'token_hash', 'type', 'error', 'error_code', 'error_description']) {
    if (url.searchParams.has(key)) {
      url.searchParams.delete(key)
      changed = true
    }
  }

  if (url.hash) {
    const hashParams = new URLSearchParams(url.hash.slice(1))
    if (
      hashParams.has('access_token') ||
      hashParams.has('refresh_token') ||
      hashParams.has('error') ||
      hashParams.has('error_description')
    ) {
      url.hash = ''
      changed = true
    }
  }

  if (changed) {
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`)
  }
}

export function ResetPasswordPage() {
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [checkingRecovery, setCheckingRecovery] = useState(true)
  const [hasRecoverySession, setHasRecoverySession] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)
  const navigate = useNavigate()

  useEffect(() => {
    let active = true

    if (!isSupabaseConfigured) {
      setError('Supabase არ არის კონფიგურირებული')
      setCheckingRecovery(false)
      return
    }

    const supabase = getSupabase()
    const auth = supabase.auth
    const initialUrl = new URL(window.location.href)
    const code = initialUrl.searchParams.get('code')
    const tokenHash = initialUrl.searchParams.get('token_hash')
    const queryType = initialUrl.searchParams.get('type')
    const hashParams = new URLSearchParams(initialUrl.hash.slice(1))
    const hasImplicitTokens = hashParams.has('access_token') && hashParams.has('refresh_token')
    const isImplicitRecovery = hasImplicitTokens && hashParams.get('type') === 'recovery'
    const callbackError =
      initialUrl.searchParams.get('error_description') ??
      initialUrl.searchParams.get('error') ??
      hashParams.get('error_description') ??
      hashParams.get('error')

    const { data: { subscription } } = auth.onAuthStateChange((event, session) => {
      if (active && event === 'PASSWORD_RECOVERY' && session) {
        setHasRecoverySession(true)
      }
    })

    async function establishRecoverySession() {
      try {
        if (callbackError) {
          throw new Error('invalid_recovery_link')
        }

        let session: Session | null = null
        if (tokenHash) {
          if (queryType !== 'recovery') {
            throw new Error('invalid_recovery_link')
          }

          const { data, error: verifyError } = await auth.verifyOtp({
            token_hash: tokenHash,
            type: 'recovery',
          })
          if (verifyError) throw verifyError
          session = data.session
        } else {
          if (hasImplicitTokens && !isImplicitRecovery) {
            throw new Error('invalid_recovery_link')
          }

          const { error: initializationError } = await auth.initialize()
          if (initializationError) throw initializationError

          const { data, error: sessionError } = await auth.getSession()
          if (sessionError) throw sessionError
          session = data.session

          if (code && new URL(window.location.href).searchParams.has('code')) {
            throw new Error('recovery_code_verifier_missing')
          }
          if (isImplicitRecovery && window.location.hash) {
            throw new Error('invalid_recovery_link')
          }
        }

        if (!session) throw new Error('invalid_recovery_link')
        if (active) setHasRecoverySession(true)
      } catch (verificationError) {
        if (active) setError(getRecoveryErrorMessage(verificationError))
      } finally {
        clearRecoveryParameters()
        if (active) setCheckingRecovery(false)
      }
    }

    void establishRecoverySession()

    return () => {
      active = false
      subscription.unsubscribe()
    }
  }, [])

  useEffect(() => {
    if (!success) return
    const timeoutId = window.setTimeout(
      () => navigate('/login', { replace: true }),
      REDIRECT_TO_LOGIN_DELAY_MS,
    )
    return () => window.clearTimeout(timeoutId)
  }, [navigate, success])

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)

    if (!password || !confirmPassword) {
      setError('გთხოვთ შეავსოთ ორივე ველი')
      return
    }
    if (password.length < MIN_PASSWORD_LENGTH) {
      setError('პაროლი უნდა იყოს მინიმუმ 6 სიმბოლო')
      return
    }
    if (password !== confirmPassword) {
      setError('პაროლები არ ემთხვევა')
      return
    }
    if (!hasRecoverySession) {
      setError('პაროლის შესაცვლელად საჭიროა მოქმედი აღდგენის ბმული')
      return
    }
    if (!isSupabaseConfigured) {
      setError('Supabase არ არის კონფიგურირებული')
      return
    }

    setSubmitting(true)
    try {
      const supabase = getSupabase()
      const { error: updateError } = await supabase.auth.updateUser({ password })
      if (updateError) {
        setError(getPasswordUpdateErrorMessage(updateError))
        return
      }

      const { error: signOutError } = await supabase.auth.signOut({ scope: 'local' })
      if (signOutError) {
        console.error('Could not clear the local recovery session:', signOutError)
      }
      setSuccess(true)
    } catch (updateError) {
      setError(getPasswordUpdateErrorMessage(updateError))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="page center auth-page cr-scroll-page">
      <div className="auth-brand">
        <AppBrand centered />
      </div>
      <div className="auth-card">
        {checkingRecovery ? (
          <>
            <h1>ბმულის შემოწმება</h1>
            <p className="muted" role="status">გთხოვთ დაელოდოთ...</p>
          </>
        ) : success ? (
          <div className="reset-password__message">
            <div className="reset-password__success-icon" aria-hidden="true">✓</div>
            <h1>პაროლი შეიცვალა</h1>
            <p className="muted" role="status">
              თქვენი პაროლი წარმატებით განახლდა. შესვლის გვერდზე გადამისამართება...
            </p>
          </div>
        ) : hasRecoverySession ? (
          <>
            <h1>ახალი პაროლი</h1>
            <p className="muted">შეიყვანეთ და დაადასტურეთ ახალი პაროლი</p>
            <form onSubmit={onSubmit} className="form">
              <label className="reset-password__label">
                ახალი პაროლი
                <span className="reset-password__password-field">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={MIN_PASSWORD_LENGTH}
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    autoComplete="new-password"
                    placeholder="მინიმუმ 6 სიმბოლო"
                  />
                  <button
                    type="button"
                    className="reset-password__toggle"
                    onClick={() => setShowPassword((visible) => !visible)}
                    aria-label={showPassword ? 'პაროლის დამალვა' : 'პაროლის ჩვენება'}
                    aria-pressed={showPassword}
                  >
                    {showPassword ? 'დამალვა' : 'ჩვენება'}
                  </button>
                </span>
              </label>
              <label className="reset-password__label">
                დაადასტურეთ ახალი პაროლი
                <span className="reset-password__password-field">
                  <input
                    type={showConfirmPassword ? 'text' : 'password'}
                    required
                    minLength={MIN_PASSWORD_LENGTH}
                    value={confirmPassword}
                    onChange={(event) => setConfirmPassword(event.target.value)}
                    autoComplete="new-password"
                    placeholder="გაიმეორეთ პაროლი"
                  />
                  <button
                    type="button"
                    className="reset-password__toggle"
                    onClick={() => setShowConfirmPassword((visible) => !visible)}
                    aria-label={showConfirmPassword ? 'პაროლის დამალვა' : 'პაროლის ჩვენება'}
                    aria-pressed={showConfirmPassword}
                  >
                    {showConfirmPassword ? 'დამალვა' : 'ჩვენება'}
                  </button>
                </span>
              </label>
              {error && <p className="error-text" role="alert">{error}</p>}
              <button type="submit" className="primary" disabled={submitting}>
                {submitting ? 'ინახება...' : 'პაროლის შენახვა'}
              </button>
            </form>
          </>
        ) : (
          <>
            <h1>ბმულის შეცდომა</h1>
            <p className="error-text" role="alert">
              {error ?? 'ბმული არასწორია ან ვადაგასულია. გთხოვთ მოითხოვოთ ახალი ბმული.'}
            </p>
            <p className="reset-password__links">
              <Link to="/forgot-password">← პაროლის აღდგენის ხელახლა მოთხოვნა</Link>
            </p>
          </>
        )}
      </div>
    </div>
  )
}

import { FormEvent, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '@/context/AuthContext'
import './profile-page.css'

const MIN_PASSWORD_LENGTH = 6

export function ProfilePage() {
  const { user, profile, entitlement, entitlementStatusUnavailable } = useAuth()
  const [oldPassword, setOldPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showOldPassword, setShowOldPassword] = useState(false)
  const [showNewPassword, setShowNewPassword] = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)
  const [oldPasswordTouched, setOldPasswordTouched] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [submitError, setSubmitError] = useState<string | null>(null)

  const oldPasswordError = oldPasswordTouched && !oldPassword.trim()
    ? 'შეიყვანეთ ძველი პაროლი.'
    : null
  const newPasswordError = newPassword.length > 0 && newPassword.length < MIN_PASSWORD_LENGTH
    ? `ახალი პაროლი უნდა შეიცავდეს მინიმუმ ${MIN_PASSWORD_LENGTH} სიმბოლოს.`
    : newPassword.length >= MIN_PASSWORD_LENGTH && newPassword === oldPassword
      ? 'ახალი პაროლი ძველი პაროლისგან განსხვავებული უნდა იყოს.'
      : null
  const passwordsMatch = confirmPassword.length > 0 && newPassword === confirmPassword
  const confirmPasswordError = confirmPassword.length > 0 && !passwordsMatch
    ? 'ახალი პაროლები ერთმანეთს არ ემთხვევა.'
    : null
  const formIsValid =
    Boolean(oldPassword.trim()) &&
    newPassword.length >= MIN_PASSWORD_LENGTH &&
    newPassword !== oldPassword &&
    passwordsMatch
  const metadataFullName = readMetadataString(user?.user_metadata, 'full_name')
  const metadataFirstName = readMetadataString(user?.user_metadata, 'first_name')
  const metadataLastName = readMetadataString(user?.user_metadata, 'last_name')
  const metadataName = [metadataFirstName, metadataLastName].filter(Boolean).join(' ')
  const fullName =
    profile?.full_name?.trim() ||
    metadataFullName ||
    metadataName ||
    readMetadataString(user?.user_metadata, 'name')
  const phone =
    profile?.phone?.trim() ||
    (typeof user?.phone === 'string' && user.phone.trim()) ||
    readMetadataString(user?.user_metadata, 'phone')
  const city = profile?.city?.trim() || readMetadataString(user?.user_metadata, 'city')
  const registrationDate = formatDate(user?.created_at || profile?.created_at)
  const emailVerificationStatus = user
    ? user.email_confirmed_at
      ? 'დადასტურებულია'
      : 'დაუდასტურებელი'
    : 'ინფორმაცია მიუწვდომელია'
  const phoneVerificationStatus = user
    ? user.phone_confirmed_at
      ? 'დადასტურებულია'
      : 'დაუდასტურებელი'
    : 'ინფორმაცია მიუწვდომელია'
  const subscriptionStatus = entitlementStatusUnavailable || !entitlement
    ? 'ინფორმაცია მიუწვდომელია'
    : entitlement.source === 'paid' || entitlement.source === 'legacy'
      ? 'Premium'
      : entitlement.source === 'trial'
        ? 'Free · საცდელი პერიოდი'
        : 'Free'
  const subscriptionExpiration = profile?.subscription_expires_at
    ? formatDate(profile.subscription_expires_at) ?? 'თარიღი მიუწვდომელია'
    : 'თარიღი მითითებული არ არის'

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSubmitError(null)
    setMessage(null)
    if (!formIsValid) {
      setSubmitError('შეამოწმეთ პაროლის ველები და მოთხოვნები.')
      return
    }

    setMessage('პაროლის შეცვლა ჯერ სერვერთან არ არის დაკავშირებული — ცვლილება არ შესრულებულა.')
  }

  function clearFeedback() {
    setMessage(null)
    setSubmitError(null)
  }

  return (
    <main className="page profile-page">
      <div className="profile-page__top">
        <Link className="profile-page__back" to="/">← მთავარ მენიუში</Link>
      </div>
      <section className="profile-card" aria-labelledby="profile-title">
        <p className="profile-card__eyebrow">ანგარიშის მართვა</p>
        <h1 id="profile-title">ჩემი პროფილი</h1>
        <section className="profile-section" aria-labelledby="profile-info-title">
          <h2 id="profile-info-title">ანგარიშის ინფორმაცია</h2>
          <dl className="profile-info">
            <InfoRow label="სახელი და გვარი" value={fullName} />
            <InfoRow label="ტელეფონი" value={phone} />
            <InfoRow label="ელფოსტა" value={user?.email} />
            <InfoRow label="ქალაქი" value={city} />
            <InfoRow label="რეგისტრაციის თარიღი" value={registrationDate} />
          </dl>
        </section>

        <section className="profile-section" aria-labelledby="profile-security-title">
          <h2 id="profile-security-title">ანგარიშის უსაფრთხოება</h2>
          <dl className="profile-info profile-info--security">
            <InfoRow label="ელფოსტის დადასტურება" value={emailVerificationStatus} />
            <InfoRow label="ტელეფონის დადასტურება" value={phoneVerificationStatus} />
          </dl>
          <div className="profile-password" aria-labelledby="profile-password-title">
            <h3 id="profile-password-title">პაროლის შეცვლა</h3>
            <p className="profile-password__description">
              ახალი პაროლი უნდა შეიცავდეს მინიმუმ {MIN_PASSWORD_LENGTH} სიმბოლოს და განსხვავდებოდეს ძველი პაროლისგან.
            </p>
            <form className="profile-password__form" onSubmit={handleSubmit} noValidate>
              <PasswordField
                id="old-password"
                label="ძველი პაროლი"
                value={oldPassword}
                visible={showOldPassword}
                onChange={(value) => {
                  setOldPassword(value)
                  clearFeedback()
                }}
                onBlur={() => setOldPasswordTouched(true)}
                onToggle={() => setShowOldPassword((visible) => !visible)}
                toggleLabel={showOldPassword ? 'ძველი პაროლის დამალვა' : 'ძველი პაროლის ჩვენება'}
                autoComplete="current-password"
                error={oldPasswordError}
              />
              <PasswordField
                id="new-password"
                label="ახალი პაროლი"
                value={newPassword}
                visible={showNewPassword}
                onChange={(value) => {
                  setNewPassword(value)
                  clearFeedback()
                }}
                onToggle={() => setShowNewPassword((visible) => !visible)}
                toggleLabel={showNewPassword ? 'ახალი პაროლის დამალვა' : 'ახალი პაროლის ჩვენება'}
                autoComplete="new-password"
                error={newPasswordError}
                hint={newPassword.length === 0 ? `მინიმუმ ${MIN_PASSWORD_LENGTH} სიმბოლო` : undefined}
              />
              <PasswordField
                id="confirm-new-password"
                label="გაიმეორე ახალი პაროლი"
                value={confirmPassword}
                visible={showConfirmPassword}
                onChange={(value) => {
                  setConfirmPassword(value)
                  clearFeedback()
                }}
                onToggle={() => setShowConfirmPassword((visible) => !visible)}
                toggleLabel={showConfirmPassword ? 'გამეორებული პაროლის დამალვა' : 'გამეორებული პაროლის ჩვენება'}
                autoComplete="new-password"
                error={confirmPasswordError}
                match={passwordsMatch}
              />
              {submitError && <p className="profile-password__error" role="alert">{submitError}</p>}
              <button type="submit" className="profile-password__submit" disabled={!formIsValid}>
                პაროლის შეცვლა
              </button>
            </form>
            {message && <p className="profile-password__notice" role="status">{message}</p>}
          </div>
        </section>

        <section className="profile-section" aria-labelledby="profile-subscription-title">
          <h2 id="profile-subscription-title">ჩემი გამოწერა</h2>
          <dl className="profile-info">
            <InfoRow label="მიმდინარე სტატუსი" value={subscriptionStatus} />
            <InfoRow label="გამოწერის ვადა" value={subscriptionExpiration} />
          </dl>
          <Link className="profile-premium-button" to="/choose-plan">
            Premium-ის გააქტიურება
          </Link>
        </section>
      </section>
    </main>
  )
}

function InfoRow({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <div className="profile-info__row">
      <dt>{label}</dt>
      <dd>{value?.trim() || 'მონაცემი არ არის მითითებული'}</dd>
    </div>
  )
}

function readMetadataString(metadata: unknown, key: string): string | null {
  if (!metadata || typeof metadata !== 'object') return null
  const value = Reflect.get(metadata, key)
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function formatDate(value: string | undefined): string | null {
  if (!value) return null
  const timestamp = new Date(value)
  if (!Number.isFinite(timestamp.getTime())) return null
  return new Intl.DateTimeFormat('ka-GE', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  }).format(timestamp)
}

type PasswordFieldProps = {
  id: string
  label: string
  value: string
  visible: boolean
  onChange: (value: string) => void
  onToggle: () => void
  toggleLabel: string
  autoComplete: 'current-password' | 'new-password'
  onBlur?: () => void
  error?: string | null
  hint?: string
  match?: boolean
}

function PasswordField({
  id,
  label,
  value,
  visible,
  onChange,
  onToggle,
  toggleLabel,
  autoComplete,
  onBlur,
  error,
  hint,
  match,
}: PasswordFieldProps) {
  const feedback = error
    ? <span className="profile-password__field-feedback is-error" role="alert">{error}</span>
    : match
      ? <span className="profile-password__field-feedback is-match" role="status">პაროლები ემთხვევა</span>
      : hint
        ? <span className="profile-password__field-feedback">{hint}</span>
        : null

  return (
    <div className="profile-password__field">
      <label htmlFor={id}>{label}</label>
      <div className="profile-password__control">
        <input
          id={id}
          type={visible ? 'text' : 'password'}
          value={value}
          autoComplete={autoComplete}
          required
          aria-invalid={Boolean(error)}
          onChange={(event) => onChange(event.currentTarget.value)}
          onBlur={onBlur}
        />
        <button type="button" className="profile-password__toggle" aria-label={toggleLabel} onClick={onToggle}>
          {visible ? 'დამალვა' : 'ჩვენება'}
        </button>
      </div>
      {feedback}
    </div>
  )
}

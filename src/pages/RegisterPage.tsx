import { FormEvent, KeyboardEvent, ClipboardEvent, useEffect, useRef, useState } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { AppBrand } from '@/components/AppBrand'
import { TermsConsent } from '@/components/TermsConsent'
import { useOptionalAuth } from '@/context/AuthContext'
import './register-page.css'

const TERMS_REQUIRED_MESSAGE = 'გასაგრძელებლად დაეთანხმეთ წესებსა და პირობებს.'
const PASSWORD_MIN_LENGTH = 6
const OTP_LENGTH = 6
const RESEND_DELAY_SECONDS = 60
const DEMO_OTP_CODE = '123456'
const PERSON_NAME_PATTERN = /^[A-Za-z\u10D0-\u10FA\u1C90-\u1CBA]+(?: [A-Za-z\u10D0-\u10FA\u1C90-\u1CBA]+)*$/

const instructorCities = [
  'რუსთავი',
  'თელავი',
  'გორი',
  'ახალციხე',
  'საჩხერე',
  'ქუთაისი',
  'ოზურგეთი',
  'ფოთი',
  'ბათუმი',
  'ზუგდიდი',
] as const

type InstructorCity = (typeof instructorCities)[number]
type RegistrationStage = 'form' | 'method' | 'otp' | 'complete'
type ConfirmationMethod = 'email' | 'phone'

type RegistrationForm = {
  firstName: string
  lastName: string
  phone: string
  city: string
  email: string
  password: string
  confirmPassword: string
}

type InstructorRegistrationRecord = {
  firstName: string
  lastName: string
  phone: string
  city: InstructorCity
  email: string
}

const emptyForm: RegistrationForm = {
  firstName: '',
  lastName: '',
  phone: '',
  city: '',
  email: '',
  password: '',
  confirmPassword: '',
}

function isInstructorCity(value: string): value is InstructorCity {
  return instructorCities.some((city) => city === value)
}

function normalizePersonName(value: string): string {
  return value.trim().replace(/\s+/g, ' ')
}

function validatePersonName(value: string, label: 'სახელი' | 'გვარი'): string | null {
  const normalized = normalizePersonName(value)
  if (!normalized) return `შეიყვანეთ ${label}.`
  if (!PERSON_NAME_PATTERN.test(normalized)) {
    return `${label} უნდა შეიცავდეს მხოლოდ ქართულ ან ინგლისურ ასოებს.`
  }
  if (normalized.replace(/ /g, '').length < 4) {
    return `${label} უნდა შეიცავდეს მინიმუმ 4 ასოს.`
  }
  return null
}

function validateNames(firstName: string, lastName: string): string | null {
  return validatePersonName(firstName, 'სახელი') ?? validatePersonName(lastName, 'გვარი')
}

function createEmptyOtp(): string[] {
  return Array.from({ length: OTP_LENGTH }, () => '')
}

function validateRegistration(form: RegistrationForm): string | null {
  const nameError = validateNames(form.firstName, form.lastName)
  if (nameError) return nameError

  const normalizedPhone = form.phone.trim().replace(/[\s()-]/g, '')
  if (!/^(?:\+?995)?5\d{8}$/.test(normalizedPhone)) {
    return 'შეიყვანეთ სწორი ქართული მობილურის ნომერი, მაგალითად +995 5XX XX XX XX.'
  }
  if (!isInstructorCity(form.city)) return 'აირჩიეთ ქალაქი სიიდან.'
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
    return 'შეიყვანეთ სწორი ელფოსტა.'
  }
  if (form.password.length < PASSWORD_MIN_LENGTH) {
    return `პაროლი უნდა შეიცავდეს მინიმუმ ${PASSWORD_MIN_LENGTH} სიმბოლოს.`
  }
  if (form.password !== form.confirmPassword) return 'პაროლები ერთმანეთს არ ემთხვევა.'
  return null
}

function normalizeGeorgianPhone(value: string): string {
  const digits = value.replace(/\D/g, '')
  return `+${digits.startsWith('995') ? digits : `995${digits}`}`
}

export function RegisterPage({ demo = false }: { demo?: boolean } = {}) {
  const auth = useOptionalAuth()
  const user = demo ? null : auth?.user ?? null
  const loading = demo ? false : auth?.loading ?? true
  const signUp = demo
    ? async () => ({ status: 'sent' as const })
    : auth?.signUp
  const verifySignupOtp = demo
    ? async (_email: string, token: string) =>
        token === DEMO_OTP_CODE ? null : 'DEMO კოდი არასწორია. გამოიყენეთ 123456.'
    : auth?.verifySignupOtp
  const resendSignupOtp = demo ? async () => null : auth?.resendSignupOtp
  const [form, setForm] = useState<RegistrationForm>(emptyForm)
  const [registration, setRegistration] = useState<InstructorRegistrationRecord | null>(null)
  const [stage, setStage] = useState<RegistrationStage>('form')
  const [confirmationMethod, setConfirmationMethod] = useState<ConfirmationMethod | null>(null)
  const [otp, setOtp] = useState<string[]>(createEmptyOtp)
  const [countdown, setCountdown] = useState(0)
  const [busyAction, setBusyAction] = useState<'send' | 'verify' | 'resend' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [googleMessage, setGoogleMessage] = useState<string | null>(null)
  const [termsAccepted, setTermsAccepted] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)
  const otpInputs = useRef<Array<HTMLInputElement | null>>([])

  useEffect(() => {
    if (stage !== 'otp' || countdown <= 0) return
    const timer = window.setTimeout(() => {
      setCountdown((current) => Math.max(0, current - 1))
    }, 1000)
    return () => window.clearTimeout(timer)
  }, [stage, countdown])

  if (loading) {
    return (
      <div className="page center auth-page cr-scroll-page register-page">
        <div className="auth-brand">
          <AppBrand centered />
        </div>
        <div className="auth-card">
          <p className="muted">იტვირთება...</p>
        </div>
      </div>
    )
  }

  if (user && stage !== 'complete' && busyAction !== 'verify') return <Navigate to="/" replace />

  function updateField(field: keyof RegistrationForm, value: string) {
    setForm((current) => ({ ...current, [field]: value }))
    setError(null)
  }

  function handleFormSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    setGoogleMessage(null)

    if (!termsAccepted) {
      setError(TERMS_REQUIRED_MESSAGE)
      return
    }

    const normalizedForm = {
      ...form,
      firstName: normalizePersonName(form.firstName),
      lastName: normalizePersonName(form.lastName),
    }
    if (
      normalizedForm.firstName !== form.firstName ||
      normalizedForm.lastName !== form.lastName
    ) {
      setForm(normalizedForm)
    }

    const validationError = validateRegistration(normalizedForm)
    if (validationError) {
      setError(validationError)
      return
    }

    if (!isInstructorCity(normalizedForm.city)) {
      setError('აირჩიეთ ქალაქი სიიდან.')
      return
    }

    setRegistration({
      firstName: normalizedForm.firstName,
      lastName: normalizedForm.lastName,
      phone: normalizeGeorgianPhone(normalizedForm.phone),
      city: normalizedForm.city,
      email: normalizedForm.email.trim().toLowerCase(),
    })
    setStage('method')
  }

  async function handleMethodContinue() {
    if (!confirmationMethod) {
      setError('აირჩიეთ დადასტურების ერთი მეთოდი.')
      return
    }
    if (confirmationMethod !== 'email') {
      setError('ამჟამად ხელმისაწვდომია მხოლოდ ელფოსტით დადასტურება.')
      return
    }
    if (!registration) {
      setError('რეგისტრაციის მონაცემები ვერ მოიძებნა. შეავსეთ ფორმა თავიდან.')
      return
    }
    const nameError = validateNames(registration.firstName, registration.lastName)
    if (nameError) {
      setForm((current) => ({
        ...current,
        firstName: normalizePersonName(registration.firstName),
        lastName: normalizePersonName(registration.lastName),
      }))
      setError(nameError)
      setStage('form')
      return
    }
    if (!signUp) {
      setError('რეგისტრაციის სერვისი მიუწვდომელია. სცადეთ მოგვიანებით.')
      return
    }

    setError(null)
    setBusyAction('send')
    try {
      const result = await signUp(registration.email, form.password, {
        first_name: registration.firstName,
        last_name: registration.lastName,
        phone: registration.phone,
        city: registration.city,
      })
      if (result.status === 'duplicate') {
        setError('ეს ელფოსტა უკვე გამოყენებულია.')
        return
      }
      if (result.status === 'error') {
        setError(result.message)
        return
      }
      setOtp(createEmptyOtp())
      setCountdown(RESEND_DELAY_SECONDS)
      setStage('otp')
    } catch {
      setError('რეგისტრაციის კოდის გაგზავნა ვერ მოხერხდა. სცადეთ მოგვიანებით.')
    } finally {
      setBusyAction(null)
    }
  }

  async function handleOtpSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const otpCode = otp.join('')
    if (!new RegExp(`^\\d{${OTP_LENGTH}}$`).test(otpCode)) {
      setError('შეიყვანეთ 6-ნიშნა კოდი.')
      return
    }
    if (!registration) {
      setError('რეგისტრაციის მონაცემები ვერ მოიძებნა. შეავსეთ ფორმა თავიდან.')
      return
    }
    if (!verifySignupOtp) {
      setError('კოდის შემოწმების სერვისი მიუწვდომელია. სცადეთ მოგვიანებით.')
      return
    }

    setError(null)
    setBusyAction('verify')
    try {
      const verificationError = await verifySignupOtp(registration.email, otpCode)
      if (verificationError) {
        setError(verificationError)
        return
      }
      setStage('complete')
    } catch {
      setError('კოდის შემოწმება ვერ მოხერხდა. სცადეთ მოგვიანებით.')
    } finally {
      setBusyAction(null)
    }
  }

  async function handleResendOtp() {
    if (!registration) {
      setError('რეგისტრაციის მონაცემები ვერ მოიძებნა. შეავსეთ ფორმა თავიდან.')
      return
    }
    if (!resendSignupOtp) {
      setError('კოდის ხელახლა გაგზავნის სერვისი მიუწვდომელია.')
      return
    }
    setError(null)
    setCountdown(RESEND_DELAY_SECONDS)
    setBusyAction('resend')
    try {
      const resendError = await resendSignupOtp(registration.email)
      if (resendError) {
        setError(resendError)
        return
      }
      setOtp(createEmptyOtp())
    } catch {
      setError('კოდის ხელახლა გაგზავნა ვერ მოხერხდა. სცადეთ მოგვიანებით.')
    } finally {
      setBusyAction(null)
    }
  }

  function handleOtpChange(index: number, value: string) {
    const digits = value.replace(/\D/g, '')
    if (digits.length > 1) {
      distributeOtpDigits(index, digits)
      return
    }

    const digit = digits.slice(0, 1)
    const nextOtp = [...otp]
    nextOtp[index] = digit
    setOtp(nextOtp)
    setError(null)
    if (digit && index < OTP_LENGTH - 1) otpInputs.current[index + 1]?.focus()
  }

  function distributeOtpDigits(index: number, digits: string) {
    const startIndex = digits.length >= OTP_LENGTH ? 0 : index
    const nextOtp = [...otp]
    const digitCount = Math.min(digits.length, OTP_LENGTH - startIndex)
    for (let offset = 0; offset < digitCount; offset += 1) {
      nextOtp[startIndex + offset] = digits.charAt(offset)
    }
    setOtp(nextOtp)
    setError(null)
    otpInputs.current[Math.min(startIndex + digitCount, OTP_LENGTH - 1)]?.focus()
  }

  function handleOtpKeyDown(index: number, event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== 'Backspace') return
    event.preventDefault()
    const targetIndex = otp[index] ? index : index - 1
    if (targetIndex < 0) return
    const nextOtp = [...otp]
    nextOtp[targetIndex] = ''
    setOtp(nextOtp)
    setError(null)
    otpInputs.current[targetIndex]?.focus()
  }

  function handleOtpPaste(index: number, event: ClipboardEvent<HTMLInputElement>) {
    event.preventDefault()
    const digits = event.clipboardData.getData('text').replace(/\D/g, '')
    if (!digits) return
    distributeOtpDigits(index, digits)
  }

  const target = confirmationMethod === 'email' ? registration?.email : registration?.phone
  const loginPath = demo ? '/preview-demo/login' : '/login'
  const homePath = demo ? '/preview-demo' : '/'

  return (
    <div className="page center auth-page cr-scroll-page register-page">
      <div className="auth-brand">
        <AppBrand centered />
      </div>
      <section className="auth-card register-card" aria-labelledby="register-title">
        {stage === 'form' && (
          <>
            <h1 id="register-title">ინსტრუქტორის რეგისტრაცია</h1>
            <p className="muted">
              12-საათიანი საცდელი წვდომა · შეავსეთ მონაცემები და აირჩიეთ დადასტურების მეთოდი
            </p>
            <form onSubmit={handleFormSubmit} className="form register-form" noValidate>
              <label>
                სახელი
                <input
                  required
                  autoComplete="given-name"
                  value={form.firstName}
                  onChange={(event) => updateField('firstName', event.currentTarget.value)}
                  onBlur={(event) => updateField('firstName', normalizePersonName(event.currentTarget.value))}
                  placeholder="შეიყვანეთ სახელი"
                />
              </label>
              <label>
                გვარი
                <input
                  required
                  autoComplete="family-name"
                  value={form.lastName}
                  onChange={(event) => updateField('lastName', event.currentTarget.value)}
                  onBlur={(event) => updateField('lastName', normalizePersonName(event.currentTarget.value))}
                  placeholder="შეიყვანეთ გვარი"
                />
              </label>
              <label>
                მობილურის ნომერი
                <input
                  required
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  value={form.phone}
                  onChange={(event) => updateField('phone', event.currentTarget.value)}
                  placeholder="+995 5XX XX XX XX"
                />
              </label>
              <label>
                ქალაქი
                <select
                  required
                  value={form.city}
                  onChange={(event) => updateField('city', event.currentTarget.value)}
                >
                  <option value="">აირჩიეთ ქალაქი</option>
                  {instructorCities.map((city) => (
                    <option key={city} value={city}>
                      {city}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                ელფოსტა
                <input
                  required
                  type="email"
                  autoComplete="email"
                  value={form.email}
                  onChange={(event) => updateField('email', event.currentTarget.value)}
                  placeholder="მაგალითი@email.com"
                />
              </label>
              <div className="register-password-field">
                <label htmlFor="register-password">პაროლი</label>
                <span className="register-password-control">
                  <input
                    id="register-password"
                    required
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={form.password}
                    onChange={(event) => updateField('password', event.currentTarget.value)}
                    aria-describedby="register-password-hint"
                  />
                  <button
                    type="button"
                    className="register-password-toggle"
                    aria-label={showPassword ? 'პაროლის დამალვა' : 'პაროლის ჩვენება'}
                    onClick={() => setShowPassword((visible) => !visible)}
                  >
                    {showPassword ? 'დამალვა' : 'ჩვენება'}
                  </button>
                </span>
                <span id="register-password-hint" className="register-field-hint">
                  მინიმუმ {PASSWORD_MIN_LENGTH} სიმბოლო
                </span>
              </div>
              <div className="register-password-field">
                <label htmlFor="register-confirm-password">პაროლის გამეორება</label>
                <span className="register-password-control">
                  <input
                    id="register-confirm-password"
                    required
                    type={showConfirmPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={form.confirmPassword}
                    onChange={(event) => updateField('confirmPassword', event.currentTarget.value)}
                  />
                  <button
                    type="button"
                    className="register-password-toggle"
                    aria-label={showConfirmPassword ? 'გამეორებული პაროლის დამალვა' : 'გამეორებული პაროლის ჩვენება'}
                    onClick={() => setShowConfirmPassword((visible) => !visible)}
                  >
                    {showConfirmPassword ? 'დამალვა' : 'ჩვენება'}
                  </button>
                </span>
                {form.confirmPassword && (
                  <span
                    className={`register-field-hint ${form.password === form.confirmPassword ? 'is-valid' : 'is-invalid'}`}
                    aria-live="polite"
                  >
                    {form.password === form.confirmPassword ? 'პაროლები ემთხვევა' : 'პაროლები არ ემთხვევა'}
                  </span>
                )}
              </div>
              <TermsConsent
                accepted={termsAccepted}
                onAcceptedChange={(accepted) => {
                  setTermsAccepted(accepted)
                  if (accepted && error === TERMS_REQUIRED_MESSAGE) setError(null)
                }}
              />
              {error && <p className="error-text" role="alert">{error}</p>}
              <button type="submit" className="primary" disabled={!termsAccepted}>
                შემდეგი ნაბიჯი
              </button>
            </form>

            <div className="auth-google-divider" role="separator">
              <span>ან</span>
            </div>
            <button
              type="button"
              className="auth-google"
              disabled={!termsAccepted}
              onClick={() => {
                setGoogleMessage(
                  'ელფოსტის უსაფრთხო არჩევა ჯერ არ არის ჩართული. არსებული Google OAuth ავტორიზაციას ან ანგარიშის შექმნას იწყებს, ამიტომ ის აქ არ გაეშვება.',
                )
              }}
            >
              <GoogleMark />
              Google-ით ელფოსტის შევსება
            </button>
            {googleMessage && <p className="register-info" role="status">{googleMessage}</p>}
            <p className="muted">
              უკვე გაქვს ანგარიში? <Link to={loginPath}>შესვლა</Link>
            </p>
          </>
        )}

        {stage === 'method' && (
          <div className="register-stage">
            <p className="register-step">ნაბიჯი 2 / 3</p>
            <h1 id="register-title">დადასტურების მეთოდი</h1>
            <p className="muted">აირჩიეთ ერთი მეთოდი 6-ნიშნა კოდის მისაღებად.</p>
            <div className="register-info" role="note">
              {demo
                ? `DEMO რეჟიმი: ელფოსტა არ იგზავნება. გამოიყენეთ კოდი ${DEMO_OTP_CODE}.`
                : 'ელფოსტის კოდი Supabase Auth-ით გაიგზავნება. SMS დადასტურება ჯერ ხელმისაწვდომი არ არის.'}
            </div>
            <div className="register-method-options">
              <button
                type="button"
                className={`register-method ${confirmationMethod === 'email' ? 'is-selected' : ''}`}
                aria-pressed={confirmationMethod === 'email'}
                onClick={() => {
                  setConfirmationMethod('email')
                  setError(null)
                }}
              >
                <span className="register-method-icon" aria-hidden="true">📧</span>
                <span>
                  <strong>ელფოსტით დადასტურება</strong>
                  <small>6-ნიშნა კოდი ელფოსტაზე</small>
                </span>
              </button>
              <button
                type="button"
                className="register-method is-disabled"
                disabled
                aria-disabled="true"
                aria-pressed={confirmationMethod === 'phone'}
              >
                <span className="register-method-icon" aria-hidden="true">📱</span>
                <span>
                  <strong>მობილურის ნომრით დადასტურება</strong>
                  <small>SMS დადასტურება — ხელმისაწვდომი იქნება მომავალ ეტაპზე</small>
                </span>
              </button>
            </div>
            {error && <p className="error-text" role="alert">{error}</p>}
            <button
              type="button"
              className="primary"
              disabled={busyAction !== null}
              onClick={() => void handleMethodContinue()}
            >
              {busyAction === 'send' ? 'იგზავნება...' : 'კოდის გაგზავნა და გაგრძელება'}
            </button>
            <button
              type="button"
              className="ghost register-back"
              disabled={busyAction !== null}
              onClick={() => {
                setError(null)
                setStage('form')
              }}
            >
              ფორმის შეცვლა
            </button>
          </div>
        )}

        {stage === 'otp' && (
          <div className="register-stage">
            <p className="register-step">ნაბიჯი 3 / 3</p>
            <h1 id="register-title">შეიყვანეთ კოდი</h1>
            <p className="muted">
              კოდი გამოგზავნილია ელფოსტაზე:
              <strong className="register-target"> {target}</strong>
            </p>
            {demo && (
              <div className="register-info" role="note">
                DEMO კოდი: <strong>{DEMO_OTP_CODE}</strong>. რეალური ელფოსტა არ იგზავნება.
              </div>
            )}
            <form className="register-otp-form" onSubmit={handleOtpSubmit} noValidate>
              <div className="register-otp-inputs" role="group" aria-label="6-ნიშნა დადასტურების კოდი">
                {Array.from({ length: OTP_LENGTH }, (_, index) => (
                  <input
                    key={index}
                    ref={(element) => { otpInputs.current[index] = element }}
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]"
                    autoComplete={index === 0 ? 'one-time-code' : 'off'}
                    maxLength={OTP_LENGTH}
                    value={otp[index]}
                    aria-label={`კოდის ციფრი ${index + 1}`}
                    disabled={busyAction !== null}
                    onChange={(event) => handleOtpChange(index, event.currentTarget.value)}
                    onKeyDown={(event) => handleOtpKeyDown(index, event)}
                    onPaste={(event) => handleOtpPaste(index, event)}
                  />
                ))}
              </div>
              {error && <p className="error-text" role="alert">{error}</p>}
              <button type="submit" className="primary" disabled={busyAction !== null}>
                {busyAction === 'verify' ? 'მოწმდება...' : 'კოდის დადასტურება'}
              </button>
            </form>
            <p className="register-countdown" aria-live="polite">
              {countdown > 0
                ? `კოდის ხელახლა გაგზავნა შეგიძლიათ ${String(Math.floor(countdown / 60)).padStart(2, '0')}:${String(countdown % 60).padStart(2, '0')}-ში`
                : 'კოდის ხელახლა გაგზავნა უკვე შეგიძლიათ'}
            </p>
            <button
              type="button"
              className="ghost register-resend"
              disabled={countdown > 0 || busyAction !== null}
              onClick={() => void handleResendOtp()}
            >
              {busyAction === 'resend' ? 'იგზავნება...' : 'კოდის ხელახლა გაგზავნა'}
            </button>
            <button
              type="button"
              className="ghost register-back"
              disabled={busyAction !== null}
              onClick={() => {
                setError(null)
                setOtp(createEmptyOtp())
                setStage('method')
              }}
            >
              დადასტურების მეთოდის შეცვლა
            </button>
          </div>
        )}

        {stage === 'complete' && (
          <div className="register-stage register-complete">
            <span className="register-complete-icon" aria-hidden="true">✓</span>
            <h1 id="register-title">{demo ? 'DEMO ეტაპი დასრულდა' : 'რეგისტრაცია დასრულდა'}</h1>
            <p className="register-success" role="status">
              {demo
                ? 'ეს იყო მხოლოდ ვიზუალური preview: ელფოსტა არ დადასტურებულა და ანგარიში არ შექმნილა.'
                : 'ელფოსტა დადასტურდა და ანგარიში შეიქმნა. შეგიძლიათ CityRoute-ის გამოყენება.'}
            </p>
            <Link className="primary register-home-link" to={homePath}>
              {demo ? 'DEMO მარშრუტებზე დაბრუნება' : 'აპლიკაციაში გადასვლა'}
            </Link>
            <p className="muted">
              უკვე გაქვს ანგარიში? <Link to={loginPath}>შესვლა</Link>
            </p>
          </div>
        )}
      </section>
    </div>
  )
}

function GoogleMark() {
  return (
    <svg className="auth-google__icon" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.1H42V20H24v8h11.3C33.7 32.7 29.3 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.1 8 3l5.7-5.7C34.2 6.1 29.4 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.7-.4-3.9z" />
      <path fill="#FF3D00" d="M6.3 14.7 12.9 19.5C14.7 15.1 19 12 24 12c3.1 0 5.8 1.1 8 3l5.7-5.7C34.2 6.1 29.4 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 10-2 13.6-5.2l-6.3-5.3C29.2 35.1 26.7 36 24 36c-5.3 0-9.7-3.4-11.3-8.1l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.1H42V20H24v8h11.3c-.8 2.2-2.2 4.1-4.1 5.5l.1.1 6.3 5.3C39.2 37.3 44 32 44 24c0-1.3-.1-2.7-.4-3.9z" />
    </svg>
  )
}

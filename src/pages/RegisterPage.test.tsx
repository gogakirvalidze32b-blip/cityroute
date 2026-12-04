import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RegisterPage } from './RegisterPage'

type MockSignUpResult =
  | { status: 'sent' }
  | { status: 'duplicate' }
  | { status: 'error'; message: string }

type MockRegistrationMetadata = {
  first_name: string
  last_name: string
  phone: string
  city: string
}

const state = vi.hoisted(() => ({
  user: null,
  loading: false,
  signUp: vi.fn(async (
    _email: string,
    _password: string,
    _metadata: MockRegistrationMetadata,
  ): Promise<MockSignUpResult> => ({ status: 'sent' })),
  verifySignupOtp: vi.fn(async (_email: string, _token: string) => null),
  resendSignupOtp: vi.fn(async (_email: string) => null),
  signInWithGoogle: vi.fn(async () => null),
}))

vi.mock('@/context/AuthContext', () => ({
  useAuth: () => state,
  useOptionalAuth: () => state,
}))

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

function renderPage() {
  return render(
    <MemoryRouter>
      <RegisterPage />
    </MemoryRouter>,
  )
}

function acceptTerms() {
  fireEvent.click(screen.getByText('წესებსა და პირობებს'))
  fireEvent.click(screen.getByRole('button', { name: 'წავიკითხე' }))
  fireEvent.click(screen.getByTestId('terms-consent'))
}

function fillValidForm() {
  fireEvent.change(screen.getByLabelText('სახელი'), { target: { value: 'ნინო' } })
  fireEvent.change(screen.getByLabelText('გვარი'), { target: { value: 'ბერიძე' } })
  fireEvent.change(screen.getByLabelText('მობილურის ნომერი'), { target: { value: '+995 555 12 34 56' } })
  fireEvent.change(screen.getByRole('combobox', { name: 'ქალაქი' }), { target: { value: 'რუსთავი' } })
  fireEvent.change(screen.getByLabelText('ელფოსტა'), { target: { value: 'nino@example.ge' } })
  const passwords = document.querySelectorAll<HTMLInputElement>('input[autocomplete="new-password"]')
  fireEvent.change(passwords[0], { target: { value: 'secret1' } })
  fireEvent.change(passwords[1], { target: { value: 'secret1' } })
}

function advanceToMethod() {
  acceptTerms()
  fillValidForm()
  fireEvent.click(screen.getByRole('button', { name: 'შემდეგი ნაბიჯი' }))
}

async function advanceToEmailOtp() {
  advanceToMethod()
  fireEvent.click(screen.getByRole('button', { name: /ელფოსტით დადასტურება/ }))
  fireEvent.click(screen.getByRole('button', { name: 'კოდის გაგზავნა და გაგრძელება' }))
  await screen.findByRole('heading', { name: 'შეიყვანეთ კოდი' })
}

describe('Instructor registration frontend flow', () => {
  beforeEach(() => {
    state.user = null
    state.loading = false
    state.signUp.mockClear()
    state.verifySignupOtp.mockClear()
    state.resendSignupOtp.mockClear()
    state.signInWithGoogle.mockClear()
    state.signUp.mockResolvedValue({ status: 'sent' })
    state.verifySignupOtp.mockResolvedValue(null)
    state.resendSignupOtp.mockResolvedValue(null)
  })

  it('renders the required fields in the specified order and exact city choices', () => {
    renderPage()

    const form = screen.getByRole('button', { name: 'შემდეგი ნაბიჯი' }).closest('form')!
    const fieldLabels = Array.from(form.querySelectorAll('label:not(.terms-consent)')).map((label) =>
      Array.from(label.childNodes).find((node) => node.nodeType === Node.TEXT_NODE)?.textContent?.trim(),
    )
    expect(fieldLabels).toEqual([
      'სახელი',
      'გვარი',
      'მობილურის ნომერი',
      'ქალაქი',
      'ელფოსტა',
      'პაროლი',
      'პაროლის გამეორება',
    ])

    const citySelect = screen.getByRole('combobox', { name: 'ქალაქი' }) as HTMLSelectElement
    expect(Array.from(citySelect.options).slice(1).map((option) => option.textContent)).toEqual([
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
    ])
    expect(screen.getByLabelText('სახელი')).toBeRequired()
    expect(screen.getByLabelText('გვარი')).toBeRequired()
    expect(screen.getByLabelText('მობილურის ნომერი')).toBeRequired()
    expect(citySelect).toBeRequired()
    expect(screen.getByLabelText('ელფოსტა')).toBeRequired()
  })

  it('offers password visibility controls and live match feedback', () => {
    renderPage()
    const [password, confirmPassword] = Array.from(
      document.querySelectorAll<HTMLInputElement>('input[autocomplete="new-password"]'),
    )

    expect(password.type).toBe('password')
    fireEvent.click(screen.getByRole('button', { name: 'პაროლის ჩვენება' }))
    expect(password.type).toBe('text')

    fireEvent.change(password, { target: { value: 'secret1' } })
    fireEvent.change(confirmPassword, { target: { value: 'different' } })
    expect(screen.getByText('პაროლები არ ემთხვევა')).toBeTruthy()
    fireEvent.change(confirmPassword, { target: { value: 'secret1' } })
    expect(screen.getByText('პაროლები ემთხვევა')).toBeTruthy()
  })

  it('requires consent and validates mobile number and password rules before continuing', () => {
    renderPage()
    expect(screen.getByRole('button', { name: 'შემდეგი ნაბიჯი' })).toBeDisabled()

    acceptTerms()
    fillValidForm()
    fireEvent.change(screen.getByLabelText('მობილურის ნომერი'), { target: { value: '12345' } })
    fireEvent.click(screen.getByRole('button', { name: 'შემდეგი ნაბიჯი' }))
    expect(screen.getByRole('alert').textContent).toContain('სწორი ქართული მობილურის ნომერი')
    expect(screen.queryByText('დადასტურების მეთოდი')).toBeNull()

    fireEvent.change(screen.getByLabelText('მობილურის ნომერი'), { target: { value: '+995 555 12 34 56' } })
    fireEvent.change(screen.getByRole('combobox', { name: 'ქალაქი' }), { target: { value: 'თბილისი' } })
    fireEvent.click(screen.getByRole('button', { name: 'შემდეგი ნაბიჯი' }))
    expect(screen.getByRole('alert').textContent).toContain('აირჩიეთ ქალაქი')

    fireEvent.change(screen.getByRole('combobox', { name: 'ქალაქი' }), { target: { value: 'რუსთავი' } })
    fireEvent.change(screen.getByLabelText('ელფოსტა'), { target: { value: 'invalid-email' } })
    fireEvent.click(screen.getByRole('button', { name: 'შემდეგი ნაბიჯი' }))
    expect(screen.getByRole('alert').textContent).toContain('სწორი ელფოსტა')

    fireEvent.change(screen.getByLabelText('ელფოსტა'), { target: { value: 'nino@example.ge' } })
    const passwords = document.querySelectorAll<HTMLInputElement>('input[autocomplete="new-password"]')
    fireEvent.change(passwords[0], { target: { value: 'short' } })
    fireEvent.change(passwords[1], { target: { value: 'mismatch' } })
    fireEvent.click(screen.getByRole('button', { name: 'შემდეგი ნაბიჯი' }))
    expect(screen.getByRole('alert').textContent).toContain('მინიმუმ 6 სიმბოლოს')

    fireEvent.change(passwords[0], { target: { value: 'secret1' } })
    fireEvent.change(passwords[1], { target: { value: 'different' } })
    fireEvent.click(screen.getByRole('button', { name: 'შემდეგი ნაბიჯი' }))
    expect(screen.getByRole('alert').textContent).toContain('პაროლები ერთმანეთს არ ემთხვევა')
  })

  it('requires real Georgian or English names with at least four letters and normalizes spaces', () => {
    renderPage()
    acceptTerms()
    fillValidForm()
    const firstName = screen.getByLabelText('სახელი')
    const lastName = screen.getByLabelText('გვარი')
    const nextButton = screen.getByRole('button', { name: 'შემდეგი ნაბიჯი' })

    fireEvent.change(firstName, { target: { value: '   ' } })
    fireEvent.click(nextButton)
    expect(screen.getByRole('alert').textContent).toContain('შეიყვანეთ სახელი')

    fireEvent.change(firstName, { target: { value: 'ანა' } })
    fireEvent.click(nextButton)
    expect(screen.getByRole('alert').textContent).toContain('სახელი უნდა შეიცავდეს მინიმუმ 4 ასოს')

    fireEvent.change(firstName, { target: { value: 'N1no' } })
    fireEvent.click(nextButton)
    expect(screen.getByRole('alert').textContent).toContain('მხოლოდ ქართულ ან ინგლისურ ასოებს')

    fireEvent.change(firstName, { target: { value: '  John   Alan  ' } })
    fireEvent.blur(firstName)
    expect(firstName).toHaveValue('John Alan')
    fireEvent.change(lastName, { target: { value: 'ლია' } })
    fireEvent.click(nextButton)
    expect(screen.getByRole('alert').textContent).toContain('გვარი უნდა შეიცავდეს მინიმუმ 4 ასოს')

    fireEvent.change(lastName, { target: { value: 'Smith' } })
    fireEvent.click(nextButton)
    expect(screen.getByText('დადასტურების მეთოდი')).toBeTruthy()
  })

  it('keeps Google email prefill informational and never starts the existing OAuth flow', () => {
    renderPage()
    acceptTerms()
    fireEvent.click(screen.getByRole('button', { name: 'Google-ით ელფოსტის შევსება' }))

    expect(screen.getByRole('status').textContent).toContain('ავტორიზაციას ან ანგარიშის შექმნას იწყებს')
    expect(state.signInWithGoogle).not.toHaveBeenCalled()
    expect(screen.getByLabelText('ელფოსტა')).toHaveValue('')
  })

  it('sends registration metadata to Supabase and only completes after OTP verification', async () => {
    renderPage()
    await advanceToEmailOtp()

    expect(screen.getByRole('heading', { name: 'შეიყვანეთ კოდი' })).toBeTruthy()
    expect(screen.queryByText(/დემო რეჟიმი/)).toBeNull()
    expect(state.signUp).toHaveBeenCalledWith('nino@example.ge', 'secret1', {
      first_name: 'ნინო',
      last_name: 'ბერიძე',
      phone: '+995555123456',
      city: 'რუსთავი',
    })
    expect(screen.getAllByRole('textbox', { name: /კოდის ციფრი/ })).toHaveLength(6)
    expect(screen.getByRole('button', { name: 'კოდის ხელახლა გაგზავნა' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'კოდის დადასტურება' }))
    expect(screen.getByRole('alert').textContent).toContain('6-ნიშნა კოდი')

    for (let index = 0; index < 6; index += 1) {
      fireEvent.change(screen.getByLabelText(`კოდის ციფრი ${index + 1}`), { target: { value: String(index + 1) } })
    }
    state.verifySignupOtp.mockResolvedValueOnce('კოდი არასწორია ან ვადაგასულია.')
    fireEvent.click(screen.getByRole('button', { name: 'კოდის დადასტურება' }))
    await screen.findByRole('alert')
    expect(screen.queryByRole('heading', { name: 'რეგისტრაცია დასრულდა' })).toBeNull()
    expect(state.verifySignupOtp).toHaveBeenCalledWith('nino@example.ge', '123456')

    fireEvent.click(screen.getByRole('button', { name: 'კოდის დადასტურება' }))
    await screen.findByRole('heading', { name: 'რეგისტრაცია დასრულდა' })
    expect(screen.getByRole('status').textContent).toContain('ელფოსტა დადასტურდა')
    expect(state.verifySignupOtp).toHaveBeenCalledTimes(2)
    expect(state.signInWithGoogle).not.toHaveBeenCalled()
  })

  it('distributes pasted and mobile OTP codes, accepts digits only, and moves correctly on Backspace', async () => {
    renderPage()
    await advanceToEmailOtp()
    const inputs = screen.getAllByRole('textbox', { name: /კოდის ციფრი/ }) as HTMLInputElement[]

    fireEvent.paste(inputs[0], {
      clipboardData: { getData: () => '48a2-731' },
    })
    expect(inputs.map((input) => input.value).join('')).toBe('482731')
    expect(document.activeElement).toBe(inputs[5])

    fireEvent.keyDown(inputs[5], { key: 'Backspace' })
    expect(inputs.map((input) => input.value).join('')).toBe('48273')
    fireEvent.keyDown(inputs[5], { key: 'Backspace' })
    expect(inputs.map((input) => input.value).join('')).toBe('4827')
    expect(document.activeElement).toBe(inputs[4])

    fireEvent.change(inputs[0], { target: { value: '482731' } })
    expect(inputs.map((input) => input.value).join('')).toBe('482731')
  })

  it('does not open the OTP screen when signup fails or the email is already registered', async () => {
    renderPage()
    advanceToMethod()

    state.signUp.mockResolvedValueOnce({
      status: 'error',
      message: 'რეგისტრაციის კოდის გაგზავნა ვერ მოხერხდა.',
    })
    fireEvent.click(screen.getByRole('button', { name: /ელფოსტით დადასტურება/ }))
    fireEvent.click(screen.getByRole('button', { name: 'კოდის გაგზავნა და გაგრძელება' }))
    await screen.findByRole('alert')
    expect(screen.queryByRole('heading', { name: 'შეიყვანეთ კოდი' })).toBeNull()

    state.signUp.mockResolvedValueOnce({ status: 'duplicate' })
    fireEvent.click(screen.getByRole('button', { name: 'კოდის გაგზავნა და გაგრძელება' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('ეს ელფოსტა უკვე გამოყენებულია.')
    expect(screen.queryByRole('heading', { name: 'შეიყვანეთ კოდი' })).toBeNull()
    expect(state.verifySignupOtp).not.toHaveBeenCalled()
  })

  it('resends through Supabase only after the cooldown and restarts it on success', async () => {
    vi.useFakeTimers()
    renderPage()
    advanceToMethod()
    fireEvent.click(screen.getByRole('button', { name: /ელფოსტით დადასტურება/ }))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'კოდის გაგზავნა და გაგრძელება' }))
      await Promise.resolve()
    })
    expect(screen.getByRole('heading', { name: 'შეიყვანეთ კოდი' })).toBeTruthy()
    const resend = screen.getByRole('button', { name: 'კოდის ხელახლა გაგზავნა' })
    expect(resend).toBeDisabled()

    for (let second = 0; second < 60; second += 1) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000)
      })
    }
    expect(resend).toBeEnabled()
    await act(async () => {
      fireEvent.click(resend)
      await Promise.resolve()
    })
    expect(resend).toBeDisabled()
    expect(screen.getByText(/01:00-ში/)).toBeTruthy()
    expect(state.resendSignupOtp).toHaveBeenCalledWith('nino@example.ge')
  })

  it('keeps SMS unavailable until a real SMS verification flow is implemented', () => {
    renderPage()
    advanceToMethod()
    const smsOption = screen.getByRole('button', { name: /მობილურის ნომრით დადასტურება/ })
    expect(smsOption).toBeDisabled()
  })

  it('keeps the existing login link available', () => {
    renderPage()
    expect(screen.getByRole('link', { name: 'შესვლა' })).toHaveAttribute('href', '/login')
  })
})

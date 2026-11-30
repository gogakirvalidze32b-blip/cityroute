// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ResetPasswordPage } from './ResetPasswordPage'

const { auth } = vi.hoisted(() => ({
  auth: {
    initialize: vi.fn(),
    getSession: vi.fn(),
    onAuthStateChange: vi.fn(),
    verifyOtp: vi.fn(),
    updateUser: vi.fn(),
    signOut: vi.fn(),
  },
}))

vi.mock('@/lib/supabase', () => ({
  getSupabase: () => ({ auth }),
  isSupabaseConfigured: true,
}))

const session = {
  access_token: 'access-token',
  refresh_token: 'refresh-token',
  user: { id: 'user-id' },
}

function LocationProbe() {
  const location = useLocation()
  return <span data-testid="current-path">{location.pathname}</span>
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/reset-password']}>
      <ResetPasswordPage />
      <LocationProbe />
    </MemoryRouter>,
  )
}

function setBrowserUrl(url: string) {
  window.history.replaceState({}, '', url)
}

describe('ResetPasswordPage', () => {
  beforeEach(() => {
    setBrowserUrl('/reset-password?code=valid-code')
    auth.initialize.mockReset()
    auth.initialize.mockImplementation(async () => {
      const url = new URL(window.location.href)
      url.searchParams.delete('code')
      window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`)
      return { error: null }
    })
    auth.getSession.mockReset().mockResolvedValue({ data: { session }, error: null })
    auth.onAuthStateChange.mockReset().mockReturnValue({
      data: { subscription: { unsubscribe: vi.fn() } },
    })
    auth.verifyOtp.mockReset().mockResolvedValue({ data: { session }, error: null })
    auth.updateUser.mockReset().mockResolvedValue({ error: null })
    auth.signOut.mockReset().mockResolvedValue({ error: null })
  })

  it('initializes the Supabase PKCE callback before showing the form', async () => {
    renderPage()

    expect(await screen.findByLabelText('ახალი პაროლი')).toBeInTheDocument()
    expect(auth.initialize).toHaveBeenCalledOnce()
    expect(auth.getSession).toHaveBeenCalledOnce()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('explains when a PKCE reset link has no matching browser verifier', async () => {
    auth.initialize.mockResolvedValue({ error: null })
    auth.getSession.mockResolvedValue({ data: { session: null }, error: null })

    renderPage()

    expect(await screen.findByRole('alert')).toHaveTextContent(/იმავე ბრაუზერში/)
    expect(screen.queryByLabelText('ახალი პაროლი')).not.toBeInTheDocument()
  })

  it('verifies a token-hash recovery link and establishes the recovery session', async () => {
    setBrowserUrl('/reset-password?token_hash=one-time-token&type=recovery')

    renderPage()

    expect(await screen.findByLabelText('ახალი პაროლი')).toBeInTheDocument()
    expect(auth.verifyOtp).toHaveBeenCalledWith({
      token_hash: 'one-time-token',
      type: 'recovery',
    })
    expect(auth.initialize).not.toHaveBeenCalled()
    expect(window.location.search).toBe('')
  })

  it('validates required fields, minimum length, and matching passwords', async () => {
    renderPage()
    const newPassword = await screen.findByLabelText('ახალი პაროლი')
    const confirmPassword = screen.getByLabelText('დაადასტურეთ ახალი პაროლი')
    const form = newPassword.closest('form')!

    fireEvent.submit(form)
    expect(await screen.findByRole('alert')).toHaveTextContent('შეავსოთ ორივე ველი')

    fireEvent.change(newPassword, { target: { value: 'short' } })
    fireEvent.change(confirmPassword, { target: { value: 'short' } })
    fireEvent.submit(form)
    expect(await screen.findByRole('alert')).toHaveTextContent('მინიმუმ 6 სიმბოლო')

    fireEvent.change(newPassword, { target: { value: 'secret1' } })
    fireEvent.change(confirmPassword, { target: { value: 'secret2' } })
    fireEvent.submit(form)
    expect(await screen.findByRole('alert')).toHaveTextContent('პაროლები არ ემთხვევა')
    expect(auth.updateUser).not.toHaveBeenCalled()
  })

  it('toggles visibility independently for both password fields', async () => {
    renderPage()
    const newPassword = await screen.findByLabelText('ახალი პაროლი')
    const confirmPassword = screen.getByLabelText('დაადასტურეთ ახალი პაროლი')

    fireEvent.click(screen.getAllByRole('button', { name: 'პაროლის ჩვენება' })[0])
    expect(newPassword).toHaveAttribute('type', 'text')
    expect(confirmPassword).toHaveAttribute('type', 'password')

    fireEvent.click(screen.getByRole('button', { name: 'პაროლის ჩვენება' }))
    expect(confirmPassword).toHaveAttribute('type', 'text')
  })

  it('updates the password, clears the recovery session, and returns to login', async () => {
    renderPage()
    const newPassword = await screen.findByLabelText('ახალი პაროლი')
    const confirmPassword = screen.getByLabelText('დაადასტურეთ ახალი პაროლი')
    fireEvent.change(newPassword, { target: { value: 'secure1' } })
    fireEvent.change(confirmPassword, { target: { value: 'secure1' } })
    fireEvent.submit(newPassword.closest('form')!)

    expect(await screen.findByRole('heading', { name: 'პაროლი შეიცვალა' })).toBeInTheDocument()
    expect(auth.updateUser).toHaveBeenCalledWith({ password: 'secure1' })
    expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' })
    await waitFor(
      () => expect(screen.getByTestId('current-path')).toHaveTextContent('/login'),
      { timeout: 2500 },
    )
  })

  it('shows password-policy failures from Supabase', async () => {
    auth.updateUser.mockResolvedValue({
      error: { code: 'weak_password', message: 'Password is too weak' },
    })
    renderPage()
    const newPassword = await screen.findByLabelText('ახალი პაროლი')
    const confirmPassword = screen.getByLabelText('დაადასტურეთ ახალი პაროლი')
    fireEvent.change(newPassword, { target: { value: 'secure1' } })
    fireEvent.change(confirmPassword, { target: { value: 'secure1' } })
    fireEvent.submit(newPassword.closest('form')!)

    expect(await screen.findByRole('alert')).toHaveTextContent('უსაფრთხოების მოთხოვნებს')
    expect(auth.signOut).not.toHaveBeenCalled()
  })
})

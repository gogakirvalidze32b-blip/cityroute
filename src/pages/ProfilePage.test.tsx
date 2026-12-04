import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ProfilePage } from './ProfilePage'

const authState = vi.hoisted(() => ({
  user: null as null | {
    email: string | null
    phone: string | null
    email_confirmed_at: string | null
    phone_confirmed_at: string | null
    created_at: string
    user_metadata: Record<string, string>
  },
  profile: null as null | {
    full_name: string | null
    phone: string | null
    city: string | null
    created_at: string
    subscription_expires_at: string | null
  },
  entitlement: null as null | { source: 'trial' | 'paid' | 'legacy' | 'inactive' },
  entitlementStatusUnavailable: false,
}))

vi.mock('@/context/AuthContext', () => ({
  useAuth: () => authState,
}))

afterEach(cleanup)

function renderPage() {
  return render(
    <MemoryRouter>
      <ProfilePage />
    </MemoryRouter>,
  )
}

describe('Profile password change UI', () => {
  beforeEach(() => {
    authState.user = {
      email: 'nino@example.ge',
      phone: '+995 555 12 34 56',
      email_confirmed_at: '2025-01-02T00:00:00.000Z',
      phone_confirmed_at: null,
      created_at: '2024-06-15T10:00:00.000Z',
      user_metadata: { city: 'თელავი' },
    }
    authState.profile = {
      full_name: 'ნინო ბერიძე',
      phone: '+995 555 12 34 56',
      city: 'თელავი',
      created_at: '2024-06-15T10:00:00.000Z',
      subscription_expires_at: '2026-12-31T23:59:59.000Z',
    }
    authState.entitlement = { source: 'paid' }
    authState.entitlementStatusUnavailable = false
  })

  it('displays actual account, verification, and subscription data', () => {
    renderPage()

    expect(screen.getByText('ნინო ბერიძე')).toBeTruthy()
    expect(screen.getByText('+995 555 12 34 56')).toBeTruthy()
    expect(screen.getByText('nino@example.ge')).toBeTruthy()
    expect(screen.getByText('თელავი')).toBeTruthy()
    expect(screen.getByText(/2024/)).toBeTruthy()
    expect(screen.getByText('დადასტურებულია')).toBeTruthy()
    expect(screen.getByText('დაუდასტურებელი')).toBeTruthy()
    expect(screen.getByText('Premium')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Premium-ის გააქტიურება' })).toHaveAttribute('href', '/choose-plan')
  })

  it('prefers persisted profile phone and city over auth metadata', () => {
    authState.user = {
      ...authState.user!,
      phone: '+995 599 00 00 00',
      user_metadata: { city: 'ბათუმი' },
    }
    authState.profile = {
      ...authState.profile!,
      phone: '+995 555 12 34 56',
      city: 'თელავი',
    }
    renderPage()

    expect(screen.getByText('+995 555 12 34 56')).toBeTruthy()
    expect(screen.getByText('თელავი')).toBeTruthy()
    expect(screen.queryByText('+995 599 00 00 00')).toBeNull()
    expect(screen.queryByText('ბათუმი')).toBeNull()
  })

  it('does not fabricate missing account or subscription data', () => {
    authState.user = null
    authState.profile = null
    authState.entitlement = null
    authState.entitlementStatusUnavailable = true
    renderPage()

    expect(screen.getAllByText('მონაცემი არ არის მითითებული').length).toBeGreaterThanOrEqual(5)
    expect(screen.getAllByText('ინფორმაცია მიუწვდომელია').length).toBeGreaterThanOrEqual(3)
  })

  it('keeps the password change button disabled until all frontend requirements pass', () => {
    renderPage()
    const button = screen.getByRole('button', { name: 'პაროლის შეცვლა' })
    expect(button).toBeDisabled()

    fireEvent.change(screen.getByLabelText('ძველი პაროლი'), { target: { value: 'old-pass' } })
    fireEvent.change(screen.getByLabelText('ახალი პაროლი'), { target: { value: 'short' } })
    fireEvent.change(screen.getByLabelText('გაიმეორე ახალი პაროლი'), { target: { value: 'short' } })
    expect(button).toBeDisabled()
    expect(screen.getByRole('alert')).toHaveTextContent('მინიმუმ 6 სიმბოლოს')

    fireEvent.change(screen.getByLabelText('ახალი პაროლი'), { target: { value: 'new-pass' } })
    expect(screen.getByRole('alert')).toHaveTextContent('არ ემთხვევა')
    fireEvent.change(screen.getByLabelText('გაიმეორე ახალი პაროლი'), { target: { value: 'new-pass' } })
    expect(screen.getByRole('status')).toHaveTextContent('პაროლები ემთხვევა')
    expect(button).toBeEnabled()
  })

  it('provides independent show/hide controls for all three fields', () => {
    renderPage()
    const fields = [
      ['ძველი პაროლი', 'ძველი პაროლის ჩვენება', 'ძველი პაროლის დამალვა'],
      ['ახალი პაროლი', 'ახალი პაროლის ჩვენება', 'ახალი პაროლის დამალვა'],
      ['გაიმეორე ახალი პაროლი', 'გამეორებული პაროლის ჩვენება', 'გამეორებული პაროლის დამალვა'],
    ] as const

    for (const [label, showLabel, hideLabel] of fields) {
      const input = screen.getByLabelText(label)
      expect(input).toHaveAttribute('type', 'password')
      fireEvent.click(screen.getByRole('button', { name: showLabel }))
      expect(input).toHaveAttribute('type', 'text')
      fireEvent.click(screen.getByRole('button', { name: hideLabel }))
      expect(input).toHaveAttribute('type', 'password')
    }
  })

  it('rejects reusing the old password and does not connect to an auth service', () => {
    renderPage()
    fireEvent.change(screen.getByLabelText('ძველი პაროლი'), { target: { value: 'same-pass' } })
    fireEvent.change(screen.getByLabelText('ახალი პაროლი'), { target: { value: 'same-pass' } })
    fireEvent.change(screen.getByLabelText('გაიმეორე ახალი პაროლი'), { target: { value: 'same-pass' } })

    expect(screen.getByRole('alert')).toHaveTextContent('ძველი პაროლისგან განსხვავებული')
    expect(screen.getByRole('button', { name: 'პაროლის შეცვლა' })).toBeDisabled()
  })

  it('shows a frontend-only notice when a valid form is submitted', () => {
    renderPage()
    fireEvent.change(screen.getByLabelText('ძველი პაროლი'), { target: { value: 'old-pass' } })
    fireEvent.change(screen.getByLabelText('ახალი პაროლი'), { target: { value: 'new-pass' } })
    fireEvent.change(screen.getByLabelText('გაიმეორე ახალი პაროლი'), { target: { value: 'new-pass' } })
    fireEvent.click(screen.getByRole('button', { name: 'პაროლის შეცვლა' }))

    expect(screen.getByText(/ცვლილება არ შესრულებულა/)).toBeTruthy()
  })
})

// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ForgotPasswordPage } from './ForgotPasswordPage'

const { resetPasswordForEmail } = vi.hoisted(() => ({
  resetPasswordForEmail: vi.fn(),
}))

vi.mock('@/lib/supabase', () => ({
  getSupabase: () => ({ auth: { resetPasswordForEmail } }),
  isSupabaseConfigured: true,
}))

describe('ForgotPasswordPage', () => {
  beforeEach(() => {
    resetPasswordForEmail.mockReset().mockResolvedValue({ error: null })
  })

  it('sends recovery emails back to this app’s reset route', async () => {
    render(
      <MemoryRouter>
        <ForgotPasswordPage />
      </MemoryRouter>,
    )

    fireEvent.change(screen.getByLabelText('ელფოსტა'), {
      target: { value: ' person@example.com ' },
    })
    fireEvent.submit(screen.getByLabelText('ელფოსტა').closest('form')!)

    await waitFor(() => {
      expect(resetPasswordForEmail).toHaveBeenCalledWith('person@example.com', {
        redirectTo: `${window.location.origin}/reset-password`,
      })
    })
    expect(await screen.findByRole('heading', { name: 'შეამოწმეთ ელფოსტა' })).toBeInTheDocument()
  })

  it('shows a real request error instead of claiming an email was sent', async () => {
    resetPasswordForEmail.mockResolvedValue({
      error: { message: 'Redirect URL is not allowed' },
    })
    render(
      <MemoryRouter>
        <ForgotPasswordPage />
      </MemoryRouter>,
    )

    fireEvent.change(screen.getByLabelText('ელფოსტა'), {
      target: { value: 'person@example.com' },
    })
    fireEvent.submit(screen.getByLabelText('ელფოსტა').closest('form')!)

    expect(await screen.findByRole('alert')).toHaveTextContent('ელფოსტის გაგზავნა ვერ მოხერხდა')
    expect(screen.queryByRole('heading', { name: 'შეამოწმეთ ელფოსტა' })).not.toBeInTheDocument()
  })
})

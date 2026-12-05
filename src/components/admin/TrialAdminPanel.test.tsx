import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TrialAccessRow } from '@/lib/trial-access-admin'
import { TrialAdminPanel } from './TrialAdminPanel'

const api = vi.hoisted(() => ({
  search: vi.fn(),
  list: vi.fn(),
  set: vi.fn(),
  terminate: vi.fn(),
}))

vi.mock('@/lib/trial-access-admin', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/trial-access-admin')>()),
  adminGetTrialAccess: api.search,
  adminListActiveTrialUsers: api.list,
  adminSetTrialAccess: api.set,
  adminTerminateTrialAccess: api.terminate,
}))

const locked: TrialAccessRow = {
  profileId: 'u-1',
  fullName: 'Nino Beridze',
  email: 'nino@example.ge',
  status: 'LOCKED',
  expiresAt: null,
}

describe('TrialAdminPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    api.search.mockResolvedValue(locked)
    api.list.mockResolvedValue([
      {
        profileId: 'u-active',
        fullName: 'Active Trial User',
        email: 'active@example.ge',
        startedAt: '2026-12-01T10:00:00Z',
        expiresAt: '2026-12-02T10:00:00Z',
      },
    ])
    api.set.mockResolvedValue({ ...locked, status: 'ACTIVE', expiresAt: '2026-12-04T10:00:00Z' })
    api.terminate.mockResolvedValue({
      ...locked,
      status: 'TERMINATED',
      terminationId: 42,
      terminatedAt: '2026-12-03T10:00:00Z',
    })
  })

  it('lists active Trial users and opens the email management form for a selected user', async () => {
    render(<TrialAdminPanel />)
    const activeUser = await screen.findByText('Active Trial User')
    expect(activeUser).toBeInTheDocument()
    expect(screen.getByText('active@example.ge')).toBeInTheDocument()
    expect(api.list).toHaveBeenCalledOnce()

    fireEvent.click(screen.getByRole('button', { name: 'მართვა active@example.ge' }))
    await waitFor(() => expect(api.search).toHaveBeenCalledWith('active@example.ge'))
    expect(screen.getByLabelText('მომხმარებლის ელფოსტა')).toHaveValue('active@example.ge')
  })

  it('searches by e-mail, shows LOCKED by default, and enables a chosen duration', async () => {
    render(<TrialAdminPanel />)
    fireEvent.change(screen.getByLabelText('მომხმარებლის ელფოსტა'), { target: { value: 'nino@example.ge' } })
    fireEvent.click(screen.getByRole('button', { name: 'ძებნა' }))

    const user = await screen.findByLabelText('მომხმარებლის Trial წვდომა')
    expect(user).toHaveTextContent('Nino Beridze')
    expect(user).toHaveTextContent('LOCKED')
    fireEvent.change(within(user).getByLabelText('ხანგრძლივობა'), { target: { value: '3' } })
    fireEvent.click(within(user).getByRole('button', { name: 'Trial-ის ჩართვა' }))

    await waitFor(() => expect(api.set).toHaveBeenCalledWith('nino@example.ge', true, 3))
    expect(await screen.findByRole('status')).toHaveTextContent('Trial წვდომა ჩაირთო 3 დღით')
    expect(user).toHaveTextContent('ACTIVE')
  })

  it('revokes an active trial and shows the expiration date', async () => {
    api.search.mockResolvedValue({
      ...locked,
      status: 'ACTIVE',
      expiresAt: '2026-12-04T10:00:00Z',
    })
    render(<TrialAdminPanel />)
    fireEvent.change(screen.getByLabelText('მომხმარებლის ელფოსტა'), { target: { value: 'nino@example.ge' } })
    fireEvent.click(screen.getByRole('button', { name: 'ძებნა' }))

    const user = await screen.findByLabelText('მომხმარებლის Trial წვდომა')
    expect(user).toHaveTextContent('ACTIVE')
    expect(user).toHaveTextContent(/4 დეკ\. 2026/)
    fireEvent.click(within(user).getByRole('button', { name: 'Trial-ის გამორთვა' }))

    await waitFor(() => expect(api.set).toHaveBeenCalledWith('nino@example.ge', false, 1))
    // The button name and the action match: disabling closes the user's Trial access.
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Trial გამოირთო — მომხმარებლის საცდელი წვდომა დაიხურა.',
    )
    expect(screen.getByRole('status')).not.toHaveTextContent('ჩვეულებრივი Trial')
  })

  it('extends an active Trial by the chosen number of days', async () => {
    api.search.mockResolvedValue({
      ...locked,
      status: 'ACTIVE',
      expiresAt: '2026-12-04T10:00:00Z',
    })
    api.set.mockResolvedValue({ ...locked, status: 'ACTIVE', expiresAt: '2026-12-11T10:00:00Z' })
    render(<TrialAdminPanel />)
    fireEvent.change(screen.getByLabelText('მომხმარებლის ელფოსტა'), { target: { value: 'nino@example.ge' } })
    fireEvent.click(screen.getByRole('button', { name: 'ძებნა' }))

    const user = await screen.findByLabelText('მომხმარებლის Trial წვდომა')
    fireEvent.change(within(user).getByLabelText('ხანგრძლივობა'), { target: { value: '7' } })
    fireEvent.click(within(user).getByRole('button', { name: 'Trial-ის გაგრძელება (+7 დღე)' }))

    await waitFor(() => expect(api.set).toHaveBeenCalledWith('nino@example.ge', true, 7))
    expect(await screen.findByRole('status')).toHaveTextContent('Trial გაგრძელდა 7 დღით.')
    expect(user).toHaveTextContent(/11 დეკ\. 2026/)
  })

  it('requires a reason and explicit confirmation before full Trial termination', async () => {
    api.search.mockResolvedValue({
      ...locked,
      status: 'ACTIVE',
      expiresAt: '2026-12-03T18:05:32Z',
    })
    render(<TrialAdminPanel />)
    fireEvent.change(screen.getByLabelText('მომხმარებლის ელფოსტა'), {
      target: { value: 'nino@example.ge' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'ძებნა' }))

    const user = await screen.findByLabelText('მომხმარებლის Trial წვდომა')
    fireEvent.click(within(user).getByRole('button', { name: 'Terminate Trial' }))
    const dialog = await screen.findByRole('dialog', { name: 'Trial-ის სრულად შეწყვეტა' })
    const confirm = within(dialog).getByRole('button', { name: 'Terminate Trial' })
    expect(confirm).toBeDisabled()

    fireEvent.change(within(dialog).getByLabelText('შეწყვეტის მიზეზი'), {
      target: { value: 'მომხმარებლის მოთხოვნით' },
    })
    expect(confirm).toBeEnabled()
    fireEvent.click(confirm)

    await waitFor(() =>
      expect(api.terminate).toHaveBeenCalledWith('nino@example.ge', 'მომხმარებლის მოთხოვნით'),
    )
    expect(await screen.findByRole('status')).toHaveTextContent('აუდიტის ჩანაწერი #42')
    expect(user).toHaveTextContent('TERMINATED')
    expect(user).toHaveTextContent(/3 დეკ\. 2026/)
    expect(within(user).queryByRole('button', { name: 'Terminate Trial' })).not.toBeInTheDocument()
    expect(within(user).getByRole('button', { name: 'Trial-ის ჩართვა' })).toBeInTheDocument()
    await waitFor(() => expect(api.list).toHaveBeenCalledTimes(2))
  })
})

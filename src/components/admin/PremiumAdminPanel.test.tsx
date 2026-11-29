import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PremiumExtensionAuditRow, PremiumUserRow } from '@/lib/premium-extension-admin'
import { PremiumAdminPanel } from './PremiumAdminPanel'

const DAY = 86_400_000
const iso = (ms: number) => new Date(Date.now() + ms).toISOString()

function user(id: string, over: Partial<PremiumUserRow> = {}): PremiumUserRow {
  return {
    profile_id: `${id}0000000-0000-4000-8000-000000000000`.slice(0, 36), full_name: `User ${id}`, email: `${id}@example.com`,
    subscription_status: 'active', subscription_plan: 'premium', entitlement: 'paid', started_at: iso(-20 * DAY),
    expires_at: iso(20 * DAY), payment_status: 'success', payment_amount: 99, payment_currency: 'GEL', payment_provider: 'bog',
    device_slots: 1, device_limit: 2, devices_in_use: 1, extendable: true, last_extension_at: null, ...over,
  }
}

const expired = user('a', { entitlement: 'expired', expires_at: iso(-2 * DAY), full_name: 'გიორგი' })
const soon = user('b', { expires_at: iso(2 * DAY) })
const later = user('c', { expires_at: iso(40 * DAY) })
const unverified = user('d', { entitlement: 'unverified', payment_status: 'failed', expires_at: iso(10 * DAY) })

const audit: PremiumExtensionAuditRow = {
  id: 1, profile_id: expired.profile_id, profile_email: 'a@example.com', profile_full_name: 'გიორგი', granted_by: 'x',
  granted_by_email: 'cityroute.ge@gmail.com', days: 30, reason: 'Premium expired; approved',
  previous_expires_at: iso(-3 * DAY), new_expires_at: iso(27 * DAY), created_at: iso(-1000),
}

const lib = vi.hoisted(() => ({
  users: vi.fn(async (_search?: string) => [] as unknown[]),
  audit: vi.fn(async (_profileId?: string) => [] as unknown[]),
  extend: vi.fn(async (_id: string, days: number, _reason: string) => ({
    auditId: 9, previousExpiresAt: new Date().toISOString(), newExpiresAt: new Date(Date.now() + days * 86_400_000).toISOString(), days,
  })),
}))

vi.mock('@/lib/premium-extension-admin', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/premium-extension-admin')>()),
  adminListPremiumUsers: lib.users,
  adminListPremiumExtensionAudit: lib.audit,
  adminExtendPremium: lib.extend,
}))

async function renderPanel() {
  render(<PremiumAdminPanel />)
  await waitFor(() => expect(lib.users).toHaveBeenCalled())
  await screen.findByRole('table')
}

function rowsText() {
  return screen.getAllByRole('row').slice(1).map((r) => r.textContent ?? '')
}

describe('PremiumAdminPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    lib.users.mockResolvedValue([later, unverified, soon, expired])
    lib.audit.mockResolvedValue([audit])
  })

  it('loads without writing, sorts by nearest expiry, and shows real dates, devices and payment', async () => {
    await renderPanel()
    expect(lib.extend).not.toHaveBeenCalled()
    const rows = rowsText()
    expect(rows[0]).toContain('a@example.com')
    expect(rows[1]).toContain('b@example.com')
    expect(rows[rows.length - 1]).toContain('c@example.com')
    expect(rows[0]).toMatch(/ვადაგასული/)
    expect(rows[0]).toMatch(/2 დღის წინ/)
    expect(rows[1]).toMatch(/≤3 დღე/)
    expect(rows[1]).toContain('99 ₾')
    expect(rows[1]).toContain('1 / 2')
  })

  it('filters by expiry window with counts, searches by e-mail or name, and re-sorts', async () => {
    await renderPanel()
    fireEvent.click(screen.getByRole('button', { name: /ვადაგასული/ }))
    expect(rowsText()).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: /3 დღეში/ }))
    expect(rowsText().join()).toContain('b@example.com')
    expect(rowsText()).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: /^ყველა/ }))
    fireEvent.change(screen.getByLabelText('ძებნა ელფოსტით ან სახელით'), { target: { value: 'გიორ' } })
    expect(rowsText()).toHaveLength(1)
    fireEvent.change(screen.getByLabelText('ძებნა ელფოსტით ან სახელით'), { target: { value: '' } })
    fireEvent.change(screen.getByLabelText('დალაგება'), { target: { value: 'desc' } })
    expect(rowsText()[0]).toContain('c@example.com')
  })

  it('shows user details with their extension history; unverified payment cannot be extended', async () => {
    await renderPanel()
    fireEvent.click(screen.getByRole('row', { name: /d@example.com/ }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent('მიბმული გადახდა არ არის ვალიდური')
    expect(within(dialog).queryByRole('button', { name: 'Premium-ის გაგრძელება' })).toBeNull()
    await waitFor(() => expect(lib.audit).toHaveBeenCalledWith(unverified.profile_id))
  })

  it('extends from details: presets, reason, old → new preview, final confirmation, then reload', async () => {
    await renderPanel()
    fireEvent.click(screen.getByRole('row', { name: /a@example.com/ }))
    const detail = await screen.findByRole('dialog')
    fireEvent.click(within(detail).getByRole('button', { name: 'Premium-ის გაგრძელება' }))
    const dialog = await screen.findByRole('dialog', { name: 'Premium-ის გაგრძელება' })
    fireEvent.click(within(dialog).getByRole('button', { name: '60 დღე' }))
    fireEvent.change(within(dialog).getByLabelText(/მიზეზი/), { target: { value: 'Expired; approved goodwill' } })
    expect(within(dialog).getByLabelText('ვადის შედარება')).toHaveTextContent('ახალი ვადა')
    fireEvent.click(within(dialog).getByRole('button', { name: 'გაგრძელება' }))
    expect(lib.extend).not.toHaveBeenCalled()
    const final = await screen.findByRole('dialog', { name: 'საბოლოო დადასტურება' })
    expect(final).toHaveTextContent('a@example.com')
    expect(final).toHaveTextContent('60 დღით')
    fireEvent.click(within(final).getByRole('button', { name: 'დადასტურება' }))
    await waitFor(() => expect(lib.extend).toHaveBeenCalledWith(expired.profile_id, 60, 'Expired; approved goodwill'))
    expect(await screen.findByRole('status')).toHaveTextContent('აუდიტი #9')
    await waitFor(() => expect(lib.users).toHaveBeenCalledTimes(2))
  })

  it('extend button: search by e-mail, pick a user, custom days are validated, back writes nothing', async () => {
    await renderPanel()
    lib.users.mockResolvedValueOnce([soon])
    fireEvent.click(screen.getByRole('button', { name: 'Premium-ის გაგრძელება' }))
    const dialog = await screen.findByRole('dialog', { name: 'Premium-ის გაგრძელება' })
    fireEvent.change(within(dialog).getByLabelText('მომხმარებლის ძებნა'), { target: { value: 'b@example' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'ძებნა' }))
    await waitFor(() => expect(lib.users).toHaveBeenLastCalledWith('b@example'))
    fireEvent.click(await within(dialog).findByRole('button', { name: /b@example.com/ }))
    fireEvent.change(within(dialog).getByLabelText(/ან ხელით/), { target: { value: '120' } })
    fireEvent.change(within(dialog).getByLabelText(/მიზეზი/), { target: { value: 'Goodwill extension' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'გაგრძელება' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('1-დან 90-მდე')
    fireEvent.change(within(dialog).getByLabelText(/ან ხელით/), { target: { value: '12' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'გაგრძელება' }))
    const final = await screen.findByRole('dialog', { name: 'საბოლოო დადასტურება' })
    fireEvent.click(within(final).getByRole('button', { name: 'უკან' }))
    expect(lib.extend).not.toHaveBeenCalled()
  })

  it('shows the server refusal in Georgian and keeps the dialog open', async () => {
    lib.extend.mockRejectedValueOnce({ message: 'Only an existing Premium account can be extended; activation still requires a payment' })
    await renderPanel()
    fireEvent.click(screen.getByRole('row', { name: /b@example.com/ }))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Premium-ის გაგრძელება' }))
    const dialog = await screen.findByRole('dialog', { name: 'Premium-ის გაგრძელება' })
    fireEvent.change(within(dialog).getByLabelText(/მიზეზი/), { target: { value: 'Goodwill extension' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'გაგრძელება' }))
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'საბოლოო დადასტურება' })).getByRole('button', { name: 'დადასტურება' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('ახალი გააქტიურება საჭიროებს გადახდას')
  })

  it('history view lists who, by whom, days, old/new expiry and reason', async () => {
    await renderPanel()
    fireEvent.click(screen.getByRole('tab', { name: 'გაგრძელებების ისტორია' }))
    await waitFor(() => expect(lib.audit).toHaveBeenCalledWith(undefined))
    const table = await screen.findByRole('table')
    expect(table).toHaveTextContent('a@example.com')
    expect(table).toHaveTextContent('cityroute.ge@gmail.com')
    expect(table).toHaveTextContent('Premium expired; approved')
  })

  it('explains when migrations 039/040 are missing', async () => {
    lib.users.mockRejectedValueOnce({ code: 'PGRST202', message: 'Could not find the function' })
    render(<PremiumAdminPanel />)
    expect(await screen.findByRole('alert')).toHaveTextContent('039 და 040')
  })
})

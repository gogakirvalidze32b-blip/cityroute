import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import {
  adminExtendPremium,
  adminListPremiumExtensionAudit,
  adminListPremiumUsers,
  expiryBucket,
  extensionBlocker,
  matchesFilter,
  matchesSearch,
  premiumExtensionErrorMessage,
  premiumStatus,
  previewNewExpiry,
  remainingDays,
  validatePremiumExtension,
  PREMIUM_EXTENSION_DEFAULT_DAYS,
  PREMIUM_EXTENSION_MAX_DAYS,
  PREMIUM_EXTENSION_MIN_DAYS,
  PREMIUM_EXTENSION_PRESET_DAYS,
  PREMIUM_EXTENSION_REASON_MAX,
  type PremiumExtensionAuditRow,
  type PremiumExtensionResult,
  type PremiumFilter,
  type PremiumUserRow,
} from '@/lib/premium-extension-admin'
import './driving-schools-admin.css'
import './premium-admin.css'

const FILTERS: { key: PremiumFilter; label: string }[] = [
  { key: 'all', label: 'ყველა' },
  { key: 'active', label: 'აქტიური' },
  { key: 'today', label: 'ეწურება დღეს' },
  { key: 'within3', label: '3 დღეში' },
  { key: 'within7', label: '7 დღეში' },
  { key: 'expired', label: 'ვადაგასული' },
]

const ENTITLEMENT_LABEL: Record<PremiumUserRow['entitlement'], string> = {
  paid: 'გადახდილი',
  legacy: 'ხელით მინიჭებული',
  unverified: 'გადახდა არ დასტურდება',
  expired: 'ვადაგასული',
  inactive: 'არააქტიური',
}

const PAYMENT_LABEL: Record<string, string> = {
  success: 'გადახდილი',
  pending: 'მოლოდინში',
  processing: 'მუშავდება',
  failed: 'წარუმატებელი',
  refunded: 'დაბრუნებული',
  cancelled: 'გაუქმებული',
}

function formatDateTime(value: string | Date | null): string {
  if (!value) return '—'
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return String(value)
  // Fixed DD.MM.YYYY HH:mm in the admin's local time (browsers differ on ka-GE support).
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(date.getDate())}.${p(date.getMonth() + 1)}.${date.getFullYear()} ${p(date.getHours())}:${p(date.getMinutes())}`
}

function formatAmount(row: Pick<PremiumUserRow, 'payment_amount' | 'payment_currency'>): string {
  if (row.payment_amount === null) return '—'
  return `${row.payment_amount} ${row.payment_currency === 'GEL' || !row.payment_currency ? '₾' : row.payment_currency}`
}

function paymentLabel(row: PremiumUserRow): string {
  if (!row.payment_status) return row.entitlement === 'legacy' ? 'გადახდის გარეშე' : '—'
  return PAYMENT_LABEL[row.payment_status] ?? row.payment_status
}

function planLabel(plan: string | null): string {
  if (plan === 'premium') return 'Premium'
  if (plan === 'full') return 'Full'
  return plan ?? '—'
}

/** One coloured badge: status first, then expiry urgency for active accounts. */
function StatusBadge({ row, now }: { row: PremiumUserRow; now: Date }) {
  const status = premiumStatus(row)
  if (status === 'expired') return <span className="pa-badge pa-badge--expired">ვადაგასული</span>
  if (status === 'unverified') return <span className="pa-badge pa-badge--unverified">გადახდა არ დასტურდება</span>
  if (status === 'inactive') return <span className="pa-badge pa-badge--inactive">არააქტიური</span>
  const bucket = expiryBucket(row.expires_at, now)
  if (bucket === 'today') return <span className="pa-badge pa-badge--today">აქტიური · ეწურება დღეს</span>
  if (bucket === 'within3') return <span className="pa-badge pa-badge--within3">აქტიური · ≤3 დღე</span>
  if (bucket === 'within7') return <span className="pa-badge pa-badge--within7">აქტიური · ≤7 დღე</span>
  return <span className="pa-badge pa-badge--active">აქტიური</span>
}

function RemainingLabel({ expiresAt, now }: { expiresAt: string | null; now: Date }) {
  const days = remainingDays(expiresAt, now)
  if (days === null) return <span className="pa-muted">—</span>
  const bucket = expiryBucket(expiresAt, now)
  if (bucket === 'expired') {
    return <span className="pa-danger-text">{days === 0 ? 'ვადა გავიდა < 1 დღის წინ' : `ვადა გავიდა ${-days} დღის წინ`}</span>
  }
  if (days === 0) return <span>{bucket === 'today' ? 'დღეს' : '< 1 დღე'}</span>
  return <span>{days} დღე</span>
}

function userLabel(row: Pick<PremiumUserRow, 'full_name' | 'email' | 'profile_id'>): string {
  return row.full_name?.trim() || row.email || row.profile_id
}

/**
 * Premium tab of /support-admin. Rendered only after SupportAdminPage's
 * is_support_admin() check; that check only decides what to RENDER - the
 * database re-checks is_support_admin() in every read RPC (040) and in
 * admin_extend_premium (039). Nothing is written on load; an extension needs a
 * selected user, a preview of the new expiry and an explicit final confirmation.
 */
export function PremiumAdminPanel() {
  const [view, setView] = useState<'users' | 'history'>('users')
  const [users, setUsers] = useState<PremiumUserRow[]>([])
  const [usersLoading, setUsersLoading] = useState(true)
  const [usersError, setUsersError] = useState<string | null>(null)
  const [filter, setFilter] = useState<PremiumFilter>('all')
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState<'asc' | 'desc'>('asc')
  const [detail, setDetail] = useState<PremiumUserRow | null>(null)
  const [extending, setExtending] = useState<{ preselected: PremiumUserRow | null } | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [historyVersion, setHistoryVersion] = useState(0)
  const [now, setNow] = useState(() => new Date())

  const loadUsers = useCallback(async () => {
    setUsersLoading(true)
    try {
      setUsers(await adminListPremiumUsers())
      setUsersError(null)
      setNow(new Date())
    } catch (error) {
      setUsersError(premiumExtensionErrorMessage(error))
    } finally {
      setUsersLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadUsers()
  }, [loadUsers])

  // Keep remaining-day labels and buckets current while the page stays open.
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 60_000)
    return () => window.clearInterval(id)
  }, [])

  const counts = useMemo(() => {
    const result = {} as Record<PremiumFilter, number>
    for (const item of FILTERS) result[item.key] = users.filter((row) => matchesFilter(row, item.key, now)).length
    return result
  }, [users, now])

  const visible = useMemo(() => {
    const rows = users.filter((row) => matchesFilter(row, filter, now) && matchesSearch(row, search))
    return rows.sort((a, b) => {
      const ta = a.expires_at ? new Date(a.expires_at).getTime() : Number.POSITIVE_INFINITY
      const tb = b.expires_at ? new Date(b.expires_at).getTime() : Number.POSITIVE_INFINITY
      return sort === 'asc' ? ta - tb : tb - ta
    })
  }, [users, filter, search, sort, now])

  function onExtended(result: PremiumExtensionResult, row: PremiumUserRow) {
    setExtending(null)
    setDetail(null)
    setNotice(
      `${userLabel(row)}: Premium გახანგრძლივდა ${result.days} დღით. ახალი ვადა: ${formatDateTime(result.newExpiresAt)} (აუდიტი #${result.auditId}).`,
    )
    setHistoryVersion((v) => v + 1)
    void loadUsers()
  }

  return (
    <div className="dsa-page">
      <div className="pa-wrap">
        <div className="pa-head">
          <h2>Premium მომხმარებლების მართვა</h2>
          <span className="pa-spacer" />
          <button type="button" className="dsa-button" onClick={() => void loadUsers()} aria-label="განახლება">↻ განახლება</button>
          <button type="button" className="dsa-button dsa-button--primary" onClick={() => { setNotice(null); setExtending({ preselected: null }) }}>
            Premium-ის გაგრძელება
          </button>
        </div>

        {notice && <p className="dsa-success" role="status">{notice}</p>}

        <div className="pa-views" role="tablist" aria-label="Premium სექცია">
          <button type="button" role="tab" aria-selected={view === 'users'} className={view === 'users' ? 'is-active' : ''} onClick={() => setView('users')}>
            მომხმარებლები
          </button>
          <button type="button" role="tab" aria-selected={view === 'history'} className={view === 'history' ? 'is-active' : ''} onClick={() => setView('history')}>
            გაგრძელებების ისტორია
          </button>
        </div>

        {view === 'users' ? (
          <>
            <div className="pa-chips" role="group" aria-label="ფილტრი ვადის მიხედვით">
              {FILTERS.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  aria-pressed={filter === item.key}
                  className={`pa-chip pa-chip--${item.key}${filter === item.key ? ' is-active' : ''}`}
                  onClick={() => setFilter(item.key)}
                >
                  {item.label} <span className="pa-count">{counts[item.key] ?? 0}</span>
                </button>
              ))}
            </div>
            <div className="pa-toolbar">
              <input
                type="search"
                placeholder="ძებნა ელფოსტით ან სახელით"
                aria-label="ძებნა ელფოსტით ან სახელით"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
              <select aria-label="დალაგება" value={sort} onChange={(event) => setSort(event.target.value as 'asc' | 'desc')}>
                <option value="asc">ვადა: ჯერ უახლოესი</option>
                <option value="desc">ვადა: ჯერ შორეული</option>
              </select>
            </div>

            {usersError && (
              <p className="dsa-error" role="alert">
                {usersError} <button type="button" onClick={() => void loadUsers()}>თავიდან</button>
              </p>
            )}
            {usersLoading && users.length === 0 && <p className="muted" role="status">იტვირთება...</p>}
            {!usersLoading && !usersError && visible.length === 0 && <p className="muted">ამ ფილტრით მომხმარებელი არ მოიძებნა.</p>}

            {visible.length > 0 && (
              <div className="pa-table-wrap">
              <table className="pa-table">
                <thead>
                  <tr>
                    <th>მომხმარებელი</th><th>სტატუსი</th><th>დაწყება</th><th>დასრულება</th><th>დარჩა</th>
                    <th>გადახდა</th><th>თანხა</th><th>მოწყობილობები</th><th>გეგმა / ტიპი</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((row) => (
                    <tr
                      key={row.profile_id}
                      tabIndex={0}
                      onClick={() => setDetail(row)}
                      onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setDetail(row) } }}
                      aria-label={`${row.full_name?.trim() || '—'} (${row.email ?? row.profile_id}) — დეტალები`}
                    >
                      <td className="pa-cell-name">
                        <span className="pa-name"><strong>{row.full_name?.trim() || '—'}</strong><small>{row.email ?? row.profile_id}</small></span>
                      </td>
                      <td data-label="სტატუსი"><StatusBadge row={row} now={now} /></td>
                      <td data-label="დაწყება">{formatDateTime(row.started_at)}</td>
                      <td data-label="დასრულება">{formatDateTime(row.expires_at)}</td>
                      <td data-label="დარჩა"><RemainingLabel expiresAt={row.expires_at} now={now} /></td>
                      <td data-label="გადახდა">{paymentLabel(row)}</td>
                      <td data-label="თანხა">{formatAmount(row)}</td>
                      <td data-label="მოწყობილობები">{row.devices_in_use} / {row.device_limit}</td>
                      <td data-label="გეგმა / ტიპი">{planLabel(row.subscription_plan)} · {ENTITLEMENT_LABEL[row.entitlement]}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            )}
            {users.length >= 500 && <p className="pa-muted">ნაჩვენებია პირველი 500 ჩანაწერი (ვადის მიხედვით).</p>}
          </>
        ) : (
          <AuditHistory key={historyVersion} />
        )}
      </div>

      {detail && (
        <UserDetailDialog
          row={detail}
          now={now}
          historyVersion={historyVersion}
          onClose={() => setDetail(null)}
          onExtend={() => { setNotice(null); setExtending({ preselected: detail }); setDetail(null) }}
        />
      )}
      {extending && (
        <ExtendDialog
          preselected={extending.preselected}
          onCancel={() => setExtending(null)}
          onExtended={onExtended}
        />
      )}
    </div>
  )
}

function AuditTable({ rows, showUser }: { rows: PremiumExtensionAuditRow[]; showUser: boolean }) {
  return (
    <div className="pa-table-wrap">
    <table className="pa-table">
      <thead>
        <tr>
          <th>თარიღი</th>{showUser && <th>ვის გაუგრძელდა</th>}<th>ვის მიერ</th><th>დღე</th><th>ძველი ვადა</th><th>ახალი ვადა</th><th>მიზეზი</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.id}>
            <td data-label="თარიღი">{formatDateTime(row.created_at)}</td>
            {showUser && (
              <td className="pa-cell-name">
                <span className="pa-name"><strong>{row.profile_full_name?.trim() || '—'}</strong><small>{row.profile_email ?? row.profile_id}</small></span>
              </td>
            )}
            <td data-label="ვის მიერ">{row.granted_by_email ?? row.granted_by}</td>
            <td data-label="დღე">{row.days}</td>
            <td data-label="ძველი ვადა">{formatDateTime(row.previous_expires_at)}</td>
            <td data-label="ახალი ვადა">{formatDateTime(row.new_expires_at)}</td>
            <td data-label="მიზეზი" className="dsa-pre">{row.reason}</td>
          </tr>
        ))}
      </tbody>
    </table>
    </div>
  )
}

function useAudit(profileId?: string) {
  const [rows, setRows] = useState<PremiumExtensionAuditRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(async () => {
    setLoading(true)
    try {
      setRows(await adminListPremiumExtensionAudit(profileId))
      setError(null)
    } catch (e) {
      setError(premiumExtensionErrorMessage(e))
    } finally {
      setLoading(false)
    }
  }, [profileId])
  useEffect(() => {
    void load()
  }, [load])
  return { rows, loading, error, load }
}

function AuditHistory() {
  const { rows, loading, error, load } = useAudit()
  return (
    <section aria-label="გაგრძელებების ისტორია">
      {loading && rows.length === 0 && <p className="muted" role="status">იტვირთება...</p>}
      {error && <p className="dsa-error" role="alert">{error} <button type="button" onClick={() => void load()}>თავიდან</button></p>}
      {!loading && !error && rows.length === 0 && <p className="muted">გაგრძელებები ჯერ არ ყოფილა.</p>}
      {rows.length > 0 && <AuditTable rows={rows} showUser />}
    </section>
  )
}

function UserDetailDialog({
  row,
  now,
  historyVersion,
  onClose,
  onExtend,
}: {
  row: PremiumUserRow
  now: Date
  historyVersion: number
  onClose: () => void
  onExtend: () => void
}) {
  const blocker = extensionBlocker(row)
  return (
    <div className="dsa-dialog-backdrop" onClick={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <div className="dsa-dialog pa-dialog" role="dialog" aria-modal="true" aria-labelledby="pa-detail-title">
        <div className="pa-dialog-head">
          <h2 id="pa-detail-title">{userLabel(row)}</h2>
          <button type="button" className="pa-close" onClick={onClose} aria-label="დახურვა">✕</button>
        </div>
        <dl className="dsa-fields">
          <dt>ელფოსტა</dt><dd>{row.email ?? '—'}</dd>
          <dt>სახელი</dt><dd>{row.full_name?.trim() || '—'}</dd>
          <dt>სტატუსი</dt><dd><StatusBadge row={row} now={now} /></dd>
          <dt>დაწყება</dt><dd>{formatDateTime(row.started_at)}</dd>
          <dt>დასრულება</dt><dd>{formatDateTime(row.expires_at)}</dd>
          <dt>დარჩენილი</dt><dd><RemainingLabel expiresAt={row.expires_at} now={now} /></dd>
          <dt>გადახდა</dt><dd>{paymentLabel(row)}{row.payment_provider ? ` (${row.payment_provider.toUpperCase()})` : ''}</dd>
          <dt>თანხა</dt><dd>{formatAmount(row)}</dd>
          <dt>მოწყობილობები</dt><dd>{row.devices_in_use} აქტიური / ლიმიტი {row.device_limit} (პაკეტი: {row.device_slots})</dd>
          <dt>გეგმა / ტიპი</dt><dd>{planLabel(row.subscription_plan)} · {ENTITLEMENT_LABEL[row.entitlement]}</dd>
          <dt>ბოლო გაგრძელება</dt><dd>{formatDateTime(row.last_extension_at)}</dd>
          <dt>ID</dt><dd><code>{row.profile_id}</code></dd>
        </dl>
        {blocker ? (
          <p className="dsa-warning">{blocker}</p>
        ) : (
          <button type="button" className="dsa-button dsa-button--primary" onClick={onExtend}>Premium-ის გაგრძელება</button>
        )}
        <h3>გაგრძელებების ისტორია</h3>
        <UserAudit key={historyVersion} profileId={row.profile_id} />
      </div>
    </div>
  )
}

function UserAudit({ profileId }: { profileId: string }) {
  const { rows, loading, error } = useAudit(profileId)
  if (loading && rows.length === 0) return <p className="muted" role="status">იტვირთება...</p>
  if (error) return <p className="dsa-error" role="alert">{error}</p>
  if (rows.length === 0) return <p className="muted">ამ მომხმარებელს გაგრძელება არ ჰქონია.</p>
  return <AuditTable rows={rows} showUser={false} />
}

function ExtendDialog({
  preselected,
  onCancel,
  onExtended,
}: {
  preselected: PremiumUserRow | null
  onCancel: () => void
  onExtended: (result: PremiumExtensionResult, row: PremiumUserRow) => void
}) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<PremiumUserRow[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [selected, setSelected] = useState<PremiumUserRow | null>(preselected)
  const [days, setDays] = useState(String(PREMIUM_EXTENSION_DEFAULT_DAYS))
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [working, setWorking] = useState(false)

  async function runSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const q = query.trim()
    if (q.length < 2) {
      setError('შეიყვანეთ მინიმუმ 2 სიმბოლო.')
      return
    }
    setSearching(true)
    setError(null)
    try {
      setResults(await adminListPremiumUsers(q))
    } catch (e) {
      setError(premiumExtensionErrorMessage(e))
    } finally {
      setSearching(false)
    }
  }

  const parsedDays = Number(days)
  const blocker = selected ? extensionBlocker(selected) : null
  const nowForPreview = new Date()
  const newExpiry = selected && Number.isInteger(parsedDays) ? previewNewExpiry(selected.expires_at, parsedDays, nowForPreview) : null

  function review() {
    if (!selected) {
      setError('აირჩიეთ მომხმარებელი.')
      return
    }
    if (blocker) {
      setError(blocker)
      return
    }
    const problem = validatePremiumExtension(selected.profile_id, parsedDays, reason)
    if (problem) {
      setError(problem)
      return
    }
    setError(null)
    setConfirming(true)
  }

  async function confirm() {
    if (!selected || working) return
    setWorking(true)
    try {
      const result = await adminExtendPremium(selected.profile_id, parsedDays, reason)
      onExtended(result, selected)
    } catch (e) {
      setError(premiumExtensionErrorMessage(e))
      setConfirming(false)
    } finally {
      setWorking(false)
    }
  }

  return (
    <div className="dsa-dialog-backdrop">
      <div className="dsa-dialog pa-dialog" role="dialog" aria-modal="true" aria-labelledby="pa-extend-title">
        <div className="pa-dialog-head">
          <h2 id="pa-extend-title">{confirming ? 'საბოლოო დადასტურება' : 'Premium-ის გაგრძელება'}</h2>
          <button type="button" className="pa-close" onClick={onCancel} disabled={working} aria-label="დახურვა">✕</button>
        </div>

        {!confirming && !preselected && (
          <>
            <form className="pa-toolbar" onSubmit={(event) => void runSearch(event)}>
              <input
                type="search"
                placeholder="მომხმარებლის ელფოსტა ან სახელი"
                aria-label="მომხმარებლის ძებნა"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
              <button type="submit" className="dsa-button" disabled={searching}>{searching ? 'იძებნება...' : 'ძებნა'}</button>
            </form>
            {results && results.length === 0 && <p className="muted">მომხმარებელი ვერ მოიძებნა.</p>}
            {results && results.length > 0 && (
              <ul className="pa-results" aria-label="ძებნის შედეგები">
                {results.slice(0, 20).map((row) => (
                  <li key={row.profile_id}>
                    <button
                      type="button"
                      className={selected?.profile_id === row.profile_id ? 'is-selected' : ''}
                      aria-pressed={selected?.profile_id === row.profile_id}
                      onClick={() => { setSelected(row); setError(null) }}
                    >
                      <strong>{row.email ?? row.profile_id}</strong>
                      <span className="pa-muted">{row.full_name?.trim() || '—'} · ვადა: {formatDateTime(row.expires_at)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}

        {selected && (
          <dl className="dsa-fields">
            <dt>მომხმარებელი</dt><dd><strong>{selected.email ?? selected.profile_id}</strong></dd>
            <dt>სახელი</dt><dd>{selected.full_name?.trim() || '—'}</dd>
            <dt>გეგმა / ტიპი</dt><dd>{planLabel(selected.subscription_plan)} · {ENTITLEMENT_LABEL[selected.entitlement]}</dd>
            <dt>მოწყობილობები</dt><dd>ლიმიტი {selected.device_limit}</dd>
          </dl>
        )}
        {selected && blocker && <p className="dsa-warning">{blocker}</p>}

        {selected && !blocker && !confirming && (
          <>
            <div className="pa-presets" role="group" aria-label="დღეების რაოდენობა">
              {PREMIUM_EXTENSION_PRESET_DAYS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  aria-pressed={parsedDays === preset}
                  className={parsedDays === preset ? 'is-active' : ''}
                  onClick={() => setDays(String(preset))}
                >
                  {preset} დღე
                </button>
              ))}
            </div>
            <label className="dsa-field dsa-field--short">
              <span>ან ხელით ({PREMIUM_EXTENSION_MIN_DAYS}–{PREMIUM_EXTENSION_MAX_DAYS})</span>
              <input
                type="number"
                min={PREMIUM_EXTENSION_MIN_DAYS}
                max={PREMIUM_EXTENSION_MAX_DAYS}
                step={1}
                value={days}
                onChange={(event) => setDays(event.target.value)}
              />
            </label>
            <label className="dsa-field">
              <span>მიზეზი (სავალდებულო, ჩაიწერება აუდიტში)</span>
              <textarea rows={3} maxLength={PREMIUM_EXTENSION_REASON_MAX} value={reason} onChange={(event) => setReason(event.target.value)} />
            </label>
          </>
        )}

        {selected && !blocker && (
          <div className="pa-compare" aria-label="ვადის შედარება">
            <div><span className="pa-muted">ძველი ვადა</span><strong>{formatDateTime(selected.expires_at)}</strong></div>
            <span className="pa-arrow" aria-hidden="true">→</span>
            <div><span className="pa-muted">ახალი ვადა (დაახლ.)</span><strong>{newExpiry ? formatDateTime(newExpiry) : '—'}</strong></div>
          </div>
        )}

        {confirming && selected && (
          <p className="dsa-warning">
            გაუგრძელებ Premium-ს <strong>{parsedDays} დღით</strong> მომხმარებელს <strong>{selected.email ?? selected.profile_id}</strong>?
            გადახდის გარეშე. მიზეზი: „{reason.trim()}“. ჩაიწერება აუდიტში; ზუსტ ახალ ვადას სერვერი დააბრუნებს.
          </p>
        )}

        {error && <p className="dsa-error" role="alert">{error}</p>}

        <div className="dsa-actions">
          {confirming ? (
            <>
              <button type="button" className="dsa-button" disabled={working} onClick={() => setConfirming(false)}>უკან</button>
              <button type="button" className="dsa-button dsa-button--primary" disabled={working} onClick={() => void confirm()}>
                {working ? 'სრულდება...' : 'დადასტურება'}
              </button>
            </>
          ) : (
            <>
              <button type="button" className="dsa-button" onClick={onCancel}>გაუქმება</button>
              <button type="button" className="dsa-button dsa-button--primary" disabled={!selected || Boolean(blocker)} onClick={review}>
                გაგრძელება
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

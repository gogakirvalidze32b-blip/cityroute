import { useEffect, useState, type FormEvent } from 'react'
import {
  adminGetTrialAccess,
  adminListActiveTrialUsers,
  adminSetTrialAccess,
  adminTerminateTrialAccess,
  trialAccessErrorMessage,
  TRIAL_ACCESS_DURATIONS,
  type ActiveTrialUser,
  type TrialAccessDuration,
  type TrialAccessRow,
} from '@/lib/trial-access-admin'
import './driving-schools-admin.css'
import './trial-admin.css'

function formatExpiry(value: string | null): string {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return new Intl.DateTimeFormat('ka-GE', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date)
}

const STATUS_LABEL: Record<TrialAccessRow['status'], string> = {
  LOCKED: 'LOCKED · ჩაკეტილი',
  ACTIVE: 'ACTIVE · აქტიური',
  EXPIRED: 'EXPIRED · ვადაგასული',
  TERMINATED: 'TERMINATED · სრულად შეწყვეტილი',
}

export function TrialAdminPanel() {
  const [email, setEmail] = useState('')
  const [duration, setDuration] = useState<TrialAccessDuration>(1)
  const [user, setUser] = useState<TrialAccessRow | null>(null)
  const [activeTrials, setActiveTrials] = useState<ActiveTrialUser[]>([])
  const [activeLoading, setActiveLoading] = useState(true)
  const [activeError, setActiveError] = useState<string | null>(null)
  const [searched, setSearched] = useState(false)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [confirmTermination, setConfirmTermination] = useState(false)
  const [terminationReason, setTerminationReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  async function refreshActiveTrials() {
    setActiveLoading(true)
    setActiveError(null)
    try {
      setActiveTrials(await adminListActiveTrialUsers())
    } catch (reason) {
      setActiveError(trialAccessErrorMessage(reason))
    } finally {
      setActiveLoading(false)
    }
  }

  useEffect(() => {
    void refreshActiveTrials()
  }, [])

  async function searchByEmail(value: string) {
    setEmail(value)
    setLoading(true)
    setError(null)
    setNotice(null)
    setConfirmTermination(false)
    setTerminationReason('')
    setUser(null)
    setSearched(true)
    try {
      setUser(await adminGetTrialAccess(value))
    } catch (reason) {
      setError(trialAccessErrorMessage(reason))
    } finally {
      setLoading(false)
    }
  }

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void searchByEmail(email)
  }

  function manageActiveTrial(activeTrial: ActiveTrialUser) {
    if (activeTrial.email) void searchByEmail(activeTrial.email)
  }

  async function changeAccess(enabled: boolean) {
    if (!user) return
    setSaving(true)
    setError(null)
    setNotice(null)
    const extending = enabled && user.status === 'ACTIVE'
    try {
      const updated = await adminSetTrialAccess(user.email, enabled, duration)
      setUser(updated)
      void refreshActiveTrials()
      if (updated) {
        setNotice(
          extending
            ? `Trial გაგრძელდა ${duration} დღით.`
            : enabled
              ? `Trial წვდომა ჩაირთო ${duration} დღით.`
              : 'Trial გამოირთო — მომხმარებლის საცდელი წვდომა დაიხურა.',
        )
      }
    } catch (reason) {
      setError(trialAccessErrorMessage(reason))
    } finally {
      setSaving(false)
    }
  }

  async function terminateTrial() {
    if (!user || user.status !== 'ACTIVE') return
    const reason = terminationReason.trim()
    if (reason.length < 5 || reason.length > 500) {
      setError('მიუთითეთ შეწყვეტის მიზეზი (5-500 სიმბოლო).')
      return
    }

    setSaving(true)
    setError(null)
    setNotice(null)
    try {
      const updated = await adminTerminateTrialAccess(user.email, reason)
      setUser(updated)
      setConfirmTermination(false)
      setTerminationReason('')
      setNotice(`Trial სრულად შეწყდა. აუდიტის ჩანაწერი #${updated.terminationId}.`)
      await refreshActiveTrials()
    } catch (reason) {
      setError(trialAccessErrorMessage(reason))
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="dsa-page ta-page" aria-labelledby="trial-admin-title">
      <div className="ta-wrap">
        <header className="ta-head">
          <div>
            <h2 id="trial-admin-title">Trial წვდომის მართვა</h2>
            <p>ავტომატური Trial აღარ არსებობს — საცდელ ვერსიას მხოლოდ ადმინისტრატორი რთავს. მომხმარებლის მოძებნა და წვდომის მართვა ელფოსტით ხდება.</p>
          </div>
        </header>

        <section className="ta-active" aria-labelledby="trial-active-title">
          <div className="ta-active__head">
            <h3 id="trial-active-title">აქტიური Trial მომხმარებლები</h3>
            <button type="button" className="dsa-button" onClick={() => void refreshActiveTrials()} disabled={activeLoading}>
              {activeLoading ? 'იტვირთება...' : 'განახლება'}
            </button>
          </div>
          <p className="ta-active__hint">ნაჩვენებია ადმინისტრატორის მიერ ჩართული მოქმედი Trial-ები.</p>
          {activeError && <p className="dsa-error" role="alert">{activeError}</p>}
          {activeLoading && <p className="muted" role="status">აქტიური Trial მომხმარებლები იტვირთება...</p>}
          {!activeLoading && !activeError && activeTrials.length === 0 && (
            <p className="muted">აქტიური Trial მომხმარებელი არ არის.</p>
          )}
          {!activeLoading && !activeError && activeTrials.length > 0 && (
            <div className="ta-active__table-wrap">
              <table className="ta-active__table">
                <thead>
                  <tr><th>მომხმარებელი</th><th>დაწყება</th><th>დასრულება</th><th>მართვა</th></tr>
                </thead>
                <tbody>
                  {activeTrials.map((activeTrial) => (
                    <tr key={activeTrial.profileId}>
                      <td>
                        <strong>{activeTrial.fullName?.trim() || '—'}</strong>
                        <small>{activeTrial.email || activeTrial.profileId}</small>
                      </td>
                      <td>{formatExpiry(activeTrial.startedAt)}</td>
                      <td>{formatExpiry(activeTrial.expiresAt)}</td>
                      <td>
                        <button
                          type="button"
                          className="dsa-button"
                          disabled={!activeTrial.email}
                          onClick={() => manageActiveTrial(activeTrial)}
                          aria-label={`მართვა ${activeTrial.email || activeTrial.profileId}`}
                        >
                          მართვა
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <form className="ta-search" onSubmit={search}>
          <label htmlFor="trial-user-email">მომხმარებლის ელფოსტა</label>
          <div>
            <input
              id="trial-user-email"
              type="email"
              autoComplete="email"
              maxLength={320}
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
            <button type="submit" className="dsa-button dsa-button--primary" disabled={loading}>
              {loading ? 'იტვირთება...' : 'ძებნა'}
            </button>
          </div>
        </form>

        {error && !confirmTermination && <p className="dsa-error" role="alert">{error}</p>}
        {notice && <p className="dsa-success" role="status">{notice}</p>}
        {loading && <p className="muted" role="status">მომხმარებლის ძებნა...</p>}
        {!loading && searched && !error && !user && (
          <p className="muted">მომხმარებელი ამ ელფოსტით ვერ მოიძებნა.</p>
        )}

        {user && (
          <article className="ta-user" aria-label="მომხმარებლის Trial წვდომა">
            <dl>
              <div><dt>სახელი</dt><dd>{user.fullName?.trim() || '—'}</dd></div>
              <div><dt>ელფოსტა</dt><dd>{user.email}</dd></div>
              <div>
                <dt>Trial სტატუსი</dt>
                <dd><span className={`ta-status ta-status--${user.status.toLowerCase()}`}>{STATUS_LABEL[user.status]}</span></dd>
              </div>
              <div><dt>ვადა</dt><dd>{user.status === 'ACTIVE' || user.status === 'EXPIRED' ? formatExpiry(user.expiresAt) : '—'}</dd></div>
              {user.status === 'TERMINATED' && (
                <div><dt>შეწყვეტის დრო</dt><dd>{formatExpiry(user.terminatedAt ?? null)}</dd></div>
              )}
            </dl>

            <div className="ta-actions">
              <label htmlFor="trial-duration">ხანგრძლივობა</label>
              <select
                id="trial-duration"
                value={duration}
                onChange={(event) => setDuration(Number(event.target.value) as TrialAccessDuration)}
                disabled={saving}
              >
                {TRIAL_ACCESS_DURATIONS.map((days) => (
                  <option key={days} value={days}>{days} {days === 1 ? 'დღე' : 'დღე'}</option>
                ))}
              </select>
              {user.status === 'ACTIVE' ? (
                <>
                  <button type="button" className="dsa-button dsa-button--primary" disabled={saving} onClick={() => void changeAccess(true)}>
                    {saving ? 'მუშავდება...' : `Trial-ის გაგრძელება (+${duration} დღე)`}
                  </button>
                  <button type="button" className="dsa-button" disabled={saving} onClick={() => void changeAccess(false)}>
                  {saving ? 'მუშავდება...' : 'Trial-ის გამორთვა'}
                  </button>
                  <button
                    type="button"
                    className="dsa-button dsa-button--danger"
                    disabled={saving}
                    onClick={() => {
                      setError(null)
                      setNotice(null)
                      setTerminationReason('')
                      setConfirmTermination(true)
                    }}
                  >
                    Terminate Trial
                  </button>
                </>
              ) : (
                <button type="button" className="dsa-button dsa-button--primary" disabled={saving} onClick={() => void changeAccess(true)}>
                  {saving ? 'მუშავდება...' : 'Trial-ის ჩართვა'}
                </button>
              )}
            </div>
          </article>
        )}
      </div>
      {confirmTermination && user && (
        <div className="dsa-dialog-backdrop">
          <div className="dsa-dialog" role="dialog" aria-modal="true" aria-labelledby="trial-termination-title">
            <h2 id="trial-termination-title">Trial-ის სრულად შეწყვეტა</h2>
            <p>
              მომხმარებელს <strong>{user.email}</strong> დაუყოვნებლივ დაეხურება ჩვეულებრივი და Admin Trial წვდომა.
              Premium-ის გეგმა და გადახდის ველები უცვლელი დარჩება.
            </p>
            <label className="dsa-field" htmlFor="trial-termination-reason">
              შეწყვეტის მიზეზი
              <textarea
                id="trial-termination-reason"
                required
                minLength={5}
                maxLength={500}
                value={terminationReason}
                onChange={(event) => setTerminationReason(event.target.value)}
                disabled={saving}
              />
            </label>
            {error && <p className="dsa-error" role="alert">{error}</p>}
            <div className="dsa-actions">
              <button
                type="button"
                className="dsa-button"
                disabled={saving}
                onClick={() => setConfirmTermination(false)}
              >
                გაუქმება
              </button>
              <button
                type="button"
                className="dsa-button dsa-button--danger"
                disabled={saving || terminationReason.trim().length < 5 || terminationReason.trim().length > 500}
                onClick={() => void terminateTrial()}
              >
                {saving ? 'სრულდება...' : 'Terminate Trial'}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  )
}

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const migration = readFileSync(
  resolve(process.cwd(), 'supabase/migrations/046_admin_trial_termination.sql'),
  'utf8',
)
const sql = migration.replace(/--.*$/gm, '')
const terminateRpc = sql.slice(
  sql.indexOf('create or replace function public.admin_terminate_trial_access'),
  sql.indexOf('alter function public.admin_terminate_trial_access'),
)
const trialAccess = sql.slice(
  sql.indexOf('create or replace function public.profile_has_current_trial_access'),
  sql.indexOf('alter function public.profile_has_current_trial_access'),
)
const adminSet = sql.slice(
  sql.indexOf('create or replace function public.admin_set_trial_access'),
  sql.indexOf('alter function public.admin_set_trial_access'),
)
const examGuard = sql.slice(
  sql.indexOf('create or replace function public.guard_exam_session_trial_access'),
  sql.indexOf('alter function public.guard_exam_session_trial_access'),
)

describe('046 Admin Trial termination migration', () => {
  it('creates an append-only audit log readable only by support admins', () => {
    expect(sql).toMatch(/create table public\.trial_access_termination_audit/)
    expect(sql).toMatch(/action text not null check \(action in \('terminated', 'restored'\)\)/)
    expect(sql).toMatch(/performed_by uuid not null references auth\.users\(id\)/)
    expect(sql).toMatch(/alter table public\.trial_access_termination_audit force row level security/)
    expect(sql).toMatch(/grant select on public\.trial_access_termination_audit to authenticated/)
    expect(sql).toMatch(/using \(\(select public\.is_support_admin\(\)\)\)/)
    expect(sql).toMatch(/revoke all on public\.trial_access_termination_audit\s+from public, anon, authenticated, service_role;/)
  })

  it('authorizes termination, rejects paid or active profiles, and changes no profile/payment fields', () => {
    expect(terminateRpc).toMatch(/actor_id is null or not public\.is_support_admin\(\)/)
    expect(terminateRpc).toMatch(/target_id = actor_id/)
    expect(terminateRpc).toMatch(/target_status not in \('trial', 'expired', 'cancelled'\)\s+or target_payment_id is not null/)
    expect(terminateRpc).toMatch(/insert into public\.trial_access_termination_audit/)
    expect(terminateRpc).toMatch(/update public\.trial_access_permissions/)
    expect(terminateRpc).not.toMatch(/update public\.profiles|update public\.payment_transactions|set\s+(subscription_plan|subscription_payment_id)\b/i)
    expect(terminateRpc).toMatch(/'trial_status', 'TERMINATED'/)
    expect(terminateRpc).toMatch(/'audit_id', audit_id/)
    expect(terminateRpc).toMatch(/security definer/)
    expect(sql).toMatch(/revoke all on function public\.admin_terminate_trial_access\(text, text\)\s+from public, anon, authenticated, service_role;/)
    expect(sql).toMatch(/grant execute on function public\.admin_terminate_trial_access\(text, text\)\s+to authenticated;/)
  })

  it('blocks both standard and Admin Trial until an explicit audited re-grant', () => {
    expect(trialAccess).toMatch(/order by audit\.id desc\s+limit 1/)
    expect(trialAccess).toMatch(/<> 'terminated'/)
    expect(adminSet).toMatch(/if latest_action = 'terminated' then/)
    expect(adminSet).toMatch(/'restored'/)
    expect(adminSet).toMatch(/Admin Trial explicitly re-granted after termination/)
  })

  it('reports terminated state, removes it from the active list, and blocks active exam updates', () => {
    expect(sql).toMatch(/when latest_event\.action = 'terminated' then 'TERMINATED'/)
    expect(sql).toMatch(/and public\.profile_has_current_trial_access\(profile\.id\)/)
    expect(examGuard).toMatch(/audit\.action = 'terminated'/)
    expect(examGuard).toMatch(/raise exception 'Trial access is locked or expired'/)
  })

  it('does not alter the protected profile lifecycle trigger', () => {
    expect(sql).toMatch(/to_regprocedure\('public\.protect_trial_lifecycle\(\)'\) is null/)
    expect(sql).not.toMatch(/create or replace function public\.protect_trial_lifecycle/)
    expect(sql).not.toMatch(/alter table public\.profiles|disable trigger|session_replication_role/i)
  })
})

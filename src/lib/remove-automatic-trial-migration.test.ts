import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')
const migration = read('supabase/migrations/047_remove_automatic_trial.sql')
const rollback = read('supabase/rollbacks/047_remove_automatic_trial.rollback.sql')
const sql = migration.replace(/--.*$/gm, '')

function body(name: string): string {
  const start = sql.indexOf(`create or replace function public.${name}`)
  expect(start, `${name} is defined`).toBeGreaterThanOrEqual(0)
  const end = sql.indexOf('$$;', start)
  return sql.slice(start, end)
}

describe('migration 047: no automatic Trial', () => {
  it('runs in one transaction with a postgres-only preflight', () => {
    expect(sql).toMatch(/^\s*begin;/m)
    expect(sql).toMatch(/commit;\s*$/)
    expect(sql).toMatch(/current_user <> 'postgres'/)
  })

  it('creates new profiles without a Trial expiry and drops the 12-hour column default', () => {
    const signUp = body('handle_new_user')
    expect(signUp).toMatch(/'trial',\s*null,/)
    expect(signUp).not.toMatch(/interval '12 hours'/)
    expect(sql).toMatch(/alter column subscription_expires_at drop default/)
    expect(sql).not.toMatch(/interval '12 hours'/)
  })

  it('does not update or delete any data rows and leaves BOG / payment functions alone', () => {
    expect(sql).not.toMatch(/\bupdate\s+public\./i)
    expect(sql).not.toMatch(/\bdelete\s+from\b/i)
    expect(sql).not.toMatch(/\btruncate\b/i)
    expect(sql).not.toMatch(/create or replace function public\.(\w*bog\w*|\w*payment\w*|activate_\w+)\s*\(/i)
  })

  it('makes an Admin disable block access (no fallback to a legacy window)', () => {
    const access = body('profile_has_current_trial_access')
    expect(access).toMatch(/profile_has_admin_trial_access/)
    // The legacy window applies only when no permission row exists at all.
    expect(access).toMatch(/not exists\s*\(\s*select 1\s+from public\.trial_access_permissions/)
  })

  it('keeps the Admin-only helper away from API roles', () => {
    expect(sql).toMatch(
      /revoke all on function public\.profile_has_admin_trial_access\(uuid\)\s+from public, anon, authenticated, service_role/,
    )
  })

  it('requires an active Admin Trial to start an exam and bounds the finish window', () => {
    const guard = body('guard_exam_session_trial_access')
    expect(guard).toMatch(/tg_op = 'INSERT'/)
    expect(guard).toMatch(/Starting an exam requires an active Admin Trial or Premium/)
    expect(guard).toMatch(/interval '2 hours'/)
  })

  it('returns exam_start_allowed from the entitlement RPC', () => {
    expect(body('get_current_account_entitlement')).toMatch(/'exam_start_allowed'/)
  })

  it('extends an active Admin Trial from its current end', () => {
    expect(body('admin_set_trial_access')).toMatch(/\bgreatest\(permission\.expires_at/)
    // GREATEST / LEAST / COALESCE are SQL syntax, not pg_catalog functions.
    expect(sql).not.toMatch(/pg_catalog\.(greatest|least|coalesce|nullif)\s*\(/i)
  })

  it('keeps Trial audit history when accounts are deleted (ON DELETE SET NULL)', () => {
    expect(sql).toMatch(/trial_access_termination_audit\s+alter column profile_id drop not null/)
    expect(sql.match(/on delete set null/gi)?.length ?? 0).toBeGreaterThanOrEqual(4)
  })

  it('has a rollback that restores the 12-hour default and the 046 functions', () => {
    expect(rollback).toMatch(/alter column subscription_expires_at set default \(now\(\) \+ interval '12 hours'\)/)
    expect(rollback).toMatch(/drop function if exists public\.profile_has_admin_trial_access\(uuid\)/)
    for (const name of [
      'handle_new_user',
      'get_current_account_entitlement',
      'profile_has_current_trial_access',
      'admin_get_trial_access',
      'admin_set_trial_access',
      'guard_exam_session_trial_access',
    ]) {
      expect(rollback).toContain(`create or replace function public.${name}`)
    }
  })
})

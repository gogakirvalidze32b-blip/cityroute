import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')
const migration = read('supabase/migrations/039_admin_premium_extension.sql')
const rollback = read('supabase/rollbacks/039_admin_premium_extension.rollback.sql')
const sql = migration.replace(/--.*$/gm, '')
const rpc = sql.slice(sql.indexOf('create or replace function public.admin_extend_premium'))
const trigger = sql.slice(
  sql.indexOf('create or replace function public.protect_trial_lifecycle'),
  sql.indexOf('create or replace function public.admin_extend_premium'),
)

describe('039 admin Premium extension', () => {
  it('is support-admin only, never self, 1-90 days, with a reason', () => {
    expect(rpc).toMatch(/v_actor is null or not public\.is_support_admin\(\)/)
    expect(rpc).toMatch(/p_days not between 1 and 90/)
    expect(rpc).toMatch(/length\(v_reason\) not between 5 and 500/)
    expect(rpc).toMatch(/p_profile_id = v_actor/)
    expect(rpc).toMatch(/security definer/)
    expect(sql).toMatch(/revoke all on function public\.admin_extend_premium\(uuid, integer, text\)\s+from public, anon, service_role;/)
  })

  it('only extends an existing active Premium with an expiry, from max(expiry, now)', () => {
    expect(rpc).toMatch(/subscription_status is distinct from 'active'\s+or v_profile\.subscription_plan is distinct from 'premium'/)
    expect(rpc).toMatch(/subscription_expires_at is null then/)
    expect(rpc).toMatch(/greatest\(v_previous, pg_catalog\.now\(\)\)\s+\+ pg_catalog\.make_interval\(days => p_days\)/)
    // The RPC changes the expiry and nothing else on profiles.
    expect(rpc).toMatch(/update public\.profiles\s+set subscription_expires_at = v_new\s+where id = p_profile_id;/)
    expect(rpc).not.toMatch(/set\s+(subscription_status|subscription_plan|device_slots|subscription_payment_id)\b/)
  })

  it('writes the audit row before the update and refuses extensions that would not restore access', () => {
    expect(rpc.indexOf('insert into public.premium_extension_audit')).toBeLessThan(rpc.indexOf('update public.profiles'))
    expect(rpc).toMatch(/current_verified_premium_device_slots\(p_profile_id\) > 0/)
    expect(sql).toMatch(/alter table public\.premium_extension_audit force row level security/)
    expect(sql).not.toMatch(/grant\s+(insert|update|delete|all)\s+on\s+public\.premium_extension_audit/i)
  })

  it('adds only a narrow trigger exception tied to the RPC owner and a same-transaction audit row', () => {
    expect(trigger).toMatch(/current_setting\('cityroute\.admin_premium_extension', true\) is not distinct from 'on'/)
    expect(trigger).toMatch(/to_regprocedure\('public\.admin_extend_premium\(uuid, integer, text\)'\)\s+and p\.prosecdef\s+and pg_catalog\.pg_get_userbyid\(p\.proowner\) = current_user/)
    expect(trigger).toMatch(/audit\.transaction_id = pg_catalog\.txid_current\(\)/)
    expect(trigger).toMatch(/new\.device_slots is not distinct from old\.device_slots\s+and new\.subscription_payment_id is not distinct from old\.subscription_payment_id/)
    expect(trigger).toMatch(/if v_expiry_changed and not \(v_confirmed_activation or v_admin_extension\) then/)
    // Activation, plan, slot and payment-reference rules still depend on a real payment only.
    expect(trigger).toMatch(/and not \(v_confirmed_activation and v_expiry_changed\)/)
    expect(trigger).toMatch(/subscription_payment_id is distinct from old\.subscription_payment_id\)\s+and not v_confirmed_activation/)
  })

  it('040 read functions are admin-guarded, read-only, and change no table, policy or trigger', () => {
    const read040 = read('supabase/migrations/040_admin_premium_management_read.sql').replace(/--.*$/gm, '')
    for (const fn of ['admin_list_premium_users', 'admin_list_premium_extension_audit']) {
      const body = read040.slice(read040.indexOf(`create or replace function public.${fn}(`))
      expect(body, fn).toMatch(/stable\s+security definer/)
      expect(body, fn).toMatch(/auth\.uid\(\) is null or not public\.is_support_admin\(\)/)
    }
    expect(read040).toMatch(/revoke all on function public\.admin_list_premium_users\(text, integer\)\s+from public, anon, service_role;/)
    expect(read040).toMatch(/revoke all on function public\.admin_list_premium_extension_audit\(integer, uuid\)\s+from public, anon, service_role;/)
    expect(read040).not.toMatch(/\b(insert\s+into|update\s+public\.|delete\s+from|alter\s+table|create\s+(table|policy|trigger)|drop\s+)/i)
    expect(read040).toMatch(/Migration 039 must be applied before migration 040/)
    // Search is literal (no LIKE wildcards from user input).
    expect(read040).not.toMatch(/\bi?like\b/i)
  })

  it('rollback drops the RPC and restores the trigger without the admin branch', () => {
    expect(rollback).toMatch(/drop function if exists public\.admin_extend_premium\(uuid, integer, text\);/)
    expect(rollback).not.toMatch(/admin_premium_extension|v_admin_extension/)
    expect(rollback).toMatch(/if v_expiry_changed and not v_confirmed_activation then/)
  })
})

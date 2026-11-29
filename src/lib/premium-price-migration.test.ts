import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const sql = readFileSync(resolve(__dirname, '../../supabase/migrations/041_premium_price_119_199.sql'), 'utf8')
const code = sql
  .split('\n')
  .filter((line) => !line.trim().startsWith('--'))
  .join('\n')

describe('migration 041 — premium price 99→119, 179→199', () => {
  it('runs in one transaction with a preflight and a postflight', () => {
    expect(code.trim().startsWith('begin;')).toBe(true)
    expect(code.trim().endsWith('commit;')).toBe(true)
    expect(code).toMatch(/do \$preflight\$/)
    expect(code).toMatch(/do \$postflight\$/)
    expect(code).toMatch(/Migration 041 postflight failed/)
  })

  it('updates only the two premium catalog rows, and only from the exact old price', () => {
    const updates = [...code.matchAll(/update public\.(\w+)\s+set price_amount = (\d+)\s+where ([^;]+);/g)]
    expect(updates.length).toBeGreaterThan(0)
    for (const [, table, price, where] of updates) {
      expect(table).toBe('device_slot_packages')
      expect(where).toMatch(/subscription_plan = 'premium'/)
      if (price === '119') expect(where).toMatch(/device_slots = 1 and price_amount = 99\b/)
      else if (price === '199') expect(where).toMatch(/device_slots = 2 and price_amount = 179\b/)
      else throw new Error(`unexpected price ${price}`)
    }
  })

  it('never changes user data or payment records', () => {
    expect(code).not.toMatch(/update public\.(payment_transactions|profiles)/i)
    expect(code).not.toMatch(/delete from/i)
    expect(code).not.toMatch(/truncate/i)
    expect(code).not.toMatch(/drop table/i)
  })

  it('replaces the 0291 catalog lock with the same lock at the new prices', () => {
    expect(code).toMatch(/drop constraint device_slot_packages_fixed_bog_packages_check/)
    expect(code).toMatch(/\(device_slots = 1 and price_amount = 119\)\s+or \(device_slots = 2 and price_amount = 199\)/)
  })

  it('still activates in-flight orders that recorded the previous fixed price', () => {
    expect(code).toMatch(/create or replace function public\.bog_fixed_device_package_matches/)
    // Old prices are accepted only together with a matching package_price snapshot.
    expect(code).toMatch(/p_package_price is not null\s+and p_package_price ~ '\^\[1-9\]\[0-9\]\*\$'\s+and p_package_price = p_amount::text/)
    expect(code).toMatch(/\(p_device_slots = 1 and p_amount = 99\)\s+or \(p_device_slots = 2 and p_amount = 179\)/)
    // The function stays locked down.
    expect(code).toMatch(/revoke all on function public\.bog_fixed_device_package_matches\(integer, numeric, text\)\s+from public, anon, authenticated, service_role;/)
  })

  it('checks the real create_bog_pending_payment signature from migration 034', () => {
    expect(code).toContain("to_regprocedure('public.create_bog_pending_payment(uuid,text,text,uuid,numeric,integer,jsonb)')")
  })
})

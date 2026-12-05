import { spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'

/**
 * The four exam routes are protected (route-protection/routes.lock.json).
 * This test fails when any protected route file differs from the approved version.
 * Approve a wanted change with `npm run routes:approve -- <file>`,
 * or undo it with `npm run routes:restore -- <file>`.
 */
describe('route protection', () => {
  it('all four protected routes match the approved checkpoint', () => {
    const r = spawnSync(process.execPath, ['route-protection/route-guard.mjs', 'check'], { encoding: 'utf8' })
    expect(r.status, `${r.stdout}\n${r.stderr}`).toBe(0)
  })
})

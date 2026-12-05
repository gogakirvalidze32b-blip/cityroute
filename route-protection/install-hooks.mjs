#!/usr/bin/env node
/**
 * Installs the route-protection git pre-commit hook (npm run routes:hooks).
 * The hook lives in the shared .git/hooks folder and only runs where
 * route-protection/route-guard.mjs exists, so other worktrees are unaffected.
 * An existing pre-commit hook is kept and still runs first.
 */
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const MARK = '# cityroute-route-protection'
const r = spawnSync('git', ['rev-parse', '--git-common-dir'], { encoding: 'utf8' })
if (r.status !== 0) {
  console.error('routes:hooks: not a git repository')
  process.exit(1)
}
const hooksDir = join(resolve(r.stdout.trim()), 'hooks')
const hook = join(hooksDir, 'pre-commit')
let previous = ''
if (existsSync(hook)) {
  const text = readFileSync(hook, 'utf8')
  if (text.includes(MARK)) {
    console.log(`routes:hooks: already installed (${hook})`)
    process.exit(0)
  }
  renameSync(hook, `${hook}.before-route-protection`)
  previous = `\n"$(dirname "$0")/pre-commit.before-route-protection" "$@" || exit $?\n`
}
writeFileSync(
  hook,
  `#!/bin/sh
${MARK}
${previous}
# exec (no fork): only in a checkout that has the route guard
if [ -f route-protection/route-guard.mjs ]; then
  exec node route-protection/route-guard.mjs pre-commit
fi
exit 0
`,
)
try { chmodSync(hook, 0o755) } catch { /* Windows */ }
console.log(`routes:hooks: installed ${hook}`)

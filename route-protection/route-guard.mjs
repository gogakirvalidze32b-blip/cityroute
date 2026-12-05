#!/usr/bin/env node
/**
 * CityRoute — protection of the four exam routes (checkpoint 2026-12-06).
 *
 * Every protected file (route geometry, road lines, PIN kilometres / coordinates /
 * texts, finish, speed bands, GPS / arrow / PIN engine, PIN voice files) has a
 * SHA-256 in routes.lock.json and an exact copy in snapshot/. Any difference is
 * reported per route with a diff, and nothing goes through without an explicit "yes":
 *
 *   node route-protection/route-guard.mjs check        build / tests / CI: fail on any change
 *   node route-protection/route-guard.mjs pre-commit   git hook: asks კი / არა for staged changes
 *   node route-protection/route-guard.mjs approve [f]  "კი, დავუშვა ცვლილება" — new content becomes protected
 *   node route-protection/route-guard.mjs restore [f]  "არა, შევინარჩუნო" — protected version written back
 *   node route-protection/route-guard.mjs status       list protected files and their state
 *   node route-protection/route-guard.mjs init         (re)create lock + snapshot from the current files
 *
 * Only Node built-ins; git is used for diffs and the staged view when available.
 */
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import {
  closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync,
  readSync, readdirSync, rmSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..')
const LOCK_PATH = join(HERE, 'routes.lock.json')
const SNAPSHOT_DIR = join(HERE, 'snapshot')
const REJECTED_DIR = join(HERE, '.rejected')

const ROUTE_NAMES = { 1: 'მარშრუტი 1', 2: 'მარშრუტი 2', 3: 'მარშრუტი 3', 4: 'მარშრუტი 4' }
const ALL = [1, 2, 3, 4]

/** What is protected. `routes`: which exam routes the file belongs to. */
const PROTECTED = [
  // Geometry (the frozen line the GPS is matched to, incl. the reshaped finish U-turn)
  ...ALL.map((n) => ({ file: `src/data/route-geometry/route-${n}.geometry.json`, routes: [n], kind: 'geometry' })),
  ...ALL.map((n) => ({ file: `src/data/route-${n}-road.json`, routes: [n], kind: 'road line' })),
  { file: 'src/data/route-1-official.json', routes: [1], kind: 'official line' },
  { file: 'src/data/route-2-official.json', routes: [2], kind: 'official line' },
  { file: 'src/data/route-1-osrm.json', routes: [1], kind: 'road line' },
  { file: 'src/data/route-2-osrm.json', routes: [2], kind: 'road line' },
  { file: 'src/data/route-1-voice.ts', routes: [1], kind: 'PIN voice' },
  // PINs: kilometres (per route section) and coordinates / texts (per route rows)
  { file: 'src/data/pin-chainage.json', routes: ALL, kind: 'PIN kilometres', sections: 'route-key' },
  { file: 'src/data/audio-audit-pins.fixture.json', routes: ALL, kind: 'PIN coordinates/texts', sections: 'route-field' },
  // Route configuration shared by all four routes
  { file: 'src/data/telavi-routes.ts', routes: ALL, kind: 'routes + PINs' },
  { file: 'src/data/telavi-landmarks.ts', routes: ALL, kind: 'routes + PINs' },
  { file: 'src/data/route-polylines.ts', routes: ALL, kind: 'route lines' },
  { file: 'src/data/route-geometry.ts', routes: ALL, kind: 'geometry loader' },
  { file: 'src/data/pin-chainage.ts', routes: ALL, kind: 'PIN kilometres' },
  { file: 'src/data/route-finish.ts', routes: ALL, kind: 'finish' },
  { file: 'src/data/route-audio.ts', routes: ALL, kind: 'PIN audio' },
  { file: 'src/data/speed-km-bands.ts', routes: ALL, kind: 'speed bands' },
  { file: 'src/data/speed-limits.ts', routes: ALL, kind: 'speed limits' },
  // Engine: geometry, arrow, GPS, PIN trigger
  { file: 'src/lib/pure-route-geometry.ts', routes: ALL, kind: 'geometry / arrow bearing' },
  { file: 'src/lib/arrow-heading.ts', routes: ALL, kind: 'arrow' },
  { file: 'src/lib/round-route-corners.ts', routes: ALL, kind: 'route line' },
  { file: 'src/lib/pin-route-line.ts', routes: ALL, kind: 'route line' },
  { file: 'src/lib/pin-chainage-trigger.ts', routes: ALL, kind: 'PIN trigger' },
  { file: 'src/lib/pin-chainage-geometry.ts', routes: ALL, kind: 'PIN kilometres' },
  { file: 'src/lib/pin-audio.ts', routes: ALL, kind: 'PIN audio' },
  { file: 'src/lib/gps-gap-bridge.ts', routes: ALL, kind: 'GPS' },
  { file: 'src/lib/route-2-finish-relock.ts', routes: [2], kind: 'finish' },
  { file: 'src/components/ExamDriveSession.tsx', routes: ALL, kind: 'GPS / PIN / arrow engine' },
  // Start / finish voices
  { file: 'public/audio/დაწყება.wav', routes: ALL, kind: 'start voice', binary: true },
  { file: 'public/audio/ფინიში.wav', routes: ALL, kind: 'finish voice', binary: true },
  { file: 'public/audio/გილოცავთ.wav', routes: ALL, kind: 'finish voice', binary: true },
]
/** Every file in this folder is protected (PIN voice files). */
const PROTECTED_DIRS = [{ dir: 'public/audio/points', routes: ALL, kind: 'PIN voice file' }]

// ---------------------------------------------------------------------------

const rawSha256 = (buf) => createHash('sha256').update(buf).digest('hex')
/** Text files are compared with LF line endings (git on Windows checks them out as CRLF). */
const normalized = (buf, binary) => (binary || buf == null ? buf : Buffer.from(buf.toString('utf8').replace(/\r\n/g, '\n'), 'utf8'))
const contentSha256 = (entry, buf) => rawSha256(normalized(buf, entry.binary))
const sha256 = rawSha256
const abs = (file) => join(ROOT, ...file.split('/'))
const snap = (file) => join(SNAPSHOT_DIR, ...file.split('/'))
const routeLabel = (routes) =>
  routes.length === 4 ? 'ოთხივე მარშრუტი (მარშრუტი 1, 2, 3, 4)' : routes.map((n) => ROUTE_NAMES[n]).join(', ')

function git(args, opts = {}) {
  const r = spawnSync('git', args, { cwd: ROOT, encoding: opts.encoding ?? 'utf8', maxBuffer: 64 * 1024 * 1024 })
  return r.status === 0 ? r.stdout : null
}

function expandProtected() {
  const list = [...PROTECTED]
  for (const d of PROTECTED_DIRS) {
    const dirAbs = abs(d.dir)
    if (!existsSync(dirAbs)) continue
    for (const name of readdirSync(dirAbs).sort()) list.push({ file: `${d.dir}/${name}`, routes: d.routes, kind: d.kind, binary: true })
  }
  return list
}

/** Current content: working tree, or the staged (index) version for the commit hook. */
function readCurrent(file, source) {
  if (source === 'staged') {
    const out = git(['show', `:${file}`], { encoding: 'buffer' })
    if (out != null) return out
    return null
  }
  return existsSync(abs(file)) ? readFileSync(abs(file)) : null
}

function sectionHashes(entry, buf) {
  if (!entry.sections || buf == null) return null
  let data
  try { data = JSON.parse(buf.toString('utf8')) } catch { return null }
  const out = {}
  for (const n of ALL) {
    const part = entry.sections === 'route-key' ? data[`route-${n}`] : Array.isArray(data) ? data.filter((row) => row.route === n) : null
    out[n] = sha256(JSON.stringify(part ?? null))
  }
  return out
}

function loadLock() {
  if (!existsSync(LOCK_PATH)) {
    console.error('route-guard: routes.lock.json აკლია — გაუშვი `node route-protection/route-guard.mjs init`.')
    process.exit(2)
  }
  return JSON.parse(readFileSync(LOCK_PATH, 'utf8'))
}

function saveLock(lock) {
  writeFileSync(LOCK_PATH, `${JSON.stringify(lock, null, 2)}\n`)
}

function lockEntry(entry, buf) {
  return {
    file: entry.file,
    routes: entry.routes,
    kind: entry.kind,
    ...(entry.binary ? { binary: true } : {}),
    ...(entry.sections ? { sections: entry.sections } : {}),
    sha256: contentSha256(entry, buf),
    bytes: normalized(buf, entry.binary).length,
    ...(entry.sections ? { sectionSha256: sectionHashes(entry, buf) } : {}),
  }
}

/** All differences between the lock and the current files. */
function findChanges(lock, source) {
  const changes = []
  const locked = new Map(lock.files.map((e) => [e.file, e]))
  for (const e of lock.files) {
    const buf = readCurrent(e.file, source)
    if (buf == null) {
      changes.push({ entry: e, type: 'deleted', routes: e.routes, buf: null })
      continue
    }
    if (contentSha256(e, buf) === e.sha256) continue
    let routes = e.routes
    if (e.sectionSha256) {
      const now = sectionHashes(e, buf)
      if (now) {
        const touched = ALL.filter((n) => now[n] !== e.sectionSha256[n])
        if (touched.length) routes = touched
      }
    }
    changes.push({ entry: e, type: 'modified', routes, buf })
  }
  // New files in protected folders
  for (const d of PROTECTED_DIRS) {
    const names = source === 'staged'
      ? (git(['ls-files', '--cached', '--', d.dir]) ?? '').split('\n').filter(Boolean).map((p) => p.slice(d.dir.length + 1))
      : existsSync(abs(d.dir)) ? readdirSync(abs(d.dir)) : []
    for (const name of names) {
      const file = `${d.dir}/${name}`
      if (!locked.has(file)) changes.push({ entry: { file, routes: d.routes, kind: d.kind, binary: true }, type: 'added', routes: d.routes, buf: readCurrent(file, source) })
    }
  }
  return changes
}

/** JSON pretty-printed with [lat, lng] pairs kept on one line, so coordinate diffs are readable. */
function readable(buf, file) {
  const text = buf.toString('utf8')
  if (!file.endsWith('.json')) return text
  try {
    return JSON.stringify(JSON.parse(text), null, 1).replace(/\[\s*(-?[\d.eE+-]+),\s*(-?[\d.eE+-]+)\s*\]/g, '[$1, $2]')
  } catch {
    return text
  }
}

function diffText(change, maxLines = 60) {
  const { entry, buf, type } = change
  const oldPath = snap(entry.file)
  if (entry.binary) {
    const oldBytes = existsSync(oldPath) ? readFileSync(oldPath).length : 0
    if (type === 'added') return `  + ახალი ფაილი (${buf?.length ?? 0} ბაიტი)`
    if (type === 'deleted') return `  − ფაილი წაიშალა (იყო ${oldBytes} ბაიტი)`
    return `  ბინარული ფაილი შეიცვალა: ${oldBytes} → ${buf.length} ბაიტი (sha256 ${entry.sha256.slice(0, 12)} → ${rawSha256(buf).slice(0, 12)})`
  }
  const tmp = mkdtempSync(join(tmpdir(), 'route-guard-'))
  try {
    const a = join(tmp, 'protected'), b = join(tmp, 'new')
    writeFileSync(a, existsSync(oldPath) ? readable(readFileSync(oldPath), entry.file) : '')
    writeFileSync(b, buf ? readable(buf, entry.file) : '')
    const r = spawnSync('git', ['diff', '--no-index', '--no-color', '-U2', '--', a, b], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    let lines = (r.stdout || '').split('\n').filter((l) => !/^(diff --git|index |--- |\+\+\+ )/.test(l))
    if (!lines.join('').trim()) lines = ['  (მხოლოდ ფორმატი / ხაზის დაბოლოებები შეიცვალა)']
    const total = lines.length
    if (total > maxLines) lines = [...lines.slice(0, maxLines), `  … კიდევ ${total - maxLines} ხაზი — სრული diff: npm run routes:check -- --full`]
    return lines.map((l) => `  ${l}`).join('\n')
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}

function report(changes, { full = false } = {}) {
  const typeLabel = { modified: 'შეიცვალა', added: 'დაემატა', deleted: 'წაიშალა' }
  for (const c of changes) {
    console.log('')
    console.log('⚠️ დაცულ მარშრუტში ცვლილება აღმოჩენილია.')
    console.log(`მარშრუტი: ${routeLabel(c.routes)}`)
    console.log(`ფაილი: ${c.entry.file}  (${c.entry.kind}, ${typeLabel[c.type]})`)
    console.log('ძველი და ახალი ცვლილების განსხვავება:')
    console.log('  (− დაცული ვერსია, + ახალი ვერსია)')
    console.log(diffText(c, full ? Number.MAX_SAFE_INTEGER : 60))
  }
  console.log('')
  console.log('გსურს ამ ცვლილების დაშვება?')
  console.log('  1) კი, დავუშვა ცვლილება                       → npm run routes:approve -- <ფაილი>')
  console.log('  2) არა, შევინარჩუნო არსებული დაცული ვერსია    → npm run routes:restore -- <ფაილი>')
}

function applyApprove(lock, changes, source) {
  const byFile = new Map(lock.files.map((e, i) => [e.file, i]))
  for (const c of changes) {
    const target = snap(c.entry.file)
    if (c.type === 'deleted') {
      lock.files.splice(byFile.get(c.entry.file), 1)
      byFile.clear(); lock.files.forEach((e, i) => byFile.set(e.file, i))
      rmSync(target, { force: true })
      continue
    }
    const buf = c.buf ?? readCurrent(c.entry.file, source)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, buf)
    const next = lockEntry(c.entry, buf)
    if (byFile.has(c.entry.file)) lock.files[byFile.get(c.entry.file)] = next
    else { lock.files.push(next); byFile.set(c.entry.file, lock.files.length - 1) }
  }
  lock.approvals = [
    ...(lock.approvals ?? []),
    { at: new Date().toISOString(), files: changes.map((c) => `${c.entry.file} (${c.type})`) },
  ]
  saveLock(lock)
}

function applyRestore(changes) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  for (const c of changes) {
    const current = abs(c.entry.file)
    if (existsSync(current)) {
      // Keep the rejected version so nothing is lost by accident.
      const keep = join(REJECTED_DIR, stamp, ...c.entry.file.split('/'))
      mkdirSync(dirname(keep), { recursive: true })
      copyFileSync(current, keep)
    }
    if (c.type === 'added') {
      rmSync(current, { force: true })
    } else {
      mkdirSync(dirname(current), { recursive: true })
      copyFileSync(snap(c.entry.file), current)
    }
  }
  return join(REJECTED_DIR, stamp)
}

/** Ask on the real console (works inside a git hook); null when there is none. */
function askConsole(question) {
  // Tests: ROUTE_GUARD_ANSWER=1|2 answers, ROUTE_GUARD_NO_TTY=1 behaves like a GUI commit.
  if (process.env.ROUTE_GUARD_ANSWER) {
    process.stdout.write(`${question}${process.env.ROUTE_GUARD_ANSWER}\n`)
    return process.env.ROUTE_GUARD_ANSWER
  }
  if (process.env.ROUTE_GUARD_NO_TTY) return null
  let fd = null
  try {
    fd = openSync(process.platform === 'win32' ? '\\\\.\\CONIN$' : '/dev/tty', 'r')
  } catch {
    return null
  }
  try {
    process.stdout.write(question)
    const buf = Buffer.alloc(256)
    const n = readSync(fd, buf, 0, buf.length, null)
    return buf.toString('utf8', 0, n).trim()
  } catch {
    return null
  } finally {
    closeSync(fd)
  }
}

const filterByArgs = (changes, files) =>
  files.length ? changes.filter((c) => files.some((f) => c.entry.file === f.replace(/\\/g, '/') || c.entry.file.endsWith(`/${f}`))) : changes

// ---------------------------------------------------------------------------

const [cmd = 'check', ...rest] = process.argv.slice(2)
const flags = new Set(rest.filter((a) => a.startsWith('--')))
const fileArgs = rest.filter((a) => !a.startsWith('--'))

if (cmd === 'init') {
  const lock = {
    checkpoint: 'CityRoute-Routes-Checkpoint-2026-12-06',
    createdAt: new Date().toISOString(),
    gitCommit: (git(['rev-parse', 'HEAD']) ?? '').trim() || null,
    note: 'Four exam routes as deployed to cityroute.ge on 2026-12-06 (deployment cityroute-pmbk97yya, commit 912eb8d).',
    files: [],
    approvals: [],
  }
  rmSync(SNAPSHOT_DIR, { recursive: true, force: true })
  for (const entry of expandProtected()) {
    if (!existsSync(abs(entry.file))) {
      console.error(`route-guard init: ფაილი არ არსებობს: ${entry.file}`)
      process.exit(2)
    }
    const buf = readFileSync(abs(entry.file))
    mkdirSync(dirname(snap(entry.file)), { recursive: true })
    writeFileSync(snap(entry.file), buf)
    lock.files.push(lockEntry(entry, buf))
  }
  saveLock(lock)
  console.log(`route-guard: დაცულია ${lock.files.length} ფაილი (${lock.checkpoint}).`)
  process.exit(0)
}

const lock = loadLock()

if (cmd === 'status') {
  const changes = findChanges(lock, 'worktree')
  const changed = new Set(changes.map((c) => c.entry.file))
  console.log(`${lock.checkpoint} — ${lock.files.length} დაცული ფაილი, commit ${lock.gitCommit ?? '?'}`)
  for (const e of lock.files) console.log(`  ${changed.has(e.file) ? '✗ შეცვლილია' : '✓'}  ${e.file}  [${routeLabel(e.routes)}]`)
  for (const c of changes.filter((c) => c.type === 'added')) console.log(`  ✗ ახალი     ${c.entry.file}`)
  process.exit(changes.length ? 1 : 0)
}

if (cmd === 'check') {
  const changes = findChanges(lock, 'worktree')
  if (!changes.length) {
    if (!flags.has('--quiet')) console.log(`route-guard: ოთხივე მარშრუტი უცვლელია (${lock.files.length} დაცული ფაილი, ${lock.checkpoint}).`)
    process.exit(0)
  }
  report(changes, { full: flags.has('--full') })
  console.log('')
  console.log('⛔ Build / ტესტი შეჩერებულია: დაცული მარშრუტი შეიცვალა თქვენი დადასტურების გარეშე.')
  process.exit(1)
}

if (cmd === 'pre-commit') {
  const staged = new Set((git(['diff', '--cached', '--name-only', '--diff-filter=ACMRD']) ?? '').split('\n').filter(Boolean))
  const changes = findChanges(lock, 'staged').filter((c) => staged.has(c.entry.file))
  if (!changes.length) process.exit(0)
  report(changes)
  const answer = askConsole('\nაირჩიე 1 (კი) ან 2 (არა): ')
  if (answer === null) {
    console.log('\n⛔ Commit შეჩერებულია: დაცული მარშრუტის ცვლილებას შენი დადასტურება სჭირდება (კითხვის დასმა აქ ვერ მოხერხდა).')
    console.log('   კი → npm run routes:approve -- <ფაილი>   |   არა → npm run routes:restore -- <ფაილი>   შემდეგ თავიდან commit.')
    process.exit(1)
  }
  if (/^(1|კი|y|yes)$/i.test(answer)) {
    applyApprove(lock, changes, 'staged')
    spawnSync('git', ['add', '--', 'route-protection/routes.lock.json', 'route-protection/snapshot'], { cwd: ROOT })
    console.log('✅ ცვლილება დაშვებულია: ახალი ვერსია ახლა დაცულია (lock და snapshot განახლდა და commit-ში შევიდა).')
    process.exit(0)
  }
  const kept = applyRestore(changes)
  spawnSync('git', ['add', '--', ...changes.map((c) => c.entry.file)], { cwd: ROOT })
  console.log('🛡️ დაცული ვერსია შენარჩუნებულია: ფაილი აღდგა. უარყოფილი ვერსიის ასლი:', kept)
  console.log('   Commit შეჩერდა — გადახედე და თავიდან გაუშვი.')
  process.exit(1)
}

if (cmd === 'approve' || cmd === 'restore') {
  const changes = filterByArgs(findChanges(lock, 'worktree'), fileArgs)
  if (!changes.length) {
    console.log('route-guard: დაცულ ფაილებში ცვლილება არ არის.')
    process.exit(0)
  }
  if (cmd === 'approve') {
    applyApprove(lock, changes, 'worktree')
    for (const c of changes) console.log(`✅ დაშვებულია: ${c.entry.file} [${routeLabel(c.routes)}]`)
  } else {
    const kept = applyRestore(changes)
    for (const c of changes) console.log(`🛡️ აღდგა დაცული ვერსია: ${c.entry.file} [${routeLabel(c.routes)}]`)
    console.log(`   უარყოფილი ვერსიის ასლი: ${kept}`)
  }
  process.exit(0)
}

console.error(`route-guard: უცნობი ბრძანება "${cmd}". გამოიყენე check | pre-commit | approve | restore | status | init`)
process.exit(2)

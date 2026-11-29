// Uploads the verified CityRoute offline map (telavi-v1) to Cloudflare R2.
//
// SAFETY
// - DRY RUN BY DEFAULT. A real upload needs the explicit `--execute` flag.
// - Fixed bucket `cityroute-tiles`, fixed prefix `cityroute-map/telavi-v1/` (must match the manifest id).
// - Credentials ONLY from environment variables: R2_ACCOUNT_ID, R2_ACCESS_KEY_ID,
//   R2_SECRET_ACCESS_KEY. They are never printed, logged or written anywhere.
// - No delete operations exist in this script.
// - Every local file is checked against the manifest (size + SHA-256) before anything is sent.
// - Tiles first; every uploaded object is verified (HEAD: size + sha256 metadata); only then
//   manifest.json is uploaded LAST, so an interrupted upload never publishes an incomplete map.
// - Resume: re-running skips objects whose size and sha256 metadata already match.
// - Each PUT carries Content-MD5, so R2 rejects a body corrupted in transit.
//
// USAGE (run in YOUR terminal; credentials stay in that session):
//   node upload-r2.mjs                  dry run: local verification + upload plan (no network)
//   node upload-r2.mjs --check-remote   dry run + read-only HEAD of existing objects (needs credentials)
//   node upload-r2.mjs --execute        real upload (needs credentials)
//   node upload-r2.mjs --self-test      offline test of the upload logic against an in-memory fake R2
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { AwsClient } from 'aws4fetch'
import { OUT_DIR, TILES_DIR } from './config.mjs'

export const BUCKET = 'cityroute-tiles'
export const MAP_ID = 'telavi-v1'
export const PREFIX = `cityroute-map/${MAP_ID}/`
const TILE_CACHE_CONTROL = 'public, max-age=31536000, immutable'
const MANIFEST_CACHE_CONTROL = 'public, max-age=300'
const CONCURRENCY = 4
const MAX_ATTEMPTS = 5

// ---------------------------------------------------------------------------
// Local verification (no network)
// ---------------------------------------------------------------------------

/** Loads the manifest and verifies every local tile (size + SHA-256). Throws on any problem. */
export function loadAndVerifyLocal({ outDir = OUT_DIR, tilesDir = TILES_DIR } = {}) {
  const manifestPath = join(outDir, 'manifest.json')
  const manifestBytes = readFileSync(manifestPath)
  const manifest = JSON.parse(manifestBytes.toString('utf8'))
  if (manifest.schema !== 1) throw new Error('manifest: unsupported schema')
  if (manifest.id !== MAP_ID) throw new Error(`manifest id ${manifest.id} does not match fixed prefix ${PREFIX}`)
  if (!Array.isArray(manifest.tiles) || manifest.tiles.length !== manifest.tileCount) throw new Error('manifest: tileCount mismatch')
  const objects = []
  let total = 0
  const problems = []
  for (const [z, x, y, size, sha256] of manifest.tiles) {
    const file = join(tilesDir, String(z), String(x), `${y}.webp`)
    if (!existsSync(file)) { problems.push(`missing ${z}/${x}/${y}`); continue }
    const body = readFileSync(file)
    const hash = createHash('sha256').update(body).digest('hex')
    if (body.length !== size || hash !== sha256) { problems.push(`mismatch ${z}/${x}/${y}`); continue }
    total += size
    objects.push({
      key: `${PREFIX}${z}/${x}/${y}.webp`,
      file,
      size,
      sha256,
      md5: createHash('md5').update(body).digest('base64'),
      contentType: 'image/webp',
      cacheControl: TILE_CACHE_CONTROL,
    })
  }
  if (problems.length) throw new Error(`local verification failed (${problems.length}): ${problems.slice(0, 5).join(', ')}`)
  if (total !== manifest.totalBytes) throw new Error('manifest: totalBytes mismatch with local files')
  const manifestObject = {
    key: `${PREFIX}manifest.json`,
    file: manifestPath,
    size: manifestBytes.length,
    sha256: createHash('sha256').update(manifestBytes).digest('hex'),
    md5: createHash('md5').update(manifestBytes).digest('base64'),
    contentType: 'application/json',
    cacheControl: MANIFEST_CACHE_CONTROL,
  }
  return { manifest, objects, manifestObject }
}

// ---------------------------------------------------------------------------
// Remote operations (S3-compatible API via an injectable signed fetch)
// ---------------------------------------------------------------------------

/** Reads credentials from the environment. Never returns or prints secret values beyond the client. */
export function clientFromEnv(env = process.env) {
  const accountId = env.R2_ACCOUNT_ID
  const accessKeyId = env.R2_ACCESS_KEY_ID
  const secretAccessKey = env.R2_SECRET_ACCESS_KEY
  const missing = [['R2_ACCOUNT_ID', accountId], ['R2_ACCESS_KEY_ID', accessKeyId], ['R2_SECRET_ACCESS_KEY', secretAccessKey]]
    .filter(([, v]) => !v).map(([k]) => k)
  if (missing.length) throw new Error(`missing environment variables: ${missing.join(', ')} (values are never printed)`)
  if (!/^[0-9a-f]{32}$/i.test(accountId)) throw new Error('R2_ACCOUNT_ID does not look like a Cloudflare account id')
  const aws = new AwsClient({ accessKeyId, secretAccessKey, service: 's3', region: 'auto' })
  const endpoint = `https://${accountId}.r2.cloudflarestorage.com`
  return { fetch: (key, init) => aws.fetch(`${endpoint}/${BUCKET}/${key.split('/').map(encodeURIComponent).join('/')}`, init) }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** Retries network errors, 429 and 5xx; returns other responses (incl. 4xx) immediately. */
async function withRetry(label, run, { attempts = MAX_ATTEMPTS, baseDelay = 500 } = {}) {
  let lastError
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const response = await run()
      if (response.status !== 429 && response.status < 500) return response
      lastError = new Error(`${label}: HTTP ${response.status}`)
    } catch (error) {
      lastError = new Error(`${label}: ${error.message}`)
    }
    if (attempt < attempts) await sleep(baseDelay * 2 ** (attempt - 1))
  }
  throw lastError
}

/** True if the remote object exists with the same size and sha256 metadata. */
async function remoteMatches(client, object) {
  const response = await withRetry(`HEAD ${object.key}`, () => client.fetch(object.key, { method: 'HEAD' }))
  if (response.status === 404) return false
  if (response.status === 401 || response.status === 403) throw new Error(`HEAD ${object.key}: access denied (${response.status}) — check token scope`)
  if (!response.ok) throw new Error(`HEAD ${object.key}: HTTP ${response.status}`)
  return Number(response.headers.get('content-length')) === object.size && response.headers.get('x-amz-meta-sha256') === object.sha256
}

async function putObject(client, object) {
  const body = readFileSync(object.file)
  const response = await withRetry(`PUT ${object.key}`, () => client.fetch(object.key, {
    method: 'PUT',
    body,
    headers: {
      'content-type': object.contentType,
      'cache-control': object.cacheControl,
      'content-md5': object.md5,
      'x-amz-meta-sha256': object.sha256,
    },
  }))
  if (!response.ok) throw new Error(`PUT ${object.key}: HTTP ${response.status}`)
}

async function pool(items, worker, concurrency = CONCURRENCY) {
  let next = 0
  let failure = null
  const run = async () => {
    while (next < items.length && !failure) {
      const item = items[next++]
      try { await worker(item) } catch (error) { failure = failure ?? error }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, run))
  if (failure) throw failure
}

/**
 * Upload flow. With execute=false only HEADs are made (read-only remote check).
 * Returns counts; throws on any failure (nothing is ever deleted).
 */
export async function upload({ client, objects, manifestObject, execute, log = console.log }) {
  const stats = { skipped: 0, uploaded: 0, verified: 0, manifest: 'not uploaded' }
  // 1) Tiles: skip identical, upload the rest.
  let done = 0
  await pool(objects, async (object) => {
    if (await remoteMatches(client, object)) stats.skipped += 1
    else if (execute) { await putObject(client, object); stats.uploaded += 1 }
    done += 1
    if (done % 100 === 0 || done === objects.length) log(`tiles ${done}/${objects.length} (skipped ${stats.skipped}, uploaded ${stats.uploaded})`)
  })
  if (!execute) return { ...stats, wouldUpload: objects.length - stats.skipped }
  // 2) Verify every tile object before publishing the manifest.
  const bad = []
  await pool(objects, async (object) => {
    if (await remoteMatches(client, object)) stats.verified += 1
    else bad.push(object.key)
  })
  if (bad.length) throw new Error(`verification failed for ${bad.length} objects (manifest NOT uploaded): ${bad.slice(0, 5).join(', ')}`)
  // 3) Manifest last.
  if (await remoteMatches(client, manifestObject)) stats.manifest = 'already identical'
  else { await putObject(client, manifestObject); stats.manifest = 'uploaded' }
  if (!(await remoteMatches(client, manifestObject))) throw new Error('manifest verification failed after upload')
  return stats
}

// ---------------------------------------------------------------------------
// Offline self-test (in-memory fake R2; no credentials, no network)
// ---------------------------------------------------------------------------

function fakeR2({ failFirstPuts = 0, corruptKey = null } = {}) {
  const store = new Map()
  let putCalls = 0
  const ops = { put: 0, head: 0, delete: 0 }
  return {
    store,
    ops,
    fetch: async (key, init = {}) => {
      if (init.method === 'HEAD') {
        ops.head += 1
        const o = store.get(key)
        if (!o) return new Response(null, { status: 404 })
        return new Response(null, { status: 200, headers: { 'content-length': String(o.body.length), 'x-amz-meta-sha256': o.sha256 } })
      }
      if (init.method === 'PUT') {
        ops.put += 1
        putCalls += 1
        if (putCalls <= failFirstPuts) return new Response('slow down', { status: 503 })
        const body = Buffer.from(init.body)
        const md5 = createHash('md5').update(body).digest('base64')
        if (md5 !== init.headers['content-md5']) return new Response('BadDigest', { status: 400 })
        const sha256 = key === corruptKey ? '0'.repeat(64) : init.headers['x-amz-meta-sha256']
        store.set(key, { body, sha256, contentType: init.headers['content-type'], cacheControl: init.headers['cache-control'] })
        return new Response(null, { status: 200 })
      }
      if (init.method === 'DELETE') ops.delete += 1
      return new Response('unsupported', { status: 405 })
    },
  }
}

async function selfTest() {
  const assert = (cond, msg) => { if (!cond) throw new Error(`SELF-TEST FAILED: ${msg}`) }
  const quiet = () => {}
  const { objects, manifestObject } = loadAndVerifyLocal()
  const results = []

  // A) Full upload with transient 503s -> all uploaded, manifest last, correct headers.
  const r2 = fakeR2({ failFirstPuts: 3 })
  const order = []
  const tracking = { fetch: (k, i) => { if (i.method === 'PUT') order.push(k); return r2.fetch(k, i) } }
  const a = await upload({ client: tracking, objects, manifestObject, execute: true, log: quiet })
  assert(a.uploaded === objects.length && a.verified === objects.length && a.manifest === 'uploaded', 'full upload counts')
  assert(order[order.length - 1] === manifestObject.key, 'manifest must be the last PUT')
  const sample = r2.store.get(objects[0].key)
  assert(sample.contentType === 'image/webp' && sample.cacheControl === TILE_CACHE_CONTROL, 'tile headers')
  assert(r2.store.get(manifestObject.key).cacheControl === MANIFEST_CACHE_CONTROL, 'manifest headers')
  assert(r2.ops.delete === 0, 'no deletes')
  results.push(`A full upload: ${a.uploaded} tiles + manifest, 3 transient 503s retried, manifest last ✓`)

  // B) Re-run = resume/no-op: everything skipped, no PUTs.
  const putsBefore = r2.ops.put
  const b = await upload({ client: r2, objects, manifestObject, execute: true, log: quiet })
  assert(b.skipped === objects.length && b.uploaded === 0 && b.manifest === 'already identical' && r2.ops.put === putsBefore, 'idempotent re-run')
  results.push(`B re-run: ${b.skipped} skipped, 0 uploaded, manifest already identical ✓`)

  // C) Interrupted upload: first run stops mid-way (fatal 403 after N PUTs), manifest NOT uploaded; resume completes.
  const r2c = fakeR2()
  let puts = 0
  const failing = { fetch: (k, i) => (i.method === 'PUT' && ++puts > 500 ? Promise.resolve(new Response('denied', { status: 403 })) : r2c.fetch(k, i)) }
  let interrupted = false
  try { await upload({ client: failing, objects, manifestObject, execute: true, log: quiet }) } catch { interrupted = true }
  assert(interrupted && !r2c.store.has(manifestObject.key), 'interrupted upload must not publish the manifest')
  const storedAfterInterrupt = [...r2c.store.keys()].length
  const c = await upload({ client: r2c, objects, manifestObject, execute: true, log: quiet })
  assert(c.skipped === storedAfterInterrupt && c.uploaded === objects.length - storedAfterInterrupt && c.manifest === 'uploaded', 'resume counts')
  results.push(`C interrupted after ${storedAfterInterrupt} tiles: manifest not published; resume uploaded ${c.uploaded}, skipped ${c.skipped} ✓`)

  // D) Remote object with wrong sha metadata -> verification fails, manifest NOT uploaded.
  const r2d = fakeR2({ corruptKey: objects[10].key })
  let verifyFailed = false
  try { await upload({ client: r2d, objects, manifestObject, execute: true, log: quiet }) } catch (e) { verifyFailed = /verification failed/.test(e.message) }
  assert(verifyFailed && !r2d.store.has(manifestObject.key), 'bad remote object must block the manifest')
  results.push('D corrupted remote object: verification failed, manifest NOT uploaded ✓')

  // E) Dry run with remote check: no PUTs at all.
  const r2e = fakeR2()
  const e = await upload({ client: r2e, objects, manifestObject, execute: false, log: quiet })
  assert(r2e.ops.put === 0 && e.wouldUpload === objects.length, 'dry run must not PUT')
  results.push(`E dry run (remote check): 0 PUTs, would upload ${e.wouldUpload} ✓`)

  // F) Missing credentials -> clear error, no secret printed.
  let credError = ''
  try { clientFromEnv({ R2_ACCOUNT_ID: '', R2_ACCESS_KEY_ID: 'AKIA-SHOULD-NOT-APPEAR', R2_SECRET_ACCESS_KEY: '' }) } catch (err) { credError = err.message }
  assert(credError.includes('R2_ACCOUNT_ID') && credError.includes('R2_SECRET_ACCESS_KEY') && !credError.includes('AKIA-SHOULD-NOT-APPEAR'), 'credential error must not leak values')
  results.push('F missing credentials: clear error, no values printed ✓')

  // G) Source contains no delete operation.
  const src = readFileSync(new URL(import.meta.url), 'utf8').split('// Offline self-test')[0]
  assert(!/method:\s*'DELETE'|DeleteObject/i.test(src), 'no delete operations in upload code')
  results.push('G upload code contains no delete operation ✓')
  return results
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

async function main() {
  const args = new Set(process.argv.slice(2))
  const execute = args.has('--execute')
  console.log(`CityRoute offline map upload — bucket ${BUCKET}, prefix ${PREFIX}`)
  const { objects, manifestObject, manifest } = loadAndVerifyLocal()
  const bytes = objects.reduce((s, o) => s + o.size, 0)
  console.log(`local verification OK: ${objects.length} tiles, ${bytes} bytes, manifest ${manifestObject.size} bytes (sha256 ${manifestObject.sha256.slice(0, 12)}…), source ${manifest.source?.buildKey}`)

  if (args.has('--self-test')) {
    for (const line of await selfTest()) console.log(line)
    console.log('self-test passed (in-memory fake R2; no credentials, no network)')
    return
  }
  if (!execute && !args.has('--check-remote')) {
    console.log(`DRY RUN — nothing sent. Plan: HEAD each object, PUT missing/different tiles (${objects.length} max, ${CONCURRENCY} parallel),`)
    console.log('verify all tile objects, then PUT manifest.json LAST. Re-run with --check-remote (read-only) or --execute.')
    return
  }
  const client = clientFromEnv()
  const started = Date.now()
  const stats = await upload({ client, objects, manifestObject, execute })
  const report = { mode: execute ? 'execute' : 'check-remote', bucket: BUCKET, prefix: PREFIX, tiles: objects.length, bytes, ...stats, seconds: Math.round((Date.now() - started) / 1000), at: new Date().toISOString() }
  if (execute) writeFileSync(join(OUT_DIR, 'upload-report.json'), JSON.stringify(report, null, 2)) // no secrets
  console.log(JSON.stringify(report, null, 2))
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}`) {
  main().catch((error) => {
    console.error(`ERROR: ${error.message}`)
    process.exitCode = 1
  })
}

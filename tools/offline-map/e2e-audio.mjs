// Offline AUDIO regression (Stage 3) in Chromium: runs the app's real downloader
// (src/lib/offline-audio.ts from the Vite dev server) against the real public/audio
// WAVs, in an isolated browser profile. Usage: node e2e-audio.mjs [devOrigin]
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { REPO_ROOT } from './config.mjs'

const devOrigin = process.argv[2] ?? 'http://127.0.0.1:5180'
const require = createRequire(join(REPO_ROOT, 'package.json'))
const { chromium } = require('playwright')
const browser = await chromium.launch()
const context = await browser.newContext()
const page = await context.newPage()
await page.goto(`${devOrigin}/support`)
const result = await page.evaluate(async () => {
  const lib = await import('/src/lib/offline-audio.ts')
  const log = { before: await lib.checkOfflineAudio() }
  // Interrupt after 10 files by failing the network once, then resume.
  const realFetch = window.fetch
  let served = 0
  window.fetch = async (input, init) => {
    if (String(input).includes('/audio/') && ++served === 11) throw new TypeError('Failed to fetch (simulated drop)')
    return realFetch(input, init)
  }
  try { await lib.downloadOfflineAudio() } catch (e) { log.interrupted = String(e.message) }
  log.afterInterrupt = await lib.checkOfflineAudio()
  window.fetch = realFetch
  const progress = []
  log.final = await lib.downloadOfflineAudio((p) => progress.push(p.done))
  log.progressFirstLast = [progress[0], progress[progress.length - 1]]
  log.recheck = await lib.checkOfflineAudio()
  log.caches = await caches.keys()
  return log
})
await browser.close()
console.log(JSON.stringify(result, null, 2))

import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getPwaInstallState,
  isAndroidDevice,
  isIosDevice,
  isStandaloneDisplay,
  promptPwaInstall,
  resetPwaInstallForTests,
  startPwaInstallCapture,
} from './pwa-install'

const root = process.cwd()
const read = (path: string) => readFileSync(resolve(root, path), 'utf8')

function pngSize(path: string): [number, number] {
  const buf = readFileSync(resolve(root, path))
  expect(buf.subarray(1, 4).toString('ascii')).toBe('PNG')
  return [buf.readUInt32BE(16), buf.readUInt32BE(20)]
}

describe('PWA manifest and icons (Stage 1)', () => {
  const config = read('vite.config.ts')
  const html = read('index.html')

  it('ships real PNG icons at the declared sizes', () => {
    expect(pngSize('public/icons/icon-192.png')).toEqual([192, 192])
    expect(pngSize('public/icons/icon-512.png')).toEqual([512, 512])
    expect(pngSize('public/icons/maskable-512.png')).toEqual([512, 512])
    expect(pngSize('public/icons/apple-touch-icon.png')).toEqual([180, 180])
  })

  it('declares a complete manifest: id, scope, start_url, standalone, any orientation, 192/512/maskable', () => {
    expect(config).toMatch(/id: '\/'/)
    expect(config).toMatch(/scope: '\/'/)
    expect(config).toMatch(/start_url: '\/'/)
    expect(config).toMatch(/display: 'standalone'/)
    expect(config).toMatch(/orientation: 'any'/)
    expect(config).not.toMatch(/orientation: 'portrait'/)
    expect(config).toMatch(/src: '\/icons\/icon-192\.png', sizes: '192x192', type: 'image\/png', purpose: 'any'/)
    expect(config).toMatch(/src: '\/icons\/icon-512\.png', sizes: '512x512', type: 'image\/png', purpose: 'any'/)
    expect(config).toMatch(/src: '\/icons\/maskable-512\.png', sizes: '512x512', type: 'image\/png', purpose: 'maskable'/)
    expect(config).toMatch(/includeAssets: \['favicon\.svg', 'icons\/\*\.png'\]/)
    for (const icon of ['icon-192.png', 'icon-512.png', 'maskable-512.png']) {
      expect(existsSync(resolve(root, 'public/icons', icon))).toBe(true)
    }
  })

  it('keeps the effective vite.config.js manifest in sync (Vite loads .js before .ts)', () => {
    const effective = read('vite.config.js')
    for (const pattern of [
      /id: '\/'/,
      /scope: '\/'/,
      /orientation: 'any'/,
      /includeAssets: \['favicon\.svg', 'icons\/\*\.png'\]/,
      /src: '\/icons\/icon-192\.png', sizes: '192x192', type: 'image\/png', purpose: 'any'/,
      /src: '\/icons\/icon-512\.png', sizes: '512x512', type: 'image\/png', purpose: 'any'/,
      /src: '\/icons\/maskable-512\.png', sizes: '512x512', type: 'image\/png', purpose: 'maskable'/,
    ]) {
      expect(effective).toMatch(pattern)
    }
    expect(effective).not.toMatch(/orientation: 'portrait'/)
  })

  it('keeps the existing service worker caching rules (no offline changes in Stage 1)', () => {
    expect(config).toMatch(/registerType: 'autoUpdate'/)
    expect(config).toMatch(/cleanupOutdatedCaches: true/)
    expect(config).toMatch(/cacheName: 'routes-cache'/)
    expect(config).toMatch(/cacheName: 'audio-cache'/)
    expect(config).toMatch(/cacheName: 'osm-tiles'/)
  })

  it('adds the iOS Home Screen icon and meta tags', () => {
    expect(html).toMatch(/<link rel="apple-touch-icon" sizes="180x180" href="\/icons\/apple-touch-icon\.png" \/>/)
    expect(html).toMatch(/<meta name="apple-mobile-web-app-capable" content="yes" \/>/)
    expect(html).toMatch(/<meta name="apple-mobile-web-app-title" content="CityRoute" \/>/)
    expect(html).toMatch(/<meta name="apple-mobile-web-app-status-bar-style" content="black" \/>/)
    expect(html).toMatch(/<meta name="theme-color" content="#0f766e" \/>/)
  })
})

describe('PWA install detection', () => {
  beforeEach(() => resetPwaInstallForTests())
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('detects iPhone, iPad and iPadOS-as-Mac, but not Android or Windows', () => {
    expect(isIosDevice({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)', maxTouchPoints: 5 })).toBe(true)
    expect(isIosDevice({ userAgent: 'Mozilla/5.0 (iPad; CPU OS 16_0 like Mac OS X)', maxTouchPoints: 5 })).toBe(true)
    expect(isIosDevice({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 5 })).toBe(true)
    expect(isIosDevice({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 0 })).toBe(false)
    expect(isIosDevice({ userAgent: 'Mozilla/5.0 (Linux; Android 13) Chrome/120', maxTouchPoints: 5 })).toBe(false)
    expect(isIosDevice({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Edg/120', maxTouchPoints: 0 })).toBe(false)
  })

  it('detects Android phones, tablets, TVs/monitors and desktop-mode tablets, but not PCs or Chromebooks', () => {
    const coarse = (on: boolean) => () => ({ matches: on })
    expect(isAndroidDevice({ userAgent: 'Mozilla/5.0 (Linux; Android 13; Pixel 7) Mobile', maxTouchPoints: 5 }, coarse(true))).toBe(true)
    expect(isAndroidDevice({ userAgent: 'Mozilla/5.0 (Linux; Android 12; BRAVIA 4K) Chrome/120', maxTouchPoints: 0 }, coarse(false))).toBe(true)
    expect(isAndroidDevice({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Chrome/120', maxTouchPoints: 0, userAgentData: { platform: 'Android' } }, coarse(false))).toBe(true)
    expect(isAndroidDevice({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Chrome/120', maxTouchPoints: 10 }, coarse(true))).toBe(true)
    expect(isAndroidDevice({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Chrome/120', maxTouchPoints: 0 }, coarse(false))).toBe(false)
    expect(isAndroidDevice({ userAgent: 'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) Chrome/120', maxTouchPoints: 10 }, coarse(true))).toBe(false)
    expect(isAndroidDevice({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120', maxTouchPoints: 10 }, coarse(true))).toBe(false)
    expect(isAndroidDevice({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)', maxTouchPoints: 5 }, coarse(true))).toBe(false)
  })

  it('treats display-mode standalone and iOS navigator.standalone as installed', () => {
    const win = (standalone: boolean, iosStandalone?: boolean) => ({
      matchMedia: (query: string) => ({ matches: standalone && query.includes('standalone') }),
      navigator: { standalone: iosStandalone },
    }) as unknown as Window
    expect(isStandaloneDisplay(win(true))).toBe(true)
    expect(isStandaloneDisplay(win(false, true))).toBe(true)
    expect(isStandaloneDisplay(win(false))).toBe(false)
  })

  it('captures beforeinstallprompt once and uses it for a single native prompt (Android)', async () => {
    vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Linux; Android 13) Chrome/120 Mobile')
    const target = new EventTarget() as unknown as Window
    startPwaInstallCapture(target)
    expect(getPwaInstallState().canPrompt).toBe(false)

    const prompt = vi.fn(async () => {})
    const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
      prompt,
      userChoice: Promise.resolve({ outcome: 'accepted' as const }),
    })
    target.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect(getPwaInstallState().canPrompt).toBe(true)

    await expect(promptPwaInstall()).resolves.toBe('accepted')
    expect(prompt).toHaveBeenCalledOnce()
    expect(getPwaInstallState().canPrompt).toBe(false)
    await expect(promptPwaInstall()).resolves.toBe('unavailable')
  })

  it('hides install after appinstalled', () => {
    const target = new EventTarget() as unknown as Window
    startPwaInstallCapture(target)
    target.dispatchEvent(Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
      prompt: async () => {},
      userChoice: Promise.resolve({ outcome: 'dismissed' as const }),
    }))
    target.dispatchEvent(new Event('appinstalled'))
    expect(getPwaInstallState()).toMatchObject({ canPrompt: false, standalone: true })
  })
})

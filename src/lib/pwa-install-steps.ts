// Short manual install steps, shared by every install UI (routes-page banner, footer
// button, /install page). Shown only when the browser offers no direct install prompt
// (Android) or has no install API at all (iPhone / iPad).
import type { AndroidBrowser } from '@/lib/pwa-install'

export const ANDROID_INSTALL_STEPS: Record<AndroidBrowser, [string, string]> = {
  chrome: ['გახსენი Chrome-ის მენიუ ⋮ (ზედა მარჯვნივ).', 'აირჩიე „აპის ინსტალაცია“ / „Add to Home screen“ და დაადასტურე.'],
  samsung: ['გახსენი Samsung Internet-ის მენიუ ≡ (ქვემოთ).', 'აირჩიე „Add page to“ → „Home screen“ და დაადასტურე.'],
  edge: ['გახსენი Edge-ის მენიუ ⋯ (ქვემოთ).', 'აირჩიე „Add to phone“ / „Install app“ და დაადასტურე.'],
  firefox: ['გახსენი Firefox-ის მენიუ ⋮.', 'აირჩიე „Install“ / „Add to Home screen“ და დაადასტურე.'],
  opera: ['გახსენი Opera-ს მენიუ ⋮.', 'აირჩიე „Add to… → Home screen“ და დაადასტურე.'],
  other: ['ეს ბრაუზერი პირდაპირ ინსტალაციას ვერ უჭერს მხარს.', 'გახსენი გვერდი Google Chrome-ში და მენიუში ⋮ აირჩიე „აპის ინსტალაცია“.'],
}

export const ANDROID_BROWSER_NAME: Record<AndroidBrowser, string> = {
  chrome: 'Chrome',
  samsung: 'Samsung Internet',
  edge: 'Edge',
  firefox: 'Firefox',
  opera: 'Opera',
  other: 'ამ ბრაუზერში',
}

export const IOS_INSTALL_STEPS: readonly string[] = [
  'გახსენი ეს გვერდი Safari-ში.',
  'დააჭირე Share (გაზიარების) ღილაკს (⬆ ყუთი ისრით) — iPhone-ზე ეკრანის ქვემოთ, iPad-ზე ზემოთ.',
  'აირჩიე „Add to Home Screen“ (მთავარ ეკრანზე დამატება).',
  'დააჭირე „Add“ — CityRoute გამოჩნდება მთავარ ეკრანზე.',
]

export const PWA_NOTE = 'ეს არის PWA ვებ-აპის ინსტალაცია — არა Play Store-ის ან App Store-ის ოფიციალური აპლიკაცია.'

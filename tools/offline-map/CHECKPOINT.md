# CityRoute Offline — checkpoint (2026-11-28)

Branch `preview/design-plus-pin-audio-20261104`, all changes uncommitted. Nothing deployed,
Production untouched.

## Done and verified

| Area | State | Evidence |
|---|---|---|
| Stage 1 install (PWA) | done | unit tests |
| Stage 2A connection banner | done | unit tests |
| Stage 3 offline voice (30 WAV, `cityroute-voice-v1`) | done | `e2e-audio.mjs`, `e2e-offline-exam.mjs` (3/3 played offline) |
| Stage 4B tile pipeline (Telavi z12–18, 1,484 WebP, 11.6 MB) | done | `validate.mjs` report ok |
| Stage 4C downloader / card / map integration | done | `offline-map.test.ts` (20), card tests |
| Map update (new version kept separate, old removed only after verify) and delete | done | unit tests |
| **Full offline E2E on a production build** | **passes** | `e2e-offline-exam.mjs` (below) |

### e2e-offline-exam.mjs (production build, real service worker)
Online: real `OfflineMapCard` downloads 1,484 tiles (verified, "ready"), real `OfflineAudioCard`
downloads 30 voice files. Then the tile host is switched off **and** the browser goes offline,
the app is cold-reloaded on the exam route (demo route, synthetic GPS):

- 98 tile requests, all served by the service worker; 0 from network, 0 failed
- tiles load in preview, while driving, after zoom in/out and in FREE camera
- voice: 3/3 instructions played offline, no error banner
- camera: FOLLOW → drag → FREE → Recenter → FOLLOW
- PIN cards advance (PIN 1 → PIN 3), distance/time update; 0 page errors

Run: build with `VITE_OFFLINE_MAP_BASE_URL=https://cityroute-offline-e2e.vercel.app:5191/cityroute-map
VITE_PREVIEW_DEMO_MODE=true VERCEL_ENV=preview` into a scratch dir, create a throwaway pfx, then
`node e2e-offline-exam.mjs <buildDir> <pfx> [shotDir]` (see the file header).

### Full test suite (after all changes, 2026-11-28)
1,270 tests in 125 files: 1,235 passed, 35 failed. The 35 failures are the known baseline in
the same 8 files (exam-session-edge 16, routes-2-3-resume 13, and 1 each in audio-headroom,
audio-audit, exam-persistence.merge, route-arrow-sharp-tips, route-arrow-pin3-diag, pin-audio);
no new failures. TypeScript: 0 errors. Production build: ok, no secret keys in the bundle.

## Fixed in this pass
- **Crash when the offline tile host is enabled** (would have hit Production on enabling
  `VITE_OFFLINE_MAP_BASE_URL`): `MapBasemapLayers` passed `subdomains={undefined}`, Leaflet's
  `getTileUrl` threw. Now omitted when undefined; real-Leaflet regression test added.
- Demo route: shows CityRoute's own tiles only when the tile host is configured (otherwise
  unchanged: no basemap, no third-party calls) and has the two offline download cards.

## 24 h offline sign-in (approved by owner 2026-11-29) — implemented
Files: `src/lib/offline-auth.ts` (new), `src/context/AuthContext.tsx`, tests
`src/lib/offline-auth.test.ts` (7) + 9 new cases in `AuthContext.refocus.test.tsx`.

- **Saved** only after a fully successful online check (device session activated, profile +
  entitlement loaded, access active, Premium/Trial not expired); refreshed on every successful
  periodic check. Inactive/unentitled results erase it.
- **Used** only when the server cannot be reached (network error / timeout), never when it
  answered. Bound to the same user + device fingerprint. Valid until
  `min(last check + 24 h, subscription/trial expiry)`. A clock set backwards erases it.
- **Erased** on: server refusal (blocked / device limit / unknown answer), revoked session,
  SIGNED_OUT (also from another tab / revoked refresh token), sign-out, inactive entitlement.
- **Cold start offline with an expired access token**: the stored Supabase session is used only
  when a valid snapshot exists for that user.
- **90 s rule**: still applies when there is no snapshot; with a valid snapshot the app switches
  to offline mode instead of blocking.
- **Network back**: `online` event (and a 60 s retry) runs the full server check; access ends
  exactly at the offline limit with a clear message.

Security review (residual risks, accepted with the 24 h decision):
- A device revoked/blocked while offline keeps working until it reconnects or the 24 h end.
- The snapshot and clock are under the device owner's control (localStorage); a determined
  user could forge it. This is a convenience gate, not a security boundary: no server data is
  reachable offline (RLS unchanged), and offline content (bundled routes, downloaded voice/map)
  is already on the device. No new server permissions, no secrets stored (no tokens in the
  snapshot; Supabase keeps its own session as before).
- Device limit is still enforced at every online check; offline use cannot add a device slot.

Still not offline: **starting/resuming an exam** needs the server exam session (unchanged).

Tests after offline auth (2026-11-29): auth suites 71/71; full suite 1,297 tests — 1,261 passed,
36 failed = the known 35 baseline + 1 flaky `SupportPages.test.tsx` ("sends a message",
waitFor timeout under full-suite load). That file mocks `useAuth` entirely (unaffected by these
changes) and passed 3/3 re-runs. TypeScript: 0 errors.

## Not done — needs an owner decision (security model)
1. **Offline start of the real app.** → implemented above (24 h grace). `AuthContext` activates the device session and checks the
   entitlement on the server at every app start; only a 90 s network grace exists. A signed-in
   user who opens the app offline is blocked (`deviceBlocked`), and outside an active drive is
   blocked after ~90 s offline.
2. **Offline exam start/resume.** `ExamDriveSession` requires the server exam session
   (edge, tab-scoped, device-limited; migrations 028/030/031): load, create and every save go to
   the server, a failed save blocks further writes. Starting or resuming an exam offline is
   impossible by design.

Both are deliberate security controls (device limit, revocation, paid access). Making them work
offline means allowing access without a server check for some period → owner decision
(previously "Stage 2B", not approved). Proposal in the report.

## Not done — needs owner authorisation
- **Tile hosting:** R2 bucket `cityroute-tiles` + `tiles.cityroute.ge` + CORS are ready;
  the upload (`upload-r2.mjs --check-remote` then `--execute`) needs the owner's scoped R2 token
  set locally. Then `VITE_OFFLINE_MAP_BASE_URL=https://tiles.cityroute.ge/cityroute-map` on Preview.
- Real-device test (Android Chrome / iOS Safari installed PWA).

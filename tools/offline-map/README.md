# CityRoute offline map pipeline (Stage 4B)

Reproducible generation of the **Telavi offline map background** for CityRoute.
Not part of the app build: nothing here is imported by `src/`, and the app's
`package.json` / `node_modules` are only *read* (MapLibre, Leaflet, Playwright).

Output goes **outside the repository** (default `D:\CityRoute\offline-map-build\telavi-v1\`,
override with `CITYROUTE_MAP_BUILD_DIR`).

## Architecture (validated in Stage 4A/4B)

- The app keeps **Leaflet** and all navigation logic (GPS, heading, Follow/Free, recenter,
  route/PIN rendering, progress, distances, audio triggers). Only the **background tiles** change.
- Tiles are **static raster XYZ** images: `{z}/{x}/{y}.webp`, **256 CSS px rendered at 2×
  (512 px)**. Leaflet integration (Stage 4C): `tileSize: 256`, `detectRetina: false`,
  `minZoom 12`, `maxNativeZoom 18` (zoom 19–20 scale z18).
- Source data: **OpenStreetMap** via the public **Protomaps daily basemap build**, read with
  HTTP range requests for the Telavi area only. **No OSM public tile servers are used.**
- Rendering: **MapLibre GL** in headless Chromium, metatiles (4×4 tiles + 128 px buffer) sliced
  into tiles so labels/lines are continuous across tile edges.

## Steps

```powershell
cd tools/offline-map
npm install            # pmtiles, @protomaps/basemaps (this folder only)
node coverage.mjs      # required tile set from the app's route geometry (+ route coverage check)
node extract-vector.mjs [YYYYMMDD.pmtiles]   # Telavi vector extract (default: latest build)
node build-style.mjs   # driving-clarity style (Protomaps "light" + adjustments)
node render-tiles.mjs  # render + slice to WebP (blank-canvas guard, retries, page recycling)
node validate.mjs      # every tile: exists, WebP header, 512×512, full decode, blank check, SHA-256 → manifest.json
node inspect.mjs       # Leaflet screenshots with route overlay, tile-error + external-request check
```

`debug-view.mjs <z> <x> <y>` renders one view to a PNG for troubleshooting.

## Coverage (config.mjs)

| Zoom | Area | Purpose |
|---|---|---|
| 12–15 | route bounding box + 1 km | overview / route preview |
| 16–18 | route bounding box + 300 m | full exam area incl. side streets, junctions, detours |

`verifyRouteCoverage` checks every route point (densified every 10 m) with a ±250 m disc at z16–18.

## Style adjustments (build-style.mjs)

Base: `@protomaps/basemaps` "light" (BSD-3-Clause). For phones/car monitors/sunlight:
visible grey casings on all roads; hierarchy highway orange / major yellow / minor white;
lighter buildings; darker haloed labels; **Georgian-only labels** (`name:ka` → `name`);
POIs removed; Italic font replaced by Regular (Noto Sans Italic has no Georgian glyphs).

## Manifest (`manifest.json`)

`schema, name, version, id, format, mimeType, tileSize, pixelRatio, imageSize, minZoom,
maxNativeZoom, urlTemplate, bounds, routeBounds, coverage, tileCount, totalBytes, perZoom,
attribution, source, style, tiles: [[z, x, y, bytes, sha256], ...]`.
A downloader must treat the map as **Offline Ready only when every listed tile is stored and
matches its byte size (and optionally SHA-256)**.

## Licensing / attribution

- Map data © OpenStreetMap contributors, **ODbL 1.0**. Rendered tiles are a *Produced Work*;
  commercial use allowed **with visible attribution**.
- Required text on the map: **"© OpenStreetMap contributors"** (link to
  https://www.openstreetmap.org/copyright). Courtesy: "Protomaps".
- Style: @protomaps/basemaps BSD-3-Clause. Fonts: Noto Sans, SIL OFL 1.1. Sprites: Protomaps basemaps-assets.

## Updating the map

Run the steps again with a new `MAP_VERSION` (e.g. `v2`) → new folder `telavi-v2/` with its own
manifest. The app keeps using v1 until v2 is fully downloaded and verified (Stage 4C).

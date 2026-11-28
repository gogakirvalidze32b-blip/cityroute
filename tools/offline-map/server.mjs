// Local-only HTTP server for rendering and inspection (127.0.0.1). Serves:
//  /render.html, /inspect.html          pages in this folder
//  /lib/maplibre/*                      MapLibre 6 ES modules, read-only from the app's node_modules
//  /lib/leaflet.{js,css}                read-only from the app's node_modules
//  /vector/{z}/{x}/{y}.mvt              extracted Telavi vector tiles
//  /style.json                          generated style (origin filled in)
//  /assets/...                          fonts/sprites: disk cache, fetched once on demand
//                                       from https://protomaps.github.io/basemaps-assets/
//  /tiles/{z}/{x}/{y}.webp              generated raster tiles (inspection)
//  /routes.json                         app route lines (read-only)
//  /cityroute-map/telavi-v1/...         local stand-in for the future tile host (manifest + tiles)
import { createServer } from 'node:http'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, normalize } from 'node:path'
import { ASSETS_DIR, OUT_DIR, REPO_ROOT, TILES_DIR, TOOLS_DIR, VECTOR_DIR, loadRouteLines } from './config.mjs'

const ASSET_ORIGIN = 'https://protomaps.github.io/basemaps-assets/'
export const assetLog = { fetched: [], cached: 0 }

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.mvt': 'application/x-protobuf', '.pbf': 'application/x-protobuf', '.png': 'image/png', '.webp': 'image/webp',
}
const ext = (p) => p.slice(p.lastIndexOf('.'))

function safeJoin(base, rel) {
  const full = normalize(join(base, rel))
  if (!full.startsWith(normalize(base))) throw new Error('path escape')
  return full
}

async function asset(rel) {
  const file = safeJoin(ASSETS_DIR, rel)
  if (existsSync(file)) {
    assetLog.cached += 1
    return readFileSync(file)
  }
  if (!/^(fonts\/[^/]+\/\d+-\d+\.pbf|sprites\/v4\/light(@2x)?\.(json|png))$/.test(rel)) return null
  const response = await fetch(ASSET_ORIGIN + rel.split('/').map(encodeURIComponent).join('/'))
  if (!response.ok) return null
  const body = Buffer.from(await response.arrayBuffer())
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, body)
  assetLog.fetched.push({ rel, bytes: body.length })
  return body
}

export function startServer(port = 0) {
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1')
      const path = decodeURIComponent(url.pathname)
      const origin = `http://127.0.0.1:${server.address().port}`
      let body = null
      let type = TYPES[ext(path)] ?? 'application/octet-stream'
      if (path === '/render.html' || path === '/inspect.html') body = readFileSync(join(TOOLS_DIR, path.slice(1)))
      else if (path.startsWith('/lib/maplibre/')) {
        // MapLibre 6 ships ES modules (main + shared + worker); serve the dist folder read-only.
        const file = safeJoin(join(REPO_ROOT, 'node_modules/maplibre-gl/dist'), path.slice('/lib/maplibre/'.length))
        body = existsSync(file) ? readFileSync(file) : null
        if (path.endsWith('.mjs')) type = 'text/javascript'
      }
      else if (path === '/lib/leaflet.js') body = readFileSync(join(REPO_ROOT, 'node_modules/leaflet/dist/leaflet.js'))
      else if (path === '/lib/leaflet.css') body = readFileSync(join(REPO_ROOT, 'node_modules/leaflet/dist/leaflet.css'))
      else if (path === '/style.json') body = Buffer.from(readFileSync(join(OUT_DIR, 'style.json'), 'utf8').replaceAll('__ORIGIN__', origin))
      else if (path.startsWith('/preview/') && path.endsWith('.json')) {
        const file = safeJoin(join(OUT_DIR, 'preview'), path.slice('/preview/'.length))
        body = existsSync(file) ? Buffer.from(readFileSync(file, 'utf8').replaceAll('__ORIGIN__', origin)) : null
      }
      else if (path === '/routes.json') body = Buffer.from(JSON.stringify(loadRouteLines().map((l) => l.points)))
      else if (path.startsWith('/vector/')) {
        const file = safeJoin(VECTOR_DIR, path.slice('/vector/'.length))
        if (!existsSync(file)) { res.writeHead(204); res.end(); return }
        body = readFileSync(file)
      } else if (path === '/cityroute-map/telavi-v1/manifest.json') {
        // Local stand-in for the future host layout (<base>/telavi-v1/...), CORS enabled.
        body = readFileSync(join(OUT_DIR, 'manifest.json'))
      } else if (path.startsWith('/cityroute-map/telavi-v1/')) {
        const file = safeJoin(TILES_DIR, path.slice('/cityroute-map/telavi-v1/'.length))
        body = existsSync(file) ? readFileSync(file) : null
      } else if (path.startsWith('/tiles/')) {
        const file = safeJoin(TILES_DIR, path.slice('/tiles/'.length))
        body = existsSync(file) ? readFileSync(file) : null
      } else if (path.startsWith('/assets/')) body = await asset(path.slice('/assets/'.length))
      if (!body) { res.writeHead(404); res.end(); return }
      res.writeHead(200, { 'content-type': type, 'access-control-allow-origin': '*' })
      res.end(body)
    } catch (error) {
      res.writeHead(500); res.end(String(error))
    }
  })
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)))
}

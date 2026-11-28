// Builds the CityRoute driving map style from @protomaps/basemaps ("light" flavor,
// BSD-3) with small, documented readability adjustments for phones/car monitors.
// Writes OUT_DIR/style.json (__ORIGIN__ is filled in by server.mjs).
//   node build-style.mjs                      -> style.json (current/approved)
//   node build-style.mjs --oneway-text --out preview/style-oneway.json
//                                             -> preview variant with stronger one-way arrows
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { layers, namedFlavor } from '@protomaps/basemaps'
import { OUT_DIR } from './config.mjs'

/**
 * "light" flavor with driving-clarity colours (documented in README.md):
 * - visible grey casings on every road class (white roads on light ground had too
 *   little contrast for sunlight/car monitors);
 * - clear hierarchy: highway orange, major roads warm yellow, minor roads white;
 * - lighter buildings so roads stand out; darker, haloed labels.
 */
const flavor = {
  ...namedFlavor('light'),
  earth: '#e6e3de',
  buildings: '#d8d4ce',
  minor_service_casing: '#bdb7ae',
  minor_casing: '#a9a299',
  link_casing: '#a9a299',
  major_casing_early: '#c9a35c',
  major_casing_late: '#c9a35c',
  highway_casing_early: '#c98a4b',
  highway_casing_late: '#c98a4b',
  other: '#f7f7f7',
  minor_service: '#f7f7f7',
  minor_a: '#ffffff',
  minor_b: '#ffffff',
  link: '#ffe9a8',
  major: '#ffe08a',
  highway: '#ffc46b',
  bridges_major: '#ffe08a',
  bridges_highway: '#ffc46b',
  roads_label_minor: '#3f3a38',
  roads_label_minor_halo: '#ffffff',
  roads_label_major: '#2f2a28',
  roads_label_major_halo: '#ffffff',
  subplace_label: '#555555',
  city_label: '#333333',
  address_label: '#6b6461',
}
const base = layers('protomaps', flavor, { lang: 'ka' })

/** Georgian names only (OSM `name` in Telavi is Georgian): one clean line, no EN/RU duplicate. */
const GEORGIAN_NAME = ['coalesce', ['get', 'name:ka'], ['get', 'name']]
const LABEL_LAYERS = new Set(['roads_labels_minor', 'roads_labels_major', 'places_subplace', 'places_locality', 'water_waterway_label', 'water_label_lakes'])

const ONEWAY_TEXT = process.argv.includes('--oneway-text')
const outIndex = process.argv.indexOf('--out')
const OUT_FILE = outIndex > 0 ? join(OUT_DIR, process.argv[outIndex + 1]) : join(OUT_DIR, 'style.json')

/**
 * Stronger one-way arrows: the Protomaps "arrow" sprite is a fixed light-grey bitmap
 * (cannot be tinted) and is nearly invisible on yellow major roads. Replace it with a
 * dark "→" glyph (Noto Sans 8192-8447 range) drawn along the line direction, sparse
 * spacing, small size, white halo -> readable on yellow and white roads, not cluttered.
 */
function onewayTextLayer(l) {
  return {
    ...l,
    layout: {
      'symbol-placement': 'line',
      'symbol-spacing': 110,
      'text-field': '→',
      'text-font': ['Noto Sans Medium'],
      'text-size': 18,
      'text-keep-upright': false,
      'text-rotation-alignment': 'map',
      // Arrows are tiny: always draw them, and never let them push road names away.
      'text-allow-overlap': true,
      'text-ignore-placement': true,
    },
    paint: { 'text-color': '#4a423c', 'text-halo-color': 'rgba(255,255,255,0.9)', 'text-halo-width': 1.2 },
  }
}

function adjust(layer) {
  const l = structuredClone(layer)
  // Less clutter: POI icons/labels are not needed for exam driving.
  if (l.id === 'pois') return null
  if (l.id === 'roads_oneway' && ONEWAY_TEXT) return onewayTextLayer(l)
  if (LABEL_LAYERS.has(l.id) && l.layout?.['text-field']) l.layout['text-field'] = GEORGIAN_NAME
  // "Noto Sans Italic" has no Georgian glyphs (its 4096-4351 range is empty) → use Regular.
  if (JSON.stringify(l.layout?.['text-font'] ?? '').includes('Italic')) l.layout['text-font'] = ['Noto Sans Regular']
  // Stronger halo for small screens and sunlight.
  if (l.id === 'roads_labels_minor' || l.id === 'roads_labels_major') {
    l.paint = { ...l.paint, 'text-halo-width': 2, 'text-halo-color': '#ffffff' }
  }
  return l
}

const style = {
  version: 8,
  name: 'CityRoute Telavi (Protomaps light, OSM)',
  sources: {
    protomaps: {
      type: 'vector',
      tiles: ['__ORIGIN__/vector/{z}/{x}/{y}.mvt'],
      minzoom: 0,
      maxzoom: 15,
      attribution: '© OpenStreetMap contributors · Protomaps',
    },
  },
  glyphs: '__ORIGIN__/assets/fonts/{fontstack}/{range}.pbf',
  sprite: '__ORIGIN__/assets/sprites/v4/light',
  layers: base.map(adjust).filter(Boolean),
}

mkdirSync(dirname(OUT_FILE), { recursive: true })
writeFileSync(OUT_FILE, JSON.stringify(style, null, 2))
console.log('style layers', style.layers.length, '->', OUT_FILE, ONEWAY_TEXT ? '(one-way text arrows)' : '')

import { MAP_TILES } from '@/lib/map-tiles'
import '@/styles/map-attribution.css'

/**
 * Map data attribution required by the OpenStreetMap licence (ODbL).
 * A plain overlay (not a Leaflet control), so it stays upright and readable when the
 * live map rotates heading-up, and never interferes with dragging or the camera.
 */
export function MapAttribution({ className = '' }: { className?: string }) {
  return (
    <div className={`map-attribution ${className}`.trim()} data-testid="map-attribution">
      <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">
        {MAP_TILES.attributionText}
      </a>
    </div>
  )
}

import { useEffect, useMemo } from 'react'
import { CircleMarker, MapContainer, Tooltip, useMap } from 'react-leaflet'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { MapBasemapLayers } from '@/components/MapBasemapLayers'
import { MapAttribution } from '@/components/MapAttribution'
import { RoutePolyline } from '@/components/RoutePolyline'
import { getRouteOfficialPreviewMap } from '@/data/route-preview-maps'
import { OfficialRoutePreviewZoom } from '@/components/OfficialRoutePreviewZoom'
import { MAP_TILES } from '@/lib/map-tiles'
import { examMapRouteLines } from '@/lib/pin-route-line'
import { ROUTE_PIN_STYLE } from '@/lib/route-pin-style'
import type { LatLng } from '@/lib/gps'
import type { RouteWithPins } from '@/types/database'

type Props = {
  route: RouteWithPins
  selectedPinOrder?: number | null
  onPinSelect?: (sortOrder: number) => void
  offlineMaps?: boolean
  /** Use the live navigation map's turquoise route line and golden PINs (demo page). */
  navigationStyle?: boolean
}

function MapSizeFix() {
  const map = useMap()
  useEffect(() => {
    let frame = 0
    const invalidate = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        map.invalidateSize({ pan: false, debounceMoveend: true })
      })
    }
    const observer = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(invalidate)
      : null

    observer?.observe(map.getContainer())
    window.addEventListener('resize', invalidate, { passive: true })
    window.visualViewport?.addEventListener('resize', invalidate, { passive: true })
    document.addEventListener('fullscreenchange', invalidate)
    invalidate()

    return () => {
      cancelAnimationFrame(frame)
      observer?.disconnect()
      window.removeEventListener('resize', invalidate)
      window.visualViewport?.removeEventListener('resize', invalidate)
      document.removeEventListener('fullscreenchange', invalidate)
    }
  }, [map])
  return null
}

function FitRoutePreview({ positions }: { positions: LatLng[] }) {
  const map = useMap()
  useEffect(() => {
    if (positions.length < 2) return
    map.fitBounds(L.latLngBounds(positions.map(([lat, lng]) => [lat, lng])), {
      padding: [36, 36],
      maxZoom: 16,
      animate: false,
    })
  }, [map, positions])
  return null
}

function RoutePreviewZoomControls({ positions }: { positions: LatLng[] }) {
  const map = useMap()

  function resetToRouteOverview() {
    if (positions.length < 2) return
    map.fitBounds(L.latLngBounds(positions.map(([lat, lng]) => [lat, lng])), {
      padding: [36, 36],
      maxZoom: 16,
      animate: false,
    })
  }

  return (
    <div className="exam-preview__zoom-controls exam-preview__zoom-controls--route" role="group" aria-label="რუკის ზუმი">
      <button
        type="button"
        className="exam-preview__zoom-btn"
        aria-label="მასშტაბის გაზრდა"
        onPointerDown={(event) => event.stopPropagation()}
        onClick={() => map.zoomIn(1)}
      >
        +
      </button>
      <button
        type="button"
        className="exam-preview__zoom-btn"
        aria-label="მასშტაბის შემცირება"
        onPointerDown={(event) => event.stopPropagation()}
        onClick={() => map.zoomOut(1)}
      >
        −
      </button>
      <button
        type="button"
        className="exam-preview__zoom-btn exam-preview__zoom-btn--reset"
        aria-label="საწყისი ხედვა"
        onPointerDown={(event) => event.stopPropagation()}
        onClick={resetToRouteOverview}
      >
        ⟲
      </button>
    </div>
  )
}

function RoutePin({
  position,
  order,
  selected,
  onSelect,
  navigationStyle = false,
}: {
  position: LatLng
  order: number
  selected: boolean
  onSelect?: (sortOrder: number) => void
  navigationStyle?: boolean
}) {
  const nav = selected ? ROUTE_PIN_STYLE.next : ROUTE_PIN_STYLE.upcoming
  const pathOptions = navigationStyle
    ? {
        color: nav.stroke,
        fillColor: nav.fill,
        fillOpacity: nav.fillOpacity,
        opacity: nav.strokeOpacity,
        weight: nav.weight,
      }
    : {
        color: selected ? '#0f172a' : '#ffffff',
        fillColor: selected ? '#facc15' : '#1d4ed8',
        fillOpacity: 1,
        weight: selected ? 3 : 2,
      }
  return (
    <CircleMarker
      center={position}
      radius={navigationStyle ? nav.radius : selected ? 8 : 6}
      pathOptions={pathOptions}
      eventHandlers={onSelect ? { click: () => onSelect(order) } : undefined}
    >
      <Tooltip permanent direction="top" offset={[0, -5]} className="route-pin-tip">
        {order}
      </Tooltip>
    </CircleMarker>
  )
}

function RouteEndpoint({ position, kind }: { position: LatLng; kind: 'start' | 'finish' }) {
  const start = kind === 'start'
  return (
    <CircleMarker
      center={position}
      radius={12}
      pathOptions={{
        color: '#ffffff',
        fillColor: start ? '#16a34a' : '#dc2626',
        fillOpacity: 1,
        weight: 3,
      }}
    >
      <Tooltip permanent direction="top" offset={[0, -9]} className="route-ep-tip">
        {start ? 'START' : 'FINISH'}
      </Tooltip>
    </CircleMarker>
  )
}

function OfficialRoutePreviewImage({ map }: { map: NonNullable<ReturnType<typeof getRouteOfficialPreviewMap>> }) {
  return <OfficialRoutePreviewZoom map={map} />
}

function InteractiveRoutePreviewMap({
  route,
  selectedPinOrder,
  onPinSelect,
  offlineMaps = false,
  navigationStyle = false,
}: {
  route: RouteWithPins
  selectedPinOrder?: number | null
  onPinSelect?: (sortOrder: number) => void
  offlineMaps?: boolean
  navigationStyle?: boolean
}) {
  const pins = useMemo(() => [...route.pins].sort((a, b) => a.sort_order - b.sort_order), [route.pins])
  const lines = useMemo(() => examMapRouteLines(route.slug, pins), [route.slug, pins])
  const boundsPositions = useMemo(
    () => [...lines.flat(), ...pins.map((pin) => [pin.lat, pin.lng] as LatLng)],
    [lines, pins],
  )
  const startPin = pins[0]
  const finishPin = pins[pins.length - 1]
  if (!startPin || !finishPin || !lines.some((line) => line.length >= 2)) {
    return (
      <div className="exam-preview__map" role="alert">
        მარშრუტის რუკის მონაცემები ხელმისაწვდომი არ არის.
      </div>
    )
  }

  const start: LatLng = [startPin.lat, startPin.lng]
  const finish: LatLng = [finishPin.lat, finishPin.lng]

  return (
    <div
      className="exam-preview__map exam-preview__map--interactive"
      aria-label={`${route.name_ka} — მარშრუტის გადახედვა`}
    >
      <MapAttribution />
      <MapContainer
        key={route.id}
        center={start}
        zoom={12}
        className="exam-preview-map"
        zoomControl={false}
        attributionControl={false}
        scrollWheelZoom
        dragging
        doubleClickZoom
        touchZoom
        boxZoom={false}
        keyboard
        zoomSnap={0.25}
        zoomDelta={0.5}
        maxZoom={MAP_TILES.maxZoom}
        minZoom={10}
      >
        <MapBasemapLayers tiles={MAP_TILES} detectRetina enabled={!offlineMaps} />
        {lines.map((line, index) =>
          line.length >= 2 ? (
            <RoutePolyline key={index} positions={line} variant={navigationStyle ? 'navigation' : 'pins'} />
          ) : null,
        )}
        {pins.map((pin) => (
          <RoutePin
            key={pin.id}
            position={[pin.lat, pin.lng]}
            order={pin.sort_order}
            selected={pin.sort_order === selectedPinOrder}
            onSelect={onPinSelect}
            navigationStyle={navigationStyle}
          />
        ))}
        <RouteEndpoint position={start} kind="start" />
        <RouteEndpoint position={finish} kind="finish" />
        <FitRoutePreview positions={boundsPositions} />
        <RoutePreviewZoomControls positions={boundsPositions} />
        <MapSizeFix />
      </MapContainer>
      <div className="exam-preview__map-label">
        <strong>{route.name_ka}</strong>
        {route.license_category && (
          <span className="tag tag--category">
            {route.license_category === 'B' && '🚗 B'}
            {route.license_category === 'C' && '🚛 C'}
            {route.license_category === 'C,D' && '🚛🚌 C+D'}
          </span>
        )}
        {route.official_label && <span>{route.official_label}</span>}
      </div>
    </div>
  )
}

export function RoutePreviewMap({ route, selectedPinOrder, onPinSelect, offlineMaps, navigationStyle }: Props) {
  const officialMap = route.slug === 'route-5' ? getRouteOfficialPreviewMap(route.slug) : null
  if (officialMap) {
    return <OfficialRoutePreviewImage map={officialMap} />
  }
  return (
    <InteractiveRoutePreviewMap
      route={route}
      selectedPinOrder={selectedPinOrder}
      onPinSelect={onPinSelect}
      offlineMaps={offlineMaps}
      navigationStyle={navigationStyle}
    />
  )
}

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import L from 'leaflet'
import { RoutePreviewMap } from './RoutePreviewMap'
import { TELAVI_ROUTES_FALLBACK } from '@/data/telavi-routes'
import { examMapRouteLines } from '@/lib/pin-route-line'

const { fitBounds, mapContainer, zoomIn, zoomOut, leafletMap } = vi.hoisted(() => {
  const fitBounds = vi.fn()
  const mapContainer = vi.fn()
  const zoomIn = vi.fn()
  const zoomOut = vi.fn()
  return {
    fitBounds,
    mapContainer,
    zoomIn,
    zoomOut,
    leafletMap: {
      fitBounds,
      zoomIn,
      zoomOut,
      getContainer: () => mapContainer(),
      invalidateSize: vi.fn(),
    },
  }
})

vi.mock('react-leaflet', () => ({
  CircleMarker: ({
    center,
    pathOptions,
    children,
    eventHandlers,
  }: {
    center: [number, number]
    pathOptions?: { fillColor?: string }
    children?: ReactNode
    eventHandlers?: { click?: () => void }
  }) => (
    <div
      data-testid="route-marker"
      data-position={center.join(',')}
      data-fill={pathOptions?.fillColor}
      data-selected={pathOptions?.fillColor === '#facc15'}
      onClick={() => eventHandlers?.click?.()}
    >
      {children}
    </div>
  ),
  MapContainer: ({ children }: { children: ReactNode }) => (
    <div data-testid="route-map">{children}</div>
  ),
  Tooltip: ({
    children,
    className,
  }: {
    children: ReactNode
    className?: string
  }) => <span className={className}>{children}</span>,
  useMap: () => leafletMap,
}))

vi.mock('@/components/MapBasemapLayers', () => ({ MapBasemapLayers: () => null }))
vi.mock('@/components/RoutePolyline', () => ({
  RoutePolyline: ({
    positions,
    variant,
  }: {
    positions: [number, number][]
    variant: string
  }) => (
    <div
      data-testid="route-line"
      data-variant={variant}
      data-points={JSON.stringify(positions)}
    />
  ),
}))

describe('RoutePreviewMap for routes 1–4', () => {
  beforeEach(() => {
    fitBounds.mockClear()
    zoomIn.mockClear()
    zoomOut.mockClear()
    mapContainer.mockReturnValue(document.createElement('div'))
  })

  afterEach(cleanup)

  it.each([1, 2, 3, 4])('renders route %i pins, its road trace and endpoints', (number) => {
    const route = TELAVI_ROUTES_FALLBACK.find((item) => item.slug === `route-${number}`)!
    const pins = [...route.pins].sort((a, b) => a.sort_order - b.sort_order)

    render(<RoutePreviewMap route={route} />)

    const ordinaryMarkers = screen.getAllByTestId('route-marker')
    expect(ordinaryMarkers).toHaveLength(pins.length + 2)
    expect(
      ordinaryMarkers.slice(0, pins.length).map((marker) => marker.dataset.position),
    ).toEqual(pins.map((pin) => `${pin.lat},${pin.lng}`))
    expect(
      screen.getAllByText(/^\d+$/).map((marker) => marker.textContent),
    ).toEqual(pins.map((pin) => String(pin.sort_order)))
    expect(screen.getByText('START')).toBeTruthy()
    expect(screen.getByText('FINISH')).toBeTruthy()
    expect(screen.getByRole('group', { name: 'რუკის ზუმი' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'მასშტაბის გაზრდა' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'მასშტაბის შემცირება' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'საწყისი ხედვა' })).toBeInTheDocument()
    expect(ordinaryMarkers[pins.length].dataset.fill).toBe('#16a34a')
    expect(ordinaryMarkers[pins.length + 1].dataset.fill).toBe('#dc2626')

    const renderedLines = screen.getAllByTestId('route-line')
    const renderedLinePoints = renderedLines.map((line) => {
      expect(line.dataset.variant).toBe('pins')
      return JSON.parse(line.dataset.points!) as [number, number][]
    })
    expect(renderedLinePoints).toEqual(examMapRouteLines(route.slug, pins))
    expect(renderedLinePoints.flat().length).toBeGreaterThan(pins.length)
    const [bounds, fitOptions] = fitBounds.mock.calls.at(-1)!
    expect(fitOptions).toEqual(
      expect.objectContaining({ padding: [36, 36], maxZoom: 16, animate: false }),
    )
    for (const point of [
      ...renderedLinePoints.flat(),
      ...pins.map((pin) => [pin.lat, pin.lng] as [number, number]),
    ]) {
      expect(bounds.contains(L.latLng(point))).toBe(true)
    }
  })

  it('highlights a selected PIN and reports map selection', () => {
    const route = TELAVI_ROUTES_FALLBACK.find((item) => item.slug === 'route-2')!
    const onPinSelect = vi.fn()

    render(
      <RoutePreviewMap
        route={route}
        selectedPinOrder={2}
        onPinSelect={onPinSelect}
      />,
    )

    const markers = screen.getAllByTestId('route-marker')
    expect(markers[1].dataset.selected).toBe('true')
    fireEvent.click(markers[2])
    expect(onPinSelect).toHaveBeenCalledWith(3)
  })

  it('zooms the preview map and resets only when requested', () => {
    const route = TELAVI_ROUTES_FALLBACK.find((item) => item.slug === 'route-2')!
    const { rerender } = render(<RoutePreviewMap route={route} />)

    fitBounds.mockClear()
    fireEvent.click(screen.getByRole('button', { name: 'მასშტაბის გაზრდა' }))
    fireEvent.click(screen.getByRole('button', { name: 'მასშტაბის შემცირება' }))
    expect(zoomIn).toHaveBeenCalledWith(1)
    expect(zoomOut).toHaveBeenCalledWith(1)
    expect(fitBounds).not.toHaveBeenCalled()

    rerender(<RoutePreviewMap route={route} selectedPinOrder={2} />)
    expect(fitBounds).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'საწყისი ხედვა' }))
    expect(fitBounds).toHaveBeenCalledOnce()
  })
})

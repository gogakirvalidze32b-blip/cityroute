import { render, screen } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MapAttribution } from './MapAttribution'

describe('MapAttribution (OSM licence)', () => {
  it('shows the required OpenStreetMap credit linking to the copyright page', () => {
    render(<MapAttribution />)
    const link = screen.getByRole('link', { name: /© OpenStreetMap contributors/ })
    expect(link).toHaveAttribute('href', 'https://www.openstreetmap.org/copyright')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  })

  it('is placed on the live map OUTSIDE the rotating world and on the route preview map', () => {
    const live = readFileSync(resolve(process.cwd(), 'src/components/ExamLiveMapLeaflet.tsx'), 'utf8')
    const attributionAt = live.indexOf('<MapAttribution />')
    const worldAt = live.indexOf('className="exam-live-map__world"')
    expect(attributionAt).toBeGreaterThan(0)
    expect(attributionAt).toBeLessThan(worldAt)
    const preview = readFileSync(resolve(process.cwd(), 'src/components/RoutePreviewMap.tsx'), 'utf8')
    expect(preview).toContain('<MapAttribution />')
  })
})

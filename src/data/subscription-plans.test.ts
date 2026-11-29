import { describe, expect, it } from 'vitest'
import { calculatePrice } from './subscription-plans'

describe('Premium device pricing', () => {
  it('prices one device at 119 GEL and two devices at 199 GEL', () => {
    expect(calculatePrice('premium', 1)).toBe(119)
    expect(calculatePrice('premium', 2)).toBe(199)
  })
})

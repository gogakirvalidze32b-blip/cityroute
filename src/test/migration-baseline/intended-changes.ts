/**
 * Deliberate, reviewed changes since the pre-migration snapshot (pin-route-baseline.json).
 * The snapshot itself is never regenerated; every intended difference is listed here
 * explicitly so the guards still catch anything else.
 *
 * 2026-11-29 (owner request): PINs moved along the route by kilometre —
 *   R1/R3/R4 #2 +15 m, R1 #32 / R2 #26 / R3 #28 / R4 #29 +20 m, R1 #28 / R4 #25 −15 m —
 * and Route 4 #7, #11, #27 use the wider 20 m audio trigger.
 * Instruction text, audio, id, order and every other field must stay identical.
 */
export const INTENDED_POSITION_CHANGES: Readonly<Record<string, readonly number[]>> = {
  'route-1': [2, 28, 32],
  'route-2': [26],
  'route-3': [2, 28],
  'route-4': [2, 25, 29],
}

export const INTENDED_TRIGGER_CHANGES: Readonly<Record<string, Readonly<Record<number, number>>>> = {
  'route-4': { 7: 20, 11: 20, 27: 20 },
}

export function positionChangeIntended(slug: string, order: number): boolean {
  return INTENDED_POSITION_CHANGES[slug]?.includes(order) ?? false
}

export function intendedTriggerDistance(slug: string, order: number): number | undefined {
  return INTENDED_TRIGGER_CHANGES[slug]?.[order]
}

/**
 * GPS gap bridge (dead reckoning for PIN audio only).
 *
 * Phones drop GPS for a few seconds now and then (2026-12-05 realistic drive:
 * a 5–6 s gap at 45–70 km/h carried the car over a whole PIN speak window, so
 * the PIN was passed silently — a missed instruction). While fixes are missing,
 * the car's route progress is predicted from the last trustworthy fix
 * (chainage + GPS speed × elapsed, conservatively scaled) and the NEXT PIN is
 * spoken when the prediction reaches its speak point.
 *
 * Conservative by design: only short gaps, only at driving speed, only the
 * single next PIN close ahead, never PINs with special gating.
 */
import type { ChainagePin } from '@/lib/pin-chainage-trigger'

export type GapBridgeAnchor = {
  /** Device time the last trustworthy fix was received (ms). */
  readonly receivedAtMs: number
  /** Matched route chainage of that fix (m). */
  readonly chainageMeters: number
  /** GPS speed of that fix (m/s). */
  readonly speedMps: number
}

/** No prediction until a fix is this late (normal 1 Hz jitter never bridges). */
export const GAP_BRIDGE_MIN_GAP_MS = 1_600
/** Longer gaps: the car may have stopped or turned off — stop predicting. */
export const GAP_BRIDGE_MAX_GAP_MS = 7_000
/** Below this speed the car may stop any moment; no prediction. */
export const GAP_BRIDGE_MIN_SPEED_MPS = 4
/** Predicted distance = speed × time × this (braking before turns). */
export const GAP_BRIDGE_SPEED_FACTOR = 0.85
/** Only a PIN at most this far ahead of the last fix is bridged. */
export const GAP_BRIDGE_MAX_REACH_M = 130

export function gapBridgePredictedChainage(anchor: GapBridgeAnchor, nowMs: number): number | null {
  const gapMs = nowMs - anchor.receivedAtMs
  if (gapMs < GAP_BRIDGE_MIN_GAP_MS || gapMs > GAP_BRIDGE_MAX_GAP_MS) return null
  if (!(anchor.speedMps >= GAP_BRIDGE_MIN_SPEED_MPS)) return null
  return anchor.chainageMeters + anchor.speedMps * (gapMs / 1000) * GAP_BRIDGE_SPEED_FACTOR
}

/**
 * The sort order of the next PIN to speak now, or null.
 * `done`: orders already handled / playing / queued / passed.
 * `excluded`: orders with special gating (loop context, roundabout gates…).
 */
export function gapBridgeDuePin(
  anchor: GapBridgeAnchor | null,
  nowMs: number,
  pins: readonly ChainagePin[],
  done: ReadonlySet<number>,
  excluded: ReadonlySet<number>,
): number | null {
  if (!anchor) return null
  const predicted = gapBridgePredictedChainage(anchor, nowMs)
  if (predicted == null) return null
  const next = [...pins].sort((a, b) => a.sortOrder - b.sortOrder).find((pin) => !done.has(pin.sortOrder))
  if (!next || excluded.has(next.sortOrder)) return null
  // Behind the last fix (other pass / already passed) or far ahead: not ours to bridge.
  if (next.chainageMeters < anchor.chainageMeters - 5) return null
  if (next.chainageMeters - anchor.chainageMeters > GAP_BRIDGE_MAX_REACH_M) return null
  return predicted >= next.chainageMeters - next.leadMeters ? next.sortOrder : null
}

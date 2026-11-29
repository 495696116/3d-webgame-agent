import { Game } from '../src/core/engine'
import type { Replay } from '../src/core/model'
import { visualCases, visualSummary, type Physics, type Pixels } from '../src/core/probes'
import type { Patch } from '../src/core/repair'
import { thresholds, type Critique, type VisualFrame } from '../src/core/visual'
import { replayWitness } from './witness'

export type CameraMetrics = Omit<VisualFrame, 'image'>
export function measureCandidate(
  cases: Replay[],
  baseline: Pixels[],
  game: Game,
  physics: Physics,
  frames: CameraMetrics[],
) {
  const open = [...physics.cases, ...visualCases(game, frames)].map((c) => c.detectedDefect)
  const traces = cases.map((c) => {
    const before = replayWitness(c, c.rules, baseline),
      after = replayWitness(c, game.rules, frames, game.scene)
    return {
      caseId: c.caseId,
      buggy: before.hash,
      healed: after.hash,
      deterministic: before.deterministic && after.deterministic,
      reproduced: before.failed,
      resolved: !after.failed,
      measurement: [before.measurement, after.measurement],
      unit: after.unit,
    }
  })
  return {
    passed:
      physics.goal.connected &&
      physics.goal.won &&
      !open.length &&
      traces.every((t) => t.deterministic && t.reproduced && t.resolved),
    open,
    traces,
    pixels: frames,
  }
}
export interface Candidate {
  number: number
  patch: Patch
  physics: Physics
  review: Critique
  visual: ReturnType<typeof visualSummary>
  result: ReturnType<typeof measureCandidate>
}
export function betterCandidate(candidate: Candidate, previous: Candidate) {
  // First preserve a playable, reproducible level, then minimize open defects and their measured magnitude.
  function score(c: Candidate) {
    const dark = Math.max(0, thresholds.minCameraMean - c.visual.minCameraMean)
    return [
      Number(!c.result.passed),
      Number(!c.physics.goal.connected || !c.physics.goal.won),
      c.physics.cases.length,
      c.result.traces.filter((t) => !t.deterministic || !t.reproduced || !t.resolved).length,
      c.result.open.length,
      c.visual.clipped / (256 * 144 * 6) + dark / 255,
    ]
  }
  const a = score(candidate),
    b = score(previous),
    i = a.findIndex((v, i) => v !== b[i])
  return i >= 0 && a[i] < b[i]
}
export function materialFallback(parent: Candidate, current: Candidate) {
  const newDark = parent.result.pixels.some(
    (frame, i) =>
      frame.mean >= thresholds.minCameraMean && current.result.pixels[i].mean < thresholds.minCameraMean,
  )
  const weak = parent.visual.clipped > 0 && current.visual.clipped > parent.visual.clipped * 0.5
  if (!weak && !newDark) return undefined
  const r = current.patch.rules
  if (!newDark && r.metalness <= 0.08 && r.roughness >= 0.76 && r.reflectionGain <= 0.35) return undefined
  return {
    material: true,
    exposure:
      newDark || parent.visual.minCameraMean >= thresholds.minCameraMean
        ? parent.patch.rules.exposure
        : undefined,
  }
}

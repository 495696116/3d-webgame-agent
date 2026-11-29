import type { Pixels } from './probes'
import type { Replay, State } from './model'

export const thresholds = {
  channelFloor: 248,
  maxClippedPerCamera: 0,
  minMean: 56,
  minCameraMean: 56,
} as const
export type VisualCode = 'HIGHLIGHT_CLIP' | 'LOW_EXPOSURE'
export interface Finding {
  cameraId: number
  code: VisualCode
  severity: 'P2'
  metric: number
  suggestedFix: 'roughen-canopy' | 'reduce-exposure' | 'raise-exposure'
}
export interface Critique {
  source: string
  provider: string
  fallback: boolean
  note: string
  findings: Finding[]
}
export function pixelFindings(frames: Pixels[]): Finding[] {
  return frames.flatMap((f) => {
    const list: Finding[] = []
    if (f.clipped > thresholds.maxClippedPerCamera)
      list.push({
        cameraId: f.camera,
        code: 'HIGHLIGHT_CLIP',
        severity: 'P2',
        metric: f.clipped,
        suggestedFix: 'roughen-canopy',
      })
    if (f.mean < thresholds.minCameraMean)
      list.push({
        cameraId: f.camera,
        code: 'LOW_EXPOSURE',
        severity: 'P2',
        metric: f.mean,
        suggestedFix: 'raise-exposure',
      })
    return list
  })
}
export interface VisualFrame extends Pixels {
  cameraId: number
  pngSha256: string
  image: string
}
export interface VisualWitness {
  thresholds: typeof thresholds
  initialState: State
  actions: Replay['actions']
  before: VisualFrame[]
  after: VisualFrame[]
}

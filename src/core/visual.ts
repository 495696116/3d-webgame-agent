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
  model?: string
  modelFindings?: Finding[]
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

export function checkPngHeader(bytes: Uint8Array) {
  const signature = [137, 80, 78, 71, 13, 10, 26, 10]
  if (bytes.length < 33 || signature.some((b, i) => bytes[i] !== b)) throw Error('无效 PNG')
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (v.getUint32(12) !== 0x49484452 || v.getUint32(16) !== 256 || v.getUint32(20) !== 144)
    throw Error('机位尺寸必须是 256 × 144')
}
export function checkPixelMeasurements(actual: Pixels, expected: Pixels) {
  for (const k of ['clipped', 'mean', 'contrast', 'frameHash', 'width', 'height'] as const)
    if (actual[k] !== expected[k]) throw Error('PNG 测量不一致 · C' + (actual.camera + 1) + ' ' + k)
}

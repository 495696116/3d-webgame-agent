import { createHash } from 'node:crypto'
import { PNG } from 'pngjs'
import { histogram, type Capture } from '../src/core/probes'
import type { VisualFrame } from '../src/core/visual'

export function decodeCaptures(raw: Capture[], ticks: number[], repeatHashes?: string[]): VisualFrame[] {
  if (!Array.isArray(raw) || raw.length !== 6 || (repeatHashes && repeatHashes.length !== 6))
    throw Error('盲审需要六个机位')
  return raw.map((frame, i) => {
    if (
      frame.camera !== i ||
      frame.tick !== ticks[i] ||
      typeof frame.image !== 'string' ||
      !frame.image.startsWith('data:image/png;base64,')
    )
      throw Error('机位、锚点或 PNG 格式错误')
    const bytes = Buffer.from(frame.image.slice(22), 'base64')
    if (bytes.length < 24 || bytes.readUInt32BE(16) !== 256 || bytes.readUInt32BE(20) !== 144)
      throw Error('机位尺寸必须是 256 × 144')
    const png = PNG.sync.read(bytes),
      metrics = histogram(png.data, png.width, png.height, i, frame.tick)
    for (const k of ['clipped', 'mean', 'contrast', 'frameHash', 'width', 'height'] as const)
      if (metrics[k] !== frame[k]) throw Error('PNG 测量不一致 · C' + i + ' ' + k)
    if (repeatHashes && metrics.frameHash !== repeatHashes[i]) throw Error('重绘像素不一致 · C' + i)
    const pngSha256 = createHash('sha256').update(bytes).digest('hex')
    if ('pngSha256' in frame && frame.pngSha256 !== pngSha256) throw Error('PNG SHA-256 不一致 · C' + i)
    return { ...metrics, cameraId: i, pngSha256, image: frame.image }
  })
}

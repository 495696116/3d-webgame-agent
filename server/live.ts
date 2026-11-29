import { randomInt } from 'node:crypto'
import { PNG } from 'pngjs'
import challenge from '../deploy/dgx-spark/visual-challenge.json'
import { histogram } from '../src/core/probes'
import { pixelFindings } from '../src/core/visual'
import { blindReview, createBlueprint, provider } from './providers'

export async function verifyLive() {
  const config = provider(),
    entries = [...challenge.frames]
  for (let i = entries.length - 1; i > 0; i--) {
    const j = randomInt(i + 1)
    ;[entries[i], entries[j]] = [entries[j], entries[i]]
  }
  const frames = entries.map(({ image }, i) => {
    const png = PNG.sync.read(Buffer.from(image.slice(22), 'base64'))
    return { ...histogram(png.data, png.width, png.height, i, 0), image }
  })
  const expected = pixelFindings(frames)
  const text = await createBlueprint('无守卫、无落石的两柱沙漠关卡')
  const vision = await blindReview(frames),
    found = vision.modelFindings ?? []
  const verified =
    config.name === 'dgx' &&
    text.provider === 'dgx' &&
    !text.fallback &&
    text.model === config.textModel &&
    vision.provider === 'dgx' &&
    !vision.fallback &&
    vision.model === config.visionModel &&
    frames.length === 6 &&
    new Set(entries.map((f) => f.image)).size === 6 &&
    new Set(expected.map((f) => f.cameraId)).size >= 2 &&
    found.length === expected.length &&
    expected.every((e) => found.some((f) => e.cameraId === f.cameraId && e.code === f.code))
  return {
    provider: config.name,
    verified,
    text: { provider: text.provider, fallback: text.fallback, model: text.model, source: text.source },
    vision: {
      provider: vision.provider,
      fallback: vision.fallback,
      model: vision.model,
      source: vision.source,
      note: vision.note,
      cameraCount: frames.length,
      findings: found,
      expected: expected.map(({ cameraId, code }) => ({ cameraId, code })),
    },
  }
}

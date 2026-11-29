import { histogram } from '../core/probes'
import { checkPngHeader, checkPixelMeasurements, type VisualWitness } from '../core/visual'

export async function verifyBrowserWitness(witness: VisualWitness) {
  const canvas = new OffscreenCanvas(256, 144)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx || !globalThis.crypto?.subtle) throw Error('浏览器需要 Canvas 2D 和安全上下文中的 Web Crypto')
  for (const frames of [witness.before, witness.after])
    for (const frame of frames) {
      const bytes = Uint8Array.from(atob(frame.image.slice('data:image/png;base64,'.length)), (s) =>
        s.charCodeAt(0),
      )
      checkPngHeader(bytes)
      const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) =>
        b.toString(16).padStart(2, '0'),
      ).join('')
      if (hash !== frame.pngSha256) throw Error('C' + (frame.camera + 1) + ' PNG SHA-256 不一致')
      const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }), {
        colorSpaceConversion: 'none',
        premultiplyAlpha: 'none',
      })
      try {
        ctx.clearRect(0, 0, canvas.width, canvas.height)
        ctx.drawImage(bitmap, 0, 0)
        const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height)
        checkPixelMeasurements(
          histogram(pixels.data, pixels.width, pixels.height, frame.camera, frame.tick),
          frame,
        )
      } finally {
        bitmap.close()
      }
    }
}

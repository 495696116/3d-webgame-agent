import { createServer } from 'node:http'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { PNG } from 'pngjs'
import { histogram } from '../../src/core/probes'
import { pixelFindings } from '../../src/core/visual'

/** Local protocol fixture. All visual answers are derived from the PNGs the caller actually sends. */
export async function inferenceFixture() {
  const control = {
    mode: 'ok' as
      | 'ok'
      | 'single-image'
      | 'empty'
      | 'one-finding'
      | 'wrong-camera'
      | 'wrong-text-model'
      | 'wrong-vision-model'
      | 'fallback',
    suggestion: 'roughen-canopy' as 'roughen-canopy' | 'reduce-exposure',
    cameraCounts: [] as number[],
  }
  const server = createServer(async (req, res) => {
    try {
      if (req.url !== '/v1/chat/completions') {
        res.writeHead(404).end()
        return
      }
      let raw = ''
      for await (const piece of req) raw += piece
      const body = JSON.parse(raw)
      const content = body.messages.at(-1).content
      const visual = Array.isArray(content)
      let result
      if (visual) {
        const images = content.filter((part: { type: string }) => part.type === 'image_url')
        control.cameraCounts.push(images.length)
        if (images.length !== 6 || control.mode === 'single-image') {
          res.writeHead(400).end()
          return
        }
        const metrics = images.map((part: { image_url: { url: string } }, i: number) => {
          const png = PNG.sync.read(Buffer.from(part.image_url.url.slice(22), 'base64'))
          return histogram(png.data, png.width, png.height, i, 0)
        })
        let findings = pixelFindings(metrics).map((f) =>
          f.code === 'HIGHLIGHT_CLIP' ? { ...f, suggestedFix: control.suggestion } : f,
        )
        if (control.mode === 'empty') findings = []
        if (control.mode === 'one-finding') findings = findings.slice(0, 1)
        if (control.mode === 'wrong-camera')
          findings = findings.map((f) => ({ ...f, cameraId: (f.cameraId + 1) % 6 }))
        result = { findings }
      } else {
        const nonce = String(content).match(/field nonce equal to "([a-f0-9]+)"/)
        result = nonce
          ? { nonce: nonce[1] }
          : {
              title: '沙海双柱',
              biome: 'sand',
              pillars: 2,
              enemy: false,
              rocks: false,
              keys: 0,
              movingPlatform: false,
              rockWaves: 0,
            }
      }
      const wrong = control.mode === (visual ? 'wrong-vision-model' : 'wrong-text-model')
      res
        .writeHead(200, { 'Content-Type': 'application/json' })
        .end(
          JSON.stringify({
            fallback: control.mode === 'fallback',
            model: wrong ? 'different-model' : body.model,
            choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(result) } }],
          }),
        )
    } catch (error) {
      res.writeHead(500).end(String(error))
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const port = (server.address() as AddressInfo).port
  return {
    control,
    port,
    env: {
      AI_PROVIDER: 'dgx',
      OPENAI_BASE_URL: 'http://127.0.0.1:' + port + '/v1',
      VISION_BASE_URL: 'http://127.0.0.1:' + port + '/v1',
      TEXT_MODEL: 'Qwen/Qwen3-32B',
      VISION_MODEL: 'Qwen/Qwen2.5-VL-32B-Instruct',
    },
    close: () => {
      server.closeAllConnections()
      return new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}

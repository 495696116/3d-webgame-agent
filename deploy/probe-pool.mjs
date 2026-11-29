import { createServer } from 'node:http'
import { browser, openWorkbench, summarize } from '../scripts/browser.mjs'
const limit = Math.max(1, Math.min(4, Number(process.env.POOL_SIZE) || 2))
let active = 0,
  shared
async function ensureBrowser() {
  if (!shared)
    shared = browser()
      .then((b) => {
        b.on('disconnected', () => (shared = undefined))
        return b
      })
      .catch((e) => {
        shared = undefined
        throw e
      })
  return shared
}
const server = createServer(async (req, res) => {
  const send = (status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(body))
  }
  if (req.method === 'GET' && req.url === '/health') {
    send(200, { ok: true, active, limit })
    return
  }
  if (req.method !== 'POST' || req.url !== '/jobs') {
    send(404, { error: 'Unknown route' })
    return
  }
  if (active >= limit) {
    send(429, { error: 'All WebGL probe slots are busy' })
    return
  }
  active++
  let context
  try {
    let data = ''
    for await (const chunk of req) {
      data += chunk
      if (data.length > 10000) throw Error('Job too large')
    }
    const job = JSON.parse(data || '{}'),
      id = job.scene || 'ridge'
    if (
      !['ridge', 'bridge', 'forge'].includes(id) ||
      (job.prompt !== undefined && (typeof job.prompt !== 'string' || job.prompt.length > 800))
    )
      throw Error('Invalid scene or prompt')
    context = await (await ensureBrowser()).newContext({ viewport: { width: 1280, height: 720 } })
    const page = await context.newPage()
    await openWorkbench(page)
    const report = await page.evaluate(
      async ({ id, prompt }) => {
        if (prompt) return window.__WORKBENCH__.generate(prompt)
        if (id !== 'ridge') await window.__WORKBENCH__.load(id)
        return window.__WORKBENCH__.run()
      },
      { id, prompt: job.prompt },
    )
    send(200, { ...summarize(report), replay: await page.evaluate(() => window.__WORKBENCH__.replay()) })
  } catch (e) {
    send(400, { error: e.message })
  } finally {
    try {
      await context?.close()
    } finally {
      active--
    }
  }
})
server.listen(Number(process.env.PROBE_PORT ?? 4581), process.env.PROBE_HOST || '0.0.0.0', () =>
  console.log('WebGL probe pool listening at port ' + server.address().port),
)
process.on('SIGTERM', async () => {
  server.close()
  await (await shared)?.close()
})

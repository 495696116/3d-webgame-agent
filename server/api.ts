import { randomUUID } from 'node:crypto'
import { type IncomingMessage, type ServerResponse } from 'node:http'
import { PNG } from 'pngjs'
import { Game } from '../src/core/engine'
import { generate, original, type SceneSpec, type Replay } from '../src/core/model'
import { replayWitness } from './witness'
import { parseReplay, validateScene } from '../src/core/contract'
import { probe, histogram, visualCases, type Capture, type Physics, type Pixels } from '../src/core/probes'
import { repair, ruleSource, type Patch } from '../src/core/repair'
import { revise } from '../src/core/project'
import { blindReview, createBlueprint, provider } from './providers'

interface Event {
  seq: number
  stage: number
  message: string
  ms: number
}
interface Run {
  id: string
  scene: SceneSpec
  started: number
  events: Event[]
  clients: Set<ServerResponse>
  before?: Physics
  pixels?: Pixels[]
  patch?: Patch
  cases?: Replay[]
  imported?: Replay
  processing?: boolean
}
const runs = new Map<string, Run>()
function send(res: ServerResponse, code: number, body: unknown) {
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  })
  res.end(JSON.stringify(body))
}
function announce(run: Run, stage: number, message: string) {
  const event = { seq: run.events.length + 1, stage, message, ms: Date.now() - run.started }
  run.events.push(event)
  for (const sub of run.clients) sub.write(`id: ${event.seq}\ndata: ${JSON.stringify(event)}\n\n`)
}
async function read(req: IncomingMessage) {
  const chunks: Buffer[] = []
  let bytes = 0
  for await (const chunk of req) {
    const b = Buffer.from(chunk)
    bytes += b.length
    if (bytes > 4_000_000) throw Error('请求超过 4 MB')
    chunks.push(b)
  }
  return JSON.parse(Buffer.concat(chunks).toString() || '{}')
}
function decodeCaptures(raw: Capture[], repeatHashes: string[]) {
  if (!Array.isArray(raw) || raw.length !== 6) throw Error('盲审需要六个机位')
  return raw.map((frame, i) => {
    if (
      frame.camera !== i ||
      !Number.isSafeInteger(frame.tick) ||
      typeof frame.image !== 'string' ||
      !frame.image.startsWith('data:image/png;base64,')
    )
      throw Error('机位顺序或 PNG 格式错误')
    const bytes = Buffer.from(frame.image.slice(22), 'base64')
    if (bytes.length < 24 || bytes.readUInt32BE(16) !== 256 || bytes.readUInt32BE(20) !== 144)
      throw Error('机位采样尺寸必须是 256 × 144')
    const png = PNG.sync.read(bytes),
      metrics = histogram(png.data, png.width, png.height, i, frame.tick)
    if (metrics.frameHash !== frame.frameHash || metrics.frameHash !== repeatHashes?.[i])
      throw Error('机位 ' + (i + 1) + ' 重绘像素或 PNG 复算不一致')
    return { ...metrics, image: frame.image }
  })
}
function validatePhysics(reported: Physics, computed: Physics) {
  if (
    !reported ||
    reported.cells !== computed.cells ||
    JSON.stringify(reported.stuck) !== JSON.stringify(computed.stuck) ||
    reported.triggered !== computed.triggered ||
    reported.pulses !== computed.pulses ||
    Math.abs(reported.grip - computed.grip) > 1e-7 ||
    !Number.isFinite(reported.grip) ||
    reported.spawnDamage !== computed.spawnDamage
  )
    throw Error('浏览器和服务端物理探针结果不一致')
}
const strip = (frames: Capture[]) => frames.map(({ image: _image, ...frame }) => frame)
function evict() {
  for (const [id, run] of runs)
    if (Date.now() - run.started > 15 * 60_000) {
      for (const sub of run.clients) sub.end()
      runs.delete(id)
    }
}
export async function api(req: IncomingMessage, res: ServerResponse, path: string) {
  try {
    evict()
    if (path === '/api/backend' && req.method === 'GET') {
      const { name, label, textModel, visionModel, active } = provider()
      send(res, 200, {
        name,
        label,
        active,
        textModel: active ? textModel : null,
        visionModel: active ? visionModel : null,
      })
      return
    }
    if (path === '/api/health' && req.method === 'GET') {
      send(res, 200, { ok: true, service: '3d-webgame-agent', contract: '1.0' })
      return
    }
    if (path === '/api/generate' && req.method === 'POST') {
      const { prompt, base } = await read(req)
      if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 800)
        throw Error('请输入 1–800 字的关卡构想')
      if (base) validateScene(base)
      const { blueprint, source } = await createBlueprint(prompt.trim())
      const scene = base ? revise(base, prompt.trim(), blueprint) : generate(prompt.trim(), blueprint)
      send(res, 200, { scene, source, rulesSource: ruleSource(original(scene)) })
      return
    }
    if (path === '/api/runs' && req.method === 'POST') {
      const { scene, replay } = await read(req)
      validateScene(scene)
      const imported = replay ? parseReplay(JSON.stringify(replay), scene) : undefined
      if (imported && JSON.stringify(scene) !== JSON.stringify(imported.scene))
        throw Error('用例与当前工程不一致')
      if (runs.size >= 192) {
        send(res, 429, { error: '当前审计队列已满，请稍后重试' })
        return
      }
      const run: Run = {
        id: randomUUID(),
        scene,
        started: Date.now(),
        events: [],
        clients: new Set(),
        imported,
      }
      runs.set(run.id, run)
      announce(run, 0, '工程契约、种子与可执行规则已装载')
      send(res, 201, { id: run.id, events: run.events })
      return
    }
    const match = path.match(/^\/api\/runs\/([a-f0-9-]{36})\/(events|probes|vision|patch|verify)$/)
    const run = match ? runs.get(match[1]) : null
    if (!run || !match) {
      send(res, 404, { error: '运行记录不存在或已过期' })
      return
    }
    const action = match[2]
    if (action === 'events' && req.method === 'GET') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-store',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      })
      res.write(': connected\n\n')
      for (const e of run.events)
        if (e.seq > Number(req.headers['last-event-id'] || 0))
          res.write(`id: ${e.seq}\ndata: ${JSON.stringify(e)}\n\n`)
      run.clients.add(res)
      const heartbeat = setInterval(() => res.write(': alive\n\n'), 12000)
      res.on('close', () => {
        clearInterval(heartbeat)
        run.clients.delete(res)
      })
      return
    }
    if (req.method !== 'POST') {
      send(res, 405, { error: '请求方法错误' })
      return
    }
    if (run.processing) {
      send(res, 409, { error: '当前阶段正在执行' })
      return
    }
    run.processing = true
    try {
      const body = await read(req),
        stage = run.events.length
      if ((['', 'probes', 'vision', 'patch', 'verify'] as string[])[stage] !== action) {
        send(res, 409, { error: '运行阶段顺序不符' })
        return
      }
      const game = new Game(run.scene, original(run.scene))
      if (action === 'probes') {
        const before = probe(game)
        validatePhysics(body.physics, before)
        run.before = before
        announce(run, 1, `${before.cells} 个网格中心 · ${before.pulses} 个脉冲 · RightHand`)
        send(res, 200, { events: run.events })
        return
      }
      if (action === 'vision') {
        const frames = decodeCaptures(body.frames, body.repeatHashes)
        run.pixels = strip(frames)
        const review = await blindReview(frames)
        run.cases = [...run.before!.cases, ...visualCases(game, frames)]
        if (run.imported)
          run.cases = [run.imported, ...run.cases.filter((p) => p.caseId !== run.imported!.caseId)]
        announce(run, 2, `6 个 PNG 帧已在服务端独立复算 · ${review.source}`)
        send(res, 200, { review, events: run.events, defects: run.cases.map((c) => c.detectedDefect) })
        return
      }
      if (action === 'patch') {
        run.patch = repair(game.rules, run.before!, run.pixels!)
        announce(run, 3, `已生成 ${run.patch.edits.length} 项规则修改，等待同序列复测`)
        send(res, 200, { patch: run.patch, events: run.events })
        return
      }
      game.rules = run.patch!.rules
      const frames = decodeCaptures(body.frames, body.repeatHashes),
        after = probe(game)
      validatePhysics(body.physics, after)
      const open = [...after.cases, ...visualCases(game, frames)].map((c) => c.detectedDefect)
      const traces = run.cases!.map((c) => {
        const before = replayWitness(c, c.rules, run.pixels!),
          after = replayWitness(c, game.rules, frames)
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
      const passed = open.length === 0 && traces.every((t) => t.deterministic && t.reproduced && t.resolved)
      announce(run, 3, passed ? '同种子逐帧回归通过' : '回归发现未修复缺陷')
      send(res, 200, { passed, traces, open, events: run.events, pixels: strip(frames) })
      return
    } finally {
      run.processing = false
    }
  } catch (e) {
    send(res, 400, { error: (e as Error).message })
  }
}

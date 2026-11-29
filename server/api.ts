import { PNG } from 'pngjs'
import { randomUUID } from 'node:crypto'
import { type IncomingMessage, type ServerResponse } from 'node:http'
import { decodeCaptures } from './frames'
import { receipt } from '../src/core/mechanics'
import type { Critique, VisualFrame } from '../src/core/visual'
import { Game } from '../src/core/engine'
import {
  generate,
  original,
  type SceneSpec,
  type Replay,
  ENGINE_VERSION,
  type Rules,
} from '../src/core/model'
import { replayWitness } from './witness'
import { parseReplay, validateScene } from '../src/core/contract'
import { probe, histogram, visualSummary, visualCases, type Physics } from '../src/core/probes'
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
  pixels?: Omit<VisualFrame, 'image'>[]
  rules: Rules
  next: 'probes' | 'vision' | 'patch' | 'verify' | 'done'
  review?: Critique
  attempts: {
    number: number
    passed: boolean
    open: string[]
    visual: ReturnType<typeof visualSummary>
    findings: Critique['findings']
    source: string
    rules: Rules
    won: boolean
  }[]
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
function validatePhysics(reported: Physics, computed: Physics) {
  if (
    !reported ||
    reported.cells !== computed.cells ||
    JSON.stringify(reported.goal) !== JSON.stringify(computed.goal) ||
    JSON.stringify(reported.grid) !== JSON.stringify(computed.grid) ||
    JSON.stringify(reported.stuck) !== JSON.stringify(computed.stuck) ||
    reported.triggered !== computed.triggered ||
    reported.pulses !== computed.pulses ||
    Math.abs(reported.grip - computed.grip) > 1e-7 ||
    !Number.isFinite(reported.grip) ||
    reported.spawnDamage !== computed.spawnDamage
  )
    throw Error('浏览器和服务端物理探针结果不一致')
}
const strip = (frames: VisualFrame[]) => frames.map(({ image: _image, ...frame }) => frame)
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
      send(res, 200, {
        ok: true,
        service: '3d-webgame-agent',
        contract: '1.1',
        engineVersion: ENGINE_VERSION,
      })
      return
    }
    if (path === '/api/verify-live' && req.method === 'POST') {
      if (provider().name !== 'dgx') {
        send(res, 409, { provider: provider().name, verified: false })
        return
      }
      const png = new PNG({ width: 256, height: 144 })
      png.data.fill(255)
      const frame = {
        ...histogram(png.data, 256, 144, 0, 0),
        image: 'data:image/png;base64,' + PNG.sync.write(png).toString('base64'),
      }
      const text = await createBlueprint('无守卫、无落石的两柱沙漠关卡')
      const vision = await blindReview([frame])
      const verified =
        text.provider === 'dgx' && !text.fallback && vision.provider === 'dgx' && !vision.fallback
      send(res, verified ? 200 : 503, {
        provider: provider().name,
        verified,
        text: { provider: text.provider, fallback: text.fallback, source: text.source },
        vision: {
          provider: vision.provider,
          fallback: vision.fallback,
          source: vision.source,
          note: vision.note,
        },
      })
      return
    }
    if (path === '/api/generate' && req.method === 'POST') {
      const { prompt, base } = await read(req)
      if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 800)
        throw Error('请输入 1–800 字的关卡构想')
      if (base) validateScene(base)
      const { blueprint, ...inference } = await createBlueprint(prompt.trim())
      const scene = base ? revise(base, prompt.trim(), blueprint) : generate(prompt.trim(), blueprint)
      send(res, 200, {
        scene,
        ...inference,
        receipt: receipt(scene, prompt),
        rulesSource: ruleSource(original(scene)),
      })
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
        rules: imported?.rules ?? original(scene),
        next: 'probes',
        attempts: [],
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
      if (run.next === 'done') {
        res.end('event: complete\ndata: {}\n\n')
        return
      }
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
      const body = await read(req)
      if (run.next !== action) {
        send(res, 409, { error: '运行阶段顺序不符' })
        return
      }
      const game = new Game(run.scene, run.rules)
      const candidateScene = run.patch?.scene ?? run.scene
      const witness =
        run.imported?.visualWitness ??
        (run.imported && ['HIGHLIGHT_CLIP', 'LOW_EXPOSURE'].includes(run.imported.detectedDefect.code)
          ? run.imported
          : undefined)
      const ticks = Array.from(
        { length: 6 },
        (_, i) =>
          (witness?.initialState.tick ?? 0) + (i === 5 ? Math.min(12, witness?.actions.length ?? 96) : 0),
      )
      function capture() {
        if (!Array.isArray(body.repeatHashes)) throw Error('缺少重复抓帧校验')
        return decodeCaptures(body.frames, ticks, body.repeatHashes)
      }
      if (action === 'probes') {
        const before = probe(game)
        validatePhysics(body.physics, before)
        run.before = before
        run.next = 'vision'
        announce(
          run,
          1,
          before.cells +
            ' 格 · 出生到终点 ' +
            (before.goal.connected ? '连通' : '阻断') +
            ' · Bot ' +
            before.goal.tick +
            ' T / won=' +
            before.goal.won,
        )
        send(res, 200, { events: run.events })
        return
      }
      if (action === 'vision') {
        const frames = capture()
        run.pixels = strip(frames)
        const review = (run.review = await blindReview(frames))
        run.next = 'patch'
        run.cases = [...run.before!.cases, ...visualCases(game, frames)]
        if (run.imported)
          run.cases = [run.imported, ...run.cases.filter((p) => p.caseId !== run.imported!.caseId)]
        announce(run, 2, `6 个 PNG 帧已在服务端独立复算 · ${review.source}`)
        send(res, 200, {
          review,
          pixels: run.pixels,
          events: run.events,
          defects: run.cases.map((c) => c.detectedDefect),
        })
        return
      }
      if (action === 'patch') {
        run.patch = repair(game.rules, run.before!, run.review!.findings, 1, run.scene)
        run.next = 'verify'
        announce(run, 3, 'Attempt #1 已热应用，等待六机位与通关实跑')
        send(res, 200, { patch: run.patch, events: run.events })
        return
      }
      game.rules = run.patch!.rules
      game.scene = candidateScene
      const frames = capture(),
        after = probe(game)
      validatePhysics(body.physics, after)
      const open = [...after.cases, ...visualCases(game, frames)].map((c) => c.detectedDefect)
      const traces = run.cases!.map((c) => {
        const before = replayWitness(c, c.rules, run.pixels!),
          after = replayWitness(c, game.rules, frames, candidateScene)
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
      const passed =
        after.goal.connected &&
        after.goal.won &&
        open.length === 0 &&
        traces.every((t) => t.deterministic && t.reproduced && t.resolved)
      const diagnosis = await blindReview(frames)
      const attempt = run.attempts.length + 1
      run.attempts.push({
        number: attempt,
        passed,
        open: open.map((d) => d.code),
        visual: visualSummary(frames),
        findings: diagnosis.findings,
        source: diagnosis.source,
        rules: { ...game.rules },
        won: after.goal.won,
      })
      announce(
        run,
        3,
        'Attempt #' +
          attempt +
          ' ' +
          (passed ? 'PASS' : 'FAIL · ' + (open.map((d) => d.code).join(' / ') || '重放断言')) +
          ' · Bot ' +
          after.goal.tick +
          ' T',
      )
      if (!passed && open.length && attempt < 4) {
        const next = repair(game.rules, after, diagnosis.findings, attempt + 1, candidateScene)
        if (next.edits.length || next.geometry?.length) {
          const previous = run.patch!
          run.patch = {
            ...next,
            edits: [...previous.edits, ...next.edits],
            scene: next.scene ?? previous.scene,
            geometry: [...(previous.geometry || []), ...(next.geometry || [])],
          }
          send(res, 200, { retry: true, patch: run.patch, attempts: run.attempts, events: run.events })
          return
        }
      }
      run.next = 'done'
      for (const subscriber of run.clients) subscriber.end('event: complete\ndata: {}\n\n')
      send(res, 200, {
        passed,
        traces,
        open,
        attempts: run.attempts,
        events: run.events,
        pixels: strip(frames),
      })
      return
    } finally {
      run.processing = false
    }
  } catch (e) {
    send(res, 400, { error: (e as Error).message })
  }
}

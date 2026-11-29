import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { api } from '../server/api'
import { measureCandidate, materialFallback } from '../server/regression'
import { Game } from '../src/core/engine'
import { original, sample, type Replay } from '../src/core/model'
import { probe, visualSummary } from '../src/core/probes'
import { ruleSource } from '../src/core/repair'
import type { VisualFrame } from '../src/core/visual'

function evidence(name: string) {
  return (
    JSON.parse(
      readFileSync(new URL('../examples/replays/' + name + '.json', import.meta.url), 'utf8'),
    ) as Replay
  ).visualWitness!
}
const ridge = evidence('canopy-bloom-clip'),
  forge = evidence('underexposed-stage')
test('a newly dark camera forces a material change even after clipping improves by more than 50 percent', () => {
  const scene = sample('ridge'),
    game = new Game(scene, original(scene)),
    physics = probe(game)
  const candidate = (frames: VisualFrame[]) => ({
    number: 1,
    physics,
    patch: { rules: game.rules, edits: [], source: ruleSource(game.rules) },
    review: { source: 'pixels', provider: 'offline', fallback: false, note: '', findings: [] },
    visual: visualSummary(frames),
    result: measureCandidate([], [], game, physics, frames),
  })
  const parent = candidate(ridge.before),
    darker = candidate([forge.before[0], ...ridge.after.slice(1)])
  assert.equal(darker.visual.clipped, 0)
  assert.ok(parent.result.pixels[0].mean >= 56 && darker.result.pixels[0].mean < 56)
  assert.deepEqual(materialFallback(parent, darker), { material: true, exposure: game.rules.exposure })
  assert.equal(materialFallback(parent, candidate(ridge.after)), undefined)
})
test('failed verification returns the previously measured best rules and matching PNG evidence after a secondary regression', async () => {
  const old = process.env.AI_PROVIDER
  process.env.AI_PROVIDER = 'offline'
  const app = createServer((req, res) => {
    void api(req, res, req.url!)
  })
  app.listen(0, '127.0.0.1')
  await once(app, 'listening')
  const base = 'http://127.0.0.1:' + (app.address() as AddressInfo).port
  const post = async (path: string, body: unknown) => {
    const response = await fetch(base + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    const data = await response.json()
    assert.ok(response.ok, JSON.stringify(data))
    return data
  }
  const capture = (frames: VisualFrame[]) => ({ frames, repeatHashes: frames.map((f) => f.frameHash) })
  try {
    const scene = sample('ridge'),
      before = probe(new Game(scene, original(scene)))
    const { id } = await post('/api/runs', { scene }),
      run = '/api/runs/' + id
    await post(run + '/probes', { physics: before })
    await post(run + '/vision', capture(ridge.before))
    const { patch: first } = await post(run + '/patch', {})
    const retry = await post(run + '/verify', {
      physics: probe(new Game(scene, first.rules)),
      ...capture(ridge.before),
    })
    assert.equal(retry.retry, true)
    assert.ok(retry.patch.rules.roughness > first.rules.roughness)
    const regressed = [forge.before[0], ...ridge.before.slice(1)]
    const done = await post(run + '/verify', {
      physics: probe(new Game(scene, retry.patch.rules)),
      ...capture(regressed),
    })
    assert.equal(done.passed, false)
    assert.equal(done.selectedAttempt, 1)
    assert.equal(done.attempts.length, 2)
    assert.ok(done.attempts[1].open.includes('LOW_EXPOSURE'))
    assert.deepEqual(done.patch.rules, first.rules)
    assert.deepEqual(
      done.pixels.map((f: VisualFrame) => f.pngSha256),
      ridge.before.map((f) => f.pngSha256),
    )
    assert.ok(done.events.some((e: { message: string }) => e.message.includes('已回退')))
  } finally {
    app.closeAllConnections()
    await new Promise<void>((resolve) => app.close(() => resolve()))
    if (old === undefined) delete process.env.AI_PROVIDER
    else process.env.AI_PROVIDER = old
  }
})

import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import test from 'node:test'
import { promisify } from 'node:util'
import Ajv2020 from 'ajv/dist/2020.js'
import { api } from '../server/api'
import { validatePhysics } from '../server/physics'
import { verifyPortable } from '../server/portable'
import { parseReplay } from '../src/core/contract'
import { Game, frame } from '../src/core/engine'
import { receipt } from '../src/core/mechanics'
import { ENGINE_VERSION, generate, original, replayEngineVersions, sample } from '../src/core/model'
import { playthrough, quantizeAxis } from '../src/core/navigation'
import { probe } from '../src/core/probes'
import { inferenceFixture } from './fixtures/inference'

const prompt =
  '冰雾沉钟台：六根玄武柱，一个追击守卫与两段落石，经过会移动的升降台开启第二扇门，拾取三把钥匙后才通关，额外支持双人联机'
test('seed 1784586863 emits four-decimal controls and tolerates engine rounding only in continuous readings', () => {
  const scene = generate(prompt),
    game = new Game(scene, original(scene)),
    measured = probe(game)
  assert.equal(scene.seed, 1784586863)
  assert.deepEqual([measured.goal.connected, measured.goal.won, measured.goal.tick], [true, true, 227])
  for (const a of measured.goal.actions) {
    for (const v of [a.input.x!, a.input.z!]) assert.equal(v, quantizeAxis(v))
  }
  const slight = structuredClone(measured)
  slight.goal.actions[160].input.x! += 1.39e-17
  slight.grip += 0.00005
  slight.goal.end.x += 0.00004
  validatePhysics(slight, structuredClone(measured), game)
  for (const mutate of [
    (p: typeof measured) => {
      p.goal.end.z += 0.0002
    },
    (p: typeof measured) => {
      p.goal.connected = false
    },
    (p: typeof measured) => {
      p.goal.won = false
    },
    (p: typeof measured) => {
      p.goal.tick++
    },
    (p: typeof measured) => {
      p.stuck.push({ x: 0, z: 0 })
    },
    (p: typeof measured) => {
      p.goal.actions[1].tick++
    },
  ]) {
    const forged = structuredClone(measured)
    mutate(forged)
    assert.throws(() => validatePhysics(forged, structuredClone(measured), game))
  }
})
test('independent physics verification executes the supplied tape even when its duration differs from the planner', () => {
  const scene = sample('ridge'),
    game = new Game(scene, original(scene)),
    computed = probe(game)
  const tape = [
    frame(0, { x: 0, z: 0, attack: true }),
    ...computed.goal.actions.map((a) => ({ ...a, tick: a.tick + 1 })),
  ]
  const reported = { ...computed, goal: playthrough(new Game(scene, game.rules), tape) }
  assert.ok(reported.goal.won)
  assert.equal(reported.goal.tick, computed.goal.tick + 1)
  validatePhysics(reported, computed, game)
  assert.deepEqual(computed.goal.actions, tape)
  const pack = parseReplay(
    readFileSync(new URL('../examples/replays/canopy-bloom-clip.json', import.meta.url), 'utf8'),
    scene,
  )
  pack.engineVersion = ENGINE_VERSION
  pack.playthrough!.before = tape
  assert.equal(verifyPortable(pack).goal.before.tick, tape.length)
})
test('contrastive conjunctions preserve positive and negative mechanics without stray receipt chips', () => {
  for (const join of ['而', '却', '同时']) {
    for (const [first, second, enemy, rocks] of [
      ['保留守卫', '不要落石', true, false],
      ['不要守卫', '保留落石', false, true],
    ] as const) {
      const scene = generate('冰峡四柱，' + first + join + second + '。')
      assert.deepEqual([scene.enemy, scene.rocks], [enemy, rocks])
      assert.deepEqual(receipt(scene).unsupported, [])
    }
  }
})
test('published JSON Schema and runtime accept identical engine releases and reject malformed signed witness metadata', () => {
  const packed = JSON.parse(
    readFileSync(new URL('../examples/replays/canopy-bloom-clip.json', import.meta.url), 'utf8'),
  )
  const schema = JSON.parse(
    readFileSync(new URL('../schemas/replay-1.1.schema.json', import.meta.url), 'utf8'),
  )
  const check = new Ajv2020({ strict: true }).compile(schema)
  assert.deepEqual(schema.properties.engineVersion.enum, replayEngineVersions)
  for (const version of [...replayEngineVersions, '2.0.1', '2.1.1', '2.1.0-beta', '3.0.0', '2.x']) {
    packed.engineVersion = version
    const accepted = replayEngineVersions.some((v) => v === version)
    assert.equal(check(packed), accepted)
    const parse = () => parseReplay(JSON.stringify(packed), sample('ridge'))
    if (accepted) assert.doesNotThrow(parse)
    else assert.throws(parse, /引擎版本/)
  }
  packed.engineVersion = ENGINE_VERSION
  packed.visualWitness.after[5].pngSha256 = 'bad'
  assert.equal(check(packed), false)
  assert.throws(() => parseReplay(JSON.stringify(packed), sample('ridge')))
})
test('DGX HTTP verifier and Python CLI both require six PNGs, exact model identities and findings for multiple correct cameras', async () => {
  const fixture = await inferenceFixture()
  const saved = Object.fromEntries(Object.keys(fixture.env).map((k) => [k, process.env[k]]))
  Object.assign(process.env, fixture.env)
  const app = createServer((req, res) => {
    void api(req, res, req.url!)
  })
  app.listen(0, '127.0.0.1')
  await once(app, 'listening')
  const origin = 'http://127.0.0.1:' + (app.address() as AddressInfo).port
  async function direct() {
    return promisify(execFile)('python3', [
      '-c',
      "import runpy,sys; runpy.run_path('deploy/dgx-spark/verify-live.py')['verify'](sys.argv[1],int(sys.argv[2]),int(sys.argv[2]))",
      origin,
      String(fixture.port),
    ])
  }
  try {
    for (const mode of [
      'ok',
      'single-image',
      'empty',
      'one-finding',
      'wrong-camera',
      'wrong-text-model',
      'wrong-vision-model',
      'fallback',
    ] as const) {
      fixture.control.mode = mode
      const r = await fetch(origin + '/api/verify-live', { method: 'POST' }),
        data = await r.json()
      assert.equal(r.status, mode === 'ok' ? 200 : 503, mode)
      assert.equal(data.verified, mode === 'ok', mode)
      if (mode === 'ok') {
        assert.equal(data.vision.cameraCount, 6)
        assert.equal(new Set(data.vision.findings.map((f: { cameraId: number }) => f.cameraId)).size, 2)
        assert.match((await direct()).stdout, /LIVE_MODELS_VERIFIED\s*$/)
      } else {
        await assert.rejects(
          direct(),
          (error) => !(error as { stdout: string }).stdout.includes('LIVE_MODELS_VERIFIED'),
        )
      }
    }
    assert.ok(fixture.control.cameraCounts.length >= 14 && fixture.control.cameraCounts.every((n) => n === 6))
  } finally {
    app.closeAllConnections()
    await new Promise<void>((resolve) => app.close(() => resolve()))
    await fixture.close()
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }
})

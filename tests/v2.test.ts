import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Game, frame, initial, replayStates } from '../src/core/engine'
import { DT, generate, original, sample } from '../src/core/model'
import { probe, histogram, visualCases, visualSummary } from '../src/core/probes'
import { receipt } from '../src/core/mechanics'
import { openPassage, playthrough } from '../src/core/navigation'
import { parseReplay } from '../src/core/contract'
import { repair } from '../src/core/repair'
import { pixelFindings } from '../src/core/visual'
import { replayWitness } from '../server/witness'

const fixture = readFileSync(new URL('./fixtures/audit-blocked-goal.json', import.meta.url), 'utf8')
test('audited 8 m wall fails both P0 gates; one recorded tape wins only after the wall geometry changes', () => {
  const imported = parseReplay(fixture, sample('ridge')),
    { scene, rules } = imported
  const before = probe(new Game(scene, rules)),
    c = before.cases[0]
  assert.equal(c.detectedDefect.severity, 'P0')
  assert.equal(c.detectedDefect.code, 'GOAL_UNREACHABLE')
  assert.ok(!before.goal.connected && !before.goal.won && before.goal.end.z > scene.blocks[0].z)
  const patched = repair(rules, before, [], 1, scene),
    fixed = patched.scene!
  const after = probe(new Game(fixed, patched.rules))
  assert.equal(scene.blocks[0].w, 8)
  assert.ok(fixed.blocks[0].w < 8 && patched.geometry?.length === 1)
  assert.ok(after.goal.won && after.goal.connected && after.goal.tick <= after.goal.budget)
  assert.ok(replayWitness(c, rules, []).failed && !replayWitness(c, patched.rules, [], fixed).failed)
  assert.equal(replayStates(c, patched.rules, fixed).at(-1)?.won, true)
  assert.deepEqual(after.cases, [])
})
test('new and revised primitives compile counts, explicit exclusions and unsupported details', () => {
  const no = generate('沙海中的三柱遗迹，不要守卫，不要落石，只需跳跃抵达山门', { enemy: true, rocks: true })
  assert.deepEqual([no.biome, no.blocks.length, no.enemy, no.rocks], ['sand', 3, false, false])
  const scene = generate(
    '冰雾沉钟台：六根玄武柱，一个追击守卫与两段落石，经过会移动的升降台开启第二扇门，拾取三把钥匙后才通关，额外支持双人联机',
  )
  assert.ok(no.mechanisms?.jumpRequired && playthrough(new Game(no, original(no))).won)
  const m = scene.mechanisms!,
    game = new Game(scene, original(scene))
  assert.ok(m.platform && m.gate && m.keys.length === 3 && m.waves === 2 && scene.blocks.length === 6)
  assert.match(receipt(scene).unsupported.join(' '), /双人联机/)
  game.reset({ ...initial(scene), x: 0, z: m.gate.z + 0.41 })
  for (let t = 0; t < 35; t++) game.step(DT, { z: -1 })
  assert.ok(game.state.z > m.gate.z && !game.state.gateOpen)
  const ride = playthrough(game)
  assert.deepEqual(
    ride.segments.map((s) => s.target),
    ['key-1', 'key-2', 'key-3', 'platform', 'gate', 'goal'],
  )
  assert.deepEqual(ride.waves, [0, 1])
  assert.ok(ride.platformRidden && ride.won && ride.keyMask === 7 && ride.gateOpen)
  assert.deepEqual(playthrough(game), ride)
  game.reset({ ...initial(scene), ...m.platform, hp: 100 })
  for (let i = 0; i < 12; i++) game.step(DT, {})
  assert.ok(game.state.onPlatform && game.state.y > 0 && Math.abs(game.state.x - m.platform.x) > 0.15)
})
test('latch counts each same-tick rise and resumes correctly after a cross-frame release', () => {
  const scene = sample('bridge'),
    g = new Game(scene, { ...original(scene), parry: 'latch-edge' })
  g.step(DT, {
    edges: [
      { ms: 0, down: true },
      { ms: 3, down: false },
      { ms: 5, down: true },
      { ms: 8, down: false },
      { ms: 16, down: true },
    ],
  })
  assert.deepEqual([g.state.parries, g.state.held], [3, true])
  g.step(DT, {
    edges: [
      { ms: 0, down: true },
      { ms: 5, down: false },
    ],
  })
  assert.deepEqual([g.state.parries, g.state.held], [3, false])
  g.step(DT, {
    edges: [
      { ms: 8, down: true },
      { ms: 16, down: false },
    ],
  })
  assert.deepEqual([g.state.parries, g.state.held], [4, false])
})
test('one dark camera fails even when average passes; the suggested repair influences the generated AST', () => {
  const frames = [30, 110, 110, 110, 110, 110].map((v, i) =>
    histogram(new Uint8Array([v, v, v, 255]), 1, 1, i, i === 5 ? 12 : 0),
  )
  const scene = sample('ridge'),
    game = new Game(scene, original(scene)),
    physics = probe(game)
  assert.ok(visualSummary(frames).mean > 56)
  assert.ok(visualCases(game, frames).some((c) => c.detectedDefect.code === 'LOW_EXPOSURE'))
  assert.equal(pixelFindings(frames)[0].cameraId, 0)
  const high = {
    cameraId: 0,
    code: 'HIGHLIGHT_CLIP',
    severity: 'P2',
    metric: 35,
    suggestedFix: 'reduce-exposure',
  } as const
  assert.ok(repair(game.rules, physics, [high]).rules.exposure < game.rules.exposure)
  assert.ok(
    repair(game.rules, physics, [{ ...high, suggestedFix: 'roughen-canopy' }]).rules.reflectionGain <
      game.rules.reflectionGain,
  )
})
test('legacy custom scenes and differing rules migrate independently of the selected template', () => {
  const p = JSON.parse(fixture)
  p.scene.id = 'external-courtyard'
  p.rules.exposure = 0.47
  const r = parseReplay(JSON.stringify(p), sample('bridge'))
  assert.equal(r.rules.exposure, 0.47)
  assert.equal(r.scene.id, p.scene.id)
  assert.equal(r.initialState.keyMask, 0)
  assert.deepEqual(openPassage(r.scene).scene.goal, p.scene.goal)
  assert.throws(() => parseReplay(JSON.stringify({ ...p, schemaVersion: '9.0' }), sample('forge')))
  assert.throws(() =>
    parseReplay(JSON.stringify({ ...p, rules: { ...p.rules, parry: 'arbitrary' } }), sample('forge')),
  )
  const embedded = { ...r, initialState: initial(r.scene), actions: [frame(0, { z: -1 })] }
  assert.equal(replayStates(embedded).length, 2)
})

test('two rock zones have separate impact positions and cadence and both damage a stationary player', () => {
  const scene = generate('两段落石，不要守卫')
  scene.hazards = []
  for (const [wave, z] of [
    [0, 2.825],
    [1, -2.825],
  ]) {
    const g = new Game(scene, original(scene))
    g.reset({ ...initial(scene), x: 0, z })
    const end = 90 - wave * 4
    for (let i = 0; i < end; i++) g.step(DT, {})
    assert.ok(Math.abs(g.state.rockZ - z) < 1e-8)
    assert.deepEqual([g.state.rockWave, g.state.rockPhase, g.state.hp], [wave, 0, 85])
  }
})

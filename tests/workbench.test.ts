import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Game, frame, initial, replayStates } from '../src/core/engine'
import { DT, generate, original, presets, sample, type SceneId } from '../src/core/model'
import { casePack, histogram, probe, visualCases } from '../src/core/probes'
import { repair, ruleSource } from '../src/core/repair'
import { applyEdits, parseRules } from '../src/core/rule-ast'
import { replayWitness } from '../server/witness'
import { provider } from '../server/providers'

const clean = histogram(new Uint8Array([82, 98, 101, 255]), 1, 1, 0, 0)
const light = histogram(new Uint8Array([249, 250, 255, 255, 100, 102, 104, 255]), 2, 1, 0, 0)
const dark = histogram(new Uint8Array([11, 15, 16, 255]), 1, 1, 0, 0)
for (const id of ['ridge', 'bridge', 'forge'] as SceneId[])
  test(id + ' probes, portable replay and AST hot repair', () => {
    const scene = sample(id),
      rules = original(scene),
      game = new Game(scene, rules),
      before = probe(game)
    assert.deepEqual(game.getState(), initial(scene))
    const pixels = id === 'ridge' ? [light] : id === 'forge' ? [dark] : [clean]
    const packs = [...before.cases, ...visualCases(game, pixels)]
    assert.equal(packs.length, 2)
    if (id === 'ridge') assert.equal(before.stuck.length, 14)
    if (id === 'bridge') {
      assert.equal(before.triggered, 0)
      assert.equal(before.pulses, 12)
      assert.ok(before.grip > 0.38)
    }
    if (id === 'forge') assert.ok(before.spawnDamage > 0)
    const patch = repair(rules, before, pixels),
      fixed = new Game(scene, patch.rules),
      after = probe(fixed)
    assert.ok(patch.edits.length)
    assert.equal(after.cases.length, 0)
    assert.equal(after.triggered, 12)
    assert.ok(after.grip < 0.08)
    assert.deepEqual(parseRules(patch.source).rules, patch.rules)
    assert.equal(repair(patch.rules, after, [clean]).edits.length, 0)
    for (const pack of packs) {
      assert.equal(pack.schemaVersion, '1.0')
      assert.equal(pack.seed, scene.seed)
      assert.ok(pack.detectedDefect.evidence)
      const serialized = JSON.parse(JSON.stringify(pack))
      assert.deepEqual(replayStates(pack), replayStates(serialized))
      assert.deepEqual(replayStates(pack, patch.rules), replayStates(serialized, patch.rules))
      assert.equal(replayWitness(pack, rules, pixels).failed, true)
      assert.equal(replayWitness(serialized, patch.rules, [clean]).failed, false)
    }
    const file = readFileSync(new URL('../scenes/' + id + '/rules.ts', import.meta.url), 'utf8')
    assert.equal(ruleSource(rules), file)
    assert.deepEqual(rules, parseRules(file).rules)
  })
test('the concave fixture can be entered by ordinary movement from the level entrance', () => {
  const scene = sample('ridge'),
    game = new Game(scene, original(scene))
  for (let i = 0; i < 33; i++) game.step(DT, { x: 1 })
  for (let i = 0; i < 65; i++) game.step(DT, { z: -1 })
  const hit = game.getState()
  for (const [x, z] of [
    [-1, 0],
    [0, -1],
    [1, 0],
    [0, 1],
  ])
    game.step(DT, { x, z })
  assert.deepEqual([game.state.x, game.state.z], [hit.x, hit.z])
  assert.ok(hit.z < 2.2 && hit.z > 1)
})
test('edge latch consumes transitions once, preserves held across tick packets and ignores out-of-packet events', () => {
  const s = sample('bridge'),
    game = new Game(s, { ...original(s), parry: 'latch-edge' })
  game.step(DT, {
    edges: [
      { ms: 8, down: false },
      { ms: 0, down: true },
    ],
  })
  assert.equal(game.state.parries, 1)
  game.step(DT, {})
  assert.equal(game.state.parries, 1)
  game.step(DT, { edges: [{ ms: 12, down: true }] })
  game.step(DT, {
    edges: [
      { ms: 1, down: true },
      { ms: 99, down: false },
    ],
  })
  assert.equal(game.state.parries, 2)
  assert.equal(game.state.held, true)
})
test('fixed actions restore the entire RNG, combat and vertical simulation state in the middle of a run', () => {
  const scene = generate(presets[0]),
    game = new Game(scene, original(scene))
  const actions = Array.from({ length: 140 }, (_, i) =>
    frame(i, { x: i < 20 ? 0.3 : 0, z: -0.7, attack: i % 24 === 0, jump: i === 16 }),
  )
  const pack = casePack(game, 'checkpoint', 'SPAWN_DAMAGE', 'Spawn health', game.getState(), actions)
  const trace = replayStates(pack),
    offset = 56
  assert.deepEqual(
    replayStates({ ...pack, initialState: trace[offset], actions: actions.slice(offset) }),
    trace.slice(offset),
  )
  assert.throws(() => replayStates({ ...pack, actions: actions.slice(1) }))
})
test('prompt compiler maps biome, object count and action rules, with stable seeded variation', () => {
  const a = generate(presets[0]),
    b = generate(presets[1]),
    c = generate(presets[2])
  assert.deepEqual(generate(presets[0]), a)
  assert.equal(a.biome, 'ember')
  assert.equal(a.blocks.length, 2)
  assert.ok(a.enemy && a.rocks)
  assert.equal(b.blocks.length, 4)
  assert.equal(b.biome, 'frost')
  assert.equal(c.biome, 'sand')
  assert.equal(c.blocks.length, 3)
  assert.notEqual(a.seed, b.seed)
  assert.notDeepEqual(a.blocks, generate('A moonlit arena with 5 pillars').blocks)
  assert.equal(generate('plain', { pillars: 900 }).blocks.length, 8)
})
test('AST literal edits preserve surrounding source and reject executable expressions', () => {
  const src = ruleSource(original(sample('ridge'))).replace('roughness:', '/* canopy */ roughness:')
  const fixed = applyEdits(src, [{ key: 'roughness', to: 0.82 }])
  assert.ok(fixed.source.includes('/* canopy */ roughness: 0.82'))
  assert.equal(fixed.rules.roughness, 0.82)
  assert.throws(() => parseRules(src.replace('0.12', 'getRoughness()')))
})
test('pixel diagnostics count only three-channel clipping and use image contents for digest', () => {
  assert.equal(light.clipped, 1)
  assert.equal(clean.clipped, 0)
  assert.notEqual(clean.frameHash, dark.frameHash)
  const red = histogram(new Uint8Array([255, 50, 60, 255]), 1, 1, 0, 0)
  assert.equal(red.clipped, 0)
})
test('manual play reaches the goal, jump lands, attack and parry influence combat', () => {
  const scene = sample('ridge'),
    game = new Game(scene, original(scene))
  game.step(DT, { jump: true })
  assert.ok(game.state.y > 0)
  for (let i = 0; i < 190; i++) game.step(DT, { z: -1 })
  assert.equal(game.state.won, true)
  assert.equal(game.state.y, 0)
  const combat = sample('bridge'),
    fight = new Game(combat, { ...original(combat), parry: 'latch-edge' })
  fight.reset({ ...initial(combat), enemyX: combat.spawn.x, enemyZ: combat.spawn.z + 0.85 })
  fight.step(DT, {
    attack: true,
    edges: [
      { ms: 0, down: true },
      { ms: 8, down: false },
    ],
  })
  assert.equal(fight.state.hp, 100)
  assert.equal(fight.state.enemyHp, 1)
})
test('provider configuration uses explicit backends and separate local vision routes', () => {
  assert.equal(provider({}).active, false)
  assert.match(provider({ MODELSCOPE_API_KEY: 'test' }).textBase, /modelscope/)
  assert.match(provider({ DASHSCOPE_API_KEY: 'test' }).textBase, /dashscope/)
  assert.equal(provider({ AI_PROVIDER: 'dgx' }).visionBase, 'http://vision:30000/v1')
  assert.equal(provider({ OPENAI_BASE_URL: 'http://localhost:8000/v1' }).active, true)
})

import { clauses as splitClauses, feature, mechanisms, nouns } from './mechanics'
import { generate, type Blueprint, type SceneSpec, type Rules } from './model'

// Materialize the executable module delivered in a single-file game. JSON string
// literals keep arbitrary player-authored text inside the generated data model.
export function emitProgram(scene: SceneSpec, rules: Rules) {
  const literal = (value: unknown) => JSON.stringify(value, null, 2).replace(/</g, '\\u003c')
  return `const level = ${literal(scene)};\nconst rules = ${literal(rules)};\nwindow.startGeneratedLevel(level, rules);\n`
}
export function revise(base: SceneSpec, request: string, proposal: Blueprint = {}): SceneSpec {
  const text = request.toLowerCase()
  const target = text.split(/改[成为]|换[成为]|变[成为]|\b(?:into|to)\b/).at(-1) || text
  const explicit = generate(target)
  const clauses = splitClauses(text)
  const theme =
    /雪|霜|寒|冰|snow|ice|frost|岩浆|熔|焰|火|lava|fire|沙|漠|desert|sand|森林|青山|forest|jade/.test(target)
  const pillars = clauses.some(
    (clause) => /柱|pillar/.test(clause) && !/保留|不变|keep|preserve/.test(clause),
  )
  const pitch = (base.prompt + '；改造：' + request).slice(-1800)
  const scene = generate(pitch, {
    biome: theme ? proposal.biome || explicit.biome : base.biome,
    pillars: pillars ? proposal.pillars || explicit.blocks.length : base.blocks.length,
    enemy: feature(text, nouns.enemy, base.enemy),
    rocks: feature(text, nouns.rocks, base.rocks),
    title: theme ? proposal.title || explicit.title : base.title,
  })
  scene.enemy = feature(text, nouns.enemy, base.enemy)
  scene.rocks = feature(text, nouns.rocks, base.rocks)
  scene.mechanisms = mechanisms(text, scene.rocks, {
    keys: base.mechanisms?.keys.length,
    platform: !!base.mechanisms?.platform,
    waves: base.mechanisms?.waves,
    platformRequired: base.mechanisms?.platformRequired,
    jumpRequired: base.mechanisms?.jumpRequired,
  })
  if (!pillars) scene.blocks = structuredClone(base.blocks)
  scene.spawn = { ...base.spawn }
  scene.goal = { ...base.goal }
  scene.hazards = structuredClone(base.hazards)
  return scene
}

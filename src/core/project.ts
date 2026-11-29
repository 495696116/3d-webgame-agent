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
  const clauses = text.split(/[，,；;。.!?]|并且|同时|然后|但(?:是)?|(?=保留)|\band\b|\bbut\b/)
  function feature(pattern: RegExp, current: boolean) {
    for (const clause of clauses) {
      if (pattern.test(clause))
        current = !/移除|去掉|删除|关闭|取消|不要|无|remove|without|\bno\b/.test(clause)
    }
    return current
  }
  const theme =
    /雪|霜|寒|冰|snow|ice|frost|岩浆|熔|焰|火|lava|fire|沙|漠|desert|sand|森林|青山|forest|jade/.test(target)
  const pillars = clauses.some(
    (clause) => /柱|pillar/.test(clause) && !/保留|不变|keep|preserve/.test(clause),
  )
  const pitch = (base.prompt + '；改造：' + request).slice(-1800)
  const scene = generate(pitch, {
    biome: theme ? proposal.biome || explicit.biome : base.biome,
    pillars: pillars ? proposal.pillars || explicit.blocks.length : base.blocks.length,
    enemy: feature(/追|傀儡|敌|守卫|enemy|chase|guard/, base.enemy),
    rocks: feature(/落石|陨|坠|rock|meteor/, base.rocks),
    title: theme ? proposal.title || explicit.title : base.title,
  })
  if (!pillars) scene.blocks = structuredClone(base.blocks)
  scene.spawn = { ...base.spawn }
  scene.goal = { ...base.goal }
  scene.hazards = structuredClone(base.hazards)
  return scene
}

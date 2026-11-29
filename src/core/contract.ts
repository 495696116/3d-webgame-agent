import { initial } from './engine'
import { original, type Replay, type SceneSpec, type State } from './model'

export function validateScene(s: SceneSpec) {
  const point = (p: { x: number; z: number }) =>
    p && Number.isFinite(p.x) && Number.isFinite(p.z) && Math.abs(p.x) <= 10 && Math.abs(p.z) <= 10
  if (
    !s ||
    !['ridge', 'bridge', 'forge'].includes(s.id) ||
    !['jade', 'frost', 'ember', 'sand'].includes(s.biome) ||
    typeof s.title !== 'string' ||
    s.title.length > 80 ||
    typeof s.prompt !== 'string' ||
    s.prompt.length > 2000 ||
    typeof s.enemy !== 'boolean' ||
    typeof s.rocks !== 'boolean' ||
    !Number.isSafeInteger(s.seed) ||
    s.seed < 0 ||
    s.seed > 0xffffffff ||
    !point(s.spawn) ||
    !point(s.goal) ||
    !Array.isArray(s.blocks) ||
    s.blocks.length > 50 ||
    !s.blocks.every(
      (b) =>
        point(b) &&
        ['rail', 'stele', 'pillar'].includes(b.kind) &&
        [b.w, b.d, b.h].every((n) => Number.isFinite(n) && n > 0 && n < 10),
    ) ||
    !Array.isArray(s.hazards) ||
    s.hazards.length > 30 ||
    !s.hazards.every(point)
  )
    throw Error('场景契约无效')
}
export function parseReplay(text: string, fallback: SceneSpec): Replay {
  const p = JSON.parse(text) as Replay
  if (
    !p ||
    p.schemaVersion !== '1.0' ||
    typeof p.caseId !== 'string' ||
    !/^[a-z0-9_-]{1,100}$/i.test(p.caseId) ||
    !Number.isSafeInteger(p.seed)
  )
    throw Error('需要 schemaVersion 1.0 的重放包')
  const scene = p.scene ?? { ...fallback, seed: p.seed }
  validateScene(scene)
  if (scene.seed !== p.seed) throw Error('工程种子与重放种子不一致')
  const rules = original(scene)
  if (
    p.rules &&
    Object.entries(rules).some(
      ([k, v]) => Object.hasOwn(p.rules, k) && p.rules[k as keyof typeof rules] !== v,
    )
  )
    throw Error('重放包规则与此版本的样板不匹配')
  const defaults = initial(scene)
  if (
    !p.initialState ||
    !Number.isSafeInteger(p.initialState.tick) ||
    p.initialState.tick < 0 ||
    !Number.isFinite(p.initialState.x) ||
    !Number.isFinite(p.initialState.z)
  )
    throw Error('初始快照缺少有效 tick 或坐标')
  const state = { ...defaults, ...p.initialState }
  for (const [k, base] of Object.entries(defaults)) {
    const v = state[k as keyof State]
    if (typeof v !== typeof base || (typeof v === 'number' && !Number.isFinite(v)))
      throw Error('初始快照字段错误：' + k)
  }
  if (!Array.isArray(p.actions) || !p.actions.length || p.actions.length > 12000)
    throw Error('用例需要 1–12000 帧')
  for (const [i, a] of p.actions.entries()) {
    if (
      !a ||
      a.tick !== state.tick + i ||
      !Number.isFinite(a.dt) ||
      a.dt <= 0 ||
      a.dt > 100 ||
      !a.input ||
      typeof a.input !== 'object'
    )
      throw Error('动作时钟不连续或步长无效')
    for (const x of [a.input.x, a.input.z])
      if (x !== undefined && (!Number.isFinite(x) || Math.abs(x) > 1)) throw Error('移动动作超出范围')
    if (
      a.input.edges !== undefined &&
      (!Array.isArray(a.input.edges) ||
        a.input.edges.length > 32 ||
        !a.input.edges.every(
          (e) => e && typeof e.down === 'boolean' && Number.isFinite(e.ms) && e.ms >= 0 && e.ms <= a.dt,
        ))
    )
      throw Error('按键脉冲无效')
  }
  if (
    !p.detectedDefect ||
    !['P1', 'P2'].includes(p.detectedDefect.severity) ||
    typeof p.detectedDefect.evidence !== 'string' ||
    typeof p.detectedDefect.code !== 'string'
  )
    throw Error('缺陷证据不完整')
  return { ...p, scene, rules, initialState: state }
}

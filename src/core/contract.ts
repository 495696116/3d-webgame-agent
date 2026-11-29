import { thresholds } from './visual'
import { ruleSource } from './repair'
import { parseRules } from './rule-ast'
import { initial } from './engine'
import { original, replayEngineVersions, type Replay, type SceneSpec, type State, type Rules } from './model'

export function validateScene(s: SceneSpec) {
  const point = (p: { x: number; z: number }) =>
    p && Number.isFinite(p.x) && Number.isFinite(p.z) && Math.abs(p.x) <= 10 && Math.abs(p.z) <= 10
  if (
    !s ||
    typeof s.id !== 'string' ||
    !/^[a-z0-9_-]{1,80}$/i.test(s.id) ||
    (s.template !== undefined && !['ridge', 'bridge', 'forge'].includes(s.template)) ||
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
  const m = s.mechanisms
  if (
    m !== undefined &&
    (!m ||
      !Array.isArray(m.keys) ||
      m.keys.length > 8 ||
      !m.keys.every(point) ||
      !!m.gate !== !!m.keys.length ||
      (m.gate && !point(m.gate)) ||
      (m.platform && !point(m.platform)) ||
      (m.platformRequired !== undefined &&
        (typeof m.platformRequired !== 'boolean' || (m.platformRequired && (!m.platform || !m.gate)))) ||
      (m.jumpRequired !== undefined && typeof m.jumpRequired !== 'boolean') ||
      !Number.isInteger(m.waves) ||
      m.waves < 0 ||
      m.waves > 6 ||
      !!m.waves !== s.rocks)
  )
    throw Error('场景机关契约无效')
}
function restore(scene: SceneSpec, snapshot: State): State {
  const defaults = initial(scene)
  if (
    !snapshot ||
    !Number.isSafeInteger(snapshot.tick) ||
    snapshot.tick < 0 ||
    !Number.isFinite(snapshot.x) ||
    !Number.isFinite(snapshot.z)
  )
    throw Error('初始快照缺少有效 tick 或坐标')
  const state = { ...defaults, ...snapshot }
  for (const [k, base] of Object.entries(defaults)) {
    const v = state[k as keyof State]
    if (typeof v !== typeof base || (typeof v === 'number' && !Number.isFinite(v)))
      throw Error('初始快照字段错误：' + k)
  }
  return state
}
function validateActions(actions: Replay['actions'], start: number) {
  if (!Array.isArray(actions) || !actions.length || actions.length > 12000) throw Error('用例需要 1–12000 帧')
  for (const [i, a] of actions.entries()) {
    if (
      !a ||
      a.tick !== start + i ||
      !Number.isFinite(a.dt) ||
      a.dt <= 0 ||
      a.dt > 100 ||
      !a.input ||
      typeof a.input !== 'object' ||
      Array.isArray(a.input)
    )
      throw Error('动作时钟不连续或步长无效')
    for (const flag of [a.input.attack, a.input.jump])
      if (flag !== undefined && typeof flag !== 'boolean') throw Error('动作开关无效')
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
}
export function parseReplay(text: string, fallback: SceneSpec): Replay {
  const p = JSON.parse(text) as Replay
  if (
    !p ||
    !['1.0', '1.1'].includes(p.schemaVersion) ||
    typeof p.caseId !== 'string' ||
    !/^[a-z0-9_-]{1,100}$/i.test(p.caseId) ||
    !Number.isSafeInteger(p.seed)
  )
    throw Error('支持 schemaVersion 1.0 和 1.1 的重放包')
  const scene = p.scene ?? { ...fallback, seed: p.seed }
  validateScene(scene)
  if (scene.seed !== p.seed) throw Error('工程种子与重放种子不一致')
  const parse = (input: Rules | undefined) => {
    if (input !== undefined && (!input || typeof input !== 'object' || Array.isArray(input)))
      throw Error('规则必须是对象')
    return parseRules(ruleSource(p.schemaVersion === '1.0' ? { ...original(scene), ...input } : input!)).rules
  }
  if (p.schemaVersion === '1.1' && (!p.engineVersion || !p.beforeRules || !p.afterRules || !p.visualWitness))
    throw Error('1.1 重放缺少版本、双态规则或采样凭证')
  if (p.schemaVersion === '1.1' && (!p.scene || !replayEngineVersions.some((v) => v === p.engineVersion)))
    throw Error('1.1 重放需要内嵌场景；支持的引擎版本为 ' + replayEngineVersions.join('、'))
  const rules = parse(p.beforeRules ?? p.rules)
  if (p.afterRules) p.afterRules = parse(p.afterRules)
  if (p.afterScene) {
    validateScene(p.afterScene)
    if (p.afterScene.seed !== p.seed) throw Error('修后工程种子不一致')
  }
  if (p.visualWitness) {
    const w = p.visualWitness
    if (
      !w.thresholds ||
      Object.entries(thresholds).some(([k, v]) => w.thresholds[k as keyof typeof thresholds] !== v)
    )
      throw Error('未知视觉阈值')
    w.initialState = restore(scene, w.initialState)
    validateActions(w.actions, w.initialState.tick)
    for (const shots of [w.before, w.after]) {
      if (
        !Array.isArray(shots) ||
        shots.length !== 6 ||
        !shots.every(
          (f, i) =>
            f &&
            f.cameraId === i &&
            f.camera === i &&
            f.tick === w.initialState.tick + (i === 5 ? Math.min(12, w.actions.length) : 0) &&
            Number.isFinite(f.mean) &&
            Number.isSafeInteger(f.clipped) &&
            /^[a-f0-9]{64}$/.test(f.pngSha256) &&
            typeof f.image === 'string' &&
            f.image.startsWith('data:image/png;base64,'),
        )
      )
        throw Error('六机位视觉凭证无效')
    }
  }
  const state = restore(scene, p.initialState)
  validateActions(p.actions, state.tick)
  if (p.playthrough) {
    validateActions(p.playthrough.before, 0)
    validateActions(p.playthrough.after, 0)
  }
  if (
    !p.detectedDefect ||
    !['P0', 'P1', 'P2'].includes(p.detectedDefect.severity) ||
    typeof p.detectedDefect.evidence !== 'string' ||
    typeof p.detectedDefect.code !== 'string'
  )
    throw Error('缺陷证据不完整')
  return { ...p, scene, rules, initialState: state }
}

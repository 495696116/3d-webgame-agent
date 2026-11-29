import { Game } from '../src/core/engine'
import { DT, type Point, type Replay } from '../src/core/model'
import { near, playBudget, playthrough, quantizeAxis } from '../src/core/navigation'
import type { Physics } from '../src/core/probes'

const samePoint = (a: Point | undefined, b: Point) => !!a && near(a.x, b.x) && near(a.z, b.z)
const samePoints = (a: Point[], b: Point[]) =>
  Array.isArray(a) && a.length === b.length && b.every((p, i) => samePoint(a[i], p))
function navigationTape(actions: Replay['actions']) {
  if (!Array.isArray(actions) || !actions.length || actions.length > playBudget)
    throw Error('通关动作序列长度无效')
  return actions.map((a, i) => {
    const input = a?.input
    if (
      a?.tick !== i ||
      !near(a.dt, DT) ||
      !input ||
      !Number.isFinite(input.x) ||
      !Number.isFinite(input.z) ||
      Math.abs(input.x!) > 1 ||
      Math.abs(input.z!) > 1 ||
      input.attack !== true ||
      (input.jump !== undefined && typeof input.jump !== 'boolean') ||
      Object.keys(input).some((k) => !['x', 'z', 'attack', 'jump'].includes(k))
    )
      throw Error('通关动作输入或时钟无效')
    return { tick: i, dt: DT, input: { ...input, x: quantizeAxis(input.x!), z: quantizeAxis(input.z!) } }
  })
}
export function validatePhysics(reported: Physics, computed: Physics, game: Game) {
  const fail = () => {
    throw Error('浏览器和服务端物理探针结果不一致')
  }
  if (!reported?.goal) return fail()
  const goal = reported.goal,
    local = computed.goal,
    tape = navigationTape(goal.actions)
  const actual = playthrough(new Game(game.scene, game.rules), tape)
  if (
    actual.actions.length !== tape.length ||
    actual.won !== local.won ||
    !samePoints(reported.grid, computed.grid) ||
    !samePoints(reported.stuck, computed.stuck) ||
    reported.cells !== computed.cells ||
    reported.samples !== computed.samples ||
    reported.triggered !== computed.triggered ||
    reported.pulses !== computed.pulses ||
    reported.spawnDamage !== computed.spawnDamage ||
    !near(reported.grip, computed.grip) ||
    !near(reported.gripLocalY, computed.gripLocalY) ||
    !samePoint(goal.start, actual.start) ||
    !samePoint(goal.end, actual.end) ||
    !samePoint(goal.target, actual.target) ||
    !samePoints(goal.path, actual.path) ||
    !samePoints(goal.walked, actual.walked) ||
    !Array.isArray(goal.segments) ||
    goal.segments.length !== local.segments.length ||
    local.segments.some(
      (s, i) => goal.segments[i]?.target !== s.target || goal.segments[i]?.reached !== s.reached,
    ) ||
    !Array.isArray(goal.waves) ||
    goal.waves.length !== actual.waves.length ||
    actual.waves.some((w, i) => goal.waves[i] !== w) ||
    (['connected', 'won', 'tick', 'budget', 'hp', 'keyMask', 'gateOpen', 'platformRidden'] as const).some(
      (k) => goal[k] !== actual[k],
    )
  )
    return fail()
  // Carry forward the trace actually executed from the browser's tape.
  computed.goal = actual
}

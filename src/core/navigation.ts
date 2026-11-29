import { clear, frame, Game, initial } from './engine'
import {
  direction8,
  distance,
  DT,
  RADIUS,
  type Block,
  type Input,
  type Point,
  type Replay,
  type SceneSpec,
} from './model'

const spacing = 0.25
export const playBudget = 900
const key = (p: Point) => p.x + ',' + p.z
const xy = (p: Point): Point => ({ x: p.x, z: p.z })
function segment(scene: SceneSpec, from: Point, to: Point, locked: boolean) {
  const gate = locked && scene.mechanisms?.gate
  const free = (p: Point) => clear(p, scene, RADIUS) && (!gate || Math.abs(p.z - gate.z) >= 0.36)
  function visible(a: Point, b: Point) {
    const steps = Math.max(1, Math.ceil(distance(a, b) / 0.09))
    for (let i = 1; i <= steps; i++) {
      const t = i / steps
      if (!free({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t })) return false
    }
    return true
  }
  const snapped = { x: Math.round(from.x / spacing) * spacing, z: Math.round(from.z / spacing) * spacing }
  const start = [
    snapped,
    ...direction8.map((d) => ({ x: snapped.x + d.x * spacing, z: snapped.z + d.z * spacing })),
  ].find((p) => free(p) && visible(from, p))
  if (!start || !free(from)) return { reached: false, path: [from] }
  const queue = [start],
    parent = new Map<string, Point | null>([[key(start), null]])
  let nearest = start,
    reached = false
  for (let i = 0; i < queue.length; i++) {
    const p = queue[i]
    if (distance(p, to) < distance(nearest, to)) nearest = p
    if (distance(p, to) <= 0.38 && visible(p, to)) {
      reached = true
      nearest = p
      break
    }
    for (const d of direction8) {
      const q = { x: p.x + d.x * spacing, z: p.z + d.z * spacing }
      if (parent.has(key(q)) || !visible(p, q)) continue
      parent.set(key(q), p)
      queue.push(q)
    }
  }
  const raw: Point[] = reached ? [to] : []
  for (let p: Point | null = nearest; p; p = parent.get(key(p))!) raw.unshift(p)
  const path = [from]
  for (let i = 0; i < raw.length; ) {
    let j = i
    while (j + 1 < raw.length && visible(path.at(-1)!, raw[j + 1])) j++
    path.push(raw[j])
    i = j + 1
  }
  return { reached, path }
}
export function route(scene: SceneSpec) {
  const keys = scene.mechanisms?.keys || [],
    gate = scene.mechanisms?.gate
  const objectives = [
    ...keys.map((point, i) => ({ name: 'key-' + (i + 1), point, locked: !!gate })),
    ...(scene.mechanisms?.platformRequired && scene.mechanisms.platform
      ? [{ name: 'platform', point: scene.mechanisms.platform, locked: !!gate }]
      : []),
    ...(gate ? [{ name: 'gate', point: gate, locked: false }] : []),
    { name: 'goal', point: scene.goal, locked: false },
  ]
  const path: Point[] = [scene.spawn],
    segments: { target: string; reached: boolean }[] = []
  for (const o of objectives) {
    const result = segment(scene, path.at(-1)!, o.point, o.locked)
    path.push(...result.path.slice(1))
    segments.push({ target: o.name, reached: result.reached })
    if (!result.reached) return { connected: false, path, segments, target: o.point }
  }
  return { connected: true, path, segments, target: scene.goal }
}
export const physicsTolerance = 1e-4
export const quantizeAxis = (value: number) => Math.round(value * 10000) / 10000
export const near = (a: number, b: number) =>
  Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= physicsTolerance

export function playthrough(game: Game, recorded?: Replay['actions'], quantize = true) {
  const plan = route(game.scene),
    actions: Replay['actions'] = [],
    walked: Point[] = []
  const start = game.reset(initial(game.scene))
  let next = 1,
    platformRidden = false
  const waves = new Set<number>()
  for (let i = 0; i < (recorded?.length ?? playBudget) && game.state.hp > 0 && !game.state.won; i++) {
    const s = game.state
    while (next < plan.path.length && distance(s, plan.path[next]) < 0.07) next++
    const p = plan.path[next] || plan.target,
      d = distance(s, p)
    let action = recorded?.[i]
    if (!action) {
      const scale = Math.max(d, 0.06)
      const x = (p.x - s.x) / scale,
        z = (p.z - s.z) / scale
      const input: Input = {
        x: quantize ? quantizeAxis(x) : x,
        z: quantize ? quantizeAxis(z) : z,
        attack: true,
      }
      if (game.scene.mechanisms?.jumpRequired && !s.jumped && distance(s, game.scene.goal) < 1.1)
        input.jump = true
      action = frame(i, input)
    }
    actions.push(action)
    const state = game.step(action.dt, action.input)
    if (state.onPlatform) platformRidden = true
    if (game.scene.rocks) waves.add(state.rockWave)
    if (i % 8 === 0 || state.won) walked.push(xy(state))
    if (!recorded && !plan.connected && next >= plan.path.length && i > 60 && distance(s, state) < 1e-6) break
  }
  const s = game.getState()
  return {
    ...plan,
    start: xy(start),
    end: xy(s),
    tick: s.tick,
    budget: playBudget,
    won: s.won,
    hp: s.hp,
    keyMask: s.keyMask,
    gateOpen: s.gateOpen,
    platformRidden,
    waves: [...waves],
    walked,
    actions,
  }
}
export interface GeometryEdit {
  index: number
  from: Block
  to: Block
}
export function openPassage(scene: SceneSpec) {
  const draft = structuredClone(scene),
    edits: GeometryEdit[] = []
  let plan = route(draft)
  // Keep the larger side of the blocking solid. Score edits by completed objectives and distance to the next.
  const score = (p: ReturnType<typeof route>) =>
    p.connected ? 10000 : p.segments.length * 100 - distance(p.path.at(-1)!, p.target)
  for (let pass = 0; !plan.connected && pass < Math.min(8, draft.blocks.length); pass++) {
    let best = score(plan),
      edit: GeometryEdit | undefined
    const frontier = plan.path.at(-1)!
    for (const [index, b] of draft.blocks.entries()) {
      if (edits.some((e) => e.index === index)) continue
      const widthAxis = b.w >= b.d,
        axis = widthAxis ? 'x' : 'z',
        dim = widthAxis ? 'w' : 'd'
      const low = b[axis] - b[dim] / 2,
        high = b[axis] + b[dim] / 2
      for (const [a, z] of [
        [low, Math.min(high, frontier[axis] - 0.85)],
        [Math.max(low, frontier[axis] + 0.85), high],
      ]) {
        if (z - a < 0.08 || z - a >= b[dim]) continue
        const to = { ...b, [axis]: (a + z) / 2, [dim]: z - a }
        draft.blocks[index] = to
        const candidate = route(draft),
          value = score(candidate)
        draft.blocks[index] = b
        if (value > best + 1e-5) {
          best = value
          edit = { index, from: { ...b }, to }
        }
      }
    }
    if (!edit) break
    edits.push(edit)
    draft.blocks[edit.index] = edit.to
    plan = route(draft)
  }
  return { scene: draft, edits }
}

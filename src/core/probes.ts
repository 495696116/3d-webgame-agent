import { openPassage, playthrough } from './navigation'
import { thresholds } from './visual'
import { Game, frame, initial, navCells } from './engine'
import {
  direction8,
  distance,
  DT,
  type Defect,
  type Point,
  type Replay,
  type SceneSpec,
  type State,
} from './model'

export interface Physics {
  grid: Point[]
  goal: ReturnType<typeof playthrough>
  cells: number
  stuck: Point[]
  pulses: number
  triggered: number
  grip: number
  gripLocalY: number
  spawnDamage: number
  samples: number
  cases: Replay[]
}
export function casePack(
  game: Game,
  id: string,
  code: string,
  evidence: string,
  start: State,
  actions: Replay['actions'],
  severity: Defect['severity'] = 'P1',
): Replay {
  return {
    schemaVersion: '1.0',
    caseId: id,
    seed: game.scene.seed,
    initialState: { ...start },
    actions,
    detectedDefect: { severity, code, evidence },
    scene: structuredClone(game.scene),
    rules: { ...game.rules },
  }
}
export function motionPlan(game: Game) {
  const target = game.scene.goal,
    p = game.getState()
  return Array.from({ length: 96 }, (_, i) =>
    frame(i, {
      x: Math.sign(target.x - p.x) * 0.2,
      z: Math.sign(target.z - p.z),
      attack: i % 22 === 0,
      jump: i === 35,
    }),
  )
}
export function probe(game: Game): Physics {
  const checkpoint = game.getState(),
    start = initial(game.scene),
    cases: Replay[] = [],
    stuck: Point[] = []
  try {
    const cells = navCells(game.scene)
    for (const p of cells) {
      let canEscape = false
      for (const dir of direction8) {
        game.reset({ ...start, ...p })
        if (distance(p, game.step(DT, dir)) > 0.02) {
          canEscape = true
          break
        }
      }
      if (!canEscape) stuck.push(p)
    }
    if (stuck.length) {
      const p = stuck[Math.floor(stuck.length / 2)],
        actions = Array.from({ length: 120 }, (_, i) => frame(i, i < 64 ? { x: -1 } : { z: -1 }))
      cases.push(
        casePack(
          game,
          'nav-concave-stall',
          'NAV_STUCK',
          `${stuck.length}/${cells.length} 个可达网格中心八向位移均低于 2 cm；接触点 (${p.x}, ${p.z})。`,
          { ...start, ...p },
          actions,
        ),
      )
    }
    game.reset(start)
    let pulses = 0
    const taps = Array.from({ length: 120 }, (_, i) => {
      // Two 8 ms taps across adjacent 60 Hz packets, followed by a quiet interval.
      const ms = 0,
        fire = i % 20 < 2
      if (fire) pulses++
      return frame(i, {
        edges: fire
          ? [
              { ms, down: true },
              { ms: ms + 8, down: false },
            ]
          : [],
        z: i < 50 ? -0.15 : 0,
      })
    })
    for (const a of taps) game.step(a.dt, a.input)
    const triggered = game.getState().parries
    if (triggered < pulses)
      cases.push(
        casePack(
          game,
          'parry-interframe-drop',
          'INPUT_EDGE_LOST',
          `${pulses} 次 8 ms 短按仅触发 ${triggered} 次弹反。`,
          start,
          taps,
        ),
      )
    const socket = game.socket()
    if (socket.meters > 0.08)
      cases.push(
        casePack(
          game,
          'right-hand-socket',
          'SOCKET_OFFSET',
          `RightHand 到 GripAnchor 的世界坐标距离 ${socket.meters.toFixed(4)} m，容差 0.08 m。`,
          start,
          taps,
          'P2',
        ),
      )
    game.reset(start)
    const spawnDamage = start.hp - game.step(DT, {}).hp
    if (spawnDamage)
      cases.push(
        casePack(
          game,
          'unsafe-spawn',
          'SPAWN_DAMAGE',
          `出生首帧失去 ${spawnDamage} HP。`,
          start,
          Array.from({ length: 90 }, (_, i) => frame(i, { z: -0.45, attack: i % 20 === 0 })),
        ),
      )
    const goal = playthrough(game)
    if (!goal.connected || !goal.won) {
      const passage = openPassage(game.scene)
      const fixedRules = spawnDamage ? { ...game.rules, spawnClearance: 1.12 } : game.rules
      const reference = passage.edits.length && playthrough(new Game(passage.scene, fixedRules))
      // A single recorded tape runs against both geometries, including the ticks spent pushing into the original wall.
      const actions = reference && reference.won ? reference.actions : goal.actions
      cases.unshift(
        casePack(
          game,
          'goal-unreachable',
          'GOAL_UNREACHABLE',
          '出生到 ' +
            goal.segments.at(-1)?.target +
            ' 连通=' +
            goal.connected +
            '，实跑 ' +
            goal.tick +
            '/' +
            goal.budget +
            ' tick，won=' +
            goal.won +
            '。',
          start,
          actions.length ? actions : [frame(0)],
          'P0',
        ),
      )
    }
    return {
      goal,
      grid: cells,
      cells: cells.length,
      stuck,
      pulses,
      triggered,
      grip: socket.meters,
      gripLocalY: socket.localOffsetY,
      spawnDamage,
      samples: cells.length,
      cases,
    }
  } finally {
    game.reset(checkpoint)
  }
}
export interface Pixels {
  camera: number
  width: number
  height: number
  clipped: number
  mean: number
  contrast: number
  tick: number
  frameHash: string
}
export interface Capture extends Pixels {
  image: string
  bloom?: { raw: number; limited: number; invalid: number }
}
export function histogram(
  bytes: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  camera: number,
  tick: number,
): Pixels {
  const bins = new Uint32Array(256)
  let clipped = 0,
    sum = 0,
    digest = 2166136261
  for (let i = 0; i < bytes.length; i += 4) {
    const r = bytes[i],
      g = bytes[i + 1],
      b = bytes[i + 2],
      l = Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b)
    bins[l]++
    sum += l
    digest = Math.imul(Math.imul(Math.imul(digest ^ r, 16777619) ^ g, 16777619) ^ b, 16777619)
    if (Math.min(r, g, b) >= 248) clipped++
  }
  const n = width * height
  function percentile(p: number) {
    let count = 0
    for (let i = 0; i < 256; i++) {
      count += bins[i]
      if (count >= n * p) return i
    }
    return 255
  }
  return {
    camera,
    width,
    height,
    clipped,
    mean: sum / n,
    contrast: percentile(0.9) - percentile(0.1),
    tick,
    frameHash: (digest >>> 0).toString(16).padStart(8, '0'),
  }
}
export function visualSummary(frames: Pixels[]) {
  return {
    clipped: frames.reduce((s, f) => s + f.clipped, 0),
    minCameraMean: frames.length ? Math.min(...frames.map((f) => f.mean)) : 0,
    mean: frames.reduce((s, f) => s + f.mean, 0) / Math.max(1, frames.length),
  }
}
export const darkLimit = thresholds.minMean
export function visualCases(game: Game, frames: Pixels[]) {
  const v = visualSummary(frames),
    start = initial(game.scene),
    result: Replay[] = []
  game.reset(start)
  const actions = motionPlan(game)
  if (v.clipped > 0)
    result.push(
      casePack(
        game,
        'canopy-bloom-clip',
        'HIGHLIGHT_CLIP',
        `六机位发现 ${v.clipped} 个 RGB 三通道均 ≥248 的像素。`,
        start,
        actions,
        'P2',
      ),
    )
  if (v.mean < darkLimit || v.minCameraMean < thresholds.minCameraMean)
    result.push(
      casePack(
        game,
        'underexposed-stage',
        'LOW_EXPOSURE',
        `六机位平均亮度 ${v.mean.toFixed(1)}/255，最暗机位 ${v.minCameraMean.toFixed(1)}/255，验收下限 ${darkLimit}。`,
        start,
        actions,
        'P2',
      ),
    )
  return result
}
export function sceneFile(s: SceneSpec) {
  return `scenes/${s.id}/rules.ts`
}

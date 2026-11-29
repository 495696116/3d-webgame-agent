import { platformPosition } from './mechanics'
import {
  bounded,
  direction8,
  distance,
  DT,
  RADIUS,
  type Block,
  type Input,
  type Point,
  type Replay,
  type Rules,
  type SceneSpec,
  type State,
} from './model'
import { createRig, gripDistance } from './rig'

function overlaps(p: Point, b: Block, r: number) {
  const dx = Math.max(Math.abs(p.x - b.x) - b.w / 2, 0),
    dz = Math.max(Math.abs(p.z - b.z) - b.d / 2, 0)
  return r === 0
    ? Math.abs(p.x - b.x) < b.w / 2 && Math.abs(p.z - b.z) < b.d / 2
    : dx * dx + dz * dz < r * r - 1e-9
}
export function clear(p: Point, scene: SceneSpec, r = RADIUS) {
  return Math.abs(p.x) <= 3.1 && Math.abs(p.z) <= 5.65 && !scene.blocks.some((b) => overlaps(p, b, r))
}
export function hazard(p: Point, scene: SceneSpec, radius = 0.72) {
  return scene.hazards.some((h) => distance(p, h) < radius)
}
function projectOut(p: Point, scene: SceneSpec, direction: Point, safeRadius = 0): Point {
  // Search nearest valid capsule center. At a tie prefer the requested direction.
  const start = Math.atan2(direction.z, direction.x)
  for (let ring = 1; ring <= 28; ring++) {
    for (let i = 0; i < 16; i++) {
      const a = start + ((i % 2 ? 1 : -1) * Math.ceil(i / 2) * Math.PI) / 8
      const q = { x: p.x + Math.cos(a) * ring * 0.08, z: p.z + Math.sin(a) * ring * 0.08 }
      if (clear(q, scene) && (!safeRadius || !hazard(q, scene, safeRadius))) return q
    }
  }
  return p
}
function walk(p: Point, dx: number, dz: number, scene: SceneSpec, rules: Rules): Point {
  if (!dx && !dz) return p
  const contacts = scene.blocks.filter((b) => overlaps(p, b, RADIUS))
  if (rules.collision === 'reject-manifold') {
    if (contacts.length > 1) return p
    // The legacy broad phase tests the center, admitting the capsule into a concave manifold.
    const q = { x: bounded(p.x + dx, -3.1, 3.1), z: bounded(p.z + dz, -5.65, 5.65) }
    return clear(q, scene, 0) ? q : p
  }
  const from = contacts.length ? projectOut(p, scene, { x: dx, z: dz }) : p
  const x = bounded(from.x + dx, -3.1, 3.1),
    z = bounded(from.z + dz, -5.65, 5.65)
  if (clear({ x, z }, scene)) return { x, z }
  const slideX = clear({ x, z: from.z }, scene) ? x : from.x
  return { x: slideX, z: clear({ x: slideX, z }, scene) ? z : from.z }
}
export function initial(scene: SceneSpec): State {
  return {
    ...scene.spawn,
    tick: 0,
    rng: scene.seed >>> 0,
    y: 0,
    vy: 0,
    facing: Math.PI,
    stride: 0,
    moving: false,
    held: false,
    parries: 0,
    parryTicks: 0,
    attackTicks: 0,
    hp: 100,
    hitTicks: 0,
    enemyX: -1.25,
    enemyZ: -2.7,
    enemyHp: scene.enemy ? 3 : 0,
    rockX: 0,
    rockZ: -1,
    rockPhase: 0,
    keyMask: 0,
    gateOpen: !scene.mechanisms?.gate,
    onPlatform: false,
    platformVisited: false,
    jumped: false,
    rockWave: 0,
    won: false,
  }
}
export class Game {
  state: State
  rig = createRig()
  constructor(
    public scene: SceneSpec,
    public rules: Rules,
  ) {
    this.state = initial(scene)
  }
  getState(): State {
    return { ...this.state }
  }
  reset(s = initial(this.scene)) {
    this.state = { ...s }
    return this.getState()
  }
  socket() {
    return gripDistance(this.rig, this.rules.socketY)
  }
  step(dt: number, input: Input = {}): State {
    if (!Number.isFinite(dt) || dt <= 0 || dt > 100) throw Error('dt must be 0–100 milliseconds')
    const s = this.state,
      seconds = dt / 1000,
      scene = this.scene
    if (s.hp <= 0 || s.won) {
      s.tick++
      return this.getState()
    }
    if (!s.tick && this.rules.spawnClearance && hazard(s, scene, this.rules.spawnClearance)) {
      const p = projectOut(s, scene, { x: 0, z: -1 }, this.rules.spawnClearance)
      s.x = p.x
      s.z = p.z
    }
    const dx = bounded(input.x || 0, -1, 1),
      dz = bounded(input.z || 0, -1, 1),
      len = Math.max(1, Math.hypot(dx, dz))
    const mechanics = scene.mechanisms
    const platform = mechanics?.platform && platformPosition(mechanics.platform, s.tick)
    const nextPlatform = mechanics?.platform && platformPosition(mechanics.platform, s.tick + 1)
    const carrier = s.onPlatform && platform && nextPlatform ? nextPlatform.x - platform.x : 0
    const p = walk(
      { x: s.x + carrier, z: s.z },
      (dx / len) * seconds * 3.6,
      (dz / len) * seconds * 3.6,
      scene,
      this.rules,
    )
    const gate = mechanics?.gate
    if (gate && !s.gateOpen && Math.abs(p.z - gate.z) < 0.35) p.z = s.z
    const traveled = distance(s, p)
    s.moving = traveled > 0.001
    s.stride = (s.stride + traveled * 5.5) % (Math.PI * 2)
    s.x = p.x
    s.z = p.z
    if (dx || dz) s.facing = Math.atan2(dx, dz)
    const previous = s.held
    let rising = 0
    for (const edge of [...(input.edges || [])].sort((a, b) => a.ms - b.ms)) {
      if (edge.ms < 0 || edge.ms > dt) continue
      if (edge.down && !s.held) rising++
      s.held = edge.down
    }
    s.parryTicks = Math.max(0, s.parryTicks - 1)
    s.attackTicks = Math.max(0, s.attackTicks - 1)
    s.hitTicks = Math.max(0, s.hitTicks - 1)
    const triggers = this.rules.parry === 'latch-edge' ? rising : Number(s.held && !previous)
    if (triggers) {
      s.parries += triggers
      s.parryTicks = 9
    }
    if (input.attack && !s.attackTicks) {
      s.attackTicks = 14
      if (Math.hypot(s.x - s.enemyX, s.z - s.enemyZ) < 1.8) s.enemyHp = Math.max(0, s.enemyHp - 1)
    }
    const onDeck =
      nextPlatform && Math.abs(s.x - nextPlatform.x) <= 0.84 && Math.abs(s.z - nextPlatform.z) <= 0.57
    const floor = onDeck ? nextPlatform!.y : 0
    if (input.jump && (s.y === 0 || s.onPlatform)) {
      s.vy = 5
      s.jumped = true
    }
    s.vy -= 13.5 * seconds
    s.y = Math.max(floor, s.y + s.vy * seconds)
    s.onPlatform = !!onDeck && s.y === floor
    s.platformVisited ||= s.onPlatform
    if (s.y === floor) s.vy = 0
    mechanics?.keys.forEach((key, i) => {
      if (distance(s, key) <= 0.45) s.keyMask |= 1 << i
    })
    s.gateOpen =
      !gate ||
      (s.keyMask === (1 << mechanics!.keys.length) - 1 && (!mechanics!.platformRequired || s.platformVisited))
    const damage = (n: number) => {
      if (!s.hitTicks && s.y < 0.55) {
        s.hp = Math.max(0, s.hp - n)
        s.hitTicks = 48
      }
    }
    if (hazard(s, scene)) damage(20)
    if (s.enemyHp > 0) {
      const ex = s.x - s.enemyX,
        ez = s.z - s.enemyZ,
        d = Math.hypot(ex, ez)
      if (d > 0.65) {
        const enemy = walk(
          { x: s.enemyX, z: s.enemyZ },
          (ex / d) * seconds * 0.85,
          (ez / d) * seconds * 0.85,
          scene,
          this.rules,
        )
        s.enemyX = enemy.x
        s.enemyZ = enemy.z
      }
      if (d < 1.15 && s.tick % 44 === 0) {
        if (s.parryTicks) s.enemyHp--
        else damage(12)
      }
    }
    if (scene.rocks) {
      if (s.rockPhase === 0) {
        s.rng = (Math.imul(s.rng, 1664525) + 1013904223) >>> 0
        s.rockX = s.x + (s.rng / 4294967296 - 0.5) * 1.4
        const waves = mechanics?.waves || 1
        s.rockWave = Math.min(waves - 1, Math.max(0, Math.floor(((5.65 - s.z) / 11.3) * waves)))
        s.rockZ = waves === 1 ? s.z - 0.8 : 5.65 - ((s.rockWave + 0.5) * 11.3) / waves
      }
      if (s.rockPhase === 46 - 2 * s.rockWave && Math.hypot(s.x - s.rockX, s.z - s.rockZ) < 0.9) damage(15)
      s.rockPhase = (s.rockPhase + 1) % (90 - 4 * s.rockWave)
    }
    s.won =
      distance(s, scene.goal) < 0.65 && s.enemyHp <= 0 && s.gateOpen && (!mechanics?.jumpRequired || s.jumped)
    s.tick++
    return this.getState()
  }
}
export function replayStates(pack: Replay, rules = pack.rules, scene = pack.scene) {
  const game = new Game(scene, rules)
  const states = [game.reset(pack.initialState)]
  for (const a of pack.actions) {
    if (a.tick !== game.state.tick) throw Error('Replay tick sequence is discontinuous')
    states.push(game.step(a.dt, a.input))
  }
  return states
}
export const frame = (tick: number, input: Input = {}) => ({ tick, dt: DT, input })
export function navCells(scene: SceneSpec) {
  // Flood-fill the nominal center-point navigation mesh from the entrance.
  const spacing = 0.25,
    start = {
      x: Math.round(scene.spawn.x / spacing) * spacing,
      z: Math.round(scene.spawn.z / spacing) * spacing,
    },
    queue = [start],
    visited = new Set([String(start.x) + ',' + start.z])
  for (let at = 0; at < queue.length; at++) {
    for (const d of direction8) {
      const p = { x: queue[at].x + d.x * spacing, z: queue[at].z + d.z * spacing },
        key = `${p.x},${p.z}`
      if (visited.has(key) || !clear(p, scene, 0)) continue
      visited.add(key)
      queue.push(p)
    }
  }
  return queue
}

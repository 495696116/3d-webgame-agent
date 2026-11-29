import { feature, mechanisms, nouns, quantity, type Mechanisms } from './mechanics'
import type { VisualWitness } from './visual'
import { rules as ridgeRules } from '../../scenes/ridge/rules'
import { rules as bridgeRules } from '../../scenes/bridge/rules'
import { rules as forgeRules } from '../../scenes/forge/rules'
export const ENGINE_VERSION = '2.1.0'
export const replayEngineVersions = ['2.0.0', ENGINE_VERSION] as const
export const DT = 1000 / 60
export const DEFAULT_SEED = 20261129
export const RADIUS = 0.36
export type SceneId = 'ridge' | 'bridge' | 'forge'
export type Biome = 'jade' | 'frost' | 'ember' | 'sand'
export interface Point {
  x: number
  z: number
}
export interface Block extends Point {
  w: number
  d: number
  h: number
  kind: 'rail' | 'stele' | 'pillar'
}
export interface SceneSpec {
  id: string
  template?: SceneId
  title: string
  seed: number
  biome: Biome
  prompt: string
  spawn: Point
  goal: Point
  blocks: Block[]
  hazards: Point[]
  mechanisms?: Mechanisms
  enemy: boolean
  rocks: boolean
}
export interface Rules {
  collision: 'reject-manifold' | 'slide-project'
  parry: 'sample-held' | 'latch-edge'
  socketY: number
  metalness: number
  roughness: number
  reflectionGain: number
  exposure: number
  spawnClearance: number
}
export interface Input {
  x?: number
  z?: number
  jump?: boolean
  attack?: boolean
  edges?: { ms: number; down: boolean }[]
}
export interface State extends Point {
  tick: number
  rng: number
  y: number
  vy: number
  facing: number
  stride: number
  moving: boolean
  held: boolean
  parries: number
  parryTicks: number
  attackTicks: number
  hp: number
  hitTicks: number
  enemyX: number
  enemyZ: number
  enemyHp: number
  rockX: number
  rockZ: number
  rockPhase: number
  keyMask: number
  gateOpen: boolean
  onPlatform: boolean
  platformVisited: boolean
  jumped: boolean
  rockWave: number
  won: boolean
}
export interface Defect {
  severity: 'P0' | 'P1' | 'P2'
  code: string
  evidence: string
}
export interface Replay {
  schemaVersion: '1.0' | '1.1'
  engineVersion?: string
  beforeRules?: Rules
  afterRules?: Rules
  afterScene?: SceneSpec
  visualWitness?: VisualWitness
  playthrough?: { before: Replay['actions']; after: Replay['actions'] }
  caseId: string
  seed: number
  initialState: State
  actions: { tick: number; dt: number; input: Input }[]
  detectedDefect: Defect
  scene: SceneSpec
  rules: Rules
}
export const direction8: Point[] = Array.from({ length: 8 }, (_, i) => ({
  x: Math.round(Math.cos((i * Math.PI) / 4)),
  z: Math.round(Math.sin((i * Math.PI) / 4)),
}))
export const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z)
export const bounded = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n))
export function hash(s: string): number {
  let h = 2166136261
  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  return h >>> 0
}
export function random(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
}
export const presets = [
  '熔岩断桥上的双柱弹反试炼场，带追击傀儡与落石机关',
  '雪夜峡谷中的四柱剑阵，穿过冰桥抵达山门',
  '金色沙海中的三柱遗迹，翻越落石守卫的古道',
]
const block = (x: number, z: number, w: number, d: number, h: number, kind: Block['kind']): Block => ({
  x,
  z,
  w,
  d,
  h,
  kind,
})
export function sample(id: SceneId): SceneSpec {
  if (id === 'forge') return generate(presets[0])
  const ridge = id === 'ridge'
  return {
    id,
    title: ridge ? '断刃山道' : '寒桥试剑',
    seed: DEFAULT_SEED,
    biome: ridge ? 'jade' : 'frost',
    prompt: '',
    spawn: { x: 0, z: 3.85 },
    goal: { x: 0, z: -4.9 },
    hazards: [],
    enemy: !ridge,
    rocks: false,
    blocks: ridge
      ? [block(1.79, 0.25, 0.2, 3.55, 0.88, 'rail'), block(2.55, 0.375, 0.54, 3.05, 1.6, 'stele')]
      : [-1, 1].flatMap((side) => [-2.3, 1].map((z) => block(side * 2.55, z, 0.38, 0.46, 1.5, 'pillar'))),
  }
}
export interface Blueprint {
  title?: string
  biome?: Biome
  pillars?: number
  enemy?: boolean
  rocks?: boolean
  keys?: number
  movingPlatform?: boolean
  rockWaves?: number
}
export function generate(prompt: string, proposal: Blueprint = {}): SceneSpec {
  const seed = hash(prompt),
    rng = random(seed)
  const biome = (['jade', 'frost', 'ember', 'sand'] as const).includes(proposal.biome!)
    ? proposal.biome!
    : /雪|霜|寒|冰|snow|ice|frost/i.test(prompt)
      ? 'frost'
      : /岩浆|熔|焰|火|lava|fire/i.test(prompt)
        ? 'ember'
        : /沙|漠|日落|desert|sand/i.test(prompt)
          ? 'sand'
          : 'jade'
  const pillars =
    quantity(
      prompt,
      '(?:根|座|个)?(?:玄武|石)?柱|pillars?',
      Math.round(bounded(proposal.pillars || 0, 0, 8)),
      8,
    ) || 2 + Math.floor(rng() * 4)
  const blocks = Array.from({ length: pillars }, (_, i) =>
    block(
      (i % 2 ? 1 : -1) * (1.8 + rng() * 0.6),
      -3.5 + Math.floor(i / 2) * 1.85 + rng() * 0.65,
      0.5 + rng() * 0.35,
      0.6,
      1.65 + rng(),
      'pillar',
    ),
  )
  const spawn = { x: +(rng() - 0.5).toFixed(3), z: 3.6 }
  const rocks = feature(prompt, nouns.rocks, proposal.rocks)
  return {
    id: 'forge',
    title: (typeof proposal.title === 'string' && proposal.title.trim()
      ? proposal.title
      : { jade: '青岚山门', frost: '雪峡剑阵', ember: '熔桥试炼', sand: '沙海遗迹' }[biome]
    ).slice(0, 30),
    prompt,
    seed,
    biome,
    spawn,
    goal: { x: +(rng() - 0.5).toFixed(3), z: -5 },
    blocks,
    hazards: [{ ...spawn }, { x: (rng() - 0.5) * 2.6, z: 0.7 - rng() * 2 }],
    enemy: feature(prompt, nouns.enemy, proposal.enemy),
    rocks,
    mechanisms: mechanisms(prompt, rocks, {
      keys: proposal.keys,
      platform: proposal.movingPlatform,
      waves: proposal.rockWaves,
    }),
  }
}
export function templateId(s: SceneSpec): SceneId {
  return s.id === 'ridge' || s.id === 'bridge' || s.id === 'forge' ? s.id : s.template || 'forge'
}
export function original(s: SceneSpec): Rules {
  return { ...{ ridge: ridgeRules, bridge: bridgeRules, forge: forgeRules }[templateId(s)] } as Rules
}

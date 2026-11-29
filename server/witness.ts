import { replayStates } from '../src/core/engine'
import { type Replay, type Rules, hash, distance } from '../src/core/model'
import { createRig, gripDistance } from '../src/core/rig'
import { darkLimit, visualSummary, type Pixels } from '../src/core/probes'

export function replayWitness(c: Replay, rules: Rules, images: Pixels[], scene = c.scene) {
  const states = replayStates(c, rules, scene),
    last = states.at(-1)!,
    first = states[0],
    visual = visualSummary(images)
  const mirror = replayStates(c, rules, scene)
  let measurement = 0,
    failed = false,
    unit = ''
  switch (c.detectedDefect.code) {
    case 'GOAL_UNREACHABLE':
      measurement = Number(last.won)
      failed = !last.won
      unit = 'won'
      break
    case 'NAV_STUCK':
      measurement = Math.max(...states.map((s) => distance(first, s)))
      failed = measurement < 0.02
      unit = 'm'
      break
    case 'INPUT_EDGE_LOST': {
      let held = first.held,
        rising = 0
      for (const a of c.actions)
        for (const e of [...(a.input.edges || [])].sort((a, b) => a.ms - b.ms)) {
          if (e.ms < 0 || e.ms > a.dt) continue
          if (e.down && !held) rising++
          held = e.down
        }
      measurement = last.parries - first.parries
      failed = measurement < rising
      unit = 'taps'
      break
    }
    case 'SOCKET_OFFSET':
      measurement = gripDistance(createRig(), rules.socketY).meters
      failed = measurement > 0.08
      unit = 'm'
      break
    case 'SPAWN_DAMAGE':
      measurement = first.hp - states[1].hp
      failed = measurement > 0
      unit = 'HP'
      break
    case 'HIGHLIGHT_CLIP':
      measurement = visual.clipped
      failed = measurement > 0
      unit = 'px'
      break
    case 'LOW_EXPOSURE':
      measurement = visual.minCameraMean
      failed = measurement < darkLimit
      unit = 'luma'
      break
    default:
      throw Error('未知重放断言')
  }
  const json = JSON.stringify(states)
  return {
    hash: hash(json).toString(16).padStart(8, '0'),
    deterministic: json === JSON.stringify(mirror),
    measurement,
    unit,
    failed,
  }
}

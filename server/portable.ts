import { replayStates, initial, Game } from '../src/core/engine'
import { playthrough, near } from '../src/core/navigation'
import type { Replay } from '../src/core/model'
import { visualSummary } from '../src/core/probes'
import { thresholds } from '../src/core/visual'
import { decodeCaptures } from './frames'
import { replayWitness } from './witness'

export function verifyPortable(pack: Replay) {
  const w = pack.visualWitness
  if (!w || !pack.afterRules) throw Error('此包没有双态规则与 PNG 证据')
  const ticks = Array.from(
    { length: 6 },
    (_, i) => w.initialState.tick + (i === 5 ? Math.min(12, w.actions.length) : 0),
  )
  const before = decodeCaptures(w.before, ticks),
    after = decodeCaptures(w.after, ticks)
  const fixed = pack.afterScene ?? pack.scene
  const buggy = replayWitness(pack, pack.rules, before),
    healed = replayWitness(pack, pack.afterRules, after, fixed)
  const replayProof = (side: 'before' | 'after') => {
    const scene = side === 'before' ? pack.scene : fixed,
      rules = side === 'before' ? pack.rules : pack.afterRules!
    const game = new Game(scene, rules),
      recorded = pack.playthrough?.[side]
    const reference = playthrough(game, undefined, pack.engineVersion !== '2.0.0')
    const proof = recorded ? playthrough(game, recorded) : reference
    const actions = recorded ?? reference.actions
    const end = replayStates({ ...pack, initialState: initial(scene), actions }, rules, scene).at(-1)!
    if (
      actions.length > proof.budget ||
      proof.actions.length !== actions.length ||
      end.won !== reference.won ||
      end.won !== proof.won ||
      end.tick !== proof.tick ||
      !near(end.x, proof.end.x) ||
      !near(end.z, proof.end.z)
    )
      throw Error('通关轨迹与实跑不一致 · ' + side)
    const sampled = replayStates({ ...pack, initialState: w.initialState, actions: w.actions }, rules, scene)
    if (ticks.some((t) => !sampled.some((s) => s.tick === t))) throw Error('缺少采样锚点快照')
    return {
      connected: proof.connected,
      won: end.won,
      tick: end.tick,
      budget: proof.budget,
      keyMask: end.keyMask,
    }
  }
  const goal = { before: replayProof('before'), after: replayProof('after') }
  const exposure = visualSummary(after)
  return {
    passed:
      buggy.failed &&
      !healed.failed &&
      buggy.deterministic &&
      healed.deterministic &&
      goal.after.connected &&
      goal.after.won &&
      exposure.mean >= thresholds.minMean &&
      exposure.minCameraMean >= thresholds.minCameraMean &&
      exposure.clipped === 0,
    buggy,
    healed,
    goal,
    thresholds,
    frames: { before: before.map(({ image, ...f }) => f), after: after.map(({ image, ...f }) => f) },
  }
}

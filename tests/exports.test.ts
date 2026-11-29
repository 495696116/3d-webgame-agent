import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseReplay } from '../src/core/contract'
import { sample, type SceneId } from '../src/core/model'
import { verifyPortable } from '../server/portable'

interface RecordedRun {
  scene: SceneId
  traces: { caseId: string; buggy: string; healed: string }[]
}
const evidence = JSON.parse(
  readFileSync(new URL('../docs/acceptance.apple-metal.json', import.meta.url), 'utf8'),
) as { runs: RecordedRun[]; blockedGoal: RecordedRun }
const load = (id: string) =>
  parseReplay(
    readFileSync(new URL('../examples/replays/' + id + '.json', import.meta.url), 'utf8'),
    sample('ridge'),
  )
test('seven self-contained exports independently reproduce both deterministic traces, twelve PNG witnesses and the real goal', () => {
  const ids = new Set<string>()
  for (const run of [...evidence.runs, evidence.blockedGoal]) {
    for (const trace of run.traces) {
      if (ids.has(trace.caseId)) continue
      const pack = load(trace.caseId)
      const verified = verifyPortable(pack)
      assert.ok(verified.passed && verified.goal.after.won, trace.caseId)
      assert.equal(verified.buggy.hash, trace.buggy)
      assert.equal(verified.healed.hash, trace.healed)
      assert.equal(verified.frames.before.length + verified.frames.after.length, 12)
      assert.ok(verified.frames.before.every((f) => f.pngSha256.length === 64))
      assert.deepEqual(
        verified.frames.after.map((f) => f.tick),
        [0, 0, 0, 0, 0, 12],
      )
      ids.add(trace.caseId)
    }
  }
  assert.equal(ids.size, 7)
})
test('a modified PNG digest, metric, camera anchor or missing self-contained rule is rejected', () => {
  const pack = load('goal-unreachable')
  const f = pack.visualWitness!.before[5]
  const original = f.pngSha256
  f.pngSha256 = '0'.repeat(64)
  assert.throws(() => verifyPortable(pack), /SHA-256/)
  f.pngSha256 = original
  f.mean++
  assert.throws(() => verifyPortable(pack), /PNG 测量/)
  f.mean--
  f.tick--
  assert.throws(() => parseReplay(JSON.stringify(pack), sample('ridge')), /视觉凭证/)
  f.tick++
  assert.throws(
    () => parseReplay(JSON.stringify({ ...pack, beforeRules: { exposure: 1 } }), sample('ridge')),
    /缺少必要规则/,
  )
})

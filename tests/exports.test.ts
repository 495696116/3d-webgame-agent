import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseReplay } from '../src/core/contract'
import { Game } from '../src/core/engine'
import { sample, type SceneId } from '../src/core/model'
import { probe, type Pixels } from '../src/core/probes'
import { repair } from '../src/core/repair'
import { replayWitness } from '../server/witness'

interface RecordedRun {
  scene: SceneId
  cameras: { before: Pixels[]; after: Pixels[] }
  traces: { caseId: string; buggy: string; healed: string }[]
}
test('all six exported browser cases reproduce the recorded trajectories and repair their original assertions', () => {
  const evidence = JSON.parse(
    readFileSync(new URL('../docs/acceptance.apple-metal.json', import.meta.url), 'utf8'),
  ) as { runs: RecordedRun[] }
  const cases = new Set<string>()
  for (const run of evidence.runs) {
    assert.equal(run.cameras.before.length, 6)
    assert.equal(new Set(run.cameras.before.map((frame) => frame.frameHash)).size, 6)
    for (const trace of run.traces) {
      const file = new URL('../examples/replays/' + trace.caseId + '.json', import.meta.url)
      const pack = parseReplay(readFileSync(file, 'utf8'), sample(run.scene))
      const observed = probe(new Game(pack.scene, pack.rules)),
        patch = repair(pack.rules, observed, run.cameras.before)
      const buggy = replayWitness(pack, pack.rules, run.cameras.before),
        healed = replayWitness(pack, patch.rules, run.cameras.after)
      assert.equal(buggy.hash, trace.buggy)
      assert.equal(healed.hash, trace.healed)
      assert.ok(buggy.failed && !healed.failed && buggy.deterministic && healed.deterministic)
      cases.add(pack.detectedDefect.code)
    }
  }
  assert.equal(cases.size, 6)
})

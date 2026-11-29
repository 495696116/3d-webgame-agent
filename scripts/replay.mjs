import { readFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { replayStates } from '../src/core/engine.ts'
import { hash, sample } from '../src/core/model.ts'
import { parseReplay } from '../src/core/contract.ts'
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    tick: { type: 'string' },
    rules: { type: 'string' },
    scene: { type: 'string', default: 'ridge' },
  },
})
if (!positionals[0]) throw Error('用法：npm run replay -- case.json [--tick 12] [--rules healed-rules.json]')
if (!['ridge', 'bridge', 'forge'].includes(values.scene)) throw Error('未知样板')
const pack = parseReplay(await readFile(positionals[0], 'utf8'), sample(values.scene))
const rules = values.rules ? JSON.parse(await readFile(values.rules, 'utf8')) : pack.rules
const states = replayStates(pack, rules),
  copy = replayStates(pack, rules),
  tick = values.tick === undefined ? states.length - 1 : Number(values.tick)
if (!Number.isSafeInteger(tick) || tick < 0 || tick >= states.length) throw Error('tick 超出用例范围')
console.log(
  JSON.stringify(
    {
      caseId: pack.caseId,
      seed: pack.seed,
      tick: states[tick].tick,
      state: states[tick],
      physicsHash: hash(JSON.stringify(states)).toString(16).padStart(8, '0'),
      deterministic: JSON.stringify(states) === JSON.stringify(copy),
    },
    null,
    2,
  ),
)

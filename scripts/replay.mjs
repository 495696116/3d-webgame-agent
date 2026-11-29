import { verifyPortable } from '../server/portable.ts'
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
    side: { type: 'string', default: 'before' },
    scene: { type: 'string', default: 'ridge' },
  },
})
if (!positionals[0]) throw Error('用法：npm run replay -- case.json [--tick 12] [--rules healed-rules.json]')
if (!['ridge', 'bridge', 'forge'].includes(values.scene)) throw Error('未知样板')
const pack = parseReplay(await readFile(positionals[0], 'utf8'), sample(values.scene))
if (!['before', 'after'].includes(values.side)) throw Error('side 取值 before 或 after')
if (values.side === 'after' && !pack.afterRules && !values.rules)
  throw Error('旧包未携带修后规则，请提供 --rules')
const scene = values.side === 'after' ? (pack.afterScene ?? pack.scene) : pack.scene
const rules = values.rules
  ? JSON.parse(await readFile(values.rules, 'utf8'))
  : values.side === 'after'
    ? pack.afterRules
    : pack.rules
const verification = pack.visualWitness ? verifyPortable(pack) : undefined
if (verification && !verification.passed) process.exitCode = 1
const states = replayStates(pack, rules, scene),
  copy = replayStates(pack, rules, scene),
  tick = values.tick === undefined ? states.length - 1 : Number(values.tick) - pack.initialState.tick
if (!Number.isSafeInteger(tick) || tick < 0 || tick >= states.length) throw Error('tick 超出用例范围')
console.log(
  JSON.stringify(
    {
      caseId: pack.caseId,
      engineVersion: pack.engineVersion ?? 'legacy 1.0',
      side: values.side,
      verification: verification ?? { scope: 'legacy-trajectory', visual: '无嵌入 PNG，无法复验像素' },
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

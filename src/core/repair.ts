import { darkLimit, visualSummary, type Physics, type Pixels } from './probes'
import { type Rules } from './model'
import { applyEdits } from './rule-ast'
export interface Edit {
  key: keyof Rules
  from: Rules[keyof Rules]
  to: Rules[keyof Rules]
  reason: string
}
export interface Patch {
  rules: Rules
  edits: Edit[]
  source: string
}
export function ruleSource(rules: Rules) {
  return (
    'export const rules = {\n' +
    Object.entries(rules)
      .map(([k, v]) => `  ${k}: ${JSON.stringify(v)},`)
      .join('\n') +
    '\n}\n'
  )
}
export function repair(
  rules: Rules,
  physical: Pick<Physics, 'stuck' | 'pulses' | 'triggered' | 'grip' | 'gripLocalY' | 'spawnDamage'>,
  frames: Pixels[],
): Patch {
  const edits: Edit[] = [],
    draft = { ...rules }
  function set<K extends keyof Rules>(key: K, to: Rules[K], reason: string) {
    if (draft[key] === to) return
    edits.push({ key, from: draft[key], to, reason })
    draft[key] = to
  }
  if (physical.stuck.length) set('collision', 'slide-project', 'NAV_STUCK')
  if (physical.triggered < physical.pulses) set('parry', 'latch-edge', 'INPUT_EDGE_LOST')
  if (physical.grip > 0.08) set('socketY', -physical.gripLocalY, 'SOCKET_OFFSET')
  if (physical.spawnDamage) set('spawnClearance', 1.12, 'SPAWN_DAMAGE')
  const visual = visualSummary(frames)
  if (visual.clipped > 0 && draft.metalness > 0.5 && draft.roughness < 0.4) {
    set('metalness', 0.08, 'HIGHLIGHT_CLIP')
    set('roughness', 0.76, 'HIGHLIGHT_CLIP')
    set('reflectionGain', 0.35, 'HIGHLIGHT_CLIP')
  }
  if (visual.mean < darkLimit) set('exposure', 1, 'LOW_EXPOSURE')
  return { ...applyEdits(ruleSource(rules), edits), edits }
}

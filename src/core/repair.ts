import { pixelFindings, type Finding } from './visual'
import { openPassage, type GeometryEdit } from './navigation'
import { type Physics, type Pixels } from './probes'
import { type Rules, type SceneSpec } from './model'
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
  geometry?: GeometryEdit[]
  scene?: SceneSpec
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
  diagnosis: Pixels[] | Finding[],
  attempt = 1,
  scene?: SceneSpec,
  fallback?: { material: boolean; exposure?: number },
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
  const findings =
    diagnosis.length && 'frameHash' in diagnosis[0]
      ? pixelFindings(diagnosis as Pixels[])
      : (diagnosis as Finding[])
  const highlights = findings.filter((f) => f.code === 'HIGHLIGHT_CLIP')
  if (highlights.length || fallback?.material) {
    if (
      fallback?.material ||
      (highlights.some((f) => f.suggestedFix === 'roughen-canopy') &&
        (draft.metalness > 0.5 || draft.reflectionGain > 1))
    ) {
      if (attempt === 1)
        set('reflectionGain', Number((draft.reflectionGain * 0.88).toFixed(3)), 'HIGHLIGHT_CLIP')
      else {
        if (fallback?.exposure !== undefined) set('exposure', fallback.exposure, '恢复已验证的照明')
        set('metalness', 0.08, 'HIGHLIGHT_CLIP')
        set('roughness', 0.76, 'HIGHLIGHT_CLIP')
        set('reflectionGain', 0.35, 'HIGHLIGHT_CLIP')
      }
    } else set('exposure', Math.max(0.08, draft.exposure * 0.72), 'HIGHLIGHT_CLIP')
  } else {
    const dark = findings.filter((f) => f.suggestedFix === 'raise-exposure')
    if (dark.length) {
      const darkest = Math.min(...dark.map((f) => f.metric))
      const gain = attempt === 1 ? 1.35 : Math.max(1.25, (70 / Math.max(1, darkest)) ** 2.2)
      set('exposure', Math.min(8, Number((Math.max(0.02, draft.exposure) * gain).toFixed(3))), 'LOW_EXPOSURE')
    }
  }
  const passage =
    scene && 'goal' in physical && !(physical as Physics).goal.connected ? openPassage(scene) : undefined
  return {
    ...applyEdits(ruleSource(rules), edits),
    edits,
    ...(passage?.edits.length ? { scene: passage.scene, geometry: passage.edits } : {}),
  }
}

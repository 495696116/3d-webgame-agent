import { parse, type Expression } from 'acorn'
import type { Rules } from './model'
const keys: (keyof Rules)[] = [
  'collision',
  'parry',
  'socketY',
  'metalness',
  'roughness',
  'reflectionGain',
  'exposure',
  'spawnClearance',
]
function literal(node: Expression): string | number {
  if (node.type === 'Literal' && (typeof node.value === 'string' || typeof node.value === 'number'))
    return node.value
  if (
    node.type === 'UnaryExpression' &&
    node.operator === '-' &&
    node.argument.type === 'Literal' &&
    typeof node.argument.value === 'number'
  )
    return -node.argument.value
  throw Error('规则字段只接受字符串或有限数值字面量')
}
export function parseRules(source: string) {
  const module = parse(source, { ecmaVersion: 2022, sourceType: 'module' })
  const first = module.body[0]
  if (
    module.body.length !== 1 ||
    first?.type !== 'ExportNamedDeclaration' ||
    first.declaration?.type !== 'VariableDeclaration' ||
    first.declaration.kind !== 'const'
  )
    throw Error('规则模块必须导出一个 const rules')
  const declarations = first.declaration.declarations,
    decl = declarations[0]
  if (
    declarations.length !== 1 ||
    decl.id.type !== 'Identifier' ||
    decl.id.name !== 'rules' ||
    decl.init?.type !== 'ObjectExpression'
  )
    throw Error('无效的规则对象')
  const values: Record<string, string | number> = {},
    spans = new Map<keyof Rules, [number, number]>()
  for (const prop of decl.init.properties) {
    if (prop.type !== 'Property' || prop.kind !== 'init' || prop.computed || prop.key.type !== 'Identifier')
      throw Error('无效的规则字段')
    const key = prop.key.name as keyof Rules
    if (!keys.includes(key) || spans.has(key)) throw Error('规则字段重复或未知')
    const value = literal(prop.value as Expression)
    if (
      key === 'collision'
        ? !['slide-project', 'reject-manifold'].includes(String(value))
        : key === 'parry'
          ? !['latch-edge', 'sample-held'].includes(String(value))
          : typeof value !== 'number' ||
            !Number.isFinite(value) ||
            Math.abs(value) > 10 ||
            (key !== 'socketY' && value < 0) ||
            ((key === 'roughness' || key === 'metalness') && value > 1)
    )
      throw Error('规则参数不在支持范围内')
    spans.set(key, [prop.value.start, prop.value.end])
    values[key] = value
  }
  if (spans.size !== keys.length) throw Error('缺少必要规则')
  return { rules: values as unknown as Rules, spans }
}
export function applyEdits(source: string, edits: { key: keyof Rules; to: Rules[keyof Rules] }[]) {
  const { spans } = parseRules(source)
  const replacements = edits
    .map((e) => ({ span: spans.get(e.key)!, text: JSON.stringify(e.to) }))
    .sort((a, b) => b.span[0] - a.span[0])
  let next = source
  for (const {
    span: [start, end],
    text,
  } of replacements)
    next = next.slice(0, start) + text + next.slice(end)
  return { source: next, rules: parseRules(next).rules }
}

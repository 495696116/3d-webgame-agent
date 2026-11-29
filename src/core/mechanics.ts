import type { Point, SceneSpec } from './model'

const digits: Record<string, number> = {
  一: 1,
  两: 2,
  二: 2,
  双: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
}
export const nouns = {
  enemy: /傀儡|敌|守卫|追击|enemy|enemies|chase|guard/i,
  rocks: /落石|陨石|坠石|rock|meteor/i,
  platform: /移动平台|升降台|移动的.{0,3}台|moving platform|elevator/i,
  gate: /钥匙|门禁|第二[扇道]门|钥匙门|keys?|locked gate|second gate/i,
}
export function clauses(prompt: string) {
  return prompt
    .toLowerCase()
    .split(/[，,；;。.!?、]|并且|同时|然后|而且|然而|而|却|但(?:是)?|(?=保留)|\band\b|\bbut\b/)
    .map((s) => s.trim())
    .filter(Boolean)
}
export function feature(prompt: string, pattern: RegExp, fallback = false) {
  let result = fallback
  for (const part of clauses(prompt)) {
    if (pattern.test(part))
      result = !/移除|去掉|删除|关闭|取消|不要|不需|无需|去除|没有|无|remove|without|\bno\b|exclude/.test(
        part,
      )
  }
  return result
}
export function quantity(prompt: string, unit: string, fallback: number, max: number) {
  const match = prompt.match(
    new RegExp(
      '([一两二三四五六七八双]|\\d+|one|two|three|four|five|six|seven|eight)\\s*(?:' + unit + ')',
      'i',
    ),
  )
  if (!match) return fallback
  return Math.min(max, Math.max(1, Number(match[1]) || digits[match[1].toLowerCase()]))
}
export interface Mechanisms {
  keys: Point[]
  gate?: Point
  platform?: Point
  waves: number
  platformRequired?: boolean
  jumpRequired?: boolean
}
export function mechanisms(
  prompt: string,
  rocks: boolean,
  defaults?: {
    keys?: number
    platform?: boolean
    waves?: number
    platformRequired?: boolean
    jumpRequired?: boolean
  },
): Mechanisms {
  const count = feature(prompt, nouns.gate, !!defaults?.keys)
    ? quantity(prompt, '(?:把|枚|个)?钥匙|keys?', defaults?.keys || 1, 8)
    : 0
  const keys = Array.from({ length: count }, (_, i) => ({
    x: (i % 2 ? 1 : -1) * 0.85,
    z: 2.8 - i * (4.7 / Math.max(1, count - 1)),
  }))
  const platform = feature(prompt, nouns.platform, defaults?.platform)
  const platformRequired =
    count > 0 &&
    platform &&
    (/升降台.{0,8}(?:开启|开门)|移动平台.{0,8}(?:开启|开门)|ride.{0,18}platform.{0,14}gate/i.test(prompt) ||
      defaults?.platformRequired)
  const jumpRequired = feature(
    prompt,
    /跳跃抵达|跳过山门|jump to (?:the )?(?:goal|gate)/i,
    defaults?.jumpRequired,
  )
  return {
    keys,
    ...(platformRequired ? { platformRequired: true } : {}),
    ...(jumpRequired ? { jumpRequired: true } : {}),
    ...(count ? { gate: { x: 0, z: -3.9 } } : {}),
    ...(platform ? { platform: { x: 0, z: 0.05 } } : {}),
    waves: rocks
      ? quantity(
          prompt,
          '(?:段|波次?|轮)(?:的)?落石|(?:waves? (?:of )?|stages? (?:of )?)(?:falling )?rocks?',
          defaults?.waves || 1,
          6,
        )
      : 0,
  }
}
export function platformPosition(p: Point, tick: number) {
  const phase = (tick * Math.PI) / 72
  return { x: p.x + Math.sin(phase) * 0.7, z: p.z, y: 0.17 + (1 - Math.cos(phase)) * 0.19 }
}
export function receipt(scene: SceneSpec, request = scene.prompt) {
  const m = scene.mechanisms
  const compiled = [
    { jade: '青岚', frost: '冰峡', ember: '熔岩', sand: '沙海' }[scene.biome],
    scene.blocks.filter((b) => b.kind === 'pillar').length + ' 柱',
    m?.jumpRequired ? '跳跃抵达山门' : '抵达山门',
    scene.enemy ? '追击守卫' : '无守卫',
    scene.rocks ? (m?.waves || 1) + ' 段落石' : '无落石',
  ]
  if (m?.platform) compiled.push(m.platformRequired ? '乘升降台解锁门禁' : '可搭乘升降台')
  if (m?.gate) compiled.push(m.keys.length + ' 把钥匙 → 第二道门')
  // Consume supported spans, preserve unmatched phrases even inside otherwise supported clauses.
  const unused = clauses(request)
    .map((part) =>
      part
        .replace(
          /(?:(?:穿过|抵达|到达|经过|翻越|保留|开启|拾取|收集|改成|换成|带有|只有|只需|不要|移除|去掉|设置|一个|之后|才通关|上的|中的|会移动的|后|的|与|和|带|把|从|在|到|上|中|要|有|并)\s*)+/g,
          '',
        )
        .replace(/[一二两双三四五六七八\d]+(?:根|个|把|枚|段|波|道|扇|座|(?=(?:玄武|石)?柱|钥匙|落石))/g, '')
        .replace(
          /(?:玄武|石)?柱|山门|落石|守卫|追击|傀儡|门禁|第[道扇]?门|钥匙|门|移动平台|升降台|跳跃|弹反|通关|熔岩|断桥|冰雾|雪夜|寒夜|冰桥|冰峡|峡谷|金色|沙海|遗迹|剑阵|试炼场|古道|机关|熔桥|雪峡|试炼|沙漠/g,
          '',
        )
        .replace(
          /\b(?:\d+|one|two|three|four|five|six|seven|eight|a|an|the|with|no|without|guards?|enemies|keys?|second gate|moving platforms?|pillars?|falling rocks?|waves?|of|ice|snow|sand|lava|jump)\b/gi,
          '',
        )
        .trim(),
    )
    .filter(Boolean)
  for (const [unit, limit, label] of [
    ['(?:根|座|个)?(?:玄武|石)?柱|pillars?', 8, '柱'],
    ['(?:把|枚|个)?钥匙|keys?', 8, '钥匙'],
    ['(?:段|波次?|轮)(?:的)?落石', 6, '落石段'],
  ] as const) {
    const asked = quantity(request, unit, 0, 1000000)
    if (asked > limit) unused.push(label + '请求 ' + asked + '，当前上限 ' + limit)
  }
  for (const part of clauses(request)) {
    if (/不要|禁用|移除|没有|without|\bno\b/.test(part) && /跳跃|弹反|柱|jump|parry|pillar/.test(part))
      unused.push(part)
  }
  return { compiled, unsupported: [...new Set(unused)] }
}

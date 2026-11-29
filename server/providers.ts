import type { Blueprint } from '../src/core/model'
import type { Capture } from '../src/core/probes'
type Env = Record<string, string | undefined>
export function provider(env: Env = process.env) {
  const name =
    env.AI_PROVIDER ||
    (env.MODELSCOPE_API_KEY
      ? 'modelscope'
      : env.DASHSCOPE_API_KEY
        ? 'dashscope'
        : env.OPENAI_BASE_URL || env.OPENAI_API_KEY
          ? 'openai'
          : 'offline')
  const ms = name === 'modelscope',
    ds = name === 'dashscope',
    local = name === 'dgx'
  const base = ms
    ? 'https://api-inference.modelscope.cn/v1'
    : ds
      ? 'https://dashscope.aliyuncs.com/compatible-mode/v1'
      : local
        ? 'http://text:30000/v1'
        : 'https://api.openai.com/v1'
  const key = ms ? env.MODELSCOPE_API_KEY : ds ? env.DASHSCOPE_API_KEY : env.OPENAI_API_KEY
  const active = name !== 'offline' && (Boolean(key) || local || Boolean(env.OPENAI_BASE_URL))
  const textModel = env.TEXT_MODEL || (ds ? 'qwen-plus' : ms || local ? 'Qwen/Qwen3-32B' : 'gpt-4o-mini')
  const visionModel =
    env.VISION_MODEL || (ds ? 'qwen-vl-plus' : ms || local ? 'Qwen/Qwen2.5-VL-32B-Instruct' : 'gpt-4o-mini')
  return {
    active,
    name: active ? name : 'offline',
    label: active
      ? ms
        ? 'ModelScope Qwen3 + Qwen2.5-VL'
        : ds
          ? 'DashScope'
          : local
            ? 'DGX Spark Local SGLang'
            : 'OpenAI Compatible'
      : 'Deterministic Engine',
    key,
    textBase: env.OPENAI_BASE_URL || base,
    visionBase: env.VISION_BASE_URL || env.OPENAI_BASE_URL || (local ? 'http://vision:30000/v1' : base),
    textModel,
    visionModel,
  }
}
async function completion(vision: boolean, messages: unknown[]) {
  const backend = provider(),
    url = (vision ? backend.visionBase : backend.textBase).replace(/\/$/, '') + '/chat/completions'
  const result = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(backend.key ? { Authorization: 'Bearer ' + backend.key } : {}),
    },
    signal: AbortSignal.timeout(Number(process.env.INFERENCE_TIMEOUT_MS) || 60000),
    body: JSON.stringify({
      model: vision ? backend.visionModel : backend.textModel,
      messages,
      temperature: 0.15,
      max_tokens: 1200,
      ...(backend.name === 'modelscope' || backend.name === 'dashscope' ? { enable_thinking: false } : {}),
    }),
  })
  if (!result.ok) throw Error('HTTP ' + result.status)
  const body = await result.json(),
    output = body.choices?.[0]?.message?.content
  if (typeof output !== 'string' || !output.trim()) throw Error('模型未返回文本')
  return output.replace(/<think>[\s\S]*?<\/think>/g, '').trim()
}
export async function createBlueprint(prompt: string): Promise<{ blueprint: Blueprint; source: string }> {
  const p = provider()
  if (!p.active) return { blueprint: {}, source: p.label }
  try {
    const output = await completion(false, [
      {
        role: 'system',
        content:
          'Translate the game pitch into one playable level. Return only a JSON object with title (Chinese, ≤16 chars), biome (jade|frost|ember|sand), pillars (integer 1 through 8), enemy (boolean), rocks (boolean).',
      },
      { role: 'user', content: prompt },
    ])
    const start = output.indexOf('{'),
      end = output.lastIndexOf('}'),
      obj = JSON.parse(output.slice(start, end + 1))
    if (
      !obj ||
      Array.isArray(obj) ||
      typeof obj !== 'object' ||
      !['jade', 'frost', 'ember', 'sand'].includes(obj.biome)
    )
      throw Error('蓝图格式无效')
    return { blueprint: obj, source: p.label + ' · ' + p.textModel }
  } catch (e) {
    return { blueprint: {}, source: 'Deterministic Engine · 在线生成回退 (' + (e as Error).message + ')' }
  }
}
export async function blindReview(frames: Capture[]) {
  const p = provider()
  if (!p.active) return { source: '像素直方图', note: '六个无标签机位已完成像素采样。' }
  try {
    // No build label, prompt, defect list or scene parameters reach the visual reviewer.
    const content: unknown[] = [
      {
        type: 'text',
        text: '独立盲审六个游戏机位。用简短中文指出可见的局部过曝、过暗、角色与物件可读性问题，并给出机位编号。',
      },
    ]
    for (const f of frames) content.push({ type: 'image_url', image_url: { url: f.image } })
    const note = await completion(true, [{ role: 'user', content }])
    return { source: p.visionModel, note: note.slice(0, 1200) }
  } catch (e) {
    return {
      source: '像素直方图 · 在线盲审回退',
      note: '视觉端点 ' + (e as Error).message + '，保留逐像素测量。',
    }
  }
}

import { pixelFindings, type Critique, type Finding } from '../src/core/visual'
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
type Field = {
  type: string
  enum?: string[]
  minimum?: number
  maximum?: number
  minLength?: number
  maxLength?: number
}
const blueprintFields: Record<string, Field> = {
  title: { type: 'string', minLength: 1, maxLength: 30 },
  biome: { type: 'string', enum: ['jade', 'frost', 'ember', 'sand'] },
  pillars: { type: 'integer', minimum: 1, maximum: 8 },
  enemy: { type: 'boolean' },
  rocks: { type: 'boolean' },
  keys: { type: 'integer', minimum: 0, maximum: 8 },
  movingPlatform: { type: 'boolean' },
  rockWaves: { type: 'integer', minimum: 0, maximum: 6 },
}
const findingFields: Record<string, Field> = {
  cameraId: { type: 'integer', minimum: 0, maximum: 5 },
  code: { type: 'string', enum: ['HIGHLIGHT_CLIP', 'LOW_EXPOSURE'] },
  severity: { type: 'string', enum: ['P2'] },
  metric: { type: 'number', minimum: 0, maximum: 36864 },
  suggestedFix: { type: 'string', enum: ['roughen-canopy', 'reduce-exposure', 'raise-exposure'] },
}
const objectSchema = (properties: Record<string, unknown>) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
})
function validFields(value: unknown, fields: Record<string, Field>) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).length !== Object.keys(fields).length
  )
    return false
  return Object.entries(fields).every(([k, f]) => {
    const v = (value as Record<string, unknown>)[k]
    if (f.type === 'integer' || f.type === 'number')
      return (
        typeof v === 'number' &&
        Number.isFinite(v) &&
        (f.type !== 'integer' || Number.isInteger(v)) &&
        v >= f.minimum! &&
        v <= f.maximum!
      )
    if (f.type === 'string')
      return (
        typeof v === 'string' &&
        v.trim().length >= (f.minLength || 1) &&
        v.length <= (f.maxLength || 100) &&
        (!f.enum || f.enum.includes(v))
      )
    return typeof v === 'boolean'
  })
}
function reason(error: unknown) {
  const e = error as Error
  if (e.name === 'TimeoutError' || e.name === 'AbortError') return 'timeout'
  if (e instanceof SyntaxError || e.message.startsWith('schema_error')) return 'schema_error'
  return e.message.startsWith('HTTP ') ? 'http_error ' + e.message : 'transport_error'
}
async function completion(vision: boolean, messages: unknown[], schema: ReturnType<typeof objectSchema>) {
  const backend = provider(),
    model = vision ? backend.visionModel : backend.textModel
  const url = (vision ? backend.visionBase : backend.textBase).replace(/\/$/, '') + '/chat/completions'
  const cloudQwen = backend.name === 'modelscope' || backend.name === 'dashscope'
  const textQwen = !vision && (cloudQwen || /qwen3/i.test(model))
  const response_format =
    cloudQwen || vision
      ? { type: 'json_object' }
      : { type: 'json_schema', json_schema: { name: 'level_blueprint', strict: true, schema } }
  const result = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(backend.key ? { Authorization: 'Bearer ' + backend.key } : {}),
    },
    signal: AbortSignal.timeout(Number(process.env.INFERENCE_TIMEOUT_MS) || 60000),
    body: JSON.stringify({
      model,
      messages,
      temperature: 0.1,
      max_tokens: 1200,
      response_format,
      ...(textQwen
        ? cloudQwen
          ? { enable_thinking: false }
          : { chat_template_kwargs: { enable_thinking: false } }
        : {}),
    }),
  })
  if (!result.ok) throw Error('HTTP ' + result.status)
  const body = await result.json(),
    choice = body.choices?.[0]
  if (
    (backend.name === 'dgx' && (body.model !== model || choice?.finish_reason !== 'stop')) ||
    body.provider === 'offline' ||
    (body.fallback !== undefined && body.fallback !== false) ||
    choice?.finish_reason === 'length' ||
    typeof choice?.message?.content !== 'string'
  )
    throw Error('schema_error')
  return {
    content: JSON.parse(choice.message.content.trim()),
    model: typeof body.model === 'string' ? body.model : undefined,
  }
}
export async function createBlueprint(
  prompt: string,
): Promise<{
  blueprint: Blueprint
  provider: string
  source: string
  fallback: boolean
  model?: string
  error?: string
}> {
  const p = provider()
  const local = {
    blueprint: {} as Blueprint,
    provider: 'offline',
    fallback: false,
    source: p.label,
    error: undefined as string | undefined,
  }
  if (!p.active) return local
  try {
    const schema = objectSchema(blueprintFields)
    const { content: obj, model } = await completion(
      false,
      [
        {
          role: 'system',
          content:
            'Compile the level as JSON matching ' +
            JSON.stringify(schema) +
            '. Respect negation. No rocks means rockWaves=0; rocks requires 1–6 waves.',
        },
        { role: 'user', content: prompt },
      ],
      schema,
    )
    if (!validFields(obj, blueprintFields) || !!obj.rockWaves !== obj.rocks) throw Error('schema_error')
    return {
      blueprint: obj as Blueprint,
      model,
      source: p.label + ' · ' + p.textModel,
      provider: p.name,
      fallback: false,
    }
  } catch (e) {
    const error = reason(e)
    return { ...local, error, fallback: true, source: 'Deterministic Engine · 在线生成回退 (' + error + ')' }
  }
}
export async function blindReview(frames: Capture[]): Promise<Critique> {
  const p = provider(),
    measured = pixelFindings(frames)
  const local: Critique = {
    source: '像素直方图',
    provider: 'offline',
    fallback: false,
    note: '逐机位曝光阈值复算，' + measured.length + ' 条诊断。',
    findings: measured,
  }
  if (!p.active) return local
  try {
    const schema = objectSchema({
      findings: { type: 'array', maxItems: 12, items: objectSchema(findingFields) },
    })
    const content: unknown[] = [
      {
        type: 'text',
        text:
          'Blindly inspect the following unlabelled camera images in supplied order, zero indexed. Return JSON matching ' +
          JSON.stringify(schema) +
          '. Estimate clipped pixel count or mean luminance. Suggest one actionable correction per failing camera and code.',
      },
    ]
    for (const f of frames) content.push({ type: 'image_url', image_url: { url: f.image } })
    const { content: out, model } = await completion(true, [{ role: 'user', content }], schema)
    if (
      !out ||
      Object.keys(out).length !== 1 ||
      !Array.isArray(out.findings) ||
      out.findings.length > 12 ||
      !out.findings.every(
        (f: Finding) =>
          validFields(f, findingFields) &&
          f.cameraId < frames.length &&
          (f.code === 'LOW_EXPOSURE') === (f.suggestedFix === 'raise-exposure'),
      )
    )
      throw Error('schema_error')
    let matched = 0
    const findings = measured.map((f) => {
      const opinion = out.findings.find((v: Finding) => v.cameraId === f.cameraId && v.code === f.code)
      if (!opinion) return f
      matched++
      return { ...f, suggestedFix: opinion.suggestedFix as Finding['suggestedFix'] }
    })
    return {
      source: p.visionModel,
      model,
      modelFindings: out.findings,
      provider: p.name,
      fallback: false,
      findings,
      note: 'VL 提出 ' + out.findings.length + ' 条建议，' + matched + ' 条与独立 PNG 测量匹配并交给补丁器。',
    }
  } catch (e) {
    return {
      ...local,
      fallback: true,
      source: '像素直方图 · 在线盲审回退',
      note: reason(e) + ' · 已使用逐机位测量。',
    }
  }
}

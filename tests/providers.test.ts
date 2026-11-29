import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { blindReview, createBlueprint } from '../server/providers'
import { histogram } from '../src/core/probes'
import { generate, presets } from '../src/core/model'
import { emitProgram, revise } from '../src/core/project'
import { original } from '../src/core/model'

test('OpenAI-compatible HTTP contract sends six unlabelled frames and exposes provider failures', async () => {
  const requests: { path: string | undefined; auth: string | undefined; body: any }[] = []
  let unavailable = false,
    invalid = false,
    slow = false
  const endpoint = createServer(async (req, res) => {
    let content = ''
    for await (const chunk of req) content += chunk
    if (slow) await new Promise((r) => setTimeout(r, 30))
    const body = JSON.parse(content)
    requests.push({ path: req.url, auth: req.headers.authorization, body })
    res.writeHead(unavailable ? 503 : 200, { 'Content-Type': 'application/json' })
    const output = ['text-contract', 'Qwen/Qwen3-32B'].includes(body.model)
      ? JSON.stringify({
          title: '寒桥',
          biome: 'frost',
          pillars: invalid ? '4' : 4,
          enemy: true,
          rocks: false,
          keys: 0,
          movingPlatform: false,
          rockWaves: 0,
        })
      : JSON.stringify({
          findings: [
            { cameraId: 1, code: 'LOW_EXPOSURE', metric: 10, severity: 'P2', suggestedFix: 'raise-exposure' },
          ],
        })
    res.end(
      JSON.stringify({
        model: body.model,
        choices: [{ finish_reason: 'stop', message: { content: output } }],
      }),
    )
  })
  endpoint.listen(0, '127.0.0.1')
  await once(endpoint, 'listening')
  const base = 'http://127.0.0.1:' + (endpoint.address() as AddressInfo).port
  const overrides = {
    AI_PROVIDER: 'openai',
    OPENAI_BASE_URL: base + '/text/v1',
    VISION_BASE_URL: base + '/vl/v1',
    OPENAI_API_KEY: 'contract-test',
    TEXT_MODEL: 'text-contract',
    VISION_MODEL: 'vision-contract',
  }
  const previous = Object.fromEntries(Object.keys(overrides).map((k) => [k, process.env[k]]))
  Object.assign(process.env, overrides)
  try {
    const blueprint = await createBlueprint('冰峡四柱')
    assert.equal(blueprint.blueprint.pillars, 4)
    const image =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jmV8AAAAASUVORK5CYII='
    const frames = Array.from({ length: 6 }, (_, i) => ({
      ...histogram(new Uint8Array([0, 0, 0, 255]), 1, 1, i, 0),
      image,
    }))
    const review = await blindReview(frames)
    assert.equal(review.source, 'vision-contract')
    assert.deepEqual(
      requests.map((r) => r.path),
      ['/text/v1/chat/completions', '/vl/v1/chat/completions'],
    )
    assert.equal(requests[0].auth, 'Bearer contract-test')
    assert.equal(requests[1].body.messages.length, 1)
    const content = requests[1].body.messages[0].content
    assert.equal(content.filter((c: { type: string }) => c.type === 'image_url').length, 6)
    assert.doesNotMatch(JSON.stringify(content), /healed|buggy|metalness/)
    assert.equal(requests[0].body.response_format.type, 'json_schema')
    assert.equal(requests[1].body.response_format.type, 'json_object')
    assert.equal(review.findings.length, 6)
    assert.equal(review.findings[1].metric, 0)
    invalid = true
    assert.equal((await createBlueprint('坏蓝图')).error, 'schema_error')
    invalid = false
    const oldTimeout = process.env.INFERENCE_TIMEOUT_MS
    slow = true
    try {
      process.env.INFERENCE_TIMEOUT_MS = '5'
      assert.equal((await createBlueprint('请求超时')).error, 'timeout')
    } finally {
      slow = false
      if (oldTimeout === undefined) delete process.env.INFERENCE_TIMEOUT_MS
      else process.env.INFERENCE_TIMEOUT_MS = oldTimeout
    }
    process.env.AI_PROVIDER = 'dgx'
    process.env.TEXT_MODEL = 'Qwen/Qwen3-32B'
    const local = await createBlueprint('双柱冰桥')
    assert.equal(local.provider, 'dgx')
    assert.deepEqual(requests.at(-1)!.body.chat_template_kwargs, { enable_thinking: false })
    unavailable = true
    assert.match((await createBlueprint('新场景')).source, /回退.*503/)
    assert.match((await blindReview(frames)).source, /回退/)
  } finally {
    for (const [k, v] of Object.entries(previous)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
    endpoint.closeAllConnections()
    await new Promise<void>((resolve) => endpoint.close(() => resolve()))
  }
})
test('level revision preserves layout and changes the named mechanics', () => {
  const old = generate(presets[0]),
    next = revise(old, '把熔岩改成冰峡，移除落石，保留守卫')
  assert.equal(next.biome, 'frost')
  assert.equal(next.rocks, false)
  assert.equal(next.enemy, true)
  assert.deepEqual(next.blocks, old.blocks)
  assert.deepEqual(old.hazards, next.hazards)
  assert.notEqual(next.seed, old.seed)
  const code = emitProgram({ ...next, prompt: '</script> 冰峡' }, original(next))
  assert.ok(!code.includes('</script>'))
  assert.match(code, /startGeneratedLevel\(level, rules\)/)
})

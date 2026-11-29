import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { parseArgs } from 'node:util'
const { values } = parseArgs({
  options: {
    platform: { type: 'string', default: 'linux/arm64' },
    workbench: { type: 'string', default: 'local/webgame-agent:review-arm64' },
    probes: { type: 'string', default: 'local/webgame-agent-probes:review-arm64' },
    output: { type: 'string', default: 'artifacts/container-review.json' },
  },
})
const docker = (...args) =>
  execFileSync('docker', args, { encoding: 'utf8', timeout: 580000, maxBuffer: 4000000 }).trim()
const network = 'webgame-review-' + randomUUID().slice(0, 8),
  app = network + '-app',
  pool = network + '-pool',
  created = []
const common = ['--rm', '--pull', 'never', '--platform', values.platform, '--network', network]
// This function is serialized into the probe container. It only reaches the two
// services on the temporary internal bridge and publishes no host ports.
async function exercise(fixture) {
  for (const url of ['http://workbench:4580/api/health', 'http://127.0.0.1:4581/health']) {
    let ready = false
    for (let i = 0; i < 60 && !ready; i++) {
      try {
        ready = (await fetch(url, { signal: AbortSignal.timeout(1500) })).ok
      } catch {}
      if (!ready) await new Promise((r) => setTimeout(r, 500))
    }
    if (!ready) throw Error('Health check timed out: ' + url)
  }
  const health = await (await fetch('http://127.0.0.1:4581/health')).json()
  if (
    !health.ok ||
    !health.webgl?.version?.includes('WebGL 2') ||
    !health.webgl.chromium ||
    Math.abs(health.webgl.rgba[1] - 128) > 1
  )
    throw Error('probe WebGL readiness failed')
  const results = []
  for (const scene of ['ridge', 'bridge', 'forge']) {
    const response = await fetch('http://127.0.0.1:4581/jobs', {
      method: 'POST',
      body: JSON.stringify({ scene }),
      signal: AbortSignal.timeout(180000),
    })
    const r = await response.json()
    if (!response.ok || !r.passed || !r.traces.every((t) => t.reproduced && t.resolved && t.deterministic))
      throw Error(JSON.stringify({ scene, status: response.status, error: r.error, traces: r.traces }))
    results.push({
      scene,
      seed: r.seed,
      passed: r.passed,
      gpu: r.gpu,
      stuck: r.stuck,
      taps: r.taps,
      gripMeters: r.gripMeters,
      clipped: r.clipped,
      spawnDamage: r.spawnDamage,
      luminance: r.luminance,
      goal: r.goal,
      attempts: r.attempts,
      minCameraMean: r.minCameraMean,
      traces: r.traces,
    })
  }
  const { browser, openWorkbench, summarize } = await import('./scripts/browser.mjs')
  const instance = await browser()
  let blockedGoal
  try {
    const page = await instance.newPage()
    await openWorkbench(page)
    await page.locator('#cases-tab').click()
    await page
      .locator('#replay-file')
      .setInputFiles({
        name: 'audit-blocked-goal.json',
        mimeType: 'application/json',
        buffer: Buffer.from(fixture),
      })
    await page.waitForFunction(
      () =>
        window.__WORKBENCH__.ready() &&
        window.__WORKBENCH__.replay()?.detectedDefect.code === 'GOAL_UNREACHABLE',
    )
    blockedGoal = summarize(await page.evaluate(() => window.__WORKBENCH__.run()))
    if (
      !blockedGoal.passed ||
      blockedGoal.goal[0].won ||
      !blockedGoal.goal[1].won ||
      !blockedGoal.geometry.length
    )
      throw Error('ARM64 P0 goal regression failed')
  } finally {
    await instance.close()
  }
  const liveCheck = await fetch('http://workbench:4580/api/verify-live', { method: 'POST' })
  const live = await liveCheck.json()
  if (liveCheck.status !== 409 || live.provider !== 'offline' || live.verified !== false)
    throw Error('offline provider reported live completion')
  console.log(JSON.stringify({ results, health, blockedGoal, live }))
}
docker('network', 'create', '--internal', network)
try {
  docker(
    'run',
    '-d',
    ...common,
    '--name',
    app,
    '--network-alias',
    'workbench',
    '-e',
    'PORT=4580',
    '-e',
    'AI_PROVIDER=offline',
    values.workbench,
  )
  created.push(app)
  docker(
    'run',
    '-d',
    ...common,
    '--name',
    pool,
    '--init',
    '--shm-size=1g',
    '-e',
    'WORKBENCH_URL=http://workbench:4580/',
    '-e',
    'POOL_SIZE=2',
    values.probes,
  )
  created.push(pool)
  const fixture = await readFile(
    new URL('../tests/fixtures/audit-blocked-goal.json', import.meta.url),
    'utf8',
  )
  const {
    results: runs,
    health,
    blockedGoal,
    live,
  } = JSON.parse(
    docker(
      'exec',
      pool,
      'node',
      '--input-type=module',
      '-e',
      'await (' + exercise.toString() + ')(' + JSON.stringify(fixture) + ')',
    ),
  )
  const report = {
    at: new Date().toISOString(),
    platform: values.platform,
    network: 'internal Docker bridge',
    inference: 'offline',
    browser: docker('exec', pool, 'chromium', '--version'),
    health,
    blockedGoal,
    live,
    images: {
      workbench: docker('image', 'inspect', '--format', '{{.Id}}', values.workbench),
      probes: docker('image', 'inspect', '--format', '{{.Id}}', values.probes),
    },
    runs,
  }
  const path = resolve(values.output)
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, JSON.stringify(report, null, 2) + '\n')
  console.log(
    JSON.stringify(
      {
        platform: report.platform,
        browser: report.browser,
        gpu: runs[0].gpu,
        results: runs.map((r) => [r.scene, r.passed, r.clipped]),
        report: path,
      },
      null,
      2,
    ),
  )
} catch (e) {
  for (const name of created) {
    try {
      console.error(docker('logs', '--tail', '8', name))
    } catch {}
  }
  throw e
} finally {
  for (const name of created.reverse()) docker('rm', '-f', name)
  docker('network', 'rm', network)
}

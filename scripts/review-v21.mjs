import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { parseArgs } from 'node:util'
import { browser, openWorkbench } from './browser.mjs'
import { inferenceFixture } from '../tests/fixtures/inference.ts'

const { values } = parseArgs({
  options: {
    url: { type: 'string', default: 'http://127.0.0.1:4580/' },
    metal: { type: 'boolean' },
    report: { type: 'string' },
    forged: { type: 'string' },
    'compare-container': { type: 'string' },
  },
})
const instance = await browser()
const fixture = await inferenceFixture()
let child
const results = {
  runtime: process.version,
  v8: process.versions.v8,
  chromium: instance.version(),
  strategySource:
    'Isolated HTTP protocol fixture assigns each suggestion from the submitted PNGs. Chromium renders on the reported GPU. The production workbench executes and verifies each patch.',
  strategies: {},
  imports: [],
  consoleErrors: [],
}
async function importPack(page, pack, label, expected) {
  await page.locator('#cases-tab').click()
  await page.locator('#replay-file').setInputFiles({
    name: label + '.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(pack)),
  })
  await page.waitForFunction(
    (s) =>
      document.querySelector('#toast')?.textContent.includes(s) && !document.querySelector('#toast').hidden,
    expected,
  )
  const toast = await page.locator('#toast').innerText()
  const overlap = await page.evaluate(() => {
    const a = document.querySelector('#toast').getBoundingClientRect(),
      b = document.querySelector('#run').getBoundingClientRect()
    return (
      Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) *
      Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top))
    )
  })
  assert.equal(overlap, 0, toast)
  results.imports.push({ label, toast, overlapPx2: overlap })
}
try {
  const page = await instance.newPage({ viewport: { width: 1280, height: 720 } })
  page.on('pageerror', (e) => results.consoleErrors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') results.consoleErrors.push(m.text())
  })
  let originalRun, originalProbe
  page.on('request', (request) => {
    if (request.method() !== 'POST') return
    const path = new URL(request.url()).pathname
    if (path === '/api/runs') originalRun ??= request.postData()
    if (path.endsWith('/probes')) originalProbe ??= request.postData()
  })
  const statuses = []
  page.on('response', (r) => {
    if (r.url().endsWith('/probes')) statuses.push(r.status())
  })
  await openWorkbench(page, values.url)
  results.gpu = await page.evaluate(() => window.__WORKBENCH__.gpu())
  if (values.metal) assert.match(results.gpu, /ANGLE Metal Renderer: Apple/)
  const prompt =
    '冰雾沉钟台：六根玄武柱，一个追击守卫与两段落石，经过会移动的升降台开启第二扇门，拾取三把钥匙后才通关，额外支持双人联机'
  results.navigation = await page.evaluate(async (prompt) => {
    const r = await window.__WORKBENCH__.generate(prompt)
    return {
      seed: r.seed,
      won: r.after.goal.won,
      beforeTick: r.before.goal.tick,
      afterTick: r.after.goal.tick,
      passed: r.verification.passed,
      canonical: r.after.goal.actions.every(({ input }) =>
        [input.x, input.z].every((v) => Math.round(v * 10000) / 10000 === v),
      ),
    }
  }, prompt)
  assert.deepEqual(results.navigation, {
    seed: 1784586863,
    won: true,
    beforeTick: 227,
    afterTick: 222,
    passed: true,
    canonical: true,
  })
  results.navigation.probesHTTP = [...statuses]
  assert.deepEqual(statuses, [200])
  results.navigation.tapeSha256 = createHash('sha256')
    .update(JSON.stringify(JSON.parse(originalProbe).physics.goal.actions))
    .digest('hex')
  if (values['compare-container']) {
    const id = values['compare-container']
    const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim()
    const binding = docker('port', id, '4580/tcp')
    assert.match(binding, /^127\.0\.0\.1:\d+$/)
    const post = (path, body) =>
      fetch('http://' + binding + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      })
    const created = await post('/api/runs', originalRun)
    assert.equal(created.status, 201)
    const run = await created.json()
    const checked = await post('/api/runs/' + run.id + '/probes', originalProbe)
    assert.equal(checked.status, 200, await checked.text())
    results.navigation.crossRuntime = {
      ...JSON.parse(
        docker(
          'exec',
          id,
          'node',
          '-p',
          'JSON.stringify({node:process.version,v8:process.versions.v8,arch:process.arch,platform:process.platform})',
        ),
      ),
      probesHTTP: checked.status,
    }
  }
  const current = await page.evaluate(() => window.__WORKBENCH__.replay())
  assert.equal(current.engineVersion, '2.1.0')
  await importPack(page, current, '2.1.0-valid', '已载入 ' + current.caseId)
  const archived = JSON.parse(
    await readFile(new URL('../examples/replays/canopy-bloom-clip.json', import.meta.url), 'utf8'),
  )
  await importPack(page, archived, '2.0.0-valid', '已载入 ' + archived.caseId)
  for (const [side, key, reason] of [
    ['before', 'pngSha256', 'PNG SHA-256'],
    ['after', 'clipped', 'clipped'],
    ['after', 'mean', 'mean'],
  ]) {
    const altered = structuredClone(current)
    if (key === 'pngSha256') altered.visualWitness[side][5][key] = '0'.repeat(64)
    else altered.visualWitness[side][5][key] += 1
    await importPack(page, altered, 'forged-' + key, reason)
    assert.equal(await page.evaluate(() => window.__GAME_DEBUG__.scene.id), archived.scene.id)
  }
  if (values.forged) {
    const original = JSON.parse(await readFile(values.forged, 'utf8'))
    await importPack(page, original, 'independent-audit', 'PNG SHA-256')
    assert.equal(await page.evaluate(() => window.__GAME_DEBUG__.scene.id), archived.scene.id)
  }
  const reservation = createServer()
  reservation.listen(0, '127.0.0.1')
  await once(reservation, 'listening')
  const port = reservation.address().port
  await new Promise((resolve) => reservation.close(resolve))
  const isolated = 'http://127.0.0.1:' + port
  child = spawn(process.execPath, ['dist/server.mjs'], {
    env: { ...process.env, ...fixture.env, HOST: '127.0.0.1', PORT: String(port) },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  await Promise.race([
    once(child.stdout, 'data'),
    once(child, 'exit').then(([code]) => {
      throw Error('isolated service exited ' + code)
    }),
  ])
  for (const strategy of ['reduce-exposure', 'roughen-canopy']) {
    fixture.control.suggestion = strategy
    await openWorkbench(page, isolated)
    const data = await page.evaluate(async () => {
      const r = await window.__WORKBENCH__.run()
      return {
        provider: r.review.provider,
        model: r.review.model,
        observed: r.review.modelFindings.map((f) => f.suggestedFix),
        passed: r.verification.passed,
        baseline: r.beforePixels.clipped,
        won: r.after.goal.won,
        selected: r.verification.selectedAttempt,
        attempts: r.verification.attempts.map((a) => ({
          passed: a.passed,
          clipped: a.visual.clipped,
          minCameraMean: a.visual.minCameraMean,
          exposure: a.rules.exposure,
          reflectionGain: a.rules.reflectionGain,
          roughness: a.rules.roughness,
        })),
        initially: window.__WORKBENCH__.replay().beforeRules,
      }
    })
    const [first] = data.attempts,
      last = data.attempts.at(-1)
    assert.equal(data.provider, 'dgx')
    assert.ok(data.observed.includes(strategy))
    assert.ok(data.passed && data.won && data.baseline > 0 && !first.passed && last.passed)
    assert.ok(data.attempts.length >= 2 && data.attempts.length <= 3)
    assert.equal(data.selected, data.attempts.length)
    assert.equal(last.clipped, 0)
    assert.ok(last.minCameraMean >= 56)
    assert.ok(
      strategy === 'reduce-exposure'
        ? first.exposure < data.initially.exposure
        : first.reflectionGain < data.initially.reflectionGain,
    )
    delete data.initially
    results.strategies[strategy] = data
  }
  assert.deepEqual(results.consoleErrors, [])
  if (values.report) await writeFile(values.report, JSON.stringify(results, null, 2) + '\n')
  console.log(JSON.stringify(results, null, 2))
} finally {
  if (child && child.exitCode === null && child.signalCode === null) {
    const done = once(child, 'exit')
    child.kill()
    await done
  }
  await fixture.close()
  await instance.close()
}

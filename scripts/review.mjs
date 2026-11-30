import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { resolve, join, basename } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { browser, openWorkbench, ready, summarize } from './browser.mjs'
const { values } = parseArgs({
  options: {
    examples: { type: 'string' },
    video: { type: 'string' },
    out: { type: 'string', default: 'artifacts/review-1280w' },
    report: { type: 'string' },
    metal: { type: 'boolean' },
    url: { type: 'string' },
  },
})
const out = resolve(values.out),
  scratch = await mkdtemp(join(tmpdir(), 'webgame-review-'))
await mkdir(out, { recursive: true })
const instance = await browser(),
  errors = [],
  screens = [],
  screenshotHashes = {},
  runs = [],
  downloaded = []
const viewport = { width: 1280, height: 720 }
const ctx = await instance.newContext({ viewport, deviceScaleFactor: 1, acceptDownloads: true })
const diagnostics = {
  pageErrors: errors,
  consoleErrors: [],
  consoleWarnings: [],
  requestFailures: [],
  httpErrors: [],
}
function watch(p, label) {
  p.on('pageerror', (e) => errors.push(label + ' ' + e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') diagnostics.consoleErrors.push({ page: label, text: m.text() })
    if (m.type() === 'warning') diagnostics.consoleWarnings.push({ page: label, text: m.text() })
  })
  p.on('requestfailed', (r) =>
    diagnostics.requestFailures.push({ page: label, url: r.url(), error: r.failure()?.errorText }),
  )
  p.on('response', (r) => {
    if (r.status() >= 400) diagnostics.httpErrors.push({ page: label, url: r.url(), status: r.status() })
  })
}
await ctx.addInitScript(() => {
  const live = new Set(),
    counts = (window.__BUFFERS__ = { created: 0, deleted: 0 })
  for (const method of ['createBuffer', 'deleteBuffer']) {
    const native = WebGL2RenderingContext.prototype[method]
    WebGL2RenderingContext.prototype[method] = function (...args) {
      const output = native.apply(this, args)
      if (this.canvas?.id === 'world') {
        if (method === 'createBuffer' && output) {
          live.add(output)
          counts.created++
        }
        if (method === 'deleteBuffer' && live.delete(args[0])) counts.deleted++
      }
      return output
    }
  }
})
const page = await ctx.newPage()
watch(page, 'workbench')
const report = () => page.evaluate(() => window.__WORKBENCH__.report())
async function waitReport(id) {
  await page.waitForFunction(
    (id) => window.__WORKBENCH__?.ready() && window.__WORKBENCH__.report()?.scene === id,
    id,
    { timeout: 180000 },
  )
  const r = await report()
  assert.ok(r.verification.passed, JSON.stringify(r.verification.open))
  assert.ok(r.verification.events.length >= 5)
  assert.deepEqual([...new Set(r.verification.events.map((e) => e.stage))], [0, 1, 2, 3])
  assert.ok(r.after.goal.connected && r.after.goal.won && r.after.goal.tick <= r.after.goal.budget)
  assert.ok(r.afterPixels.mean >= 56 && r.afterPixels.minCameraMean >= 56 && !r.afterPixels.clipped)
  assert.deepEqual(r.renderChecks.occlusion, { opacity: 0.3, restored: true, passed: true })
  for (const bloom of [r.renderChecks.bloomBefore, r.renderChecks.bloomAfter])
    assert.ok(bloom.passed && bloom.limited > 0 && bloom.limited <= 3 && bloom.invalid === 0)
  assert.ok(r.verification.traces.every((t) => t.reproduced && t.resolved && t.deterministic))
  runs.push(summarize(r))
  return r
}
async function shot(file) {
  await page.locator('#toast').waitFor({ state: 'hidden' })
  await page.evaluate(async () => {
    await document.fonts.ready
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  })
  const buf = await page.screenshot({ path: join(out, file), animations: 'disabled' })
  assert.equal(buf.readUInt32BE(16), 1280)
  assert.equal(buf.readUInt32BE(20), 720)
  screens.push(file)
  screenshotHashes[file] = createHash('sha256').update(buf).digest('hex')
}
async function download(selector, filename) {
  const pending = page.waitForEvent('download')
  await page.locator(selector).click()
  const d = await pending
  const path = join(scratch, filename || d.suggestedFilename())
  await d.saveAs(path)
  downloaded.push(basename(path))
  return path
}
async function exportCases(p = page, only) {
  if (!values.examples) return
  await mkdir(resolve(values.examples), { recursive: true })
  await p.locator('#cases-tab').click()
  const entries = p.locator('[data-case]')
  for (let i = 0; i < (await entries.count()); i++) {
    await entries.nth(i).click()
    const name = await p.evaluate(() => window.__WORKBENCH__.replay().caseId)
    if (only && name !== only) continue
    const result = p.waitForEvent('download')
    await p.locator('#export').click()
    const d = await result,
      path = join(resolve(values.examples), name + '.json')
    await d.saveAs(path)
    const checked = JSON.parse(
      execFileSync(process.execPath, ['--import', 'tsx', 'scripts/replay.mjs', path], { encoding: 'utf8' }),
    )
    assert.equal(checked.verification.passed, true)
  }
  await p.locator('#metrics-tab').click()
}
async function layouts() {
  const samples = []
  for (const [width, height] of [
    [1280, 720],
    [1440, 900],
    [1920, 1080],
  ]) {
    await page.setViewportSize({ width, height })
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
    const sample = await page.evaluate(() => ({
      width: innerWidth,
      height: innerHeight,
      docH: document.documentElement.scrollHeight,
      docW: document.documentElement.scrollWidth,
      footer: document.querySelector('.statusbar').getBoundingClientRect().bottom,
      metrics: [...document.querySelectorAll('.cam-text small')].map((x) => x.getBoundingClientRect().bottom),
    }))
    assert.ok(
      sample.docH <= height &&
        sample.docW <= width &&
        sample.footer <= height + 0.5 &&
        sample.metrics.length === 6 &&
        sample.metrics.every((v) => v > 0 && v <= height),
      JSON.stringify(sample),
    )
    samples.push(sample)
  }
  await page.setViewportSize(viewport)
  return samples
}
async function bufferStress() {
  return page.evaluate(async () => {
    const w = window.__WORKBENCH__
    async function show(id) {
      await w.load(id)
      document.querySelector('#grid').click()
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    }
    const sample = () => ({
      ...window.__BUFFERS__,
      live: window.__BUFFERS__.created - window.__BUFFERS__.deleted,
    })
    await show('bridge')
    await show('ridge')
    const before = sample(),
      rounds = []
    for (let i = 0; i < 16; i++) {
      await show('bridge')
      await show('ridge')
      rounds.push(sample())
    }
    return { before, rounds, net: rounds.at(-1).live - before.live }
  })
}
try {
  await openWorkbench(page, values.url)
  const gpu = await page.evaluate(() => window.__WORKBENCH__.gpu())
  if (values.metal) assert.match(gpu, /ANGLE Metal Renderer: Apple/i)
  assert.equal(await page.locator('.camera-card img').count(), 6)
  await page.waitForFunction(() => parseInt(document.querySelector('#fps').textContent) > 25, null, {
    timeout: 15000,
  })
  const frameTiming = await page.evaluate(async () => {
    const times = []
    let prev = await new Promise(requestAnimationFrame)
    for (let i = 0; i < 100; i++) {
      const now = await new Promise(requestAnimationFrame)
      times.push(now - prev)
      prev = now
    }
    times.sort((a, b) => a - b)
    return {
      samples: times.length,
      medianMs: +times[50].toFixed(2),
      p95Ms: +times[95].toFixed(2),
      medianFPS: +(1000 / times[50]).toFixed(1),
    }
  })
  const baselineFPS = await page.locator('#fps').innerText()
  assert.ok(await page.locator('.render-checks').evaluate((panel) =>
    panel.getBoundingClientRect().bottom <= panel.parentElement.getBoundingClientRect().bottom + 1,
  ), 'The first screen should show all three release checks')
  await shot('00-first-screen.png')
  await page.locator('#grid').click()
  await shot('01-ridge-baseline.png')
  await page.locator('#run').click()
  const ridge = await waitReport('ridge')
  assert.equal(ridge.before.stuck.length, 14)
  assert.equal(ridge.after.stuck.length, 0)
  assert.ok(ridge.beforePixels.clipped > 600)
  assert.ok(ridge.renderChecks.bloomBefore.raw > 3 && ridge.renderChecks.bloomBefore.limited === 3)
  assert.equal(ridge.afterPixels.clipped, 0)
  assert.ok(!ridge.verification.attempts[0].passed && ridge.verification.attempts.at(-1).passed)
  assert.deepEqual(
    (await page.evaluate(() => window.__WORKBENCH__.grids())).map((g) => g.stuck),
    [14, 0],
  )
  await shot('02-ridge-regression.png')
  await page.locator('#compare').click()
  await page.locator('#diff-tab').click()
  await page.locator('#replay').click()
  await page.waitForFunction(() => Number(document.querySelector('#tick').textContent) >= 35)
  await page.locator('#replay').click()
  await page.locator('#scrub').fill('78')
  await page.locator('#step').click()
  assert.equal(Number(await page.locator('#tick').innerText()), 79)
  await shot('03-deterministic-split.png')
  const nav = JSON.parse(await readFile(await download('#export'), 'utf8'))
  assert.equal(nav.caseId, 'nav-concave-stall')
  assert.equal(nav.actions[0].tick, nav.initialState.tick)
  await page.locator('#cases-tab').click()
  await page.locator('[data-case]').filter({ hasText: 'canopy-bloom-clip' }).click()
  await page.locator('[data-anchor="12"]').click()
  assert.match(await page.locator('#play-hud').innerText(), /采样锚点 T=12/)
  await page.locator('#scrub').fill('36')
  assert.match(await page.locator('#play-hud').innerText(), /实时 T=36.*采样 0\/12/)
  await exportCases()
  await page.locator('#scene-select').selectOption('bridge')
  await ready(page)
  assert.equal(await page.locator('#toast').isVisible(), false)
  await page.locator('#run').click()
  const bridge = await waitReport('bridge')
  assert.equal(bridge.before.triggered, 0)
  assert.equal(bridge.after.triggered, 12)
  assert.ok(bridge.before.grip > 0.38 && bridge.after.grip < 0.032)
  await page.locator('#compare').click()
  await page.locator('#socket').click()
  await page.locator('#scrub').fill('42')
  await shot('04-bridge-socket-input.png')
  const parryPath = await download('#export')
  const parry = JSON.parse(await readFile(parryPath, 'utf8'))
  assert.equal(parry.caseId, 'parry-interframe-drop')
  assert.equal(parry.detectedDefect.code, 'INPUT_EDGE_LOST')
  await page.locator('#cases-tab').click()
  await page.locator('#replay-file').setInputFiles(parryPath)
  await page.waitForFunction(() => document.querySelector('#toast').textContent.includes('已载入'))
  await page.locator('#step').click()
  assert.equal(Number(await page.locator('#tick').innerText()), 1)
  await page.locator('#run').click()
  await page.waitForFunction(
    () => window.__WORKBENCH__.ready() && window.__WORKBENCH__.report()?.verification.passed,
  )
  await exportCases()
  await page.locator('#scene-select').selectOption('forge')
  await page.locator('#pitch').waitFor()
  await page.locator('#pitch').fill('熔岩断桥上的双柱弹反试炼场，带追击傀儡与落石机关')
  await page.locator('#generate').click()
  const forge = await waitReport('forge')
  assert.equal(forge.before.spawnDamage, 20)
  assert.equal(forge.after.spawnDamage, 0)
  assert.ok(forge.afterPixels.mean > forge.beforePixels.mean)
  await page.locator('#manual').click()
  const state = () => page.evaluate(() => window.__GAME_DEBUG__.getState()),
    start = await state()
  await page.keyboard.down('KeyW')
  await page.keyboard.down('KeyK')
  await page.keyboard.up('KeyK')
  await page.keyboard.press('Space')
  await page.keyboard.press('KeyJ')
  await page.waitForFunction((z) => {
    const s = window.__GAME_DEBUG__.getState()
    return s.tick >= 8 && s.parries > 0 && s.z < z - 0.5
  }, start.z)
  await page.keyboard.up('KeyW')
  const moved = await state()
  assert.ok(moved.parries > 0)
  // Let the transient keyboard hint clear before capturing the playable field.
  await page.locator('#toast').waitFor({ state: 'hidden' })
  await shot('05-forge-playable.png')
  await page.locator('#manual').click()
  await page.locator('#workshop-button').click()
  const gamePath = await download('#standalone', 'standalone-game.html')
  await page.locator('#close-modal').click()
  const offline = await instance.newContext({ viewport, offline: true }),
    gamePage = await offline.newPage()
  watch(gamePage, 'offline-html')
  const requests = []
  const documentUrl = pathToFileURL(gamePath).href
  await gamePage.addInitScript(() => {
    window.__OFFLINE_VIOLATIONS__ = []
    document.addEventListener('securitypolicyviolation', (event) => {
      window.__OFFLINE_VIOLATIONS__.push(event.violatedDirective)
    })
  })
  gamePage.on('request', (r) => {
    if (r.url() !== documentUrl || !r.isNavigationRequest()) requests.push(r.url())
  })
  await gamePage.goto(documentUrl)
  await gamePage.waitForFunction(() => window.__GAME_DEBUG__?.getState().tick > 2)
  assert.equal(await gamePage.locator('script[src], link[href], [srcset], [src]').count(), 0)
  assert.match(
    await gamePage.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content'),
    /default-src 'none'; connect-src 'none'/,
  )
  const oldZ = await gamePage.evaluate(() => window.__GAME_DEBUG__.getState().z)
  await gamePage.keyboard.down('KeyW')
  await gamePage.waitForFunction((z) => window.__GAME_DEBUG__.state.z < z - 0.25, oldZ)
  await gamePage.keyboard.up('KeyW')
  const controls = await gamePage.evaluate(async () => {
    const g = window.__GAME_DEBUG__,
      step = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    const dispatch = (type, code) => window.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true }))
    const axes = {}
    for (const [code, axis, sign] of [
      ['KeyA', 'x', -1],
      ['KeyD', 'x', 1],
      ['KeyW', 'z', -1],
      ['KeyS', 'z', 1],
    ]) {
      const start = g.state[axis]
      dispatch('keydown', code)
      await step()
      dispatch('keyup', code)
      axes[code] = (g.state[axis] - start) * sign
    }
    dispatch('keydown', 'KeyJ')
    dispatch('keydown', 'KeyK')
    dispatch('keyup', 'KeyK')
    dispatch('keydown', 'Space')
    await step()
    const snapshot = g.getState()
    for (const code of ['KeyJ', 'Space']) dispatch('keyup', code)
    document.querySelector('button').click()
    return {
      axes,
      parries: snapshot.parries,
      attackTicks: snapshot.attackTicks,
      jumpY: snapshot.y,
      reset: g.state.tick === 0,
    }
  })
  assert.ok(
    Object.values(controls.axes).every((v) => v > 0) &&
      controls.parries > 0 &&
      controls.attackTicks > 0 &&
      controls.jumpY > 0 &&
      controls.reset,
    JSON.stringify(controls),
  )
  const policyViolations = await gamePage.evaluate(() => window.__OFFLINE_VIOLATIONS__)
  assert.deepEqual(policyViolations, [])
  await offline.close()
  assert.deepEqual(requests, [])
  await exportCases()
  const desktopLayouts = await layouts()
  await page.locator('#deploy').click()
  await shot('06-dgx-topology.png')
  await page.locator('#close-modal').click()
  await page.locator('#critic-details').click()
  assert.match(await page.locator('#modal-body').innerText(), /P90/)
  await page.locator('#close-modal').click()
  await page.setViewportSize({ width: 390, height: 844 })
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)
  assert.equal(overflow, false)
  const oldBlocks = await page.evaluate(() => window.__GAME_DEBUG__.scene.blocks)
  await page.locator('#workshop-button').click()
  await page.locator('#author-mode').selectOption('revise')
  await page.locator('#pitch').fill('把熔岩改成冰峡，移除落石，保留守卫')
  await page.locator('#generate').click()
  await page.waitForFunction(
    (seed) =>
      window.__WORKBENCH__.ready() &&
      window.__WORKBENCH__.report()?.seed !== seed &&
      !!window.__WORKBENCH__.report(),
    forge.seed,
    { timeout: 180000 },
  )
  const revised = await page.evaluate(() => ({
    scene: window.__GAME_DEBUG__.scene,
    passed: window.__WORKBENCH__.report().verification.passed,
  }))
  assert.deepEqual(revised.scene.blocks, oldBlocks)
  assert.ok(revised.passed && revised.scene.biome === 'frost' && !revised.scene.rocks && revised.scene.enemy)
  await page.setViewportSize(viewport)
  const complex = await page.evaluate(async () => {
    const r = await window.__WORKBENCH__.generate(
      '冰雾沉钟台：六根玄武柱，一个追击守卫与两段落石，经过会移动的升降台开启第二扇门，拾取三把钥匙后才通关。',
    )
    return {
      won: r.after.goal.won,
      keys: r.after.goal.keyMask,
      ride: r.after.goal.platformRidden,
      waves: r.after.goal.waves,
      passed: r.verification.passed,
    }
  })
  assert.ok(complex.passed && complex.won && complex.keys === 7 && complex.ride && complex.waves.length === 2)
  const stress = await bufferStress()
  assert.equal(stress.net, 0, JSON.stringify(stress))
  assert.ok(stress.rounds.every((r) => r.live === stress.before.live))
  const wallCtx = await instance.newContext({
    viewport,
    acceptDownloads: true,
    ...(values.video ? { recordVideo: { dir: scratch, size: viewport } } : {}),
  })
  const wallPage = await wallCtx.newPage()
  watch(wallPage, 'blocked-goal')
  await openWorkbench(wallPage, values.url)
  await wallPage.locator('#cases-tab').click()
  await wallPage
    .locator('#replay-file')
    .setInputFiles(fileURLToPath(new URL('../tests/fixtures/audit-blocked-goal.json', import.meta.url)))
  await wallPage.waitForFunction(
    () =>
      window.__WORKBENCH__.ready() &&
      window.__WORKBENCH__.replay()?.detectedDefect.code === 'GOAL_UNREACHABLE',
  )
  await wallPage.locator('#metrics-tab').click()
  await wallPage.locator('#grid').click()
  if (values.video) await wallPage.waitForTimeout(1400)
  await wallPage.locator('#run').click()
  await wallPage.waitForFunction(
    () => window.__WORKBENCH__.ready() && window.__WORKBENCH__.report()?.verification.passed,
  )
  const wall = await wallPage.evaluate(() => window.__WORKBENCH__.report())
  assert.ok(
    !wall.before.goal.connected &&
      !wall.before.goal.won &&
      wall.after.goal.won &&
      wall.patch.geometry.length &&
      wall.before.cases[0].detectedDefect.severity === 'P0',
  )
  await wallPage.locator('#compare').click()
  await wallPage.locator('#diff-tab').click()
  await wallPage.locator('#replay').click()
  await wallPage.waitForFunction(
    () => document.querySelector('#scrub').value === document.querySelector('#scrub').max,
  )
  await wallPage.locator('#healed').click()
  assert.ok(await wallPage.evaluate(() => window.__GAME_DEBUG__.state.won))
  if (values.video) await wallPage.waitForTimeout(1400)
  const wallExport = wallPage.waitForEvent('download')
  await wallPage.locator('#export').click()
  const d = await wallExport,
    wallFile = join(scratch, 'goal-unreachable.json')
  await d.saveAs(wallFile)
  const cli = JSON.parse(
    execFileSync(process.execPath, ['--import', 'tsx', 'scripts/replay.mjs', wallFile, '--side', 'after'], {
      encoding: 'utf8',
    }),
  )
  assert.ok(cli.verification.passed && cli.state.won)
  if (values.examples) await d.saveAs(join(resolve(values.examples), 'goal-unreachable.json'))
  const video = wallPage.video()
  await wallCtx.close()
  if (video) await video.saveAs(resolve(values.video))
  assert.deepEqual(diagnostics.consoleErrors, [])
  assert.deepEqual(diagnostics.consoleWarnings, [])
  assert.deepEqual(diagnostics.httpErrors, [])
  const unexpectedFailures = diagnostics.requestFailures.filter(
    (r) => !(r.url.endsWith('/events') && r.error.includes('ABORTED')),
  )
  assert.deepEqual(unexpectedFailures, [])
  assert.deepEqual(errors, [])
  assert.equal(screens.length, 7)
  const asset = new URL(await page.locator('script[type="module"][src]').getAttribute('src'), page.url())
  const served = await page.request.get(asset.href)
  assert.ok(served.ok())
  const bundle = {
    file: asset.pathname,
    sha256: createHash('sha256')
      .update(await served.body())
      .digest('hex'),
  }
  const evidence = {
    at: new Date().toISOString(),
    browser: instance.version(),
    gpu,
    baselineFPS,
    frameTiming,
    viewport,
    screenshots: screens,
    screenshotHashes,
    bundle,
    offlineStandalone: {
      playable: true,
      httpRequests: requests.length,
      subresourceRequests: requests.length,
      policyViolations,
      controls,
    },
    desktopLayouts,
    diagnostics,
    unexpectedFailures,
    bufferStress: stress,
    complex,
    blockedGoal: summarize(wall),
    revision: {
      seed: revised.scene.seed,
      biome: revised.scene.biome,
      layoutPreserved: true,
      rocks: revised.scene.rocks,
      passed: revised.passed,
    },
    mobileOverflow: overflow,
    downloads: downloaded,
    consoleErrors: errors,
    runs,
  }
  const dest = values.report ? resolve(values.report) : join(out, 'review.json')
  await mkdir(resolve(dest, '..'), { recursive: true })
  await writeFile(dest, JSON.stringify(evidence, null, 2) + '\n')
  console.log(
    JSON.stringify(
      {
        gpu,
        baselineFPS,
        screenshots: screens.length,
        report: dest,
        passed: runs.map((r) => [r.scene, r.passed]),
        downloads: downloaded,
      },
      null,
      2,
    ),
  )
} finally {
  await instance.close()
  await rm(scratch, { recursive: true, force: true })
}

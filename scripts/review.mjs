import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { resolve, join, basename } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { browser, openWorkbench, ready, summarize } from './browser.mjs'
const { values } = parseArgs({
  options: {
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
  runs = [],
  downloaded = []
const viewport = { width: 1280, height: 720 }
const ctx = await instance.newContext({ viewport, deviceScaleFactor: 1, acceptDownloads: true })
const page = await ctx.newPage()
page.on('pageerror', (e) => errors.push(e.message))
const report = () => page.evaluate(() => window.__WORKBENCH__.report())
async function waitReport(id) {
  await page.waitForFunction(
    (id) => window.__WORKBENCH__?.ready() && window.__WORKBENCH__.report()?.scene === id,
    id,
    { timeout: 180000 },
  )
  const r = await report()
  assert.ok(r.verification.passed, JSON.stringify(r.verification.open))
  assert.equal(r.verification.events.length, 5)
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
  await page.locator('#grid').click()
  await shot('01-ridge-baseline.png')
  await page.locator('#run').click()
  const ridge = await waitReport('ridge')
  assert.equal(ridge.before.stuck.length, 14)
  assert.equal(ridge.after.stuck.length, 0)
  assert.ok(ridge.beforePixels.clipped > 600)
  assert.equal(ridge.afterPixels.clipped, 0)
  await page.locator('#grid').click()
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
  await page.locator('#scene-select').selectOption('bridge')
  await ready(page)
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
  const requests = []
  gamePage.on('request', (r) => {
    if (/^https?:/.test(r.url())) requests.push(r.url())
  })
  await gamePage.goto(pathToFileURL(gamePath).href)
  await gamePage.waitForFunction(() => window.__GAME_DEBUG__?.getState().tick > 2)
  const oldZ = await gamePage.evaluate(() => window.__GAME_DEBUG__.getState().z)
  await gamePage.keyboard.down('KeyW')
  await gamePage.waitForFunction((z) => window.__GAME_DEBUG__.state.z < z - 0.25, oldZ)
  await gamePage.keyboard.up('KeyW')
  await offline.close()
  assert.deepEqual(requests, [])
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
  assert.deepEqual(errors, [])
  assert.equal(screens.length, 6)
  const evidence = {
    at: new Date().toISOString(),
    browser: instance.version(),
    gpu,
    baselineFPS,
    frameTiming,
    viewport,
    screenshots: screens,
    offlineStandalone: { playable: true, httpRequests: requests.length },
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

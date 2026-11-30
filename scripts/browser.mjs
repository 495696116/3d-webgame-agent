import { chromium } from 'playwright-core'
import { existsSync } from 'node:fs'
export async function browser() {
  const mac = process.platform === 'darwin'
  const executablePath =
    process.env.CHROMIUM_PATH ||
    [
      ...(mac
        ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
        : ['/usr/bin/chromium', '/usr/bin/google-chrome']),
      chromium.executablePath(),
    ].find(existsSync)
  if (!executablePath)
    throw Error('未找到 Chromium。设置 CHROMIUM_PATH 或运行 npx playwright-core install chromium。')
  const args = mac
    ? ['--use-gl=angle', '--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist']
    : [
        '--use-gl=angle',
        '--use-angle=' + (process.env.CHROMIUM_ANGLE || 'swiftshader'),
        '--enable-unsafe-swiftshader',
        '--disable-dev-shm-usage',
      ]
  return chromium.launch({ executablePath, headless: process.env.HEADED !== '1', args })
}
export async function ready(page) {
  await page.waitForFunction(() => window.__WORKBENCH__?.ready(), {}, { timeout: 90000 })
}
export async function openWorkbench(page, url = process.env.WORKBENCH_URL || 'http://127.0.0.1:4580/') {
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  await ready(page)
}
export function summarize(r) {
  return {
    scene: r.scene,
    seed: r.seed,
    gpu: r.gpu,
    passed: r.verification.passed,
    stuck: [r.before.stuck.length, r.after.stuck.length],
    taps: [r.before.triggered, r.after.triggered, r.after.pulses],
    gripMeters: [r.before.grip, r.after.grip],
    spawnDamage: [r.before.spawnDamage, r.after.spawnDamage],
    clipped: [r.beforePixels.clipped, r.afterPixels.clipped],
    minCameraMean: [r.beforePixels.minCameraMean, r.afterPixels.minCameraMean],
    renderChecks: r.renderChecks,
    goal: [r.before.goal, r.after.goal].map(
      ({ connected, won, tick, keyMask, gateOpen, platformRidden, waves, segments, end }) => ({
        connected,
        won,
        tick,
        keyMask,
        gateOpen,
        platformRidden,
        waves,
        segments,
        end,
      }),
    ),
    attempts: r.verification.attempts,
    geometry: r.patch.geometry || [],
    luminance: [r.beforePixels.mean, r.afterPixels.mean],
    cameras: { before: r.beforeCameras, after: r.afterCameras },
    events: r.verification.events,
    creator: r.creator,
    traces: r.verification.traces,
    edits: r.patch.edits,
    review: r.review,
  }
}

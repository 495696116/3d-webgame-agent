import { writeFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { browser, openWorkbench, summarize } from './browser.mjs'
const { values } = parseArgs({
  options: {
    scene: { type: 'string', default: 'ridge' },
    prompt: { type: 'string' },
    url: { type: 'string' },
    output: { type: 'string' },
    replay: { type: 'string' },
  },
})
if (!['ridge', 'bridge', 'forge'].includes(values.scene))
  throw Error('--scene supports ridge, bridge or forge')
const instance = await browser()
try {
  const page = await instance.newPage({ viewport: { width: 1280, height: 720 } })
  await openWorkbench(page, values.url)
  const result = await page.evaluate(async ({ scene, prompt }) => {
    if (prompt) return window.__WORKBENCH__.generate(prompt)
    if (scene !== 'ridge') await window.__WORKBENCH__.load(scene)
    return window.__WORKBENCH__.run()
  }, values)
  const summary = summarize(result)
  console.log(JSON.stringify(summary, null, 2))
  if (values.output) await writeFile(values.output, JSON.stringify(summary, null, 2) + '\n')
  if (values.replay)
    await writeFile(
      values.replay,
      JSON.stringify(await page.evaluate(() => window.__WORKBENCH__.replay()), null, 2) + '\n',
    )
  if (!summary.passed) process.exitCode = 1
} finally {
  await instance.close()
}

import { build } from 'esbuild'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
const packages = ['three', 'acorn', 'pngjs', '@fontsource/barlow-condensed', '@fontsource/ibm-plex-mono']
const notices = await Promise.all(
  packages.map(async (name) => name + '\n\n' + (await readFile('node_modules/' + name + '/LICENSE', 'utf8'))),
)
const license = await readFile('LICENSE', 'utf8')
await writeFile('dist/web/THIRD_PARTY_NOTICES.txt', notices.join('\n\n'))
await mkdir('dist/web/schemas', { recursive: true })
await copyFile('schemas/replay-1.1.schema.json', 'dist/web/schemas/replay-1.1.schema.json')
const deployDir = 'deploy/dgx-spark'
await mkdir('dist/web/' + deployDir, { recursive: true })
await Promise.all(
  [
    'README.md',
    'docker-compose.dgx-spark.yml',
    'launch-sglang-gb10.sh',
    'verify-live.py',
    'visual-challenge.json',
    '.env.dgx-spark.example',
  ].map((name) => copyFile(deployDir + '/' + name, 'dist/web/' + deployDir + '/' + name)),
)
await build({
  entryPoints: ['server/http.ts'],
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  outfile: 'dist/server.mjs',
  minify: false,
  external: ['pngjs'],
  treeShaking: true,
})
await build({
  entryPoints: ['src/standalone.ts'],
  bundle: true,
  platform: 'browser',
  target: 'es2022',
  format: 'iife',
  outfile: 'dist/web/standalone.js',
  minify: true,
  legalComments: 'inline',
  banner: { js: '/*!\n' + license + '\n' + notices[0] + '\n*/' },
})

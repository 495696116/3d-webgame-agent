import { createServer } from 'vite'
import { api } from './api'
import { build } from 'esbuild'
const vite = await createServer({
  plugins: [
    {
      name: 'workbench-api',
      configureServer(v) {
        v.middlewares.use((req, res, next) => {
          const path = (req.url || '').split('?')[0]
          if (path.startsWith('/api/')) void api(req, res, path)
          else if (path === '/standalone.js')
            void build({
              entryPoints: ['src/standalone.ts'],
              bundle: true,
              format: 'iife',
              write: false,
              minify: true,
            })
              .then((r) => {
                res.setHeader('Content-Type', 'text/javascript')
                res.end(r.outputFiles[0].text)
              })
              .catch(next)
          else next()
        })
      },
    },
  ],
})
await vite.listen()
vite.printUrls()

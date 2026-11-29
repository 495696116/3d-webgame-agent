import { defineConfig } from 'vite'
export default defineConfig({
  build: { outDir: 'dist/web', chunkSizeWarningLimit: 900 },
  server: { host: '127.0.0.1', port: 4580, strictPort: true },
})

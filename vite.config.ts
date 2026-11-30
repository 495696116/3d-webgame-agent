import { defineConfig } from 'vite'
export default defineConfig({
  build: { outDir: 'dist/web', chunkSizeWarningLimit: 900 },
  server: {
    host: process.env.HOST || '127.0.0.1',
    port: Number(process.env.PORT) || 4580,
    strictPort: true,
  },
})

/**
 * The Console's Vite config: React, and nothing from another host. `vite build` writes static files into `dist/`, which the Runtime
 * serves (#1431).
 */
import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { DEV_PORT } from './src/port.ts'

export default defineConfig({
  root: resolve(import.meta.dirname, 'src'),
  // Relative: the Runtime serves the files below a path of its settings
  base: './',
  plugins: [react()],
  cacheDir: resolve(import.meta.dirname, 'node_modules/.vite'),
  build: { outDir: resolve(import.meta.dirname, 'dist'), emptyOutDir: true, target: 'es2022' },
  server: { host: '127.0.0.1', port: DEV_PORT, strictPort: true },
})

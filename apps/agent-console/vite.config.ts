/**
 * The Console's Vite config: React, and nothing from another host. `vite build` writes static files into `dist/`, which the Runtime
 * serves (#1431).
 */
import { resolve } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { lateTexts } from './scripts/late-texts.ts'
import { olderBrowsers } from './scripts/older-browsers.ts'
import { sizeBudget } from './scripts/size-budget.ts'
import { windowOfVisitors } from './scripts/window-script.ts'
import { DEV_PORT, OF_THE_RUNTIME } from './src/port.ts'

/** The Runtime of `bun run agents:dev`. */
const RUNTIME = process.env.RUNTIME_URL ?? 'http://127.0.0.1:4150'

export default defineConfig({
  root: resolve(import.meta.dirname, 'src'),
  // Relative to the <base> of the document, into which the Runtime writes the path of its settings
  base: './',
  plugins: [lateTexts(), react(), tailwindcss(), sizeBudget(), olderBrowsers(), windowOfVisitors()],
  cacheDir: resolve(import.meta.dirname, 'node_modules/.vite'),
  build: {
    outDir: resolve(import.meta.dirname, 'dist'),
    emptyOutDir: true,
    target: 'es2022',
    // The policy allows no `data:` but for pictures
    assetsInlineLimit: 0,
    // Without it, WebKit keeps a file that did not come because the Runtime was away as "failed", also after the page is loaded again
    modulePreload: false,
    rolldownOptions: {
      // the Console, and the page on which people without an account talk
      input: { index: resolve(import.meta.dirname, 'src/index.html'), talk: resolve(import.meta.dirname, 'src/talk.html') },
    },
  },
  server: {
    host: '127.0.0.1',
    port: DEV_PORT,
    strictPort: true,
    // The same with every developer: Vite turns this on by itself when a coding agent starts it
    forwardConsole: false,
    // What the Runtime answers itself. The address in its settings is that of this server (docs/agents/local-stack.md)
    proxy: Object.fromEntries(OF_THE_RUNTIME.map((path) => [path, RUNTIME])),
  },
})

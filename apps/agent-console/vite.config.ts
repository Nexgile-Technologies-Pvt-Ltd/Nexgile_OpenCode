/**
 * The Console's Vite config: React, and nothing from another host. `vite build` writes static files into `dist/`, which the Runtime
 * serves (#1431).
 */
import { resolve } from 'node:path'
import { firstFiles } from '@nexgile/ui/first-files'
import { lateFiles } from '@nexgile/ui/late-files'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { lateRoutes } from './scripts/late-routes.ts'
import { lateTexts } from './scripts/late-texts.ts'
import { olderBrowsers } from './scripts/older-browsers.ts'
import { sizeBudget } from './scripts/size-budget.ts'
import { unusedTokens } from './scripts/unused-tokens.ts'
import { windowOfVisitors } from './scripts/window-script.ts'
import { DEV_PORT, OF_THE_RUNTIME } from './src/port.ts'

/** The Runtime of `bun run agents:dev`. */
const RUNTIME = process.env.RUNTIME_URL ?? 'http://127.0.0.1:4150'

/** In both languages, as the sentences that already stand in the two documents: the texts come after the first files. */
const LOST = [
  { lang: 'en', words: 'The connection was lost while this page was loading. The page tries again by itself.', button: 'Load again' },
  { lang: 'de', words: 'Die Verbindung ist beim Laden dieser Seite abgebrochen. Die Seite versucht es von selbst noch einmal.', button: 'Neu laden' },
]

export default defineConfig({
  root: resolve(import.meta.dirname, 'src'),
  // Relative to the <base> of the document, into which the Runtime writes the path of its settings
  base: './',
  plugins: [lateRoutes(), lateTexts(), react(), tailwindcss(), sizeBudget(), olderBrowsers(), unusedTokens(), windowOfVisitors(), firstFiles({ box: '.not-begun', says: LOST }), lateFiles()],
  cacheDir: resolve(import.meta.dirname, 'node_modules/.vite'),
  build: {
    outDir: resolve(import.meta.dirname, 'dist'),
    emptyOutDir: true,
    target: 'es2022',
    // The policy allows no `data:` but for pictures
    assetsInlineLimit: 0,
    // The lists of what comes with a part would be 4 KB of the start: `lateFiles` reads the files for it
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

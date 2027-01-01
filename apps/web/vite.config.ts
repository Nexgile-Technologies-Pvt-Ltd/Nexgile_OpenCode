/**
 * The web app's Vite config (WEB-01): the shared screens of `packages/app-ui` in a browser, with
 * the web shell of `src/` around them.
 *
 * Shims for Node and Electron modules: none, but for one package that wants Node's Buffer to decode a text (`iconv-lite`, below). FND-03 moved every Electron module (`electron-log`,
 * `@sentry/electron`) behind `packages/app-ui/src/renderer/host/desktop/`, which this app never
 * imports, and `bun run check:app-ui-browser` fails on any Electron module, `ws` or Node built-in
 * in the shared app's browser graph. A Node built-in that a shared module still names in code the
 * browser never runs is left to Vite's default empty stand-in; none of them runs at import time.
 * The old web UI's shims (`b238e06a^:apps/webui/src/shims/`) are therefore not restored.
 */
import { defineConfig, type UserConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { resolve } from 'node:path'
import { localeChunk } from '@nexgile/shared/i18n/vite'
import { firstFiles } from '@nexgile/ui/first-files'
import { lateFiles } from '@nexgile/ui/late-files'
import { editionViteDefine } from '../../scripts/build/edition'
import { keepDiffStyles } from '../../scripts/build/keep-diff-styles'
import { watchPackages } from '../../scripts/build/watch-packages'
import { TESTS_DIST, TESTS_MODE, webBuildGuards } from './build/guards'
import { testFileNames, testModules } from './build/test-modules'
import { localeSplitChunk, webLocaleSplit } from './build/locale-split'
import { ICON_GROUPS, namedChunks } from './build/icon-chunks'
import { noEvalChunk } from './build/no-eval-chunk'
import { colorMixAlways } from './build/color-mix'
import { webSecurity } from './build/csp-plugin'
import { webFeedbackButton } from './build/feedback-button'
import { webFontNotices } from './build/font-notices'
import { devRunnerProxyEntry, sharedFlyProxyEntry, viteProxyEntries } from './build/dev-proxy'
import { shortPreloadLists } from './build/preload-lists'
import { webRouteParts } from './build/route-parts'
import { SHELL_SCHEMAS_GROUP } from './build/schema-chunk'
import { webThirdPartyLicenses } from './vite-plugins/third-party-licenses'
import { webGuides } from './build/guides'
import { webServiceWorker } from './build/service-worker'
import { webLegalDocuments } from './build/legal-documents'
import { webSecurityTxtPlugin } from './build/security-txt'
import { webInstallationVersions } from './build/installation-versions'

const ROOT = resolve(__dirname, '../..')
// FND-08: en.json is its own `locale-en-<hash>.js` chunk, so a code change does not invalidate it. WEB-12: the build
// splits it, the shell's keys in `locale-en` and the shared app's in `locale-en-app` (build/locale-split.ts)
const locale = localeChunk()
// OPS-14: LICENSE.txt, NOTICE.txt, TRADEMARK.txt and THIRD_PARTY_LICENSES.txt (the bundle's packages, workers included)
// in dist/, and the same addresses on the development server
const notices = webThirdPartyLicenses()

export default defineConfig(({ command, mode }): UserConfig => ({
  plugins: [
    // First: it takes en.json from Vite's JSON plugin
    webLocaleSplit(),
    testModules(),
    // PRF: a page of Specs loads the schemas of the routes it calls, not of all
    webRouteParts(),
    // PRF: no `import()` names the files that the start of the app has already
    shortPreloadLists(),
    watchPackages(ROOT),
    keepDiffStyles(),
    // The two plugins are for the development server only. The second one writes a line into every file, which then counts as
    // one that does something when it is loaded: a build loaded files at the start that nobody uses there (build/guards.ts)
    react(command === 'build' ? {} : {
      babel: {
        plugins: [
          // As the desktop renderer (apps/electron/vite.config.ts): stable atoms across HMR
          'jotai-babel/plugin-debug-label',
          ['jotai-babel/plugin-react-refresh', { customAtomNames: ['atomFamily'] }],
        ],
      },
    }),
    // Cowork loads a second Tailwind stylesheet into the same document as the
    // shell. Include the shell's variants in that pass so late base utilities
    // cannot override them. The desktop renderer has no web shell.
    {
      name: 'web-workspace-styles',
      enforce: 'pre',
      transform(css, id) {
        if (id.endsWith('/packages/app-ui/src/renderer/index.css')) {
          return css + '\n@source "../../../../apps/web/src/**/*.{ts,tsx}";'
        }
      },
    },
    tailwindcss(),
    colorMixAlways(),
    webBuildGuards(),
    // The first files can get lost on the way: the page asks for them again. English, as the other sentence in index.html
    firstFiles({ box: '#_unsupported', says: [{ lang: 'en', words: 'The connection was lost while Nexgile Code was loading. The page tries again by itself.', button: 'Reload' }] }),
    // The files of every part that is loaded later are fetched before one of them runs: Chrome and Safari keep that one got lost for as long as the page is open
    lateFiles(),
    // WEB-10: the page's policy and headers (dist/_headers.json; the development policy on the dev server)
    webSecurity(),
    // BTN-2: the script of the feedback button for customers' own pages, every released version, at /button/
    webFeedbackButton(),
    // EVR-1: messages while the app is closed, at /service-worker.js
    webServiceWorker(),
    webFontNotices(),
    notices.plugin(),
    notices.devPlugin(),
    // OPS-14: the legal pages' texts (src/legal/*.md), checked when the build starts
    webLegalDocuments(),
    // SRC-2: the guides for a customer's administrators (docs/specs/connect-*.md), checked when the build starts
    webGuides(),
    // OPS-05: /.well-known/security.txt (RFC 9116), SECURITY.md's address, renewed by every build
    webSecurityTxtPlugin(),
    // CTL-10: /installation-versions.json, which an installation for one customer reads
    webInstallationVersions(),
  ],
  // As modules, because a worker may load a part of itself later: the check of a package takes 4 MB of Cedar only when there is a policy (STU-6)
  worker: { format: 'es', plugins: () => [notices.workerPlugin()] },
  define: editionViteDefine('standard'),
  root: resolve(__dirname, 'src'),
  publicDir: resolve(__dirname, 'src/public'),
  // Absolute: the shell has nested paths such as /o/acme/agents/w/123
  base: '/',
  // Only variables meant for the bundle reach it
  envPrefix: 'NEXGILE_WEB_PUBLIC_',
  envDir: __dirname,
  cacheDir: resolve(__dirname, 'node_modules/.vite'),
  build: {
    // The browser tests have a build of their own: the development version, in a few files (build/guards.ts)
    outDir: resolve(__dirname, mode === TESTS_MODE ? TESTS_DIST : 'dist'),
    emptyOutDir: true,
    manifest: true,
    // Generated, uploaded nowhere (OPS-04 decides)
    sourcemap: mode !== TESTS_MODE,
    // A small font for letters that few pages have stays a file: written into the first stylesheet, everybody loads it
    assetsInlineLimit: (file) => (file.endsWith('.woff2') ? false : undefined),
    target: 'es2022',
    chunkSizeWarningLimit: 100_000,
    rollupOptions: {
      output: { ...(mode === TESTS_MODE && { chunkFileNames: testFileNames }), codeSplitting: { groups: [namedChunks(id => localeSplitChunk(id) ?? locale(id) ?? noEvalChunk(id)), SHELL_SCHEMAS_GROUP, ...ICON_GROUPS] } },
      onwarn(warning, warn) {
        if (warning.code === 'MODULE_LEVEL_DIRECTIVE') return
        warn(warning)
      },
    },
  },
  resolve: {
    alias: {
      '@web': resolve(__dirname, 'src'),
      '@config': resolve(ROOT, 'packages/shared/src/config'),
      '@': resolve(ROOT, 'packages/app-ui/src/renderer'),
      // One React: the root copy (Bun hoists dependencies there), as the desktop renderer does
      react: resolve(ROOT, 'node_modules/react'),
      'react-dom': resolve(ROOT, 'node_modules/react-dom'),
      // Asked for by the reader of Outlook's messages alone, and made for Node (FIL-3)
      'iconv-lite': resolve(__dirname, 'src/studio/documents/iconv-lite.ts'),
    },
    // One zod: the MCP SDK's own copy would probe for eval, which no-eval.ts turns off in the root one (WEB-10).
    // One copy of the three small files that every part of Radix brings along: 19 of each differ by one patch version from the root one
    dedupe: ['react', 'react-dom', 'zod', '@radix-ui/react-slot', '@radix-ui/react-primitive', '@radix-ui/react-context'],
  },
  optimizeDeps: {
    // Unlike the desktop renderer, packages/ui is not excluded: Vite then reads its source while it
    // looks for dependencies at start, instead of finding them while the shared app loads and
    // reloading the page in the middle of it. The separator is used only by the Shortcuts page,
    // which the scan does not reach. The terminal's xterm modules load with the lazily loaded terminal panel
    // (WEB-08): found only when it first opens, they reloaded the page and closed the panel again. So do the two
    // that check an API contract (DSI-1), which its page loads when it first opens, the text editor of Studio (STU-6), and what opens an
    // archive or an email that somebody adds as a document (FIL-3). And the speech model, which its worker loads with the first dictation in the
    // browser (EVR-3). And what draws a 3D model, which the viewer loads with the first one (SHW-8).
    // And how dates are written in each other language, which the first page in one of them waits for (EVR-5).
    include: [
      '@codemirror/autocomplete', '@codemirror/commands', '@codemirror/lang-yaml', '@codemirror/language', '@codemirror/lint', '@codemirror/search',
      '@codemirror/state', '@codemirror/view', '@lezer/highlight', '@lezer/markdown',
      'react', 'react-dom', 'jotai', 'pdfjs-dist', '@radix-ui/react-separator', '@xterm/xterm', '@xterm/addon-fit', '@xterm/addon-unicode11', '@xterm/addon-web-links', '@cfworker/json-schema', '@readme/openapi-schemas', '@kenjiuno/msgreader', 'fflate', 'postal-mime', '@huggingface/transformers',
      'three', 'three/addons/environments/RoomEnvironment.js', 'three/addons/loaders/GLTFLoader.js', 'three/addons/loaders/MTLLoader.js', 'three/addons/loaders/OBJLoader.js',
      ...['de', 'es', 'fr', 'it', 'ja', 'ko', 'pt-BR', 'zh-CN'].map((code) => `date-fns/locale/${code}`),
    ],
    // It finds its 4 MB beside itself, and only a worker loads it (STU-6)
    exclude: ['@cedar-policy/cedar-wasm'],
    esbuildOptions: {
      supported: { 'top-level-await': true },
      target: 'esnext',
    },
  },
  server: {
    // 5180 is the web app's port in OPS-01's local stack (5173 is the desktop renderer's)
    port: Number(process.env.NEXGILE_WEB_PORT ?? 5180),
    // Unset: Vite's `localhost`, which is ::1 only where `localhost` resolves to ::1 first (GitHub's
    // Linux runners). The local stack sets 127.0.0.1, the address of its health check and of
    // web:serve; browsers reach it at http://localhost:5180 all the same
    host: process.env.NEXGILE_WEB_HOST || undefined,
    strictPort: true,
    // As in production: no page of another origin may read an answer. Vite's own default lets every page of this machine,
    // on any port, read what the server gives, `/api` included
    cors: false,
    // Vite turns this on by itself when a coding agent starts it. A page whose own policy or test keeps it from the
    // server's socket then logs an error of Vite, so the browser tests end otherwise there than on GitHub
    forwardConsole: false,
    // Compiled while the server starts, with everything they import: the Specs area is more than a thousand modules, and
    // the first page of a fresh server otherwise shows only "Loading…" for longer than a test waits
    warmup: { clientFiles: ['./main.tsx', './specs/routes.tsx', './studio/routes.tsx'] },
    proxy: {
      ...(command === 'serve' && process.env.NEXGILE_WEB_HOST === '127.0.0.1' && process.env.NEXGILE_WEB_SHARED_FLY === '1'
        ? sharedFlyProxyEntry(Number(process.env.NEXGILE_WEB_PORT), process.env.NEXGILE_WEB_PLATFORM_URL ?? '') : {}),
      ...viteProxyEntries(process.env.NEXGILE_WEB_PLATFORM_URL ?? 'http://127.0.0.1:4100'),
      ...(command === 'serve' ? devRunnerProxyEntry(process.env.NEXGILE_WEB_DEV_RUNNER_URL ?? 'ws://127.0.0.1:9100') : {}),
    },
  },
  preview: {
    port: Number(process.env.NEXGILE_WEB_PORT ?? 5180),
    host: process.env.NEXGILE_WEB_HOST || undefined,
    strictPort: true,
    proxy: viteProxyEntries(process.env.NEXGILE_WEB_PLATFORM_URL ?? 'http://127.0.0.1:4100'),
  },
}))

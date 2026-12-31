import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { resolve } from 'path'
import { desktopStrings } from './vite/desktop-strings'
import { productionCsp } from './vite/production-csp'
import { bundledModules } from './vite-plugins/bundled-modules'
import { editionViteDefine, resolveBuildEdition } from '../../scripts/build/edition'
import { keepDiffStyles } from '../../scripts/build/keep-diff-styles'
import { watchPackages } from '../../scripts/build/watch-packages'

// DSK-14: the modules and asset files the build bundles (workers too), for THIRD_PARTY_LICENSES.txt
const bundled = bundledModules({ root: resolve(__dirname, '../..'), outFile: resolve(__dirname, 'dist/meta/renderer.json') })

export default defineConfig({
  plugins: [
    // The words of the web's own pages are not in the desktop app
    desktopStrings(),
    react({
      babel: {
        plugins: [
          // Jotai HMR support: caches atom instances in globalThis.jotaiAtomCache
          // so that HMR module re-execution returns stable atom references
          // instead of creating new (empty) atoms that orphan existing data.
          'jotai-babel/plugin-debug-label',
          ['jotai-babel/plugin-react-refresh', { customAtomNames: ['atomFamily'] }],
        ],
      },
    }),
    tailwindcss(),
    // Production builds drop 'unsafe-eval' and the React DevTools origin from the CSP (issue #9)
    productionCsp(),
    bundled.plugin(),
    watchPackages(resolve(__dirname, '../..')),
    keepDiffStyles(),
  ],
  worker: {
    plugins: () => [bundled.workerPlugin()],
  },
  // PRV-07: standard or TAA, baked in at build time (scripts/build/edition.ts)
  define: editionViteDefine(resolveBuildEdition(process.argv, process.env)),
  // The renderer lives in packages/app-ui (shared with the web app); the build output stays in
  // apps/electron/dist/renderer and the dep cache in apps/electron/node_modules/.vite
  // (scripts/electron-dev.ts clears it there).
  root: resolve(__dirname, '../../packages/app-ui/src/renderer'),
  cacheDir: resolve(__dirname, 'node_modules/.vite'),
  base: './',
  build: {
    outDir: resolve(__dirname, 'dist/renderer'),
    emptyDirBeforeWrite: true,
    // Uploaded to Sentry by scripts/build.ts when SENTRY_AUTH_TOKEN is set (scripts/build/sentry-sourcemaps.ts,
    // DSK-08); never packaged (electron-builder.yml leaves out **/*.map)
    sourcemap: true,
    // Fonts are always files of their own, never data: URLs in the stylesheet: Vite inlines assets under 4 KB,
    // which put the small JetBrains Mono subsets (and a KaTeX size font) into the initial CSS that every window
    // loads up front, whether or not it shows those characters (rendererInitialCssKb, FND-02). Other assets keep
    // Vite's limit.
    assetsInlineLimit: (file: string) => (/\.(woff2?|ttf|otf|eot)$/i.test(file) ? false : undefined),
    rollupOptions: {
      input: {
        main: resolve(__dirname, '../../packages/app-ui/src/renderer/index.html'),
        playground: resolve(__dirname, '../../packages/app-ui/src/renderer/playground.html'),
        'browser-toolbar': resolve(__dirname, '../../packages/app-ui/src/renderer/browser-toolbar.html'),
        'browser-empty-state': resolve(__dirname, '../../packages/app-ui/src/renderer/browser-empty-state.html'),
        // Open in browser: a creation in the person's default browser (main/artifact-web-server.ts)
        'artifact-web': resolve(__dirname, '../../packages/app-ui/src/renderer/artifact-web.html'),
        // Crafty (spike): the transparent companion/panel window
        crafty: resolve(__dirname, '../../packages/app-ui/src/renderer/crafty.html'),
      }
    }
  },
  resolve: {
    alias: {
      '@': resolve(__dirname, '../../packages/app-ui/src/renderer'),
      '@config': resolve(__dirname, '../../packages/shared/src/config'),
      // Force all React imports to use the root node_modules React
      // Bun hoists deps to root. This prevents "multiple React copies" error from @nexgile/ui
      'react': resolve(__dirname, '../../node_modules/react'),
      'react-dom': resolve(__dirname, '../../node_modules/react-dom'),
    },
    dedupe: ['react', 'react-dom']
  },
  optimizeDeps: {
    include: ['react', 'react-dom', 'jotai', 'pdfjs-dist'],
    exclude: ['@nexgile/ui'],
    esbuildOptions: {
      supported: { 'top-level-await': true },
      target: 'esnext'
    }
  },
  server: {
    port: 5173,
    open: false
  }
})

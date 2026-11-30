/**
 * FND-03: the build step of `bun run check:app-ui-browser` (scripts/check-app-ui-browser.ts), run
 * on Node with a 4 GB heap, as the desktop renderer build runs Vite (scripts/electron-build-renderer.ts).
 * Run inside Bun the same build peaked at 8 to 9.6 GB, more than a CI runner has.
 *
 * Builds one entry with Vite in library mode for the browser (no Node polyfills or shims) and
 * writes what the check needs as JSON: every module in the graph, the bare imports each module
 * made, the imports built chunks make of something outside the bundle, the `require('…')` calls
 * left in modules, and the files written.
 *
 *   node --max-old-space-size=4096 scripts/app-ui-browser-build.mjs <entry> <outDir> <result.json>
 *
 * Plain JavaScript so any Node 20 or later runs it with no TypeScript loader.
 */
import { existsSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const RENDERER = join(ROOT, 'packages/app-ui/src/renderer')

/** A specifier that names a package or a built-in, not a file: `electron-log/renderer`, `node:fs`, `fs`. */
function isBareSpecifier(source) {
  return !source.startsWith('.') && !source.startsWith('/') && !source.startsWith('\0') && !/^[A-Za-z]:[\\/]/.test(source)
}

function relativeId(id) {
  const clean = id.replace(/^\0+/, '')
  return clean.startsWith(ROOT) ? relative(ROOT, clean).replace(/\\/g, '/') : clean
}

/** Every `require('<string>')` call in an ESTree program. */
function requireCallsIn(ast) {
  const out = []
  const stack = [ast]
  while (stack.length > 0) {
    const node = stack.pop()
    if (!node || typeof node !== 'object') continue
    if (Array.isArray(node)) {
      for (const child of node) stack.push(child)
      continue
    }
    if (node.type === 'CallExpression') {
      const callee = node.callee
      const first = node.arguments?.[0]
      if (callee?.type === 'Identifier' && callee.name === 'require' && first?.type === 'Literal' && typeof first.value === 'string') {
        out.push(first.value)
      }
    }
    for (const [key, value] of Object.entries(node)) {
      if (key !== 'type' && value && typeof value === 'object') stack.push(value)
    }
  }
  return out
}

function listFiles(dir) {
  const out = []
  const walk = d => {
    for (const name of readdirSync(d)) {
      const full = join(d, name)
      if (statSync(full).isDirectory()) walk(full)
      else out.push(relative(dir, full).replace(/\\/g, '/'))
    }
  }
  if (existsSync(dir)) walk(dir)
  return out.sort()
}

async function buildForBrowser(entry, outDir) {
  const started = Date.now()
  const moduleIds = new Set()
  const importers = new Map()
  const externalImports = []
  const requireCalls = []

  // Before the build tools load: some read it once, when their module loads. Under `bun test` it
  // is `test`, and Vite then makes a development build that ran past 400 s without finishing.
  process.env.NODE_ENV = 'production'
  const [{ build }, { default: react }, { default: tailwindcss }] = await Promise.all([
    import('vite'),
    import('@vitejs/plugin-react'),
    import('@tailwindcss/vite'),
  ])

  await build({
    configFile: false,
    root: RENDERER,
    logLevel: 'error',
    mode: 'production',
    plugins: [
      {
        name: 'nexgile:record-module-graph',
        enforce: 'pre',
        resolveId(source, importer) {
          // Bare specifiers as written, before Vite maps a Node built-in to its empty stand-in
          if (isBareSpecifier(source)) {
            const key = source.replace(/[?#].*$/, '')
            let list = importers.get(key)
            if (!list) importers.set(key, (list = new Set()))
            if (importer) list.add(relativeId(importer))
          }
          return null
        },
        moduleParsed(info) {
          // The tree Rollup already parsed (after the CommonJS transform): no second parse of the output
          if (!info.ast) return
          for (const id of requireCallsIn(info.ast)) requireCalls.push({ file: relativeId(info.id), id })
        },
        buildEnd() {
          for (const id of this.getModuleIds()) moduleIds.add(relativeId(id))
        },
        generateBundle(_options, output) {
          for (const item of Object.values(output)) {
            if (item.type !== 'chunk') continue
            for (const id of [...item.imports, ...item.dynamicImports]) {
              if (!(id in output)) externalImports.push({ file: item.fileName, id })
            }
          }
        },
      },
      react(),
      tailwindcss(),
    ],
    resolve: {
      alias: {
        '@': RENDERER,
        '@config': join(ROOT, 'packages/shared/src/config'),
        react: join(ROOT, 'node_modules/react'),
        'react-dom': join(ROOT, 'node_modules/react-dom'),
      },
      dedupe: ['react', 'react-dom'],
    },
    define: {
      'process.env.NODE_ENV': JSON.stringify('production'),
    },
    build: {
      outDir,
      emptyOutDir: true,
      minify: false,
      sourcemap: false,
      reportCompressedSize: false,
      chunkSizeWarningLimit: 100_000,
      lib: {
        entry,
        formats: ['es'],
        fileName: 'entry',
        cssFileName: 'entry',
      },
      rollupOptions: {
        onwarn(warning, warn) {
          if (warning.code === 'MODULE_LEVEL_DIRECTIVE') return
          if (warning.code === 'EVAL') return
          warn(warning)
        },
      },
    },
  })

  return {
    outDir,
    moduleIds: [...moduleIds].sort(),
    importers: Object.fromEntries([...importers].map(([source, from]) => [source, [...from].sort()])),
    externalImports,
    requireCalls,
    files: listFiles(outDir),
    durationMs: Date.now() - started,
  }
}

const [entryArg, outArg, resultArg] = process.argv.slice(2)
if (entryArg && outArg && resultArg) {
  buildForBrowser(resolve(entryArg), resolve(outArg))
    .then(result => {
      writeFileSync(resolve(resultArg), JSON.stringify(result))
    })
    .catch(error => {
      console.error(error)
      process.exit(2)
    })
} else {
  console.error('usage: node --max-old-space-size=4096 scripts/app-ui-browser-build.mjs <entry> <outDir> <result.json>')
  process.exit(2)
}

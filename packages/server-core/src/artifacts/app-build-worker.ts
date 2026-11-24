/**
 * The app compiler's worker (ART-67, #309): esbuild-wasm runs here, in a worker thread, so a build never
 * holds up the process that saves the version (the Electron main process in the app).
 *
 * esbuild-wasm's Node entry spawns `node` to run its wasm, which a packaged app does not have; its
 * browser entry runs the wasm in the calling thread when told `worker: false` and given the compiled
 * module. That entry reads browser globals through `self`, which a worker thread does not define, so
 * `self` is set here, in this thread only.
 *
 * Every import is answered from what the parent sent: the kit's app modules (`modules`) by the name the
 * kit gives them (`resolve`). Nothing is read from the file system or the network here. The app's own
 * `react/jsx-runtime` (its JSX) is answered by the render check's wrapper of it (ART-73,
 * `APP_JSX_CHECK_SOURCE`), which calls the kit's.
 *
 * After a bundle builds, the app's Tailwind classes are compiled here too (ART-71, `app-tailwind.ts`).
 *
 * Bundled for the app by scripts/build/app-build-worker.ts into `app-build-worker.mjs` beside `main.cjs`.
 */
import { parentPort, workerData } from 'node:worker_threads'
import { readFileSync } from 'node:fs'
import { appImportRefusal } from '@nexgile/shared/artifacts/app-source'
import { APP_JSX_CHECK_SOURCE, APP_JSX_CHECK_SPECIFIER } from '@nexgile/shared/artifacts/app-check'
import { compileAppTailwind } from './app-tailwind'

const globals = globalThis as { self?: unknown }
globals.self ??= globalThis

/** What the parent gives the worker once. */
export interface AppBuildWorkerData {
  /** esbuild.wasm on disk. */
  wasmPath: string
  /** Import name → kit file (`react` → `app/react.mjs`), for every name the kit answers. */
  resolve: Record<string, string>
  /** Kit file → its text; a file the kit could not read is absent. */
  modules: Record<string, string>
}

export interface AppBuildRequest {
  id: number
  source: string
  entry: string
  /** esbuild target, e.g. chrome130. */
  target: string
}

export interface AppBuildMessage {
  text: string
  /** 1-based line and column in the app's source, when the problem is in it. */
  line?: number
  column?: number
  lineText?: string
}

/** The Tailwind CSS of a built app (ART-71): `css` is '' when it uses no Tailwind class. */
export interface AppBuildTailwind {
  css: string
  utilities: number
  ms: number
  /** Set when Tailwind itself failed: the page is built without its CSS, and the parent logs this. */
  error?: string
}

export type AppBuildResponse =
  | { id: number; ok: true; js: string; imports: string[]; warnings: AppBuildMessage[]; tailwind: AppBuildTailwind }
  | { id: number; ok: false; errors: AppBuildMessage[] }

export const APP_SOURCE_FILE = 'App.tsx'
export const APP_SOURCE_SPECIFIER = 'nexgile:app'
const ENTRY_SPECIFIER = 'nexgile:entry'

type Esbuild = typeof import('esbuild-wasm')
type Message = import('esbuild-wasm').Message

const data = workerData as AppBuildWorkerData

let ready: Promise<Esbuild> | undefined
function esbuild(): Promise<Esbuild> {
  return (ready ??= (async () => {
    // The browser entry (pure JavaScript) runs the wasm in this thread; see the file comment
    const mod = (await import('esbuild-wasm/lib/browser.js')) as unknown as Partial<Esbuild> & { default?: Esbuild }
    // A CommonJS module: its functions are named exports under Bun and the bundle, `default` elsewhere
    const api = (typeof mod.initialize === 'function' ? mod : mod.default) as Esbuild
    const wasmModule = await WebAssembly.compile(readFileSync(data.wasmPath))
    await api.initialize({ wasmModule, worker: false })
    return api
  })())
}

const SOURCE_FILE_ID = `nexgile-app:${APP_SOURCE_FILE}`

function messageOf(message: Message): AppBuildMessage {
  // esbuild's own hints ("Did you mean to escape it as …?") are part of what the model reads
  const hints = message.notes.filter(note => !note.location).map(note => note.text)
  const text = hints.length > 0 ? [message.text.replace(/\.?$/, '.'), ...hints].join(' ') : message.text
  const location = message.location
  if (!location || location.file !== SOURCE_FILE_ID) return { text }
  return { text, line: location.line, column: location.column + 1, lineText: location.lineText }
}

/** Warnings that leave the page broken at run time, which the model fixes as errors. */
function isFatalWarning(message: Message): boolean {
  return message.location?.file === SOURCE_FILE_ID && /will always be undefined|no matching export|is not exported/i.test(message.text)
}

async function build(request: AppBuildRequest): Promise<AppBuildResponse> {
  const api = await esbuild()
  const imports = new Set<string>()
  try {
    const result = await api.build({
      entryPoints: [ENTRY_SPECIFIER],
      bundle: true,
      write: false,
      format: 'iife',
      platform: 'browser',
      target: request.target,
      jsx: 'automatic',
      minify: true,
      legalComments: 'none',
      charset: 'utf8',
      logLevel: 'silent',
      define: { 'process.env.NODE_ENV': '"production"' },
      plugins: [
        {
          name: 'nexgile-app-kit',
          setup(b) {
            b.onResolve({ filter: /.*/ }, args => {
              if (args.kind === 'entry-point') return { path: ENTRY_SPECIFIER, namespace: 'nexgile-entry' }
              if (args.namespace === 'nexgile-entry' && args.path === APP_SOURCE_SPECIFIER) return { path: APP_SOURCE_FILE, namespace: 'nexgile-app' }
              const file = data.resolve[args.path]
              const available = !!file && typeof data.modules[file] === 'string'
              if (args.namespace === 'nexgile-app') {
                const refusal = appImportRefusal(args.path, available)
                if (refusal) return { errors: [{ text: refusal }] }
                imports.add(args.path)
                // ART-73: the app's own JSX goes through the render check's wrapper of the runtime
                if (args.path === 'react/jsx-runtime') return { path: APP_JSX_CHECK_SPECIFIER, namespace: 'nexgile-jsx' }
              } else if (!available) {
                // The entry and the kit's own modules import only what the kit answers
                return { errors: [{ text: `The kit has no module for "${args.path}" (imported by ${args.importer || 'the page'}); the app cannot be built.` }] }
              }
              // A kit module imported for nothing is dropped (every icon an app does not use)
              return { path: file!, namespace: 'kit', sideEffects: false }
            })
            b.onLoad({ filter: /.*/, namespace: 'nexgile-entry' }, () => ({ contents: request.entry, loader: 'tsx' }))
            b.onLoad({ filter: /.*/, namespace: 'nexgile-app' }, () => ({ contents: request.source, loader: 'tsx' }))
            b.onLoad({ filter: /.*/, namespace: 'nexgile-jsx' }, () => ({ contents: APP_JSX_CHECK_SOURCE, loader: 'js' }))
            b.onLoad({ filter: /.*/, namespace: 'kit' }, args => ({ contents: data.modules[args.path]!, loader: 'js' }))
          },
        },
      ],
    })
    const fatal = result.warnings.filter(isFatalWarning)
    if (fatal.length > 0) return { id: request.id, ok: false, errors: fatal.map(messageOf) }
    const js = result.outputFiles?.[0]?.text ?? ''
    const tailwind = await tailwindOf(request.source)
    return { id: request.id, ok: true, js, imports: [...imports].sort(), warnings: result.warnings.map(messageOf), tailwind }
  } catch (error) {
    const failure = error as { errors?: Message[] }
    if (Array.isArray(failure.errors) && failure.errors.length > 0) return { id: request.id, ok: false, errors: failure.errors.map(messageOf) }
    return { id: request.id, ok: false, errors: [{ text: error instanceof Error ? error.message : String(error) }] }
  }
}

/** Tailwind never stops a build: a failure of its own leaves the page without its CSS, and says why. */
async function tailwindOf(source: string): Promise<AppBuildTailwind> {
  try {
    return await compileAppTailwind(source)
  } catch (error) {
    return { css: '', utilities: 0, ms: 0, error: error instanceof Error ? error.message : String(error) }
  }
}

parentPort?.on('message', (request: AppBuildRequest) => {
  build(request).then(
    response => parentPort!.postMessage(response),
    error => parentPort!.postMessage({ id: request.id, ok: false, errors: [{ text: error instanceof Error ? error.message : String(error) }] } satisfies AppBuildResponse),
  )
})

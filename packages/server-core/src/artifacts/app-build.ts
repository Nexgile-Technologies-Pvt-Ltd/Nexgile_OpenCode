/**
 * Compile on save (ART-67, #309): an `app` artifact's TSX becomes one self-contained HTML page.
 *
 * `buildAppArtifact(tsx)` bundles the module with esbuild-wasm (pure JavaScript and WebAssembly, so
 * nothing native is packaged per platform) against the kit's pinned app modules only: an import from
 * the allowlist (`app-source.ts`) is answered by the module `artifactKitAppModuleOf` names, read through
 * the kit store; anything else is refused, naming the allowlist. The entry renders the module's default
 * export inside an error boundary, and the page shell links the design style the source picks
 * (`@style`, default Studio) and `kit:ui.css`, like an html page. The bundle is one inline script: no
 * compiler runs in the frame and nothing loads from the network. An app that uses Tailwind classes gets
 * their CSS, compiled in the same worker, as one `<style>` after `kit:ui.css` (ART-71, `app-tailwind.ts`).
 *
 * A failed build comes back as `{ errors }` with each problem's line and column and the source lines
 * around it, worded for the model. esbuild runs in one worker thread per process
 * (`app-build-worker.ts`), started on the first build; a build is timed and logged against its 3 s
 * budget. The same source and style are not built twice in a row (`check` and the write that follows
 * it share one build).
 */
import { Worker } from 'node:worker_threads'
import { createRequire } from 'node:module'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { ARTIFACT_LIMITS } from '@nexgile/core/types'
import { ARTIFACT_KIT_APP_LIBRARIES } from '@nexgile/shared/artifacts/kit-catalog'
import { bundledArtifactKitStore, kitReaderOf, scriptDataIsSafe, type KitReader } from '@nexgile/shared/artifacts/kit'
import { appCapabilitiesOf, appHookFaults, appImportRefusal, appSourceImports, appStyleOf, checkAppSource, type AppHookCapability } from '@nexgile/shared/artifacts/app-source'
import { styleTextOf } from '@nexgile/shared/artifacts/app-tailwind'
import { CAPABILITY_META_NAME } from '@nexgile/shared/artifacts/capabilities'
import { APP_ERRORS_KEY } from '@nexgile/shared/artifacts/app-check'
import { appBuildWorkersKept } from './app-build-keep'
import { designStyleFile, type DesignStyleId } from '@nexgile/shared/artifacts/design-styles'
import { createLogger } from '@nexgile/shared/utils'
import type { AppBuildMessage, AppBuildRequest, AppBuildResponse, AppBuildWorkerData } from './app-build-worker'

const log = createLogger('app-build')

/** A build should take less than this; a slower one is logged as over budget. */
export const APP_BUILD_BUDGET_MS = 3_000
/** Tailwind's share of a build should stay under this (ART-71: under 1 s for a 400-line app). */
export const APP_TAILWIND_BUDGET_MS = 1_000
/** And its CSS under this many bytes (ART-71: under 60 KB). Over it is logged, never refused. */
export const APP_TAILWIND_BUDGET_BYTES = 60 * 1024
/** Marks the page's Tailwind `<style>`, so tests and checks can find it. */
export const APP_TAILWIND_STYLE_ATTRIBUTE = 'data-nexgile-tailwind'
/** A build that takes longer than this is stopped, and the worker started again for the next one. */
export const APP_BUILD_TIMEOUT_MS = 30_000
/** The Chromium the app's frames run (Electron 39), so nothing is transpiled for older engines. */
export const APP_BUILD_TARGET = 'chrome130'
/** The message the error boundary and the page's error listeners post to the frame's parent (ART-68 shows it). */
export const APP_ERROR_MESSAGE_TYPE = 'nexgile-app-error/v1'

export interface AppBuildError {
  message: string
  /** 1-based, in the app's source; absent for a problem not in one line of it. */
  line?: number
  column?: number
  /** The source lines around the error, numbered, with a caret under the column. */
  excerpt?: string
}

/** What Tailwind added to a built page (ART-71): null when the app uses no Tailwind class. */
export interface AppBuildTailwindInfo {
  bytes: number
  utilities: number
  ms: number
}

export type AppBuildResult =
  | {
      ok: true
      html: string
      bytes: number
      imports: string[]
      style: DesignStyleId
      /** The page capabilities the page declares, from the `@nexgile/artifact` hooks the source imports (ART-70). */
      capabilities: AppHookCapability[]
      ms: number
      tailwind: AppBuildTailwindInfo | null
    }
  | { ok: false; errors: AppBuildError[] }

export interface AppBuildOptions {
  /** Where kit files are read; the app's bundled kit when left out. */
  kit?: KitReader
}

/** A build refused: the message the model reads (the errors, each with where it is). */
export class ArtifactAppBuildError extends Error {
  readonly problem = 'app_build' as const
  constructor(readonly errors: AppBuildError[]) {
    super(appBuildErrorText(errors))
    this.name = 'ArtifactAppBuildError'
  }
}

/** The errors of a failed build as one model-facing text. */
export function appBuildErrorText(errors: readonly AppBuildError[]): string {
  const shown = errors.slice(0, 5)
  const parts = shown.map(error => {
    const where = error.line !== undefined ? `Line ${error.line}, column ${error.column ?? 1}: ` : ''
    return `${where}${error.message}${error.excerpt ? `\n${error.excerpt}` : ''}`
  })
  const more = errors.length > shown.length ? `\n(${errors.length - shown.length} more after these.)` : ''
  const head = errors.length === 1 ? 'The app does not build:' : `The app does not build (${errors.length} errors):`
  return `${head}\n${parts.join('\n\n')}${more}`
}

/** Lines `line - 2` to `line + 2` of `source`, numbered, with a caret under `column`. */
export function sourceExcerpt(source: string, line: number, column: number): string {
  const lines = source.split('\n')
  const from = Math.max(1, line - 2)
  const to = Math.min(lines.length, line + 2)
  const width = String(to).length
  const out: string[] = []
  for (let n = from; n <= to; n++) {
    const text = (lines[n - 1] ?? '').replace(/\r$/, '')
    out.push(`${n === line ? '>' : ' '} ${String(n).padStart(width)} | ${text}`)
    if (n === line) out.push(`  ${' '.repeat(width)} | ${' '.repeat(Math.max(0, column - 1))}^`)
  }
  return out.join('\n')
}

function errorOf(source: string, message: AppBuildMessage): AppBuildError {
  if (message.line === undefined) return { message: modelWords(message.text) }
  const column = message.column ?? 1
  return { message: modelWords(message.text), line: message.line, column, excerpt: sourceExcerpt(source, message.line, column) }
}

/** esbuild's words where the model needs to know what the page expects. */
function modelWords(text: string): string {
  if (/No matching export in "[^"]*App\.tsx" for import "default"/.test(text)) {
    return 'The app has no default export: write `export default function App() { … }`.'
  }
  return text
}

/**
 * The module that renders the app: its default export inside an error boundary that shows the error
 * in a designed panel, reports it to the console, keeps it with how it came about in
 * `window.${APP_ERRORS_KEY}` (the render check reads it, ART-73) and posts it to the frame's parent
 * (ART-68's runtime error state; the message there is unchanged).
 */
export const APP_ENTRY_SOURCE = `
import { Component, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from 'nexgile:app'

// The kit's React is a production build: its errors are "Minified React error #31; visit https://…"
// codes, which neither the person nor the agent can read offline. The common ones are put back in words.
const REACT_ERRORS = {
  31: 'Objects are not valid as a React child (found: %s). Render a field of it, or a list of elements, instead of the object.',
  130: 'Element type is invalid: expected a component (a function or class) or a tag name, but got: %s. Check the imports and the default export.',
  185: 'Maximum update depth exceeded: a component sets state in an effect or update that runs again every time, so React stopped it.',
  300: 'Rendered fewer hooks than expected: a hook is called after an early return, or inside a condition.',
  301: 'Too many re-renders: a component sets state while it renders (for example onClick={setCount(1)} instead of onClick={() => setCount(1)}).',
  310: 'Rendered more hooks than during the previous render: a hook is called inside a condition or after an early return.',
  321: 'Invalid hook call: hooks can only be called at the top of a function component (not in loops, conditions, handlers or plain functions).',
}
const readable = (text) => {
  const match = /Minified React error #(\\d+);[^?]*\\?invariant=\\d+((?:&args\\[\\]=[^&\\s]*)*)/.exec(text)
  if (!match || !REACT_ERRORS[match[1]]) return text
  const args = match[2].split('&args[]=').slice(1).map(arg => { try { return decodeURIComponent(arg) } catch { return arg } })
  let n = 0
  return REACT_ERRORS[match[1]].replace(/%s/g, () => args[n++] || 'nothing') + ' (React error #' + match[1] + ')'
}
const messageOf = error => readable(error && error.message ? String(error.message) : String(error))
const report = (error, phase) => {
  const message = messageOf(error)
  try { (window.${APP_ERRORS_KEY} = window.${APP_ERRORS_KEY} || []).push({ message, phase }) } catch {}
  try { if (window.parent && window.parent !== window) window.parent.postMessage({ type: '${APP_ERROR_MESSAGE_TYPE}', message }, '*') } catch {}
  return message
}
window.addEventListener('error', event => { report(event.error || event.message, 'error') })
window.addEventListener('unhandledrejection', event => { report(event.reason, 'rejection') })

class AppErrorBoundary extends Component {
  constructor(props) { super(props); this.state = { error: null } }
  static getDerivedStateFromError(error) { return { error } }
  componentDidCatch(error) { console.error('The app stopped with an error:', error); report(error, 'render') }
  render() {
    const error = this.state.error
    if (!error) return this.props.children
    // The message can be one long word (an address, a path): it wraps at any point, so the panel fits a phone
    return (
      <div className="ui-container ui-container--narrow" style={{ paddingBlock: '48px', minWidth: 0 }}>
        <div className="ui-callout" data-tone="bad" role="alert" data-nexgile-app-error="" style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
          <p className="ui-callout-title">This app stopped with an error</p>
          <pre className="ui-mono" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', wordBreak: 'break-word', maxWidth: '100%', margin: 0 }}>{messageOf(error)}</pre>
        </div>
      </div>
    )
  }
}

// A default export that is not a component (a number, an object, undefined) says so in words
const isComponent = value => typeof value === 'function' || (!!value && typeof value === 'object' && !!value.$$typeof)
const kindOf = value => value === null ? 'null' : Array.isArray(value) ? 'an array' : typeof value === 'object' ? 'an object' : typeof value === 'undefined' ? 'undefined' : 'a ' + typeof value
function Root() {
  if (!isComponent(App)) throw new Error("The app's default export is " + kindOf(App) + ', not a React component: write export default function App() { return (…) }.')
  return <App />
}

createRoot(document.getElementById('root')).render(
  <StrictMode><AppErrorBoundary><Root /></AppErrorBoundary></StrictMode>
)
`

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/**
 * The page around a built bundle: the chosen style and ui.css from the kit, the app's Tailwind CSS when
 * it has some (after ui.css, so its utilities win), a root, the bundle inline. With `capabilities`
 * (ART-70), the `nexgile-capabilities` meta that declares them, so the viewer gives the page
 * `window.nexgile` as it does an html page that declares them itself.
 */
export function appPageShell(js: string, options: { style: DesignStyleId; title?: string; css?: string; capabilities?: readonly string[] }): string {
  const title = options.title?.trim() ? `<title>${escapeHtml(options.title.trim())}</title>\n` : ''
  const css = options.css?.trim() ? [`<style ${APP_TAILWIND_STYLE_ATTRIBUTE}="">`, styleTextOf(options.css.trim()), '</style>'] : []
  const declared = options.capabilities?.length ? [`<meta name="${CAPABILITY_META_NAME}" content="${escapeHtml(options.capabilities.join(' '))}">`] : []
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="generator" content="Nexgile app compiler (ART-67)">',
    ...declared,
    `${title}<link rel="stylesheet" href="kit:${designStyleFile(options.style)}">`,
    '<link rel="stylesheet" href="kit:ui.css">',
    ...css,
    '</head>',
    '<body class="ui">',
    '<div id="root"></div>',
    `<script>${js}</script>`,
    '</body>',
    '</html>',
    '',
  ].join('\n')
}

// ── The worker ───────────────────────────────────────────────────────────────

interface Runtime {
  workerUrl: URL | string
  wasmPath: string
}

/**
 * The worker and esbuild.wasm. A bundled main process has them beside `main.cjs` (the build writes
 * `app-build-worker.mjs` and `esbuild.wasm`, scripts/build/app-build-worker.ts); elsewhere (tests,
 * the headless server from source) the worker's source and the installed package's wasm are used.
 */
export function resolveAppBuildRuntime(dirs: readonly (string | undefined)[] = defaultRuntimeDirs()): Runtime {
  for (const dir of dirs) {
    if (!dir) continue
    const worker = join(dir, 'app-build-worker.mjs')
    const wasm = join(dir, 'esbuild.wasm')
    if (existsSync(worker) && existsSync(wasm)) return { workerUrl: worker, wasmPath: wasm }
  }
  const here = moduleUrl()
  if (!here) throw new Error('The app compiler is not installed with this app (app-build-worker.mjs and esbuild.wasm are missing).')
  const require = createRequire(here)
  return { workerUrl: new URL('./app-build-worker.ts', here), wasmPath: require.resolve('esbuild-wasm/esbuild.wasm') }
}

function moduleUrl(): string | undefined {
  try {
    const url = import.meta.url
    return typeof url === 'string' && url.startsWith('file:') ? url : undefined
  } catch {
    return undefined
  }
}

function defaultRuntimeDirs(): (string | undefined)[] {
  const here = moduleUrl()
  return [
    process.env.NEXGILE_APP_BUILD_DIR,
    typeof __dirname === 'string' && !here ? __dirname : undefined,
    here ? join(fileURLToPath(here), '..') : undefined,
  ]
}

/** What the worker is given once: the kit's app modules and the names they answer. */
async function workerDataOf(kit: KitReader, wasmPath: string): Promise<AppBuildWorkerData> {
  const resolve: Record<string, string> = {}
  const modules: Record<string, string> = {}
  for (const library of Object.values(ARTIFACT_KIT_APP_LIBRARIES)) {
    const file = library.files[0]
    for (const name of library.imports) resolve[name] = file
    if (modules[file] !== undefined) continue
    const read = await kit(file).catch(() => undefined)
    if (read) modules[file] = Buffer.from(read.bytes).toString('utf8')
    else log.warn(`[app-build] kit:${file} could not be read; imports of ${library.imports.join(', ')} will be refused`)
  }
  return { wasmPath, resolve, modules }
}

class AppBuildWorker {
  private worker: Worker | null = null
  private starting: Promise<Worker> | null = null
  private next = 1
  private pending = new Map<number, { resolve: (response: AppBuildResponse) => void; timer: ReturnType<typeof setTimeout> }>()

  constructor(private readonly kit: KitReader) {}

  private start(): Promise<Worker> {
    if (this.worker) return Promise.resolve(this.worker)
    return (this.starting ??= (async () => {
      const runtime = resolveAppBuildRuntime()
      const worker = new Worker(runtime.workerUrl, { workerData: await workerDataOf(this.kit, runtime.wasmPath) })
      worker.unref()
      worker.on('message', (response: AppBuildResponse) => {
        const waiting = this.pending.get(response.id)
        if (!waiting) return
        clearTimeout(waiting.timer)
        this.pending.delete(response.id)
        waiting.resolve(response)
      })
      const fail = (reason: string) => {
        if (this.worker === worker) this.worker = null
        for (const [id, waiting] of this.pending) {
          clearTimeout(waiting.timer)
          waiting.resolve({ id, ok: false, errors: [{ text: reason }] })
        }
        this.pending.clear()
      }
      worker.on('error', error => {
        log.error(`[app-build] worker failed: ${error instanceof Error ? error.message : String(error)}`)
        fail(`The app compiler stopped (${error instanceof Error ? error.message : String(error)}). Try again.`)
      })
      worker.on('exit', () => fail('The app compiler stopped. Try again.'))
      this.worker = worker
      this.starting = null
      return worker
    })().catch(error => {
      this.starting = null
      throw error
    }))
  }

  async build(source: string, entry: string): Promise<AppBuildResponse> {
    const worker = await this.start()
    const id = this.next++
    return new Promise(resolve => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        log.warn(`[app-build] build ${id} took over ${APP_BUILD_TIMEOUT_MS} ms; restarting the compiler`)
        void this.stop()
        resolve({ id, ok: false, errors: [{ text: `The app took longer than ${APP_BUILD_TIMEOUT_MS / 1000} s to build and was stopped. Make it smaller or simpler.` }] })
      }, APP_BUILD_TIMEOUT_MS)
      this.pending.set(id, { resolve, timer })
      worker.postMessage({ id, source, entry, target: APP_BUILD_TARGET } satisfies AppBuildRequest)
    })
  }

  async stop(): Promise<void> {
    const worker = this.worker
    this.worker = null
    await worker?.terminate()
  }
}

let compiler: AppBuildWorker | null = null
let compilerKit: KitReader | null = null
/** Each kit's compiler while workers are kept for the process (`keepAppBuildWorkers`, a test run). */
const keptCompilers = new Map<KitReader, AppBuildWorker>()

function compilerFor(kit: KitReader): AppBuildWorker {
  if (!compiler || compilerKit !== kit) {
    if (appBuildWorkersKept()) {
      compiler = keptCompilers.get(kit) ?? new AppBuildWorker(kit)
      keptCompilers.set(kit, compiler)
    } else {
      void compiler?.stop()
      compiler = new AppBuildWorker(kit)
    }
    compilerKit = kit
  }
  return compiler
}

let defaultKit: KitReader | null = null

/** The kit builds read when the caller names none: the app's bundled kit, or the one set for tests. */
export function appBuildKit(): KitReader {
  return (defaultKit ??= kitReaderOf(bundledArtifactKitStore(), failure => log.warn(`[app-build] ${failure.message}`)))
}

/** Points builds at another kit (tests: the kit built from source); null goes back to the bundled one. */
export function setAppBuildKit(kit: KitReader | null): void {
  defaultKit = kit
  lastBuild = null
}

/** Stops the compiler's worker (tests; the next build starts it again), unless workers are kept for the process. */
export async function stopAppBuildWorker(): Promise<void> {
  const running = compiler
  compiler = null
  compilerKit = null
  if (!appBuildWorkersKept()) await running?.stop()
}

let lastBuild: { key: string; result: Promise<AppBuildResult> } | null = null

/**
 * Builds an app's TSX into its page. Never throws: a problem with the source (or the compiler) comes
 * back as `{ ok: false, errors }`.
 */
export function buildAppArtifact(tsx: string, options: AppBuildOptions = {}): Promise<AppBuildResult> {
  const kit = options.kit ?? appBuildKit()
  const key = createHash('sha256').update(tsx).digest('hex')
  if (lastBuild && lastBuild.key === key && compilerKit === kit) return lastBuild.result
  const result = runBuild(tsx, kit)
  lastBuild = { key, result }
  // A failure of the compiler itself is not kept, so the next save tries again
  void result.then(done => {
    if (!done.ok && done.errors.every(error => error.line === undefined) && lastBuild?.result === result) lastBuild = null
  })
  return result
}

async function runBuild(tsx: string, kit: KitReader): Promise<AppBuildResult> {
  const checked = checkAppSource(tsx)
  if (!checked.ok) return { ok: false, errors: [{ message: checked.message }] }
  const style = appStyleOf(tsx)
  if (!style.ok) return { ok: false, errors: [{ message: style.message }] }
  // Every import written, used or not (the compiler drops an unused one before it looks it up)
  const refused = appSourceImports(tsx).flatMap(item => {
    const message = item.typeOnly ? null : appImportRefusal(item.specifier, true)
    return message ? [{ message, line: item.line, column: item.column, excerpt: sourceExcerpt(tsx, item.line, item.column) }] : []
  })
  if (refused.length > 0) return { ok: false, errors: refused }
  // What a hook does not give would be undefined in the page, and nothing would say so
  const absent = appHookFaults(tsx)
  if (absent.length > 0) return { ok: false, errors: absent.map(fault => ({ ...fault, excerpt: sourceExcerpt(tsx, fault.line, fault.column) })) }

  const started = performance.now()
  let response: AppBuildResponse
  try {
    response = await compilerFor(kit).build(tsx, APP_ENTRY_SOURCE)
  } catch (error) {
    log.error(`[app-build] the compiler could not start: ${error instanceof Error ? error.message : String(error)}`)
    return { ok: false, errors: [{ message: `The app compiler could not start (${error instanceof Error ? error.message : String(error)}), so the app was not saved. Tell the person; an html page works meanwhile.` }] }
  }
  const ms = Math.round(performance.now() - started)
  if (!response.ok) {
    log.info(`[app-build] refused in ${ms} ms: ${response.errors.length} error(s)`)
    return { ok: false, errors: response.errors.map(message => errorOf(tsx, message)) }
  }
  if (!scriptDataIsSafe(response.js)) {
    return { ok: false, errors: [{ message: 'The built app holds text that would end its script early (a "</script" or "<!--" outside a string). Write it another way.' }] }
  }
  const tailwind = response.tailwind
  if (tailwind?.error) log.warn(`[app-build] Tailwind failed, so the page has no Tailwind CSS: ${tailwind.error}`)
  // ART-70: the capabilities of the hooks it imports, only when the build kept the module (an import
  // nothing uses is dropped by the compiler, and then asks for nothing)
  const capabilities = response.imports.includes('@nexgile/artifact') ? appCapabilitiesOf(tsx) : []
  const html = appPageShell(response.js, { style: style.style, css: tailwind?.css, capabilities })
  const bytes = Buffer.byteLength(html, 'utf8')
  if (bytes > ARTIFACT_LIMITS.maxVersionBytes) {
    return { ok: false, errors: [{ message: `The built app is ${(bytes / (1024 * 1024)).toFixed(1)} MB; a page holds at most ${ARTIFACT_LIMITS.maxVersionBytes / (1024 * 1024)} MB. Use fewer libraries or less inline data.` }] }
  }
  const over = ms > APP_BUILD_BUDGET_MS ? ` (over the ${APP_BUILD_BUDGET_MS} ms budget)` : ''
  const info = tailwind && tailwind.css ? { bytes: Buffer.byteLength(tailwind.css, 'utf8'), utilities: tailwind.utilities, ms: tailwind.ms } : null
  const tailwindOver = info && (info.ms > APP_TAILWIND_BUDGET_MS || info.bytes > APP_TAILWIND_BUDGET_BYTES) ? ' (over its budget)' : ''
  const tailwindLine = info ? `; Tailwind ${info.utilities} utilities, ${Math.round(info.bytes / 1024)} KB in ${info.ms} ms${tailwindOver}` : ''
  log.info(`[app-build] built ${Math.round(tsx.length / 1024)} KB of TSX into ${Math.round(bytes / 1024)} KB in ${ms} ms${over}; imports ${response.imports.join(', ') || 'none'}; capabilities ${capabilities.join(', ') || 'none'}${tailwindLine}`)
  return { ok: true, html, bytes, imports: response.imports, style: style.style, capabilities, ms, tailwind: info }
}

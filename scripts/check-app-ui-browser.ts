/**
 * FND-03: proves the shared app UI (packages/app-ui) can be bundled for a plain browser.
 *
 * Builds `packages/app-ui/src/renderer/host/test/entry.tsx` (it mounts the app shell on the test
 * host) with Vite in library mode for the browser, with no Node polyfills or shims, and fails when
 * the module graph or the output holds an Electron module (`electron`, `@sentry/electron`,
 * `electron-log`), the Node WebSocket library `ws`, or a Node built-in (`fs`, `path`, `os`,
 * `child_process`, `crypto`, any `node:` module, or a module Vite had to replace with its empty
 * browser stand-in because it has no browser version).
 *
 * What is checked:
 * - the module graph: every module Rollup loaded, static and dynamic imports alike, and every bare
 *   import a module asked for (before Vite maps a Node built-in to its stand-in);
 * - the output: the imports each built chunk still makes of something outside the bundle.
 * A `require('…')` call left in a module (an ES module that calls `require` inside a try/catch)
 * loads nothing in a browser, where `require` does not exist; such calls of a forbidden module are
 * listed as notes, with the module that makes them, not as failures.
 *
 * The build itself is scripts/app-ui-browser-build.mjs, run on Node with a 4 GB heap as the desktop
 * renderer build runs Vite (inside Bun the same build peaked at 8 to 9.6 GB), and always with
 * NODE_ENV=production (under `bun test` it is `test`, and Vite then makes a development build that
 * ran past 400 s without finishing). It needs `node` on the PATH, as the desktop build does.
 *
 *   bun run check:app-ui-browser            # build, check, print the result; exit 1 on a finding
 *   bun run check:app-ui-browser --json     # the same as JSON
 *   bun run check:app-ui-browser --keep     # keep the build (its folder is printed)
 *   bun run check:app-ui-browser --entry=<file> --out=<dir>   # another entry, build kept in <dir>
 *
 * The browser smoke test (packages/app-ui/src/renderer/host/test/mount.browser.test.ts) runs this
 * command with `--out` and serves that build.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'

const ROOT = resolve(import.meta.dir, '..')
const RENDERER = join(ROOT, 'packages/app-ui/src/renderer')
export const TEST_ENTRY = join(RENDERER, 'host/test/entry.tsx')

/** One module the browser bundle must not hold, and the rule it breaks. */
export interface ForbiddenModule {
  id: string
  rule: string
}

/** Packages that only work inside Electron or Node, by the rule name a finding reports. */
const FORBIDDEN_PACKAGES: { name: string; rule: string }[] = [
  { name: 'electron', rule: 'electron' },
  { name: '@sentry/electron', rule: '@sentry/electron' },
  { name: 'electron-log', rule: 'electron-log' },
  { name: 'ws', rule: 'ws (Node WebSocket library)' },
]

/** Node built-ins named without the `node:` prefix (the prefixed form of any module is always reported). */
const NODE_BUILTINS = ['fs', 'path', 'os', 'child_process', 'crypto']

/** What Vite puts in place of a Node built-in it found no browser version of. */
const VITE_BROWSER_EXTERNAL = '__vite-browser-external'

function normalise(id: string): string {
  // Rollup marks virtual modules with \0; Vite adds queries such as ?commonjs-proxy
  return id.replace(/^\0+/, '').replace(/[?#].*$/, '').replace(/\\/g, '/')
}

function packageRule(id: string): string | null {
  for (const { name, rule } of FORBIDDEN_PACKAGES) {
    // A bare import (`electron-log/renderer`) or a file inside the package's folder in node_modules
    if (id === name || id.startsWith(`${name}/`)) return rule
    if (`/${id}`.includes(`/node_modules/${name}/`)) return rule
  }
  return null
}

function builtinRule(id: string): string | null {
  // A build names the stand-in `__vite-browser-external`, the dev server `__vite-browser-external:<name>`
  if (id === VITE_BROWSER_EXTERNAL) return 'Node built-in (replaced by an empty Vite stand-in)'
  if (id.startsWith(`${VITE_BROWSER_EXTERNAL}:`)) return `Node built-in (${id.slice(VITE_BROWSER_EXTERNAL.length + 1)})`
  if (id.startsWith('node:')) return `Node built-in (${id})`
  for (const name of NODE_BUILTINS) {
    if (id === name || id.startsWith(`${name}/`)) return `Node built-in (${id})`
  }
  return null
}

/**
 * The module ids (resolved file paths or bare specifiers) that a browser bundle must not hold,
 * each with the rule it breaks. A path that only contains `electron` in a folder name
 * (`apps/electron-docs/x.ts`) and browser polyfill names that are not on the list (`events`)
 * are allowed.
 */
export function findForbiddenModules(ids: string[]): ForbiddenModule[] {
  const found: ForbiddenModule[] = []
  const seen = new Set<string>()
  for (const raw of ids) {
    const id = normalise(raw)
    if (seen.has(id)) continue
    seen.add(id)
    const rule = packageRule(id) ?? builtinRule(id)
    if (rule) found.push({ id, rule })
  }
  return found
}

/** A module something refers to: an import a built file makes, or a `require()` call in a module's code. */
export interface OutputReference {
  /** The built file, or for a `require()` call the module that makes it (relative to the repository). */
  file: string
  id: string
}

export interface BrowserBundle {
  outDir: string
  /** Every module in the graph, by resolved id (file paths relative to the repository where possible). */
  moduleIds: string[]
  /** Each bare import (`electron-log/renderer`, `node:fs`), by the modules that made it. */
  importers: Map<string, string[]>
  /** Imports a built chunk makes of something outside the bundle. */
  externalImports: OutputReference[]
  /** `require('…')` calls with a string argument in the bundled modules. */
  requireCalls: OutputReference[]
  files: string[]
  durationMs: number
}

/** Node's heap for the build, as the desktop renderer build gives Vite (scripts/electron-build-renderer.ts). */
const BUILD_HEAP_MB = 4096
const BUILD_SCRIPT = join(ROOT, 'scripts/app-ui-browser-build.mjs')

/**
 * Builds the entry for the browser with Vite in library mode (scripts/app-ui-browser-build.mjs, on
 * Node with a 4 GB heap) and reads back what the build recorded. No Node polyfills: Vite replaces
 * a Node built-in with an empty stand-in (`__vite-browser-external`), which the check reports.
 */
export async function buildAppUiBrowserBundle(options: { outDir?: string; entry?: string } = {}): Promise<BrowserBundle> {
  const entry = options.entry ?? TEST_ENTRY
  const outDir = options.outDir ?? mkdtempSync(join(tmpdir(), 'nexgile-app-ui-browser-'))
  const work = mkdtempSync(join(tmpdir(), 'nexgile-app-ui-browser-result-'))
  const resultFile = join(work, 'build.json')
  try {
    const build = Bun.spawn(['node', `--max-old-space-size=${BUILD_HEAP_MB}`, BUILD_SCRIPT, entry, outDir, resultFile], {
      cwd: ROOT,
      // Vite's own lines go to stderr, so `--json` output stays JSON
      stdout: 2,
      stderr: 'inherit',
      env: { ...process.env, NODE_ENV: 'production' },
    })
    const code = await build.exited
    if (code !== 0 || !existsSync(resultFile)) throw new Error(`The browser build failed (scripts/app-ui-browser-build.mjs exited ${code})`)
    const raw = JSON.parse(readFileSync(resultFile, 'utf8')) as Omit<BrowserBundle, 'importers'> & { importers: Record<string, string[]> }
    return { ...raw, importers: new Map(Object.entries(raw.importers)) }
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

export interface BrowserCheckResult {
  ok: boolean
  graphFindings: (ForbiddenModule & { importers: string[] })[]
  outputFindings: (ForbiddenModule & { file: string })[]
  /** `require()` calls of a forbidden module in the bundled modules: never run in a browser, so not failures. */
  requireNotes: (ForbiddenModule & { file: string })[]
  modules: number
  files: string[]
  outDir: string
  durationMs: number
}

function referenceFindings(refs: OutputReference[]): (ForbiddenModule & { file: string })[] {
  const out: (ForbiddenModule & { file: string })[] = []
  for (const ref of refs) {
    for (const finding of findForbiddenModules([ref.id])) out.push({ ...finding, file: ref.file })
  }
  return out
}

/** Runs the whole check on a bundle: its module graph, the bare imports seen, and the built chunks' imports. */
export function checkBrowserBundle(bundle: BrowserBundle): BrowserCheckResult {
  const graphFindings = findForbiddenModules([...bundle.moduleIds, ...bundle.importers.keys()]).map(f => ({
    ...f,
    importers: [...new Set(bundle.importers.get(f.id) ?? [])].sort(),
  }))
  const outputFindings = referenceFindings(bundle.externalImports)
  const requireNotes = referenceFindings(bundle.requireCalls)
  return {
    ok: graphFindings.length === 0 && outputFindings.length === 0,
    graphFindings,
    outputFindings,
    requireNotes,
    modules: bundle.moduleIds.length,
    files: bundle.files,
    outDir: bundle.outDir,
    durationMs: bundle.durationMs,
  }
}

/** The result as the lines the command prints. */
export function formatBrowserCheck(result: BrowserCheckResult, entryLabel: string): string[] {
  const lines = [
    `App UI browser bundle (${entryLabel})`,
    `  ${result.modules} modules, ${result.files.length} files, built in ${(result.durationMs / 1000).toFixed(1)} s`,
  ]
  if (result.ok) lines.push('  ok: no Electron module, ws or Node built-in in the module graph or the output')
  for (const f of result.graphFindings) {
    lines.push(`  FAIL  ${f.id}  (${f.rule})`)
    for (const importer of f.importers) lines.push(`          imported by ${importer}`)
  }
  for (const f of result.outputFindings) lines.push(`  FAIL  ${f.file} imports ${f.id}  (${f.rule})`)
  for (const f of result.requireNotes) {
    lines.push(`  note  ${f.file} calls require('${f.id}') (${f.rule}): not run in a browser, where there is no require`)
  }
  return lines
}

async function main() {
  const args = process.argv.slice(2)
  const entryArg = args.find(a => a.startsWith('--entry='))?.slice('--entry='.length)
  const outArg = args.find(a => a.startsWith('--out='))?.slice('--out='.length)
  const keep = args.includes('--keep') || Boolean(outArg)
  const entry = entryArg ? resolve(entryArg) : TEST_ENTRY
  const bundle = await buildAppUiBrowserBundle({ entry, outDir: outArg ? resolve(outArg) : undefined })
  const result = checkBrowserBundle(bundle)
  if (args.includes('--json')) {
    console.log(JSON.stringify(result, null, 2))
  } else {
    for (const line of formatBrowserCheck(result, relative(ROOT, entry).replace(/\\/g, '/'))) console.log(line)
    if (keep) console.log(`  build kept in ${result.outDir}`)
  }
  if (outArg) writeFileSync(join(result.outDir, 'check-result.json'), JSON.stringify({ ...result, moduleIds: bundle.moduleIds }, null, 2))
  if (!keep) rmSync(result.outDir, { recursive: true, force: true })
  process.exit(result.ok ? 0 : 1)
}

if (import.meta.main) {
  main().catch(error => {
    console.error(error)
    process.exit(2)
  })
}

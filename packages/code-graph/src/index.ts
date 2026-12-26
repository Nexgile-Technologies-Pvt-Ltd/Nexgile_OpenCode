/**
 * Our CodeGraph engine as Nexgile Code runs it. This module says which engine is packed, where the helper process is
 * and how to start it; it never loads the engine. `@nexgile/server-core/services/code-graph` runs the helper.
 */
import { existsSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import engine from './engine.json' with { type: 'json' }
import type { GraphManifest } from './protocol.ts'

export * from './protocol.ts'

/** The packed engine (`scripts/vendor-code-graph.ts` writes it). */
export const ENGINE: {
  package: string
  version: string
  /** The commit it was built from, where the registry it came from has it. */
  commit: string | null
  extractionVersion: number
  file: string
  sha256: string
  bytes: number
} = engine
/**
 * Raised whenever a graph has other links or other files than before for the helper (`host/mappers.cjs`,
 * `host/sql-strings.cjs`, `host/changelogs.cjs`, `host/query-builders.cjs`, `host/packages.cjs`, `host/python-projects.cjs`,
 * `host/written-by-tools.cjs`): they come with a build.
 */
const LINKS_VERSION = 8
/**
 * Which graphs this engine can update. The engine raises its extraction version whenever a new one reads code
 * differently, and migrates the database's schema by itself, so an engine update without that keeps every graph.
 */
export const ENGINE_ID = `nxgraph-${engine.extractionVersion}.${LINKS_VERSION}`

/** The lowest Node.js with `node:sqlite`, and the first the engine does not run on. */
export const MIN_NODE = { major: 22, minor: 5 } as const
export const FIRST_UNSUPPORTED_NODE_MAJOR = 25

export function nodeRunsEngine(version: string): boolean {
  const [major = 0, minor = 0] = version.replace(/^v/, '').split('.').map(Number)
  return major < FIRST_UNSUPPORTED_NODE_MAJOR && (major > MIN_NODE.major || (major === MIN_NODE.major && minor >= MIN_NODE.minor))
}

/**
 * The runtime's flags. `--liftoff-only`: the optimizing WebAssembly compiler can end the process while it compiles a
 * grammar, and V8 reads the flag only at start. The rest keep memory where the engine was measured.
 */
export function hostFlags(heapMb: number): string[] {
  return ['--liftoff-only', '--disable-warning=ExperimentalWarning', '--max-semi-space-size=16', `--max-old-space-size=${Math.max(256, Math.round(heapMb))}`]
}

/** Where the helper is, inside a folder that holds the app: the repository and the images, then the desktop app. */
const HOST_PLACES = [join('packages', 'code-graph', 'host', 'host.cjs'), join('resources', 'code-graph', 'host.cjs')] as const

/**
 * The helper's file, looked for from each folder upwards; null when the app was packed without it. The engine must be
 * where the helper will look for it too: without it the feature is off instead of failing at the first question.
 */
export function findCodeGraphHost(starts: readonly string[]): string | null {
  for (const start of starts) {
    let dir = start
    for (let depth = 0; depth < 12; depth++) {
      for (const place of HOST_PLACES) {
        const file = join(dir, place)
        if (existsSync(file) && engineBeside(file)) return file
      }
      const parent = dirname(dir)
      if (parent === dir) break
      dir = parent
    }
  }
  return null
}

/** Node's own lookup, from the helper's folder: the first `node_modules/<engine>` upwards. */
function engineBeside(host: string): boolean {
  for (let dir = dirname(host); ; dir = dirname(dir)) {
    if (existsSync(join(dir, 'node_modules', ENGINE.package, 'package.json'))) return true
    if (dirname(dir) === dir) return false
  }
}

export const MANIFEST_FILE = 'graph.json'

/** The published graph of a store, or null: none yet, one of another engine, or its database is gone. */
export function readGraphManifest(store: string, engineId = ENGINE_ID): GraphManifest | null {
  try {
    const manifest = JSON.parse(readFileSync(join(store, MANIFEST_FILE), 'utf8')) as GraphManifest
    if (manifest.engineId !== engineId || typeof manifest.file !== 'string') return null
    return existsSync(graphDatabase(store, manifest)) ? manifest : null
  } catch {
    return null
  }
}

export function graphDatabase(store: string, manifest: Pick<GraphManifest, 'file'>): string {
  // The manifest is a file on disk: its database is only ever one beside it
  return join(store, basename(manifest.file))
}

/** The work folder a build leaves inside the indexed folder when it is killed. */
export const WORK_FOLDER = '.nxgraph-nexgile'
const WORK_MARK = '# Nexgile Code keeps the code graph it is building here'

/** Removes what a killed build left in `root`; anything else of that name stays. */
export function removeAbandonedWork(root: string): void {
  const work = join(root, WORK_FOLDER)
  try {
    if (!readFileSync(join(work, '.gitignore'), 'utf8').startsWith(WORK_MARK)) return
    // Out of the way first: a removal that stops half way then never looks like a build at work
    const aside = `${work}-old`
    rmSync(aside, { recursive: true, force: true })
    renameSync(work, aside)
    rmSync(aside, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
  } catch { /* none, or in use: the next build tries again */ }
}

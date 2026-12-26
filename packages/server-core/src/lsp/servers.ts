/**
 * Which language servers the editor uses, and how to start them:
 *
 * - TypeScript and JavaScript: typescript-language-server, shipped with the app, running on the
 *   app's own runtime (Electron as Node). In a trusted folder it uses the folder's own
 *   `typescript` package when it has one; otherwise the copy shipped with the app.
 * - Python: Pyright (`pyright-langserver`), basedpyright or python-lsp-server (`pylsp`), the
 *   first found on PATH.
 * - Any others listed in editor-settings.json under "languageServers.servers"; an entry with a
 *   built-in server's id ("typescript", "python") replaces it.
 */

import { existsSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import type { CustomLanguageServerSetting } from '@nexgile/shared/editor-settings'

export interface LanguageServerSpec {
  id: string
  /** Shown to the user */
  name: string
  /** Program to run; null when it isn't installed (see `unavailable`) */
  command: string | null
  args: string[]
  env?: Record<string, string>
  /** Editor language ids it serves */
  languages: string[]
  /** File extensions it serves (with the dot, lower case) */
  extensions: string[]
  initializationOptions?: unknown
  /** Initialization options that depend on the folder (used instead of `initializationOptions`) */
  initializationOptionsFor?: (root: string) => unknown
  /** Answers to the server's workspace/configuration requests, by section */
  settings?: Record<string, unknown>
  /** It notices by itself what changes on disk; the others are told (disk-changes.ts) */
  watchesFiles?: boolean
  /**
   * The files that tell it which files belong together. It knows a file with none of them in its folder or above only
   * when it is open, so such files are opened for a question about uses in other files (loose-files.ts)
   */
  projectFiles?: string[]
  /**
   * What it logs when the program behind it was killed, with the signal as the first group: it stays up then, and
   * answers every question with nothing and every file with no problems
   */
  killedInside?: RegExp
  /** Why it can't run, when `command` is null */
  unavailable?: string
}

export interface ServerResolveContext {
  /** The folder of an npm package shipped with the app (node_modules/<name>), or null */
  findPackage: (name: string) => string | null
  /** The Node.js to run JavaScript servers with */
  nodeRuntime: { command: string; env: Record<string, string> } | null
  /** Full path of a program on PATH, or null */
  findOnPath: (command: string) => string | null
  /** "languageServers.enabled" */
  enabled: boolean
  /** "languageServers.servers" */
  custom: readonly CustomLanguageServerSetting[]
  /** The user trusts the folder (workspace trust, #15): only then may its own TypeScript run */
  isFolderTrusted: (root: string) => boolean
  /**
   * The TypeScript server's heap limit in MiB (typescript-language-server's `maxTsServerMemory`, which it passes to
   * tsserver as `--max-old-space-size`): the cloud runner's 2048 (RUN-13), so a huge repository fails that server and
   * not the runner. Default: none (the desktop).
   */
  maxTsServerMemory?: number
}

export const TYPESCRIPT_SERVER_ID = 'typescript'
export const PYTHON_SERVER_ID = 'python'

const TS_LANGUAGES = ['typescript', 'javascript', 'typescriptreact', 'javascriptreact']
const TS_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']
const TS_PROJECT_FILES = ['tsconfig.json', 'jsconfig.json']
/** typescript-language-server ends with tsserver when that ends with a code, and not when it is killed (out of memory) */
const TSSERVER_KILLED = /\[tsserver\] Exited\. Code: null\. Signal: (SIG[A-Z0-9]+)$/

function typescriptServer(ctx: ServerResolveContext): LanguageServerSpec {
  const base = { id: TYPESCRIPT_SERVER_ID, name: 'TypeScript', args: [] as string[], languages: TS_LANGUAGES, extensions: TS_EXTENSIONS, watchesFiles: true, projectFiles: TS_PROJECT_FILES, killedInside: TSSERVER_KILLED }
  const serverDir = ctx.findPackage('typescript-language-server')
  const cli = serverDir ? join(serverDir, 'lib', 'cli.mjs') : null
  if (!cli || !existsSync(cli)) return { ...base, command: null, unavailable: 'typescript-language-server is missing from this installation' }
  if (!ctx.nodeRuntime) return { ...base, command: null, unavailable: 'Node.js was not found' }
  const typescriptDir = ctx.findPackage('typescript')
  const ownLib = typescriptDir ? join(typescriptDir, 'lib') : null
  return {
    ...base,
    command: ctx.nodeRuntime.command,
    args: [cli, '--stdio'],
    env: ctx.nodeRuntime.env,
    initializationOptionsFor: root => typescriptOptions(ownLib, ctx.isFolderTrusted(root), ctx.maxTsServerMemory),
  }
}

/**
 * typescript-language-server options. A trusted folder's own TypeScript (node_modules/typescript)
 * is used first, with ours as the fallback; in a folder that isn't trusted only ours runs, since
 * the folder's copy is code from that folder. Exported for tests.
 */
export function typescriptOptions(ownLib: string | null, trusted: boolean, maxTsServerMemory?: number): Record<string, unknown> {
  return {
    tsserver: {
      ...(ownLib ? (trusted ? { fallbackPath: ownLib } : { path: ownLib }) : {}),
      // Its second process knows single files only and answers while the project loads: a definition in another file
      // would lead to the import above, and a second Node.js process would run for each folder
      useSyntaxServer: 'never',
    },
    // Never download type definitions in the background
    disableAutomaticTypingAcquisition: true,
    ...(maxTsServerMemory !== undefined ? { maxTsServerMemory } : {}),
  }
}

const PYTHON_SERVERS: Array<{ command: string; args: string[]; name: string }> = [
  { command: 'pyright-langserver', args: ['--stdio'], name: 'Pyright' },
  { command: 'basedpyright-langserver', args: ['--stdio'], name: 'basedpyright' },
  { command: 'pylsp', args: [], name: 'Python LSP Server' },
]

function pythonServer(ctx: ServerResolveContext): LanguageServerSpec {
  // None of them watches the folder: Pyright's own watching is that of its command line, its language server is told
  const base = { id: PYTHON_SERVER_ID, languages: ['python'], extensions: ['.py', '.pyi'] }
  for (const candidate of PYTHON_SERVERS) {
    const command = ctx.findOnPath(candidate.command)
    if (!command) continue
    return {
      ...base,
      name: `Python (${candidate.name})`,
      command,
      args: candidate.args,
      // Pyright checks every file of the folder, not only the open ones, so the Problems view
      // covers the whole workspace
      settings: {
        python: { analysis: { diagnosticMode: 'workspace' } },
        basedpyright: { analysis: { diagnosticMode: 'workspace' } },
      },
    }
  }
  return {
    ...base,
    name: 'Python',
    command: null,
    args: [],
    unavailable: 'No Python language server was found on PATH. Install Pyright (pip install pyright, or npm install -g pyright) or python-lsp-server (pip install python-lsp-server).',
  }
}

function normalizeExtension(ext: string): string {
  const lower = ext.trim().toLowerCase()
  return lower.startsWith('.') ? lower : `.${lower}`
}

/** A server from editor-settings.json. Exported for tests. */
export function customServer(setting: CustomLanguageServerSetting, findOnPath: (command: string) => string | null): LanguageServerSpec {
  const id = setting.id?.trim() || basename(setting.command).replace(/\.(exe|cmd|bat)$/i, '')
  const isPath = /[\\/]/.test(setting.command)
  const command = isPath ? (existsSync(setting.command) ? setting.command : null) : findOnPath(setting.command)
  return {
    id,
    name: setting.name?.trim() || id,
    command,
    args: setting.args ?? [],
    ...(setting.env ? { env: setting.env } : {}),
    languages: setting.languages ?? [],
    extensions: (setting.extensions ?? []).map(normalizeExtension),
    ...(setting.initializationOptions !== undefined ? { initializationOptions: setting.initializationOptions } : {}),
    ...(setting.settings ? { settings: setting.settings } : {}),
    ...(command ? {} : { unavailable: `${setting.command} was not found` }),
  }
}

/** The servers to use, built-in ones first (unless replaced), then the user's. */
export function resolveServerSpecs(ctx: ServerResolveContext): LanguageServerSpec[] {
  if (!ctx.enabled) return []
  const custom = ctx.custom.map(setting => customServer(setting, ctx.findOnPath))
  const customIds = new Set(custom.map(spec => spec.id))
  const builtIn: LanguageServerSpec[] = []
  if (!customIds.has(TYPESCRIPT_SERVER_ID)) builtIn.push(typescriptServer(ctx))
  if (!customIds.has(PYTHON_SERVER_ID)) builtIn.push(pythonServer(ctx))
  return [...builtIn, ...custom]
}

/** Does the server handle this file? By the editor's language, else by the file's extension. */
export function serverHandles(spec: LanguageServerSpec, languageId: string, path: string): boolean {
  if (spec.languages.includes(languageId)) return true
  const lower = path.toLowerCase()
  return spec.extensions.some(ext => lower.endsWith(ext))
}

/**
 * The language id the server expects. The editor calls .tsx files "typescript", but
 * typescript-language-server parses JSX only in "typescriptreact" / "javascriptreact" documents.
 */
export function lspLanguageId(languageId: string, path: string): string {
  const lower = path.toLowerCase()
  if (lower.endsWith('.tsx')) return 'typescriptreact'
  if (lower.endsWith('.jsx')) return 'javascriptreact'
  if (languageId === 'plaintext' || !languageId) {
    if (/\.[cm]?ts$/.test(lower)) return 'typescript'
    if (/\.[cm]?js$/.test(lower)) return 'javascript'
    if (/\.pyi?$/.test(lower)) return 'python'
  }
  return languageId
}

/** The folder of node_modules/<name> found from any of `starts` or their parents. */
export function findPackageDir(name: string, starts: readonly string[]): string | null {
  for (const start of starts) {
    let dir = start
    for (let depth = 0; depth < 12; depth++) {
      const candidate = join(dir, 'node_modules', name)
      if (existsSync(join(candidate, 'package.json'))) return candidate
      const parent = dirname(dir)
      if (parent === dir) break
      dir = parent
    }
  }
  return null
}

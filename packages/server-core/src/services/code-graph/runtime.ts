/**
 * What runs the CodeGraph helper: Node 22.5 or later. The desktop app uses its own Electron as Node, so nothing has to
 * be installed; a server or the cloud runner (Bun) uses the machine's Node, which the runner's image has.
 */
import { spawnSync } from 'node:child_process'
import { statSync } from 'node:fs'
import { dirname, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'
import { findCodeGraphHost, nodeRunsEngine } from '@nexgile/code-graph'
import { findOnPath } from '../../debug/runtimes.ts'

export interface CodeGraphRuntime {
  /** The program that runs `host`. */
  command: string
  env: Record<string, string>
  /** The helper's file. */
  host: string
}

export type CodeGraphRuntimeResult = { ok: true; runtime: CodeGraphRuntime } | { ok: false; reason: 'helper_missing' | 'node_missing' }

export interface RuntimeDeps {
  /** Folders to look for the helper from, upwards (the packaged app adds its own). */
  starts?: readonly string[]
  env?: NodeJS.ProcessEnv
  versions?: NodeJS.ProcessVersions
  execPath?: string
  /** `v22.23.5`, or null for a program that is not Node. */
  identify?: (command: string) => string | null
}

/** Where RUN-02's image has Node.js; the first `node` on PATH may be the Bun image's shim. */
const IMAGE_NODE = '/usr/local/bin/node'

function identifyNode(command: string): string | null {
  const run = spawnSync(command, ['-p', 'process.versions.bun ? "" : process.version'], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH ?? '', SystemRoot: process.env.SystemRoot ?? '' },
    timeout: 10_000,
    windowsHide: true,
  })
  const version = typeof run.stdout === 'string' ? run.stdout.trim() : ''
  return run.status === 0 && /^v\d+\.\d+\.\d+/.test(version) ? version : null
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

function moduleFolder(): string {
  try {
    return dirname(fileURLToPath(import.meta.url))
  } catch {
    // Bundled as CommonJS (the desktop's main process): its folder comes in `starts`
    return process.cwd()
  }
}

export function resolveCodeGraphRuntime(deps: RuntimeDeps = {}): CodeGraphRuntimeResult {
  const host = findCodeGraphHost([...(deps.starts ?? []), moduleFolder()])
  if (!host) return { ok: false, reason: 'helper_missing' }
  const versions = deps.versions ?? process.versions
  const execPath = deps.execPath ?? process.execPath
  if (versions.electron && nodeRunsEngine(versions.node)) {
    return { ok: true, runtime: { command: execPath, env: { ELECTRON_RUN_AS_NODE: '1' }, host } }
  }
  if (!versions.electron && !versions.bun && nodeRunsEngine(versions.node)) return { ok: true, runtime: { command: execPath, env: {}, host } }
  const env = deps.env ?? process.env
  const identify = deps.identify ?? identifyNode
  const tried = new Set<string>()
  for (const candidate of [env.NEXGILE_PTY_NODE?.trim(), IMAGE_NODE, findOnPath('node', env)]) {
    if (!candidate || !isAbsolute(candidate) || tried.has(candidate) || !isFile(candidate)) continue
    tried.add(candidate)
    const version = identify(candidate)
    if (version && nodeRunsEngine(version)) return { ok: true, runtime: { command: candidate, env: {}, host } }
  }
  return { ok: false, reason: 'node_missing' }
}

/** Variables of the app the helper may see: what a program needs to run, never a key or a token. */
const PASSED_ENV = ['PATH', 'Path', 'HOME', 'USERPROFILE', 'TMPDIR', 'TEMP', 'TMP', 'SystemRoot', 'windir', 'ComSpec', 'PATHEXT', 'LANG', 'LC_ALL', 'LD_LIBRARY_PATH'] as const

/**
 * The helper's environment. The engine lists a project's files with Git, and a repository's own configuration can name
 * programs for Git to run: hooks and the file-system monitor are off, and Git never waits for a password or a lock.
 */
export function helperEnv(runtime: CodeGraphRuntime, from: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env: Record<string, string> = {}
  for (const name of PASSED_ENV) {
    const value = from[name]
    if (value) env[name] = value
  }
  return {
    ...env,
    ...runtime.env,
    GIT_CONFIG_COUNT: '2',
    GIT_CONFIG_KEY_0: 'core.hooksPath',
    GIT_CONFIG_VALUE_0: process.platform === 'win32' ? 'NUL' : '/dev/null',
    GIT_CONFIG_KEY_1: 'core.fsmonitor',
    GIT_CONFIG_VALUE_1: 'false',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_TERMINAL_PROMPT: '0',
  }
}

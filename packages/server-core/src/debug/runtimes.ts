/**
 * Finding the programs a debug session needs: Node.js (or Electron running as Node) and a
 * Python interpreter with debugpy.
 */

import { execFile } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import { delimiter, dirname, join } from 'node:path'
import type { CommandLauncher } from '@nexgile/shared/sandbox/command-launcher'

export class DebugSetupError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DebugSetupError'
  }
}

/** Run a program and capture stdout (rejects on failure or timeout). */
export type RunProgram = (command: string, args: string[], env?: NodeJS.ProcessEnv) => Promise<string>

export const runProgram: RunProgram = (command, args, env) => new Promise((resolve, reject) => {
  execFile(command, args, { timeout: 15_000, env: env ?? process.env, windowsHide: true }, (error, stdout, stderr) => {
    if (error) reject(Object.assign(error, { stdout: String(stdout), stderr: String(stderr) }))
    else resolve(String(stdout))
  })
})

/**
 * RUN-13: a {@link RunProgram} that runs each probe through a command launcher (the cloud runner's bubblewrap). The
 * probes run programs a repository may hold (`.venv/bin/python`, a launch configuration's `runtimeExecutable`), so
 * in the cloud they never run outside the sandbox. `cwd` is where they run.
 */
export function launchedRunProgram(launcher: CommandLauncher, cwd: string): RunProgram {
  return async (command, args, env) => {
    const plain: Record<string, string> = {}
    for (const [name, value] of Object.entries(env ?? process.env)) if (typeof value === 'string') plain[name] = value
    let plan: Awaited<ReturnType<CommandLauncher>>
    try {
      plan = await launcher({ command, args, cwd, env: plain, purpose: 'other' })
    } catch (error) {
      // Not a probe that failed: nothing can run, so the reason is the answer (resolvePython does not try on)
      throw new DebugSetupError(error instanceof Error ? error.message : String(error))
    }
    return new Promise((resolve, reject) => {
      execFile(plan.file, plan.args, { cwd, timeout: 15_000, env: plan.env, windowsHide: true }, (error, stdout, stderr) => {
        if (error) reject(Object.assign(error, { stdout: String(stdout), stderr: String(stderr) }))
        else resolve(String(stdout))
      })
    })
  }
}

function isFile(path: string): boolean {
  try {
    return existsSync(path) && statSync(path).isFile()
  } catch {
    return false
  }
}

/** The full path of a command on PATH, or null. */
export function findOnPath(command: string, env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string | null {
  const pathValue = env.PATH ?? env.Path ?? ''
  const extensions = platform === 'win32' ? (env.PATHEXT ?? '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean) : ['']
  for (const dir of pathValue.split(platform === 'win32' ? ';' : delimiter)) {
    if (!dir) continue
    for (const ext of extensions) {
      const candidate = join(dir, command + ext)
      if (isFile(candidate)) return candidate
    }
  }
  return null
}

export interface NodeRuntime {
  command: string
  /** Extra environment (ELECTRON_RUN_AS_NODE for the app's own runtime) */
  env: Record<string, string>
  /** Runtime arguments the program's language needs (TypeScript type stripping) */
  args: string[]
  version: string
}

const TS_EXTENSIONS = /\.(ts|mts|cts)$/i

function parseVersion(version: string): [number, number] {
  const match = /v?(\d+)\.(\d+)/.exec(version)
  return match ? [Number(match[1]), Number(match[2])] : [0, 0]
}

/** Node 21.3, and 20.11 of the older line, added `--disable-warning`; an older one refuses to start with it. */
export function supportsDisableWarning(version: string): boolean {
  const [major, minor] = parseVersion(version)
  return major > 21 || (major === 21 && minor >= 3) || (major === 20 && minor >= 11)
}

/** Node 22.6 added `--experimental-strip-types`, which runs TypeScript files directly. */
export function supportsTypeStripping(version: string): boolean {
  const [major, minor] = parseVersion(version)
  return major > 22 || (major === 22 && minor >= 6)
}

/**
 * The Node.js to debug with: the configured one, `node` on PATH, else this app's Electron
 * running as Node (so Node programs can be debugged without installing Node).
 */
export async function resolveNodeRuntime(
  program: string,
  runtimeExecutable: string | undefined,
  run: RunProgram = runProgram,
  env: NodeJS.ProcessEnv = process.env,
): Promise<NodeRuntime> {
  let command = runtimeExecutable || findOnPath('node', env)
  let extraEnv: Record<string, string> = {}
  let version: string
  if (command) {
    try {
      version = (await run(command, ['--version'], env)).trim()
    } catch (error) {
      throw new DebugSetupError(`Could not run Node.js (${command}): ${error instanceof Error ? error.message : String(error)}`)
    }
  } else if (process.versions.electron) {
    command = process.execPath
    extraEnv = { ELECTRON_RUN_AS_NODE: '1' }
    version = `v${process.versions.node}`
  } else {
    throw new DebugSetupError('Node.js was not found. Install Node.js to debug JavaScript files.')
  }
  const args: string[] = []
  if (TS_EXTENSIONS.test(program)) {
    if (!supportsTypeStripping(version)) {
      throw new DebugSetupError(`Debugging TypeScript needs Node.js 22.6 or later (found ${version}).`)
    }
    args.push('--experimental-strip-types', '--disable-warning=ExperimentalWarning')
  }
  return { command, env: extraEnv, args, version }
}

export interface PythonRuntime {
  /** The interpreter the program runs with */
  command: string
  /** The interpreter that has debugpy and runs its adapter: `command` itself, or another when that one has none */
  adapter: string
  debugpyVersion: string
}

/** Interpreters to try, best first: the configured one, the folder's virtualenv, then PATH. */
export function pythonCandidates(cwd: string | undefined, configured: string | undefined, env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string[] {
  const candidates: string[] = []
  if (configured) candidates.push(configured)
  if (env.VIRTUAL_ENV) candidates.push(platform === 'win32' ? join(env.VIRTUAL_ENV, 'Scripts', 'python.exe') : join(env.VIRTUAL_ENV, 'bin', 'python'))
  // The program's folder and its parents (up to 3 levels) may hold a .venv
  let dir = cwd
  for (let depth = 0; dir && depth < 4; depth++) {
    for (const venv of ['.venv', 'venv']) {
      candidates.push(platform === 'win32' ? join(dir, venv, 'Scripts', 'python.exe') : join(dir, venv, 'bin', 'python'))
    }
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  for (const name of platform === 'win32' ? ['python', 'py', 'python3'] : ['python3', 'python']) {
    const found = findOnPath(name, env, platform)
    if (found) candidates.push(found)
  }
  return [...new Set(candidates)].filter(candidate => candidate === configured || isFile(candidate))
}

/** Whether an interpreter is a virtual environment's: `pyvenv.cfg` is beside its `bin` or `Scripts` folder. */
function isVirtualEnvironment(command: string): boolean {
  return isFile(join(dirname(dirname(command)), 'pyvenv.cfg'))
}

/**
 * The program's Python and one that has debugpy, or a DebugSetupError saying what to install. A project's own virtual
 * environment rarely has debugpy, and needs none: the adapter of another Python brings it into the program (as an
 * editor's bundled copy does), so the program keeps the interpreter with its packages.
 */
export async function resolvePython(
  cwd: string | undefined,
  configured: string | undefined,
  run: RunProgram = runProgram,
  candidates: string[] = pythonCandidates(cwd, configured),
): Promise<PythonRuntime> {
  let firstWorking: string | null = null
  for (const command of candidates) {
    try {
      const out = await run(command, ['-c', 'import sys; print(sys.version_info[0]); import debugpy; print(debugpy.__version__)'])
      const [major, debugpyVersion] = out.trim().split(/\r?\n/)
      if (major === '3' && debugpyVersion) return { command: firstWorking ?? command, adapter: command, debugpyVersion: debugpyVersion.trim() }
    } catch (error) {
      // The launcher refused (RUN-13): no other interpreter would run either
      if (error instanceof DebugSetupError) throw error
      // An interpreter that runs but lacks debugpy fails with ModuleNotFoundError.
      const text = String((error as { stdout?: string }).stdout ?? '') + String((error as { stderr?: string }).stderr ?? '') + String(error)
      if (!firstWorking && !text.startsWith('2') && /ModuleNotFoundError|No module named/.test(text)) firstWorking = command
    }
  }
  if (firstWorking) {
    const install = `Python debugging needs debugpy, which is not installed for ${firstWorking}. Install it with: "${firstWorking}" -m pip install debugpy`
    if (isVirtualEnvironment(firstWorking)) throw new DebugSetupError(install)
    // A Python that a package manager owns (uv's in a cloud workspace, Debian's, Homebrew's) refuses pip: PEP 668
    const own = process.platform === 'win32' ? '.venv\\Scripts\\python.exe' : '.venv/bin/python'
    throw new DebugSetupError(`${install}. If this Python may not be changed, give the program one of its own, in its folder${cwd ? ` (${cwd})` : ''} or one above: "${firstWorking}" -m venv .venv, then ${own} -m pip install debugpy`)
  }
  throw new DebugSetupError('Python 3 was not found. Install Python 3, then install debugpy with: pip install debugpy')
}

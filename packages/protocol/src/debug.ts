/**
 * Run and Debug (issue #22): the renderer's view of a debug session in the desktop app.
 *
 * The main process speaks the Debug Adapter Protocol (DAP) to an adapter per language
 * (debugpy for Python, a built-in V8 Inspector adapter for Node) and reports a small,
 * adapter-neutral state to the renderer. Debug sessions are keyed by the chat session the
 * editor belongs to (or `default`), one at a time per key.
 */

/** Languages that can be debugged */
export type DebugAdapterType = 'node' | 'python'

/** A breakpoint the user set in a file (1-based line) */
export interface DebugSourceBreakpoint {
  line: number
  /** Expression that must be true for the breakpoint to stop */
  condition?: string
}

/** What to run: "Run current file", or an entry of `.vscode/launch.json` (a simple subset) */
export interface DebugLaunchConfig {
  name: string
  type: DebugAdapterType
  /** Absolute path of the script to run */
  program: string
  args?: string[]
  /** Folder to run in; defaults to the program's folder */
  cwd?: string
  env?: Record<string, string>
  /** Stop on the first line of the program */
  stopOnEntry?: boolean
  /** Interpreter or runtime to use (python executable, node binary) */
  runtimeExecutable?: string
  /** Extra runtime arguments (Node only) */
  runtimeArgs?: string[]
  /** Python: only step through the user's code (default true) */
  justMyCode?: boolean
}

export interface DebugStartRequest {
  config: DebugLaunchConfig
  /** Breakpoints by absolute file path */
  breakpoints: Record<string, DebugSourceBreakpoint[]>
}

export type DebugStatus = 'starting' | 'running' | 'stopped' | 'terminated'

export interface DebugStackFrame {
  id: number
  name: string
  /** Absolute file path, or null for code with no file (runtime internals) */
  path: string | null
  /** 1-based */
  line: number
  /** 1-based */
  column: number
}

/** The state of a key's debug session, pushed on every change */
export interface DebugSessionState {
  key: string
  status: DebugStatus
  config: DebugLaunchConfig | null
  /** Thread that stopped (when stopped) */
  threadId: number | null
  /** Why it stopped: breakpoint, step, pause, entry, exception… */
  stopReason?: string
  /** Call stack of the stopped thread, innermost first (empty unless stopped) */
  frames: DebugStackFrame[]
  exitCode?: number | null
  /** Why the session could not start or ended badly */
  error?: string
}

export interface DebugScope {
  name: string
  variablesReference: number
  /** Costly to fetch (e.g. globals): shown collapsed */
  expensive: boolean
}

export interface DebugVariable {
  name: string
  value: string
  type?: string
  /** > 0 when the variable has children */
  variablesReference: number
}

export interface DebugEvaluateResult {
  result: string
  type?: string
  variablesReference: number
}

export type DebugOutputCategory = 'stdout' | 'stderr' | 'console' | 'important'

export interface DebugOutput {
  category: DebugOutputCategory
  text: string
}

export type DebugStepCommand = 'continue' | 'next' | 'stepIn' | 'stepOut' | 'pause'

/** A breakpoint as the adapter placed it */
export interface DebugBreakpointResult {
  line: number
  verified: boolean
}

/** Launch configurations found for a folder (`.vscode/launch.json`) */
export interface DebugLaunchConfigsResult {
  configs: DebugLaunchConfig[]
  /** Names of launch.json's configurations that this debugger cannot start: another language, or an attach */
  skipped?: string[]
  /** launch.json exists but could not be read */
  error?: string
}

/** The debugger for a file, by extension: Node for JavaScript/TypeScript, debugpy for Python. */
export function debugTypeForPath(path: string): DebugAdapterType | null {
  if (/\.(js|mjs|cjs|ts|mts|cts)$/i.test(path)) return 'node'
  if (/\.pyw?$/i.test(path)) return 'python'
  return null
}

function fileName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path
}

function folderOf(path: string): string {
  const index = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  return index > 0 ? path.slice(0, index) : path
}

/** "Run current file": the launch configuration for a file, or null when it can't be debugged. */
export function runCurrentFileConfig(path: string): DebugLaunchConfig | null {
  const type = debugTypeForPath(path)
  if (!type) return null
  return { name: fileName(path), type, program: path, cwd: folderOf(path) }
}

/**
 * Fill in `${file}`, `${fileBasename}`, `${fileBasenameNoExtension}`, `${fileDirname}` and
 * `${fileExtname}` (launch.json variables naming the active editor's file).
 */
export function resolveFileVariables(config: DebugLaunchConfig, file: string | null): DebugLaunchConfig {
  const base = file ? fileName(file) : ''
  const ext = /\.[^.]*$/.exec(base)?.[0] ?? ''
  const sub = (value: string): string => value
    .replace(/\$\{fileBasenameNoExtension\}/g, ext ? base.slice(0, -ext.length) : base)
    .replace(/\$\{fileBasename\}/g, base)
    .replace(/\$\{fileDirname\}/g, file ? folderOf(file) : '')
    .replace(/\$\{fileExtname\}/g, ext)
    .replace(/\$\{file\}/g, file ?? '')
  const resolved: DebugLaunchConfig = { ...config, program: sub(config.program) }
  if (config.args) resolved.args = config.args.map(sub)
  if (config.cwd) resolved.cwd = sub(config.cwd)
  if (config.env) resolved.env = Object.fromEntries(Object.entries(config.env).map(([k, v]) => [k, sub(v)]))
  return resolved
}

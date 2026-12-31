/**
 * Finds the engine of this computer, or starts one (`process.ts`). A computer has one at a time: the desktop app's while the app runs, else
 * the terminal's own.
 */
import { spawn } from 'node:child_process'
import { closeSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { ENGINE_PROTOCOL, readEndpoint, type EngineEndpoint } from '@nexgile/server-core/bootstrap/engine-endpoint'
import { EXIT_ALREADY_RUNS } from './exit'
import { isAsking } from './key-store/asking'

export type EngineProblem = 'desktop-too-old' | 'program-too-old' | 'engine-too-old' | 'did-not-start' | 'no-answer'

export class EngineError extends Error {
  constructor(readonly problem: EngineProblem, message: string, readonly details?: string) {
    super(message)
    this.name = 'EngineError'
  }
}

/** The engine must be the same whichever terminal started it: the environment of a chat's shell comes with the chat (`terminalProgram:shell`). */
const ENGINE_ENV = new Set([
  'HOME', 'USER', 'LOGNAME', 'SHELL', 'PATH', 'LANG', 'LANGUAGE', 'TZ', 'TMPDIR', 'TEMP', 'TMP',
  'DISPLAY', 'WAYLAND_DISPLAY', 'DBUS_SESSION_BUS_ADDRESS', 'SSH_AUTH_SOCK',
  // By these the key store of the desktop is chosen, as the app does
  'DESKTOP_SESSION', 'GNOME_DESKTOP_SESSION_ID', 'KDE_FULL_SESSION', 'KDE_SESSION_VERSION',
  'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'ALL_PROXY', 'NODE_EXTRA_CA_CERTS', 'NODE_USE_SYSTEM_CA', 'SSL_CERT_FILE', 'SSL_CERT_DIR',
  'USERPROFILE', 'USERNAME', 'USERDOMAIN', 'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA', 'PROGRAMDATA', 'PROGRAMFILES', 'PROGRAMFILES(X86)', 'PROGRAMW6432',
  'SYSTEMROOT', 'SYSTEMDRIVE', 'WINDIR', 'COMSPEC', 'PATHEXT', 'OS', 'PROCESSOR_ARCHITECTURE', 'NUMBER_OF_PROCESSORS', 'PSMODULEPATH',
])

export function engineEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  return Object.fromEntries(Object.entries(env).filter((entry): entry is [string, string] => {
    const name = entry[0].toUpperCase()
    return entry[1] !== undefined && (ENGINE_ENV.has(name) || /^(LC_|XDG_|NEXGILE_)/.test(name))
  }))
}

/** The proxy that the person set in the app. The runtime takes it from the environment, and only when it starts. */
export function proxyOf(configDir: string): Record<string, string> {
  try {
    const { networkProxy: proxy } = JSON.parse(readFileSync(join(configDir, 'config.json'), 'utf8')) as { networkProxy?: { enabled?: boolean; httpProxy?: string; httpsProxy?: string; noProxy?: string } }
    if (!proxy?.enabled) return {}
    const given = { HTTP_PROXY: proxy.httpProxy, HTTPS_PROXY: proxy.httpsProxy, NO_PROXY: proxy.noProxy }
    return Object.fromEntries(Object.entries(given).flatMap(([name, value]) => (value ? [[name, value], [name.toLowerCase(), value]] : [])))
  } catch {
    return {}
  }
}

export interface Launch {
  command: string
  args: string[]
  env: Record<string, string>
}

/** The program as it was installed: `bin/nexgile` with `lib/` beside its folder. Null in a checkout. */
export function installedLib(program = process.execPath): string | null {
  try {
    const lib = resolve(dirname(realpathSync(program)), '..', 'lib')
    return statSync(join(lib, 'engine.js')).isFile() ? lib : null
  } catch {
    return null
  }
}

function launchOf(lib: string | null): Launch {
  if (lib) {
    // The program carries the runtime, which runs the engine as well
    return {
      command: process.execPath,
      args: [join(lib, 'engine.js')],
      env: { BUN_BE_BUN: '1', NEXGILE_APP_ROOT: lib, NEXGILE_RESOURCES_PATH: join(lib, 'resources'), NEXGILE_BUNDLED_ASSETS_ROOT: lib, NEXGILE_IS_PACKAGED: 'true' },
    }
  }
  const root = resolve(import.meta.dir, '..', '..', '..', '..')
  return { command: process.execPath, args: ['run', join(import.meta.dir, 'process.ts')], env: { NEXGILE_APP_ROOT: root } }
}

const LOG_LIMIT = 5 * 1024 * 1024

export const engineLog = (configDir: string): string => join(configDir, 'logs', 'terminal-engine.log')

function openLog(configDir: string): number {
  const file = engineLog(configDir)
  mkdirSync(dirname(file), { recursive: true })
  try {
    if (statSync(file).size > LOG_LIMIT) renameSync(file, `${file}.old`)
  } catch { /* the first one */ }
  return openSync(file, 'a', 0o600)
}

/** The last lines that the engine wrote since `from`, for a person whose engine did not start. */
function logTail(configDir: string, from: number): string {
  try {
    return readFileSync(engineLog(configDir)).subarray(from).toString('utf8').trim().split('\n').slice(-12).join('\n')
  } catch {
    return ''
  }
}

export interface StartOptions {
  configDir: string
  /** The engine of the program itself; tests and the packages have another way to it. */
  launch?: Launch
  timeoutMs?: number
  /** An engine is being started (it takes some seconds): once at most. */
  onStart?: () => void
  /** The system asks the person whether the engine may read the saved keys: once at most. */
  onAsking?: () => void
  signal?: AbortSignal
  /** This one was called and does not answer: its process is gone and another one has its number, or it hangs. */
  isSilent?: (at: EngineEndpoint) => boolean
}

const pause = (ms: number) => new Promise<void>((done) => { setTimeout(done, ms) })

function speaksOurs(at: EngineEndpoint): EngineEndpoint {
  if (at.protocol === ENGINE_PROTOCOL) return at
  if (at.protocol > ENGINE_PROTOCOL) throw new EngineError('program-too-old', `This program is older than the ${at.kind === 'desktop' ? 'desktop app' : 'engine'} that runs (${at.version}). Update it with: nexgile update`)
  throw new EngineError(at.kind === 'desktop' ? 'desktop-too-old' : 'engine-too-old',
    at.kind === 'desktop' ? `The desktop app that runs (${at.version}) is older than this program. Update it, or quit it and try again.`
      : `An older version of this program still works (${at.version}). Close it and try again.`)
}

/** Where the engine answers. Starts one where none runs, and waits for one that starts or ends at this moment. */
export async function openEngine({ configDir, launch = launchOf(installedLib()), timeoutMs = 60_000, onStart, onAsking, signal, isSilent }: StartOptions): Promise<EngineEndpoint> {
  let until = Date.now() + timeoutMs
  let child: { exit: number | null } | null = null
  let isLockedSince: number | null = null
  let logFrom = 0
  for (;;) {
    signal?.throwIfAborted()
    const at = readEndpoint(configDir)
    const silent = at && isSilent?.(at) ? at : null
    if (at && !silent) return speaksOurs(at)
    if (isAsking(configDir)) {
      onAsking?.()
      onAsking = undefined
      until = Date.now() + timeoutMs
      isLockedSince = null
    }
    if (child?.exit === EXIT_ALREADY_RUNS) {
      // Somebody holds the lock and says nothing about where: another engine that starts or ends, or an app from before this program
      isLockedSince ??= Date.now()
      if (Date.now() - isLockedSince > 20_000) {
        if (silent) throw new EngineError('no-answer', `The ${silent.kind === 'desktop' ? 'desktop app' : 'engine'} runs (process ${silent.pid}), but it does not answer. End it and try again.`)
        throw new EngineError('desktop-too-old', 'The desktop app runs, but this version of it does not work together with the terminal. Update the app, or quit it and try again.')
      }
      child = null
      await pause(500)
      continue
    }
    if (child && child.exit !== null) throw new EngineError('did-not-start', 'The engine did not start.', logTail(configDir, logFrom))
    if (!child) {
      onStart?.()
      onStart = undefined
      const log = openLog(configDir)
      logFrom = statSync(engineLog(configDir)).size
      const started: { exit: number | null } = { exit: null }
      child = started
      // Of its own: it outlives this terminal while another one uses it, and a Ctrl+C here is not for it
      const engine = spawn(launch.command, launch.args, {
        cwd: homeOr(configDir),
        detached: true,
        windowsHide: true,
        stdio: ['ignore', log, log],
        env: { ...engineEnv(process.env), ...proxyOf(configDir), ...launch.env, NEXGILE_CONFIG_DIR: configDir },
      })
      engine.once('error', () => { started.exit = 1 })
      engine.once('exit', (code) => { started.exit = code ?? 1 })
      engine.unref()
      closeSync(log)
    }
    if (Date.now() > until) throw new EngineError('no-answer', 'The engine did not answer in time.', logTail(configDir, logFrom))
    await pause(25)
  }
}

/** Not the project's folder: on Windows it could not be deleted while the engine runs. */
function homeOr(configDir: string): string {
  try {
    return statSync(homedir()).isDirectory() ? homedir() : configDir
  } catch {
    return configDir
  }
}

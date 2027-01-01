/**
 * A command that a chat in the cloud asked for and the person here said yes to (CLI-7). It runs in the sandbox of the app, narrower than a command of a chat of this
 * computer: of the home folder it sees only the picked folders and the programs on the person's path, it writes only where the person allowed it, and of the
 * variables of the app it gets the ones that a program needs to start. Where this computer has no sandbox the person is told so with the question.
 */
import { spawn } from 'node:child_process'
import { existsSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname } from 'node:path'
import type { ComputerSaid } from '@nexgile/platform-client/computer-line'
import { getSandboxSettings } from '@nexgile/shared/config/storage'
import { SandboxUnavailableError, SessionSandbox } from '@nexgile/shared/sandbox'
import { profileCommand } from '../terminal/dev-servers'
import { ComputerRefusal, type SharedFolder } from './files'
import { isIn } from './paths'

type Ran = Extract<ComputerSaid, { did: 'run' }>
type Sandbox = Pick<SessionSandbox, 'wrapSpawn' | 'getStatus' | 'dispose'>

export interface LocalCommandsOptions {
  folders: readonly SharedFolder[]
  home?: string
  /** For tests. */
  sandbox?: Sandbox
  log(message: string): void
}

const KEPT_AT_START = 40_000
const KEPT_AT_END = 150_000
const PASSED = new Set([
  'PATH', 'HOME', 'USER', 'LOGNAME', 'LANG', 'LANGUAGE', 'TZ', 'TERM', 'SHELL', 'TMPDIR', 'TEMP', 'TMP', 'USERPROFILE', 'USERNAME', 'SYSTEMROOT', 'SYSTEMDRIVE', 'WINDIR', 'COMSPEC', 'PATHEXT', 'PROGRAMFILES', 'PROGRAMFILES(X86)', 'PROGRAMW6432',
  'PROGRAMDATA', 'COMMONPROGRAMFILES', 'APPDATA', 'LOCALAPPDATA', 'HOMEDRIVE', 'HOMEPATH', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS', 'PSMODULEPATH', 'JAVA_HOME',
])

export function commandEnv(base: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [name, value] of Object.entries(base)) if (value !== undefined && (PASSED.has(name.toUpperCase()) || name.startsWith('LC_'))) env[name] = value
  return { ...env, TERM: 'dumb', NO_COLOR: '1', ...(env.LANG || env.LC_ALL || process.platform === 'win32' ? {} : { LANG: process.platform === 'linux' ? 'C.UTF-8' : 'en_US.UTF-8' }) }
}

/** Programs of the person that lie in the home folder: `~/.nvm/versions/node/v24/bin` needs what is beside it. */
export function toolFolders(path: string | undefined, home: string): string[] {
  const found = new Set<string>()
  for (const one of (path ?? '').split(delimiter)) {
    if (!one || !isIn(one, home, process.platform) || one === home || !existsSync(one)) continue
    const around = dirname(one)
    // `~/bin` and `~/.local/bin` have the person's own things beside them
    found.add(/[\\/]bin$/.test(one) && around !== home && !/[\\/]\.local$/.test(around) ? around : one)
  }
  return [...found]
}

export class LocalCommands {
  private readonly sandbox: Sandbox
  private readonly home: string

  constructor(private readonly o: LocalCommandsOptions) {
    this.home = realpathSync.native(o.home ?? homedir())
    this.sandbox = o.sandbox ?? new SessionSandbox({
      sessionId: 'folder', homeDir: this.home, rulesOf: false, hasCaches: false, loadSettings: () => ({ ...getSandboxSettings(), enabled: true }), log: o.log,
      additionalDirectories: () => o.folders.filter((one) => one.write).map((one) => one.real), extraHiddenPaths: () => [this.home], extraBinds: () => [],
    })
  }

  /** Whether commands are kept to the picked folders on this computer. Asked before the person is. */
  async isSandboxed(): Promise<boolean> {
    const status = await this.sandbox.getStatus()
    if (!status.active && status.refusing) throw new ComputerRefusal('no_sandbox', 'The settings of the app on the computer run commands only in a sandbox, and this computer has none.')
    return status.active
  }

  async run(command: string, folder: { real: string; folder: SharedFolder }, seconds: number, signal: AbortSignal): Promise<Ran> {
    const cwd = folder.real
    const env = commandEnv()
    let plan: { file: string; args: string[]; env: Record<string, string>; sandboxed: boolean }
    try {
      plan = await this.sandbox.wrapSpawn(process.platform === 'darwin' ? '/bin/bash' : 'bash', ['-c', command], cwd, {
        cwdReadOnly: true, readable: [...this.o.folders.map((one) => one.real), ...toolFolders(env.PATH, this.home)],
      })
    } catch (error) {
      if (error instanceof SandboxUnavailableError) throw new ComputerRefusal('no_sandbox', error.message)
      throw error
    }
    if (!plan.sandboxed) plan = { ...profileCommand(command, null), sandboxed: false }
    signal.throwIfAborted()
    return this.spawned(plan, cwd, { ...env, ...plan.env }, seconds, signal)
  }

  private spawned(plan: { file: string; args: string[]; sandboxed: boolean }, cwd: string, env: Record<string, string>, seconds: number, signal: AbortSignal): Promise<Ran> {
    return new Promise((resolve, reject) => {
      const began = performance.now()
      const output = new Output()
      let isTimedOut = false
      const child = spawn(plan.file, plan.args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, detached: process.platform !== 'win32' })
      const end = () => endTree(child.pid)
      const timer = setTimeout(() => {
        isTimedOut = true
        end()
      }, seconds * 1_000)
      const over = () => {
        clearTimeout(timer)
        signal.removeEventListener('abort', end)
      }
      signal.addEventListener('abort', end, { once: true })
      child.stdout.on('data', (chunk: Buffer) => output.add(chunk))
      child.stderr.on('data', (chunk: Buffer) => output.add(chunk))
      child.once('error', (error) => {
        over()
        reject(new ComputerRefusal('failed', `The command could not be started: ${(error as NodeJS.ErrnoException).code ?? error.message}`))
      })
      // what it left running in the background keeps the output open: that ends with it
      child.once('exit', () => setTimeout(end, 200).unref())
      child.once('close', (code) => {
        over()
        if (signal.aborted) return reject(signal.reason instanceof Error ? signal.reason : new Error('stopped'))
        resolve({ did: 'run', exitCode: isTimedOut ? null : code, ...output.said(), ms: Math.round(performance.now() - began), isSandboxed: plan.sandboxed, isTimedOut })
      })
      if (signal.aborted) end()
    })
  }

  async close(): Promise<void> {
    await this.sandbox.dispose()
  }
}

/** The command with all that it started. */
export function endTree(pid: number | undefined): void {
  if (!pid) return
  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).once('error', () => {})
    return
  }
  try {
    process.kill(-pid, 'SIGKILL')
  } catch {
    // it is over
  }
}

/** The beginning and the end of what a command wrote. */
class Output {
  private start = ''
  private rest = ''
  private left = 0
  private readonly decoder = new TextDecoder()

  add(chunk: Buffer): void {
    let text = this.decoder.decode(chunk, { stream: true })
    if (this.start.length < KEPT_AT_START) {
      const room = KEPT_AT_START - this.start.length
      this.start += text.slice(0, room)
      text = text.slice(room)
    }
    this.rest += text
    if (this.rest.length > 2 * KEPT_AT_END) this.cut()
  }

  private cut(): void {
    this.left += Math.max(0, this.rest.length - KEPT_AT_END)
    this.rest = this.rest.slice(-KEPT_AT_END)
  }

  said(): { output: string; isCut: boolean } {
    this.cut()
    return { output: this.left > 0 ? `${this.start}\n[${this.left} characters left out]\n${this.rest}` : this.start + this.rest, isCut: this.left > 0 }
  }
}

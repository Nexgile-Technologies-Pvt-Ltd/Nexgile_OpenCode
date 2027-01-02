/**
 * One run of Docker's engine (MCH-5): the program `nexgile-engine machine` (apps/cloud-runner/engine), started like a command
 * of the workspace, in a sandbox of its own. It gets its settings as the first line of its input and says what happens in
 * lines of its output (machine.go).
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { createInterface } from 'node:readline'
import type { CommandLauncher } from '@nexgile/shared/sandbox/command-launcher'

/** What `machine` reads. */
export interface EngineSettings {
  kernel: string
  disk: string
  diskMiB: number
  memoryMiB: number
  cpus: number
  proxy: string
  sockets: string
  ports: string
  certificates?: string
}

export interface EngineUsage {
  containers: number
  diskUsed: number
  diskTotal: number
  memoryUsed: number
  memoryTotal: number
}

export interface EngineEvents {
  ports(ports: number[]): void
  usage(usage: EngineUsage): void
  /** The workspace's gateway refused a host. */
  refused(host: { host: string; port: number; status: number; reason?: string }): void
  /** After it was ready: it ended by itself, with the reason in words, and what the machine said last. */
  ended(why: string, lastWords: string): void
}

type Told = { event: string; ports?: number[]; usage?: EngineUsage; refused?: Parameters<EngineEvents['refused']>[0]; failed?: string; ms?: number }

export interface EngineOptions {
  launch: CommandLauncher
  program: string
  settings: EngineSettings
  /** What containers may write besides the engine's own folders, and what stays read-only in it. */
  writable: string[]
  readable: string[]
  /** The process cap of the engine with all containers; null: the commands' own. */
  nproc: number | null
  events: EngineEvents
  startLimitMs?: number
}

const START_LIMIT_MS = 90_000
/** How long a container has to end by itself, as `docker stop` gives it. */
export const STOP_SECONDS = 10
const STOP_AFTER_MS = 8_000
/** The purpose's sandbox is kept for the next start under this name. */
const SANDBOX_NAME = 'docker'

const LAST_WORDS = 2_000
/** Killed from outside: nobody does that but the kernel. `engine/machine.go` has the same sentence. */
export const NO_MEMORY_LEFT = 'most likely the workspace had no memory left'

export class EngineFailed extends Error {
  constructor(why: string, readonly lastWords: string) {
    super(why)
  }
}

/** The first line is a sentence of ours; the lines of a kernel that ended say nothing to a person. */
export function whyEnded(text: string): string {
  const [first = ''] = text.trim().split('\n')
  return first.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').trim().slice(0, 500)
}

/** What follows the sentence: how the kernel's process ended and its last lines, for the runner's log. */
export function lastWords(text: string): string {
  const [, ...rest] = text.trim().split('\n')
  return rest.join('\n').replace(/[^\P{C}\n\t]+/gu, '').trim().slice(-LAST_WORDS)
}

export class EngineProcess {
  private stopping = false
  private readonly gone: Promise<void>

  private constructor(private readonly child: ChildProcess, readonly startedInMs: number) {
    this.gone = new Promise(resolve => {
      if (child.exitCode !== null || child.signalCode !== null) resolve()
      child.once('exit', () => resolve())
    })
  }

  /** Resolves when Docker answers; throws with the reason when it does not. */
  static async start(options: EngineOptions): Promise<EngineProcess> {
    const { settings, events } = options
    const capped = options.nproc === null ? [] : ['/usr/bin/prlimit', `--nproc=${options.nproc}:${options.nproc}`]
    const [command, ...args] = [...capped, options.program, 'machine']
    const plan = await options.launch({
      command: command!, args, purpose: 'engine', sessionId: SANDBOX_NAME, cwd: '/', cwdReadOnly: true, devServers: true,
      writable: options.writable, readable: options.readable,
      env: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', HOME: '/tmp', LANG: 'C.UTF-8' },
    })
    const child = spawn(plan.file, plan.args, { env: plan.env, stdio: ['pipe', 'pipe', 'pipe'] })
    return new Promise((resolve, reject) => {
      let engine: EngineProcess | null = null
      let failed = ''
      let said = ''
      const timer = setTimeout(() => fail('Docker did not start in time.'), options.startLimitMs ?? START_LIMIT_MS)
      const fail = (why: string) => {
        clearTimeout(timer)
        child.kill('SIGKILL')
        if (engine) return
        reject(new EngineFailed(why, lastWords(failed)))
      }
      child.once('error', error => fail(error.message))
      child.stdin!.on('error', () => undefined)
      child.stderr!.on('data', (chunk: Buffer) => { said = (said + chunk.toString()).slice(-4_000) })
      createInterface({ input: child.stdout! }).on('line', (line) => {
        let told: Told
        try {
          told = JSON.parse(line) as Told
        } catch {
          return
        }
        if (told.event === 'ready' && !engine) {
          clearTimeout(timer)
          engine = new EngineProcess(child, told.ms ?? 0)
          resolve(engine)
        } else if (told.event === 'ports' && told.ports) events.ports(told.ports)
        else if (told.event === 'usage' && told.usage) events.usage(told.usage)
        else if (told.event === 'refused' && told.refused) events.refused(told.refused)
        else if (told.event === 'failed') failed = told.failed ?? ''
      })
      child.once('close', (code, signal) => {
        const why = whyEnded(failed) || whyEnded(said.replace(/^nexgile-engine: /, '')) || (signal === 'SIGKILL' || code === 137 ? NO_MEMORY_LEFT : signal ? `it was ended by ${signal}` : `exit ${code}`)
        if (!engine) return fail(why)
        if (!engine.stopping) events.ended(why, lastWords(failed))
      })
      child.stdin!.write(`${JSON.stringify(settings)}\n`)
    })
  }

  /** Ends the containers and Docker, with everything written to the disk. */
  async stop(seconds = STOP_SECONDS): Promise<void> {
    if (!this.stopping) {
      this.stopping = true
      this.child.stdin!.write(`${JSON.stringify({ stop: seconds })}\n`)
    }
    const timer = setTimeout(() => this.child.kill('SIGKILL'), seconds * 1_000 + STOP_AFTER_MS)
    await this.gone
    clearTimeout(timer)
  }

  /** At once: for a disk that is deleted anyway. */
  async kill(): Promise<void> {
    this.stopping = true
    this.child.kill('SIGKILL')
    await this.gone
  }
}

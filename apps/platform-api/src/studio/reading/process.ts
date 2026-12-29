/**
 * A process that works for a `createThreadRunner` like a worker thread, for tasks whose memory nobody can foresee (#1661). All threads share
 * the memory of the service, and nothing can hold one of them to a limit: a package of 3 MB, read and checked, needed 1.4 GB. A process is
 * ended alone when it takes more than its task may, or when the machine has nothing left, and the service goes on.
 *
 * It starts with its first task, stays for the next one, and ends when nobody needs it for a while: to start one takes longer than most
 * tasks. It knows nothing of the service: its environment is empty.
 */
import { writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { residentBytes } from '../../knowledge/converter-process.ts'
import { freeMemoryBytes } from '@nexgile/text-vectors/memory'
import { TOO_MUCH, type RunnerWorker } from '../../specs/checks/runner.ts'

const MB = 1024 * 1024
const LOOK_MS = 100
/** So much of the machine stays free for the service. */
const KEPT_FREE = 200 * MB
/** One that has less than this is not what fills the machine. */
const LITTLE = 300 * MB
/** With more than this it does not stay for the next task: another one starts with nothing. */
const STAYS_WITH = 350 * MB
/** Right after its answer it still has what it needs no more. It has so long to tidy up (`child.ts`), unless it has more than twice as much. */
const TIDIES_MS = 1_000
const STAYS_MS = 60_000
/** So many stay at the same time. */
const MOST_IDLE = 2

export interface OwnProcessOptions {
  /** The program. Each message it gets has an `id`, which comes back with the answer. */
  child: URL
  /** How many bytes it may have in memory while it does this. Only Linux tells how many it has. */
  mostMemory(request: unknown): number
  /** For a test: what the machine has left, how long an idle one stays, and with how much. */
  free?: () => number
  staysMs?: number
  staysWith?: number
}

/** Those that work now, and those that wait for the next task. They share one machine. */
const atWork = new Set<OwnProcess>()
const idle = new Set<OwnProcess>()
let looking = false

async function look(): Promise<void> {
  if (looking) return
  looking = true
  while (atWork.size > 0) {
    const used = await Promise.all([...atWork].map(async (one) => ({ one, bytes: await one.bytes() })))
    for (const { one, bytes } of used) if (bytes > one.most) one.stop(TOO_MUCH)
    const [largest] = used.filter(({ one, bytes }) => atWork.has(one) && bytes > LITTLE).sort((a, b) => b.bytes - a.bytes)
    if (largest && largest.one.free() < KEPT_FREE) {
      const gone = idle.size > 0 ? [...idle] : [largest.one]
      const over = gone.map((one) => one.over)
      if (idle.size > 0) for (const one of gone) one.terminate()
      // who is alone and still fills the machine will never fit; who is not can be lucky a moment later
      else largest.one.stop(atWork.size === 1 ? TOO_MUCH : 'no room')
      // the memory is free only when they are gone, and until then the next one would be ended for it too
      await Promise.race([Promise.all(over), Bun.sleep(1_000)])
    }
    await Bun.sleep(LOOK_MS)
  }
  looking = false
}

export class OwnProcess implements RunnerWorker {
  onmessage: ((event: MessageEvent) => void) | null = null
  onerror: ((event: ErrorEvent) => void) | null = null
  /** What the task of now may take. */
  most = 0
  readonly free: () => number
  private child: Bun.Subprocess | null = null
  private rest: ReturnType<typeof setTimeout> | null = null

  constructor(private readonly options: OwnProcessOptions) {
    this.free = options.free ?? freeMemoryBytes
  }

  postMessage(request: unknown): void {
    this.endRest()
    this.most = this.options.mostMemory(request)
    this.child ??= this.start()
    this.child.send(request)
    atWork.add(this)
    void look()
  }

  terminate(): void {
    this.end()
  }

  get isWarm(): boolean {
    return this.child !== null
  }

  /** In memory now. 0: it is gone, or nobody tells it. */
  async bytes(): Promise<number> {
    return this.child ? ((await residentBytes(this.child.pid)) ?? 0) : 0
  }

  /** When it is gone. */
  get over(): Promise<unknown> {
    return this.child?.exited ?? Promise.resolve()
  }

  /** Ends it in the middle of a task, which fails for this reason. */
  stop(why: string): void {
    if (!atWork.has(this)) return
    this.end()
    this.onerror?.(new ErrorEvent('error', { message: why }))
  }

  private start(): Bun.Subprocess {
    const file = fileURLToPath(this.options.child)
    const child = Bun.spawn([process.execPath, file], {
      // away from the settings of the service for Bun
      cwd: dirname(file),
      env: { BUN_RUNTIME_TRANSPILER_CACHE_PATH: '0', ...(process.env.SystemRoot && { SystemRoot: process.env.SystemRoot }) },
      stdio: ['ignore', 'ignore', 'ignore'],
      serialization: 'advanced',
      windowsHide: true,
      ipc: (answer) => void this.answered(answer),
      onExit: (gone, _code, signal) => {
        if (this.child !== gone) return
        this.child = null
        // nobody here has ended it. The system does that when the machine has no memory left
        this.stop(signal === 9 ? (atWork.size === 1 ? TOO_MUCH : 'no room') : 'it has ended by itself')
      },
    })
    // it never keeps the service running
    child.unref()
    // the system ends this one first, and not the service. Other systems have no such file
    void writeFile(`/proc/${child.pid}/oom_score_adj`, '1000').catch(() => {})
    return child
  }

  private async answered(answer: unknown): Promise<void> {
    atWork.delete(this)
    const { child } = this
    const bytes = await this.bytes()
    // it was ended meanwhile, and nobody waits for this any more
    if (child === null || this.child !== child) return
    const { staysMs = STAYS_MS, staysWith = STAYS_WITH } = this.options
    if (idle.size >= MOST_IDLE || bytes > 2 * staysWith) this.end()
    else if (bytes <= staysWith) this.restFor(staysMs)
    else this.restFor(TIDIES_MS, async () => (await this.bytes()) <= staysWith && staysMs)
    // the next task comes with this
    this.onmessage?.(new MessageEvent('message', { data: answer }))
  }

  /** Waits for the next task and then ends, or goes on waiting for as long as `after` says. */
  private restFor(ms: number, after?: () => Promise<number | false>): void {
    idle.add(this)
    const rest = setTimeout(async () => {
      const more = (await after?.()) ?? false
      // it got a task meanwhile, or it was ended
      if (this.rest !== rest) return
      if (more === false) this.end()
      else this.restFor(more)
    }, ms)
    rest.unref()
    this.rest = rest
  }

  private endRest(): void {
    if (this.rest) clearTimeout(this.rest)
    this.rest = null
    idle.delete(this)
  }

  private end(): void {
    this.endRest()
    const { child } = this
    this.child = null
    atWork.delete(this)
    child?.kill('SIGKILL')
  }
}

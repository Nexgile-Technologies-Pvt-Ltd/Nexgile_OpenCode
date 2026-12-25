/**
 * The page's side of the check that runs beside it (STU-6, `check-worker.ts`): the check that a release has to pass, for the files as they
 * stand in the editor. Typing never waits for it.
 *
 * One run at a time, and the newest files win: what is asked for while a run is going waits, and a later ask takes its place. Only the files
 * that changed since the last run are handed over. A run that fails or takes too long ends the worker, and the next ask starts a new one.
 */
import type { Finding } from '@nexgile/agent-spec/check'
import type { PackageFiles } from '@nexgile/agent-spec/files'

/** The largest package that the format allows takes less. */
const LIMIT_MS = 30_000

export interface CheckRequest {
  id: number
  /** The worker forgets the files it has. */
  isNew: boolean
  set: [path: string, bytes: Uint8Array][]
  gone: string[]
}
export interface CheckAnswer {
  /** Sorted by file and line. At most `MOST_ANSWERED`: `errors` and `warnings` count those too that are left out. */
  findings: readonly Finding[]
  errors: number
  warnings: number
}
export type CheckReply = { id: number; ok: true; answer: CheckAnswer } | { id: number; ok: false }

export interface WorkerLike {
  onmessage: ((event: { data: CheckReply }) => void) | null
  onerror: ((event: unknown) => void) | null
  postMessage(message: CheckRequest): void
  terminate(): void
}
const startWorker = (): WorkerLike => new Worker(new URL('./check-worker.ts', import.meta.url), { type: 'module', name: 'studio-check' }) as unknown as WorkerLike

/** The check stopped: it failed, took too long, or this browser starts no worker. */
export class CheckStopped extends Error {
  override readonly name = 'CheckStopped'
}

interface Ask {
  files: PackageFiles
  resolve(answer: CheckAnswer | null): void
  reject(error: Error): void
}

export class CheckClient {
  private worker: WorkerLike | null = null
  /** What the worker has. */
  private sent: PackageFiles = new Map()
  private last: { files: PackageFiles; promise: Promise<CheckAnswer | null> } | null = null
  private running: (Ask & { id: number; timer: ReturnType<typeof setTimeout> }) | null = null
  private waiting: Ask | null = null
  private id = 0
  private isClosed = false

  constructor(private readonly start: () => WorkerLike = startWorker, private readonly limitMs = LIMIT_MS) {}

  /** What is wrong with these files. Null: newer files were asked for before the run began. The same files are checked once. */
  run(files: PackageFiles): Promise<CheckAnswer | null> {
    if (this.last?.files === files) return this.last.promise
    let ask!: Ask
    const promise = new Promise<CheckAnswer | null>((resolve, reject) => { ask = { files, resolve, reject } })
    this.last = { files, promise }
    this.waiting?.resolve(null)
    this.waiting = ask
    this.pump()
    return promise
  }

  close(): void {
    this.isClosed = true
    this.stop()
    this.running?.resolve(null)
    this.waiting?.resolve(null)
    this.running = this.waiting = this.last = null
  }

  private pump(): void {
    if (this.running || !this.waiting || this.isClosed) return
    const ask = this.waiting
    this.waiting = null
    const isNew = this.worker === null
    try {
      this.worker ??= this.listen(this.start())
    } catch {
      this.last = null
      return ask.reject(new CheckStopped('This browser starts no worker.'))
    }
    const { sent } = this
    const id = ++this.id
    const set = [...ask.files].filter(([path, bytes]) => isNew || sent.get(path) !== bytes)
    const gone = isNew ? [] : [...sent.keys()].filter((path) => !ask.files.has(path))
    this.sent = ask.files
    this.running = { ...ask, id, timer: setTimeout(() => this.fail('The check took too long.'), this.limitMs) }
    this.worker.postMessage({ id, isNew, set, gone })
  }

  private listen(worker: WorkerLike): WorkerLike {
    worker.onmessage = ({ data }) => {
      const { running } = this
      if (data.id !== running?.id) return
      if (!data.ok) return this.fail('The check failed.')
      clearTimeout(running.timer)
      this.running = null
      running.resolve(data.answer)
      this.pump()
    }
    worker.onerror = () => this.fail('The check failed.')
    return worker
  }

  private fail(why: string): void {
    this.stop()
    const { running } = this
    this.running = null
    // The same files may be asked for again
    if (this.last?.files === running?.files) this.last = null
    running?.reject(new CheckStopped(why))
    this.pump()
  }

  private stop(): void {
    if (this.running) clearTimeout(this.running.timer)
    if (!this.worker) return
    this.worker.onmessage = this.worker.onerror = null
    this.worker.terminate()
    this.worker = null
  }
}

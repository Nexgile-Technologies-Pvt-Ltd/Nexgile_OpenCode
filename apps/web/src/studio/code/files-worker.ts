/**
 * The page's side of a worker that knows the files of a package (STU-6): the check (`check-worker.ts`) and the hints (`hints-worker.ts`) of
 * the code editor. Typing never waits for them.
 *
 * One run at a time, and the newest wins: what is asked for while a run is going waits, and a later ask takes its place. Only the files
 * that changed since the last run are handed over. A run that fails or takes too long ends the worker, and the next ask starts a new one.
 *
 * One ask takes nobody's place: that of a pointer that rests somewhere (`givesWay`), because it is repeated by itself and would keep the
 * answer from whoever pressed a key and waits for it.
 */
import type { PackageFiles } from '@nexgile/agent-spec/files'

export interface FilesRequest<Question> {
  id: number
  /** The worker forgets the files it has. */
  isNew: boolean
  set: [path: string, bytes: Uint8Array][]
  gone: string[]
  question: Question
}
export type FilesReply<Answer> = { id: number; ok: true; answer: Answer } | { id: number; ok: false }

export interface WorkerLike<Question, Answer> {
  onmessage: ((event: { data: FilesReply<Answer> }) => void) | null
  onerror: ((event: unknown) => void) | null
  postMessage(message: FilesRequest<Question>): void
  terminate(): void
}

/** The worker stopped: it failed, took too long, or this browser starts none. */
export class WorkerStopped extends Error {
  override readonly name = 'WorkerStopped'

  /** `isMissing`: its code did not come. The network was away for a moment, or a release took the file away. */
  constructor(message: string, readonly isMissing = false) {
    super(message)
  }
}

interface Ask<Question, Answer> {
  files: PackageFiles
  question: Question
  givesWay: boolean
  resolve(answer: Answer | null): void
  reject(error: Error): void
}

export class FilesWorker<Question, Answer> {
  private worker: WorkerLike<Question, Answer> | null = null
  /** What the worker has. */
  private sent: PackageFiles = new Map()
  private last: { files: PackageFiles; question: Question; promise: Promise<Answer | null> } | null = null
  private running: (Ask<Question, Answer> & { id: number; timer: ReturnType<typeof setTimeout> }) | null = null
  private waiting: Ask<Question, Answer> | null = null
  private id = 0
  private isClosed = false

  constructor(private readonly start: () => WorkerLike<Question, Answer>, private readonly limitMs: number) {}

  /** Null: this run never began, because something newer took its place or something more urgent waits. The same question about the same files is asked once. */
  run(files: PackageFiles, question: Question, givesWay = false): Promise<Answer | null> {
    if (this.last?.files === files && this.last.question === question) return this.last.promise
    if (givesWay && this.waiting && !this.waiting.givesWay) return Promise.resolve(null)
    let ask!: Ask<Question, Answer>
    const promise = new Promise<Answer | null>((resolve, reject) => { ask = { files, question, givesWay, resolve, reject } })
    this.last = { files, question, promise }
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
      return ask.reject(new WorkerStopped('This browser starts no worker.'))
    }
    const { sent } = this
    const id = ++this.id
    const set = [...ask.files].filter(([path, bytes]) => isNew || sent.get(path) !== bytes)
    const gone = isNew ? [] : [...sent.keys()].filter((path) => !ask.files.has(path))
    this.sent = ask.files
    this.running = { ...ask, id, timer: setTimeout(() => this.fail('The worker took too long.'), this.limitMs) }
    this.worker.postMessage({ id, isNew, set, gone, question: ask.question })
  }

  private listen(worker: WorkerLike<Question, Answer>): WorkerLike<Question, Answer> {
    worker.onmessage = ({ data }) => {
      const { running } = this
      if (data.id !== running?.id) return
      if (!data.ok) return this.fail('The worker failed.')
      clearTimeout(running.timer)
      this.running = null
      running.resolve(data.answer)
      this.pump()
    }
    // an error in its code has a message, and a worker whose code did not come has none
    worker.onerror = (event) => this.fail('The worker failed.', typeof (event as { message?: unknown } | null)?.message !== 'string')
    return worker
  }

  private fail(why: string, isMissing = false): void {
    this.stop()
    const { running } = this
    this.running = null
    // The same may be asked again
    if (this.last?.files === running?.files && this.last?.question === running?.question) this.last = null
    running?.reject(new WorkerStopped(why, isMissing))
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

// --- In the worker ----------------------------------------------------------------------------------------------------------------------

export function filesAfter(before: PackageFiles, { isNew, set, gone }: Pick<FilesRequest<unknown>, 'isNew' | 'set' | 'gone'>): PackageFiles {
  const files = new Map(isNew ? [] : before)
  for (const path of gone) files.delete(path)
  for (const [path, bytes] of set) files.set(path, bytes)
  return files
}

/** Called once by the program of a worker. */
export function answerQuestions<Question, Answer>(answer: (files: PackageFiles, question: Question) => Answer | Promise<Answer>): void {
  const scope = self as unknown as { onmessage: ((event: { data: FilesRequest<Question> }) => void) | null; postMessage(reply: FilesReply<Answer>): void }
  let files: PackageFiles = new Map()
  scope.onmessage = async ({ data }) => {
    try {
      files = filesAfter(files, data)
      scope.postMessage({ id: data.id, ok: true, answer: await answer(files, data.question) })
    } catch {
      scope.postMessage({ id: data.id, ok: false })
    }
  }
}

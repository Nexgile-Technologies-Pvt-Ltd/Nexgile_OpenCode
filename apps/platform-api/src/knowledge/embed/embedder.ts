/**
 * Vectors of passages and questions (LNG-1.2), from the model in a process of its own (`worker.ts`): `processEmbedder`
 * beside platform-api, `serviceEmbedder` in the extract service, where KNOWLEDGE_EXTRACT_MODE is `service`.
 *
 * Questions and passages have a process each. A long passage takes over half a second, and a question that waited behind
 * one would come too late for its search. Each starts with the first text, or at start-up for questions (`warm`); the
 * passages' process runs with a lower priority, so that converting files and answering requests come first, and ends
 * after a minute without work. A process above its memory cap, or that does not answer, is killed and the next text
 * starts another.
 *
 * Every failure is an `EmbedUnavailable`: a search then uses words alone, and the job tries again later. No text goes
 * into an error, a log line or a metric, and none leaves our servers.
 */
import { fileURLToPath } from 'node:url'
import { residentBytes } from '../converter-process.ts'
import { freeMemoryBytes } from './memory.ts'
import { EMBEDDING_MODEL } from './model.ts'
import { decodeVector, type WorkerAnswer, type WorkerRequest } from './worker-protocol.ts'

export type EmbedKind = 'question' | 'passage'

/** No vector could be computed now. The message never holds the text. */
export class EmbedUnavailable extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'EmbedUnavailable'
  }
}

export interface KnowledgeEmbedder {
  /** What `knowledge_chunk_vectors.model` holds for its vectors. */
  readonly model: string
  /** One vector for each text, in order; null for one the model gives none for, however often it is asked. */
  embed(kind: EmbedKind, texts: readonly string[], opts?: { signal?: AbortSignal }): Promise<Array<Float32Array | null>>
  /** Gets ready for questions, so that the first search does not wait for the model to load. */
  warm(): void
  close(): Promise<void>
}

export const EMBED_WORKER_PATH = fileURLToPath(new URL('./worker.ts', import.meta.url))

/** Free memory a process needs before it is started, in bytes: one that is short of it could stop platform-api itself. */
export const EMBED_NEEDS_BYTES = 800 * 1024 * 1024
/** After a process that could not start, no other is tried for this long. */
const START_AGAIN_MS = 30_000

export interface ProcessEmbedderOptions {
  modelDir: string
  threads: number
  maxRssMb: number
  /** The passages' process ends after this long without work; default a minute. */
  idleMs?: number
  /** A process that does not load the model in this time, or not answer a text in the next one, is killed. */
  startTimeoutMs?: number
  textTimeoutMs?: number
  /** Tests: another program than the worker, the free memory, how often memory is read, and each start. */
  command?: readonly string[]
  freeBytes?: () => number
  rssIntervalMs?: number
  onSpawn?: (kind: EmbedKind, pid: number) => void
}

/** `close` was called. */
export class EmbedClosed extends EmbedUnavailable {
  constructor() {
    super('the service is stopping')
  }
}

/** The process ended while it computed this text. */
class Stopped extends EmbedUnavailable {}

interface Waiting {
  text: string
  signal: AbortSignal | undefined
  resolve(vector: Float32Array | null): void
  reject(err: Error): void
}

type Child = ReturnType<typeof spawn>

function spawn(kind: EmbedKind, o: ProcessEmbedderOptions) {
  const worker = o.command ? [...o.command] : [process.execPath, EMBED_WORKER_PATH, o.modelDir, String(o.threads)]
  // Files are converted and requests answered before passages are computed. Windows has no `nice`.
  const nice = kind === 'passage' ? Bun.which('nice') : null
  return Bun.spawn(nice ? [nice, '-n', '10', ...worker] : worker, {
    stdin: 'pipe',
    stdout: 'pipe',
    stderr: 'ignore',
    // Only these: the process must hold no DATABASE_URL, storage keys or tokens.
    env: { PATH: process.env.PATH ?? '/usr/bin:/bin', ...(process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot ?? '' } : {}) },
  })
}

/** One process and the texts that wait for it, answered one after the other. */
class Lane {
  private readonly queue: Waiting[] = []
  private child: Child | null = null
  private running = false
  private closed = false
  private notBefore = 0
  private idle: ReturnType<typeof setTimeout> | null = null
  private answers: AsyncGenerator<WorkerAnswer> | null = null

  constructor(
    private readonly kind: EmbedKind,
    private readonly o: ProcessEmbedderOptions,
  ) {}

  add(text: string, signal: AbortSignal | undefined): Promise<Float32Array | null> {
    return new Promise((resolve, reject) => {
      this.queue.push({ text, signal, resolve, reject })
      void this.run()
    })
  }

  warm(): void {
    void this.start().catch(() => undefined)
  }

  async close(): Promise<void> {
    this.closed = true
    for (const w of this.queue.splice(0)) w.reject(new EmbedClosed())
    const child = this.child
    this.stop()
    await child?.exited
  }

  private stop(): void {
    if (this.idle) clearTimeout(this.idle)
    this.idle = null
    this.child?.kill('SIGKILL')
    this.child = null
    this.answers = null
  }

  private async run(): Promise<void> {
    if (this.running) return
    this.running = true
    if (this.idle) clearTimeout(this.idle)
    try {
      for (let next = this.queue.shift(); next; next = this.queue.shift()) {
        // a search that no longer waits
        if (next.signal?.aborted) {
          next.reject(new EmbedUnavailable('no longer asked for'))
          continue
        }
        try {
          next.resolve(await this.one(next.text).catch((err: unknown) => {
            if (err instanceof Stopped && this.kind === 'passage' && !this.closed) return this.again(next.text)
            throw err
          }))
        } catch (err) {
          next.reject(err instanceof EmbedUnavailable ? err : new EmbedUnavailable('the model could not be asked'))
        }
      }
    } finally {
      this.running = false
      if (this.kind === 'passage' && this.child) {
        this.idle = setTimeout(() => this.stop(), this.o.idleMs ?? 60_000)
        ;(this.idle as { unref?: () => void }).unref?.()
      }
    }
  }

  private starting: Promise<Child> | null = null
  private start(): Promise<Child> {
    if (this.child) return Promise.resolve(this.child)
    return (this.starting ??= this.startNow().finally(() => {
      this.starting = null
    }))
  }

  private async startNow(): Promise<Child> {
    if (this.closed) throw new EmbedClosed()
    if (performance.now() < this.notBefore) throw new EmbedUnavailable('the model could not be started a moment ago')
    const fail = (message: string): never => {
      this.notBefore = performance.now() + START_AGAIN_MS
      throw new EmbedUnavailable(message)
    }
    if ((this.o.freeBytes ?? freeMemoryBytes)() < EMBED_NEEDS_BYTES) return fail('too little memory is free to start the model')
    let child: Child
    try {
      child = spawn(this.kind, this.o)
    } catch {
      return fail('the model could not be started')
    }
    this.o.onSpawn?.(this.kind, child.pid)
    ;(child as { unref?: () => void }).unref?.()
    this.child = child
    this.answers = answersOf(child.stdout)
    this.watch(child)
    const first = await this.answer(child, this.o.startTimeoutMs ?? 60_000)
    if (!first || !('ready' in first)) {
      if (this.child === child) this.stop()
      if (this.closed) throw new EmbedClosed()
      return fail('the model could not be loaded')
    }
    return child
  }

  /** The next answer of the process, or null when it ended or did not answer in time (it is killed then). */
  private async answer(child: Child, ms: number): Promise<WorkerAnswer | null> {
    const late = setTimeout(() => child.kill('SIGKILL'), ms)
    try {
      const next = await this.answers?.next()
      return next && !next.done ? next.value : null
    } catch {
      return null
    } finally {
      clearTimeout(late)
    }
  }

  /** Once more in a new process: a passage that ends that one too is what ends them. */
  private async again(text: string): Promise<Float32Array | null> {
    try {
      return await this.one(text)
    } catch (err) {
      if (err instanceof Stopped) return null
      throw err
    }
  }

  private id = 0
  private async one(text: string): Promise<Float32Array | null> {
    const child = await this.start()
    const id = ++this.id
    child.stdin.write(`${JSON.stringify({ id, text } satisfies WorkerRequest)}\n`)
    await child.stdin.flush()
    const got = await this.answer(child, this.o.textTimeoutMs ?? 30_000)
    if (!got || !('id' in got) || got.id !== id) {
      if (this.child === child) this.stop()
      throw this.closed ? new EmbedClosed() : new Stopped('the model stopped')
    }
    return 'vector' in got ? decodeVector(got.vector, EMBEDDING_MODEL.length) : null
  }

  /** Kills the process above its memory cap, where /proc tells it. */
  private watch(child: Child): void {
    const limit = this.o.maxRssMb * 1024 * 1024
    const timer = setInterval(() => {
      void residentBytes(child.pid).then((rss) => {
        if (rss !== null && rss > limit) child.kill('SIGKILL')
      })
    }, this.o.rssIntervalMs ?? 2000)
    ;(timer as { unref?: () => void }).unref?.()
    void child.exited.then(() => {
      clearInterval(timer)
      if (this.child === child) this.stop()
    })
  }
}

/** The answers a process prints, a line each; a line that is none ends them. */
async function* answersOf(out: ReadableStream<Uint8Array>): AsyncGenerator<WorkerAnswer> {
  const decoder = new TextDecoder()
  let rest = ''
  for await (const part of out as unknown as AsyncIterable<Uint8Array>) {
    rest += decoder.decode(part, { stream: true })
    for (let end = rest.indexOf('\n'); end >= 0; end = rest.indexOf('\n')) {
      yield JSON.parse(rest.slice(0, end)) as WorkerAnswer
      rest = rest.slice(end + 1)
    }
  }
}

export function processEmbedder(options: ProcessEmbedderOptions): KnowledgeEmbedder {
  const lanes = { question: new Lane('question', options), passage: new Lane('passage', options) }
  return {
    model: EMBEDDING_MODEL.id,
    async embed(kind, texts, opts = {}) {
      const all = await Promise.allSettled(texts.map((t) => lanes[kind].add(t, opts.signal)))
      const failed = all.find((r) => r.status === 'rejected')
      if (failed) throw (failed as PromiseRejectedResult).reason
      return all.map((r) => (r as PromiseFulfilledResult<Float32Array | null>).value)
    },
    warm: () => lanes.question.warm(),
    async close() {
      await Promise.all([lanes.question.close(), lanes.passage.close()])
    },
  }
}

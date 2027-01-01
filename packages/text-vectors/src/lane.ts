/**
 * A program of its own with a model in it, that answers one line with one line, and whoever waits for its answers: `embedder.ts` (vectors) and
 * `ranker.ts` (which text answers a question best). It is started with the first question, and one after the other is answered. A program above
 * its memory cap, or that does not answer in time, is killed, and the next question starts another. No text goes into an error or a log line.
 */
import { freeMemoryBytes, residentBytes } from './memory.ts'
import { NO_REPORTS } from './no-reports.ts'

/** The model could not be asked. The message never holds a text. */
export class EmbedUnavailable extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'EmbedUnavailable'
  }
}

/** `close` was called. */
export class EmbedClosed extends EmbedUnavailable {
  constructor() {
    super('the service is stopping')
  }
}

/** The program ended while it worked on this. */
class Stopped extends EmbedUnavailable {}

/** After a program that could not start, no other is tried for this long. */
const START_AGAIN_MS = 30_000

export interface LaneOptions<Got> {
  /** The program with its arguments. */
  command: readonly string[]
  /** It works only when nothing else does. */
  isLow: boolean
  /** It ends after so long without work. Null: it stays. */
  idleMs: number | null
  /** Once more in a new program when one ended: what ends that one too is what ends them, and is given up with null. */
  triesTwice: boolean
  maxRssMb: number
  /** Free memory that it needs before it is started: one that is short of it could stop the program that starts it. */
  needsBytes: number
  /** One that does not load the model in this time, or does not answer in the next one, is killed. */
  startTimeoutMs?: number
  answerTimeoutMs?: number
  /** Its answer to one question. Null: it has none, however often it is asked. */
  read(answer: Readonly<Record<string, unknown>>): Got | null
  /** Tests: the free memory, how often the memory of the program is read, and each start. */
  freeBytes?: () => number
  rssIntervalMs?: number
  onSpawn?: (pid: number) => void
}

interface Waiting<Ask, Got> {
  ask: Ask
  signal: AbortSignal | undefined
  resolve(got: Got | null): void
  reject(err: Error): void
}

type Child = ReturnType<typeof spawn>
type Answer = Readonly<Record<string, unknown>>

function spawn(command: readonly string[], isLow: boolean) {
  // Files are converted and requests answered before passages are computed. Windows has no `nice`.
  const nice = isLow ? Bun.which('nice') : null
  return Bun.spawn(nice ? [nice, '-n', '10', ...command] : [...command], {
    stdin: 'pipe',
    stdout: 'pipe',
    stderr: 'ignore',
    // Only these: the process must hold no DATABASE_URL, storage keys or tokens.
    env: { PATH: process.env.PATH ?? '/usr/bin:/bin', ...NO_REPORTS, ...(process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot ?? '' } : {}) },
  })
}

/** One program and what waits for it, answered one after the other. */
export class Lane<Ask extends object, Got> {
  private readonly queue: Waiting<Ask, Got>[] = []
  private child: Child | null = null
  private running = false
  private closed = false
  private notBefore = 0
  private idle: ReturnType<typeof setTimeout> | null = null
  private answers: AsyncGenerator<Answer> | null = null

  constructor(private readonly o: LaneOptions<Got>) {}

  add(ask: Ask, signal: AbortSignal | undefined): Promise<Got | null> {
    return new Promise((resolve, reject) => {
      this.queue.push({ ask, signal, resolve, reject })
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
        const { ask } = next
        try {
          next.resolve(await this.one(ask).catch((err: unknown) => {
            if (err instanceof Stopped && this.o.triesTwice && !this.closed) return this.again(ask)
            throw err
          }))
        } catch (err) {
          next.reject(err instanceof EmbedUnavailable ? err : new EmbedUnavailable('the model could not be asked'))
        }
      }
    } finally {
      this.running = false
      if (this.o.idleMs !== null && this.child) {
        this.idle = setTimeout(() => this.stop(), this.o.idleMs)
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
    if ((this.o.freeBytes ?? freeMemoryBytes)() < this.o.needsBytes) return fail('too little memory is free to start the model')
    let child: Child
    try {
      child = spawn(this.o.command, this.o.isLow)
    } catch {
      return fail('the model could not be started')
    }
    this.o.onSpawn?.(child.pid)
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

  /** The next answer of the program, or null when it ended or did not answer in time (it is killed then). */
  private async answer(child: Child, ms: number): Promise<Answer | null> {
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

  private async again(ask: Ask): Promise<Got | null> {
    try {
      return await this.one(ask)
    } catch (err) {
      if (err instanceof Stopped) return null
      throw err
    }
  }

  private id = 0
  private async one(ask: Ask): Promise<Got | null> {
    const child = await this.start()
    const id = ++this.id
    const isGiven = await given(child, `${JSON.stringify({ id, ...ask })}\n`)
    const got = isGiven ? await this.answer(child, this.o.answerTimeoutMs ?? 30_000) : null
    if (!got || got.id !== id) {
      if (this.child === child) this.stop()
      throw this.closed ? new EmbedClosed() : new Stopped('the model stopped')
    }
    return 'error' in got ? null : this.o.read(got)
  }

  /** Kills the program above its memory cap, where /proc tells it. */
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

/** Gives a program a line. False: it takes none any more, because it ended or closed its input. */
async function given(child: Child, line: string): Promise<boolean> {
  try {
    // A long line is written in the background. That it was not taken shows in the answer, which does not come; here it would be an error that nobody waits for
    void Promise.resolve<unknown>(child.stdin.write(line)).catch(() => undefined)
    await child.stdin.flush()
    return true
  } catch {
    return false
  }
}

/** The answers a program prints, a line each; a line that is none ends them. */
async function* answersOf(out: ReadableStream<Uint8Array>): AsyncGenerator<Answer> {
  const decoder = new TextDecoder()
  let rest = ''
  for await (const part of out as unknown as AsyncIterable<Uint8Array>) {
    rest += decoder.decode(part, { stream: true })
    for (let end = rest.indexOf('\n'); end >= 0; end = rest.indexOf('\n')) {
      yield JSON.parse(rest.slice(0, end)) as Answer
      rest = rest.slice(end + 1)
    }
  }
}

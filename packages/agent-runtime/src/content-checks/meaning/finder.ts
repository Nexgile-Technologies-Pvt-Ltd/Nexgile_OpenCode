/**
 * Asks the small models for names, addresses and user names, for towns, organisations and jobs, and for what can hurt people. They work in a
 * process of their own (`worker.ts`), because it computes on the thread that asks, and because a text that ends or hangs it must not end the
 * Runtime. The process starts with the first text and ends when nobody asked for a while. No text goes into an error, a line of the log or a metric, and none leaves the machine.
 *
 * When the process cannot work, nothing that has to be looked at goes on: `MeaningsAway`. The engine tries such a step again, with longer and
 * longer pauses, until it can.
 */
import { fileURLToPath } from 'node:url'
import { freeMemoryBytes, residentBytes } from '@nexgile/text-vectors/memory'
import { NotNow } from '../../contracts/index.ts'
import type { FoundMeaning } from './find-meanings.ts'
import { writeTo } from '../../own-process/write.ts'
import type { HarmCounts } from '../harm/find-harms.ts'
import type { FoundPlace } from '../places/find-places.ts'
import { type FinderAnswer, type FinderRequest, fromNumbers, type LooksFor, placesFromNumbers } from './protocol.ts'

/** Why it cannot work here now. */
export type WhyAway = 'too_little_memory' | 'does_not_start' | 'closed'
const WORDS: Readonly<Record<WhyAway, string>> = {
  too_little_memory: 'too little memory is free',
  does_not_start: 'its process does not start',
  closed: 'the program is stopping',
}

const SOUGHT: Readonly<Record<LooksFor, string>> = { meanings: 'Names and addresses', places: 'Towns, countries, regions, organisations and jobs', harms: 'Hate, threats, sexual content and self-harm' }

/** The process cannot look now, so the text did not go on. It passes: when memory is free again, the process starts. */
export class MeaningsAway extends NotNow {
  constructor(readonly why: WhyAway, readonly sought: LooksFor = 'meanings') {
    super(`${SOUGHT[sought]} cannot be looked for here now: ${WORDS[why]}.`)
  }
}

export interface MeaningFinder {
  /** What each text holds, in the order of the texts. Rejects with `MeaningsAway` when it cannot be said now. */
  find(texts: readonly string[], signal?: AbortSignal): Promise<ReadonlyArray<readonly FoundMeaning[]>>
  /** The towns, countries, regions, organisations and jobs of each text, in the same order. Of one place in a text there can be several finds, the likeliest kind first. */
  places(texts: readonly string[], signal?: AbortSignal): Promise<ReadonlyArray<readonly FoundPlace[]>>
  /** How many sentences of each text can hurt people, by subject and level. The same order, and the same reasons to reject. */
  harms(texts: readonly string[], signal?: AbortSignal): Promise<readonly HarmCounts[]>
  /** Null when it can work here, and why not. */
  whyNot(): Promise<WhyAway | null>
  close(): Promise<void>
}

export interface MeaningFinderOptions {
  log?: { warn(event: string, fields?: Record<string, string | number | boolean | null>): void }
  /** For tests: another program, the free memory, and times. */
  command?: readonly string[]
  freeBytes?: () => number
  maxBytes?: number
  startMs?: number
  silentMs?: number
  idleMs?: number
  startAgainMs?: number
  watchMs?: number
  onStart?: (pid: number) => void
}

/** The process takes about 130 MB, 25 MB more with towns and jobs, and up to 245 MB with a document of a million characters. */
const NEEDS_BYTES = 250 * 1024 * 1024
const MAX_BYTES = 1024 * 1024 * 1024
/** So many characters go to the process in one line. A single longer text goes alone. */
const LINE_CHARS = 1_000_000
/** An agent sends the whole conversation again with each question to its model. */
const KEPT_TEXTS = 20_000
const WORKER = fileURLToPath(new URL('./worker.ts', import.meta.url))

type Numbers = readonly number[]

interface Waiting {
  sought: LooksFor
  texts: readonly string[]
  /** How often a process ended while it had this request. */
  ended: number
  resolve(found: readonly Numbers[]): void
  reject(error: Error): void
}

type Child = ReturnType<typeof spawn>

const spawn = (command: readonly string[]) =>
  Bun.spawn([...command], {
    stdin: 'pipe',
    stdout: 'pipe',
    stderr: 'ignore',
    // nothing else: the process must hold no address of a database, no key and no token
    env: { PATH: process.env.PATH ?? '/usr/bin:/bin', ...(process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot ?? '' } : {}) },
  })

export function processMeaningFinder(options: MeaningFinderOptions = {}): MeaningFinder {
  const {
    log, command = [process.execPath, WORKER], freeBytes = freeMemoryBytes, maxBytes = MAX_BYTES,
    startMs = 30_000, silentMs = 15_000, idleMs = 600_000, startAgainMs = 15_000, watchMs = 2_000,
  } = options
  let isClosed = false
  let child: Child | null = null
  let starting: Promise<Child> | null = null
  let failed: { why: WhyAway; until: number } | null = null
  let lastId = 0
  const waiting = new Map<number, Waiting>()
  /** Requests that had a process when it ended. They go one by one, so that the one that ends it is known. */
  const again: Waiting[] = []
  let isGoingAgain = false
  let silence: ReturnType<typeof setTimeout> | null = null
  let idle: ReturnType<typeof setTimeout> | null = null
  /** What was found, as the process says it: by what was sought and the digest of the text. */
  const kept = new Map<string, Numbers>()

  /** Unlike a pause of the business, these are about a process of the machine. */
  const later = (ms: number, then: () => void) => {
    const timer = setTimeout(then, ms)
    timer.unref()
    return timer
  }

  function listen(): void {
    if (silence) clearTimeout(silence)
    if (idle) clearTimeout(idle)
    silence = idle = null
    const here = child
    if (!here) return
    if (waiting.size > 0) {
      silence = later(silentMs, () => {
        log?.warn('name_finder_hangs')
        here.kill('SIGKILL')
      })
    } else idle = later(idleMs, () => here.kill('SIGKILL'))
  }

  function start(): Promise<Child> {
    if (isClosed) return Promise.reject(new MeaningsAway('closed'))
    if (child) return Promise.resolve(child)
    return (starting ??= startNow().finally(() => (starting = null)))
  }

  async function startNow(): Promise<Child> {
    if (failed && performance.now() < failed.until) throw new MeaningsAway(failed.why)
    const fail = (why: WhyAway): MeaningsAway => {
      if (isClosed) return new MeaningsAway('closed')
      if (failed?.why !== why) log?.warn('name_finder_away', { why })
      failed = { why, until: performance.now() + startAgainMs }
      return new MeaningsAway(why)
    }
    if (freeBytes() < NEEDS_BYTES) throw fail('too_little_memory')
    let started: Child
    try {
      started = spawn(command)
    } catch {
      throw fail('does_not_start')
    }
    started.unref()
    options.onStart?.(started.pid)
    let isReady = false
    await new Promise<void>((resolve, reject) => {
      const timer = later(startMs, () => started.kill('SIGKILL'))
      void answersOf(started.stdout, (answer) => {
        if ('ready' in answer) {
          isReady = true
          clearTimeout(timer)
          return resolve()
        }
        if (started === child) take(answer)
      })
        .catch(() => started.kill('SIGKILL'))
        .then(() => started.exited)
        .then(() => {
          clearTimeout(timer)
          if (!isReady) reject(fail('does_not_start'))
          if (started === child) ended()
        })
    })
    if (isClosed) {
      started.kill('SIGKILL')
      throw new MeaningsAway('closed')
    }
    failed = null
    child = started
    watch(started)
    listen()
    return started
  }

  function take(answer: Exclude<FinderAnswer, { ready: true }>): void {
    if ('id' in answer) {
      const asked = waiting.get(answer.id)
      waiting.delete(answer.id)
      asked?.resolve(answer.found)
    }
    listen()
  }

  /** The process is gone, by itself or because it hung or grew too large. */
  function ended(): void {
    child = null
    const left = [...waiting.values()]
    waiting.clear()
    listen()
    if (left.length === 0) return
    if (!isClosed) log?.warn('name_finder_ended', { texts: left.reduce((sum, { texts }) => sum + texts.length, 0) })
    for (const one of left) {
      one.ended++
      if (isClosed) one.reject(new MeaningsAway('closed', one.sought))
      // it was alone with the process this time
      else if (one.ended > 1) one.reject(new Error(`${SOUGHT[one.sought]} cannot be looked for in this text: the program that does it ended twice at it.`))
      else again.push(one)
    }
    void goAgain()
  }

  async function goAgain(): Promise<void> {
    if (isGoingAgain) return
    isGoingAgain = true
    for (let one = again.shift(); one; one = again.shift()) {
      const over = Promise.withResolvers<void>()
      const { resolve, reject } = one
      one.resolve = (found) => (resolve(found), over.resolve())
      one.reject = (error) => (reject(error), over.resolve())
      // whoever comes in the meantime waits behind it
      await send(one)
      await over.promise
    }
    isGoingAgain = false
    for (const one of late.splice(0)) void send(one)
  }

  const late: Waiting[] = []
  async function send(one: Waiting): Promise<void> {
    try {
      const to = await start()
      const id = ++lastId
      waiting.set(id, one)
      listen()
      await writeTo(to.stdin, `${JSON.stringify({ id, for: one.sought, texts: one.texts } satisfies FinderRequest)}\n`)
    } catch (err) {
      // a process that ends while it is written to is seen by `ended`
      if (err instanceof MeaningsAway) one.reject(new MeaningsAway(err.why, one.sought))
    }
  }

  const ask = (sought: LooksFor, texts: readonly string[]) =>
    new Promise<readonly Numbers[]>((resolve, reject) => {
      const one: Waiting = { sought, texts, ended: 0, resolve, reject }
      if (isGoingAgain) late.push(one)
      else void send(one)
    })

  function watch(started: Child): void {
    const timer = setInterval(() => {
      void residentBytes(started.pid).then((bytes) => {
        if (bytes === null || bytes <= maxBytes) return
        log?.warn('name_finder_too_large', { megabytes: Math.round(bytes / 1024 / 1024) })
        started.kill('SIGKILL')
      })
    }, watchMs)
    timer.unref()
    void started.exited.then(() => clearInterval(timer))
  }

  /** What each text holds, in the order of the texts. A text that was looked at before is not sent again. */
  async function look(sought: LooksFor, texts: readonly string[], signal: AbortSignal | undefined): Promise<Numbers[]> {
    signal?.throwIfAborted()
    if (isClosed) throw new MeaningsAway('closed', sought)
    const found = new Map<string, Numbers>()
    const names = texts.map((text) => `${sought} ${digestOf(text)}`)
    const wanted = new Map<string, string>()
    for (const [i, name] of names.entries()) {
      const known = kept.get(name)
      if (known) found.set(name, known)
      else wanted.set(name, texts[i]!)
    }
    const parts: Array<Array<[name: string, text: string]>> = []
    let chars = LINE_CHARS
    for (const one of wanted) {
      if (chars + one[1].length > LINE_CHARS || parts.at(-1)!.length >= 1_000) {
        parts.push([])
        chars = 0
      }
      parts.at(-1)!.push(one)
      chars += one[1].length
    }
    const answers = Promise.all(parts.map(async (part) => {
      const all = await ask(sought, part.map(([, text]) => text))
      for (const [i, [name]] of part.entries()) {
        found.set(name, all[i]!)
        keep(name, all[i]!)
      }
    }))
    await (signal ? orStopped(answers, signal) : answers)
    return names.map((name) => found.get(name)!)
  }

  return {
    find: async (texts, signal) => (await look('meanings', texts, signal)).map(fromNumbers),
    places: async (texts, signal) => (await look('places', texts, signal)).map(placesFromNumbers),
    harms: (texts, signal) => look('harms', texts, signal),
    async whyNot() {
      try {
        await start()
        return null
      } catch (err) {
        return err instanceof MeaningsAway ? err.why : 'does_not_start'
      }
    },
    async close() {
      isClosed = true
      const here = child
      here?.kill('SIGKILL')
      for (const one of [...again.splice(0), ...late.splice(0)]) one.reject(new MeaningsAway('closed', one.sought))
      await starting?.catch(() => undefined)
      await here?.exited
      kept.clear()
    },
  }

  /** The oldest go first. Where something stands is kept, and never what. */
  function keep(name: string, found: Numbers): void {
    kept.delete(name)
    kept.set(name, found)
    if (kept.size > KEPT_TEXTS) for (const old of kept.keys()) if (kept.delete(old) && kept.size <= KEPT_TEXTS * 0.9) break
  }
}

const digestOf = (text: string): string => new Bun.CryptoHasher('sha256').update(text).digest('base64')

/** Whoever does not wait any more goes. The process works on, and its answer is kept. */
async function orStopped<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  const stopped = Promise.withResolvers<never>()
  const stop = () => stopped.reject(signal.reason)
  signal.addEventListener('abort', stop, { once: true })
  work.catch(() => undefined)
  try {
    return await Promise.race([work, stopped.promise])
  } finally {
    signal.removeEventListener('abort', stop)
  }
}

/** What the process prints, line by line. A line that is no answer ends it. */
async function answersOf(out: ReadableStream<Uint8Array>, take: (answer: FinderAnswer) => void): Promise<void> {
  const decoder = new TextDecoder()
  let parts: string[] = []
  for await (const bytes of out as unknown as AsyncIterable<Uint8Array>) {
    const lines = decoder.decode(bytes, { stream: true }).split('\n')
    for (const [i, line] of lines.entries()) {
      parts.push(line)
      if (i === lines.length - 1) break
      take(JSON.parse(parts.join('')) as FinderAnswer)
      parts = []
    }
  }
}

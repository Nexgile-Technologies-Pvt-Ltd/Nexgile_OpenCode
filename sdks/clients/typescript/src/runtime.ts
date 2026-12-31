/** Start runs, wait for them, follow them, tell them something, and hand files in and out. */
import { Agent, type AgentOptions } from './agents.ts'
import { type FileInfo, ROUTES, type RunFile, type RunInfo, type RunPage, type RunRow, type Started, type StartRequest, type Starts, type Told } from './api.ts'
import { FileRefused, NexgileError, NotReached, Refused, RunFailed } from './errors.ts'
import { Guard, type GuardOptions } from './guard.ts'
import { type Answer, type Asked, Line, type LineEvent, type LineOptions, Time, type Values, type Waiting } from './line.ts'
import { Memory } from './memory.ts'

/** So many bytes of a file go in one request. */
const PIECE = 1024 * 1024
const BYTES = { 'content-type': 'application/octet-stream' }
const OVER = new Set(['done', 'failed', 'canceled', 'overdue'])

export interface RuntimeOptions extends LineOptions {
  /** `https://agents.acme.example`. Without it the variable `NEXGILE_RUNTIME`, and in a page its own address. */
  address?: string
  /**
   * An access key of the area, or what gives one each time. Without it the variable `NEXGILE_ACCESS_KEY`. In a page there is none: one of the Runtime's
   * own address asks with the session of the person, and every other page asks a server of yours. A key in a page is a key for everybody.
   */
  accessKey?: string | (() => string | Promise<string>)
  /** So long a request is tried again when nobody answers, or the answer is "later". Two minutes without it. */
  patienceMs?: number
  /** Another `fetch`, such as `overProxy()` of `@nexgile/runtime/node`. */
  fetch?: LineOptions['fetch']
}

/** Something that happened in a run: `run.done`, `run.failed`, `run.waits`, `step.done`, … New names can come, so leave out what you do not know. */
export interface RunEvent {
  name: string
  runId: string
  number: number
  at: string
  data: Record<string, unknown>
  /** Where to go on after it: `events({ after })` of its run, or `follow({ after })`. */
  id: string
}

/** What a run has brought out. */
export interface Result<Output> {
  runId: string
  output: Output
  costUsd: string
  /** `shown`, or why there is no output: `hidden`, `other_person`, `conversation`, `deleted`, `too_large`. */
  values: string
}

/** How far a file is that is being handed in. */
export interface FileOnItsWay {
  /** Its number, with which a program goes on that has ended meanwhile (`goesOnWith`). */
  file: string
  /** So many bytes the Runtime has, of `size`. */
  sent: number
  size: number
}
export interface SendFileOptions extends Waiting {
  /** Called as soon as the Runtime knows the file, and after each piece: for a bar that shows how far it is. */
  onPiece?: (far: FileOnItsWay) => void
  /** The number of a file that an earlier program has begun to hand in: it goes on behind what is there. After a day the Runtime has deleted it. */
  goesOnWith?: string
}

/** A file that was handed in. It stands in the input of a start as it is. */
export class SentFile {
  constructor(readonly id: string, readonly info: FileInfo) {}

  toJSON(): string {
    return this.id
  }
}

export interface StartOptions extends Waiting, Omit<StartRequest, 'input'> {
  /** The same key is the same start for 30 days, such as the number of the letter. Without one the library makes one, so that a line that breaks makes no second run. */
  key?: string
  /** Headers that go on to the systems (docs/agents/starts.md). */
  headers?: Record<string, string>
}

interface Recorded {
  type: string
  [name: string]: unknown
}

/** The name of an event and what stands in front, for an area whose Runtime gives the plain record (docs/agents/programs.md). */
function named(said: Recorded): [name: string, words: Record<string, unknown>] {
  switch (said.type) {
    case 'run.finished':
      return said.result === 'done' ? ['run.done', { result: 'done' }] : ['run.failed', { result: said.result, code: (said.problem as { code?: string } | null)?.code ?? null }]
    case 'approval.asked':
    case 'question.asked': {
      const what = said.type.split('.')[0]!
      return ['run.waits', { for: what, id: said[`${what}Id`], until: said.deadline ?? null }]
    }
    case 'approval.decided':
      return [said.type, { id: said.approvalId, result: said.result }]
    case 'step.finished':
      return [`step.${String(said.result)}`, { step: said.step }]
    default:
      return [said.type, 'step' in said ? { step: said.step } : {}]
  }
}

/** A run that was started. Nothing is asked before a method is called. */
export class Run<Output = unknown> {
  readonly #area: Area

  constructor(area: Area, readonly id: string, /** What the start has answered: `waitsFor` when a budget lets it wait. */ readonly started: Partial<Started> = {}) {
    this.#area = area
  }

  /** False: this case, or this `key`, had its run before. */
  get isNew(): boolean {
    return this.started.isNew === true
  }

  info = (waiting: Waiting = {}): Promise<RunInfo> => this.#area.call('runs.get', { run: this.id }, waiting)

  files = async (waiting: Waiting = {}): Promise<RunFile[]> => (await this.#area.call<{ files: RunFile[] }>('runs.files', { run: this.id }, waiting)).files

  /** Each event once and in its order, also over a line that breaks, until the run is over. */
  async *events({ after = 0, signal, limitMs }: Waiting & { after?: number | string } = {}): AsyncGenerator<RunEvent> {
    for await (const { id, name, data } of this.#area.lines('runs.events', { run: this.id }, String(after), new Time(signal, limitMs))) {
      yield { name, runId: this.id, number: data.number as number, at: data.at as string, data, id }
    }
  }

  /** Waits until the run is over and gives what it has brought out. It throws `RunFailed` when there is nothing, and `TookTooLong` after `limitMs`. */
  async result({ signal, limitMs }: Waiting = {}): Promise<Result<Output>> {
    const time = new Time(signal, limitMs)
    const { events, endedAt, state } = await this.info({ signal, limitMs })
    // the end of a run stands behind all that has happened until now. Of one that is over it is among the last
    for (const after of new Set([Math.max(0, events - (endedAt === null ? 1 : 100)), 0])) {
      for await (const { data } of this.events({ after, signal, limitMs: time.left() })) {
        const said = data.event as Recorded
        if (said.type !== 'run.finished') continue
        if (said.result !== 'done') throw new RunFailed(this.id, String(said.result), (said.problem ?? {}) as Record<string, unknown>)
        return { runId: this.id, output: said.output as Output, costUsd: String(said.costUsd ?? '0'), values: String(data.values ?? 'shown') }
      }
    }
    throw new RunFailed(this.id, state, { code: 'record_deleted' })
  }
}

const routes = new Map(ROUTES.trim().split('\n').map((line) => line.split(' ') as [string, string, string]).map(([id, method, path]) => [id, { method, path }]))

/**
 * The Agent Runtime of a company.
 *
 *     const finance = new Runtime().area('finance')
 *     const run = await finance.start('refund', { letterId: 'letter-104' }, { key: 'letter-104' })
 *     console.log((await run.result()).output)
 */
export class Runtime {
  readonly #line: Line

  constructor({ address, accessKey, ...options }: RuntimeOptions = {}) {
    const { process: program, location: page } = globalThis as { process?: { env?: Record<string, string | undefined> }; location?: { origin: string } }
    const given = address ?? program?.env?.NEXGILE_RUNTIME ?? page?.origin
    if (!given) throw new TypeError('Where is the Runtime? Give its address, or put it into the variable NEXGILE_RUNTIME.')
    this.#line = new Line(given, { ...options, accessKey: accessKey ?? program?.env?.NEXGILE_ACCESS_KEY })
  }

  /** What stands under this name in the settings, such as `finance`. An access key belongs to one area. */
  area = (name: string): Area => new Area(this.#line, name)
}

/** One area of a Runtime, for whoever holds a key of it. */
export class Area {
  /** What agents remember about a customer, a person, a case or the area. */
  readonly memory = new Memory(this)

  constructor(/** @internal */ readonly line: Line, readonly name: string) {}

  /** The method and the address of a route, and what of the values stands in its query. */
  #route(operation: string, values: Values): { method: string; path: string; query: Values } {
    const found = routes.get(operation)
    if (!found) throw new TypeError(`There is no route ${operation} that a program may call.`)
    const query = { ...values }
    const path = found.path.replace(/\{(\w+)\}/g, (_, name: string) => {
      const value = name === 'area' ? this.name : query[name]
      delete query[name]
      if (value === undefined || value === null || value === '') throw new TypeError(`${operation} needs ${name}.`)
      return encodeURIComponent(value)
    })
    return { method: found.method, path, query }
  }

  /**
   * Any route that a program may call (docs/agents/runtime-openapi.json): `call('schedules.list', { search: 'month' })`. A POST is sent again after a
   * line that broke only when it has the header `Idempotency-Key`.
   */
  async call<T = unknown>(operation: string, values: Values = {}, asked: Asked = {}): Promise<T> {
    const { method, path, query } = this.#route(operation, values)
    return await this.line.ask<T>(method, path, { ...asked, query })
  }

  /** Starts a run. */
  async start<Output = unknown>(workflow: string, input: Record<string, unknown> = {}, { key = crypto.randomUUID(), headers, signal, limitMs, ...more }: StartOptions = {}): Promise<Run<Output>> {
    const started = await this.call<Started>('runs.start', { workflow }, { body: { input, ...more }, headers: { ...headers, 'idempotency-key': key }, signal, limitMs })
    return new Run<Output>(this, started.runId, started)
  }

  /** A run that was started before. */
  run = <Output = unknown>(id: string): Run<Output> => new Run<Output>(this, id)

  /** The runs of the area, the newest first: `runs({ state: 'failed', workflow: 'refund' })`. */
  async *runs(filters: Values = {}): AsyncGenerator<RunRow> {
    for (let before: string | null | undefined; before !== null; ) {
      const page: RunPage = await this.call('runs.list', before === undefined ? filters : { ...filters, before })
      yield* page.runs
      before = page.next
    }
  }

  /** What can be started in the area. */
  starts = (): Promise<Starts> => this.call('starts.list')

  /** What happens in all runs that this key has started, or `everybody`. It does not end by itself. Keep the `id` of the last event, and give it as `after`. */
  async *follow({ events = ['run.done', 'run.failed'], after, workflow, package: pkg, everybody, signal, limitMs }: Waiting & { events?: string[]; after?: string; workflow?: string; package?: string; everybody?: boolean } = {}): AsyncGenerator<RunEvent> {
    const values = { events: events.join(',') || null, workflow, package: pkg, of: everybody ? 'all' : null }
    for await (const { id, name, data } of this.lines('events.follow', values, after, new Time(signal, limitMs))) yield { name, runId: data.run as string, number: data.number as number, at: data.at as string, data, id }
  }

  /** @internal The events of an open line, or of pages where the Runtime opens none. After a break it goes on behind the last one. */
  async *lines(operation: 'runs.events' | 'events.follow', values: Values, after: string | undefined, time: Time): AsyncGenerator<{ id: string; name: string; data: Record<string, unknown> }> {
    const { path, query } = this.#route(operation, values)
    for (let broken = 0; ; ) {
      let pause = 1000
      const headers = { accept: 'text/event-stream', ...(after !== undefined && { 'last-event-id': after }) }
      const answer: Answer = await this.line.open('GET', path, { query: { ...query, after }, headers }, time, async (one) => one)
      try {
        if (answer.status === 204) return
        if (answer.isStream) {
          for await (const { id, name, data } of answer.events() as AsyncIterable<LineEvent>) {
            broken = 0
            after = id ?? after
            if (name !== 'alive' && data !== '') yield { id: after ?? '', name, data: JSON.parse(data) as Record<string, unknown> }
          }
        } else {
          const page = (await answer.response.json()) as { events: Array<Record<string, unknown>>; more: boolean; state?: string; last?: string }
          broken = 0
          for (const event of page.events) {
            after = String(event.id ?? event.number)
            const [name, words] = event.id === undefined ? named(event.event as Recorded) : [String(event.type), {}]
            yield { id: after, name, data: { ...event, ...words } }
          }
          if (page.state !== undefined && !page.more && OVER.has(page.state)) return
          after = page.last ?? after
          pause = page.more ? 0 : 2000
        }
      } catch (error) {
        if (error instanceof NexgileError) throw error
        broken += 1
        if (broken > 20) throw new NotReached(`The line to ${this.line.address} breaks again and again.`)
      } finally {
        answer.close()
      }
      await time.sleep(pause)
    }
  }

  /** Brings an event to the runs that wait for it, and says how many did. 0: nobody keeps it, so bring it again later. */
  async tell(event: string, key: string, value: Record<string, unknown> = {}, { idempotencyKey = crypto.randomUUID(), ...waiting }: Waiting & { idempotencyKey?: string } = {}): Promise<number> {
    return (await this.call<Told>('events.tell', {}, { ...waiting, body: { event, key, value }, headers: { 'idempotency-key': idempotencyKey } })).heard
  }

  /** Hands in a file in pieces, goes on after a break, and waits until somebody has looked into it. `FileRefused` when nobody gets it. A file of the disk: `await openAsBlob(path)` of `node:fs`. */
  async sendFile(source: Blob | Uint8Array, name = source instanceof File ? source.name : 'file', { signal, limitMs = 600_000, onPiece, goesOnWith }: SendFileOptions = {}): Promise<SentFile> {
    const time = new Time(signal, limitMs)
    const waiting = () => ({ signal, limitMs: time.left() })
    const blob = source instanceof Blob ? source : new Blob([source as Uint8Array<ArrayBuffer>])
    let info = goesOnWith === undefined ? await this.#begun(name, blob, waiting()) : await this.call<FileInfo>('files.get', { file: goesOnWith }, waiting())
    if (info.size !== blob.size) throw new TypeError(`The file ${info.id} has ${info.size} bytes, and this one ${blob.size}: it is another one.`)
    const file = info.id
    onPiece?.({ file, sent: info.received, size: blob.size })
    while (info.state === 'coming' && info.received < blob.size) {
      try {
        info = await this.call('files.go_on', { file, from: info.received }, { ...waiting(), body: blob.slice(info.received, info.received + PIECE), headers: BYTES })
      } catch (error) {
        // more of it is there than we have heard
        if (!(error instanceof Refused) || error.reason !== 'other_place') throw error
        info = await this.call('files.get', { file }, waiting())
      }
      onPiece?.({ file, sent: info.received, size: blob.size })
    }
    return await this.#lookedAt(name, info, time, signal)
  }

  /**
   * Hands in a file by the way to it in a system that the area knows. `place` is the name that the area has for the system, and `path` is the way to the file below that place, or
   * its whole address. One that is larger than the area takes stays there, and a run reads only the parts that it needs. While the system is away, it is asked again.
   */
  async linkFile(place: string, path: string, { signal, limitMs = 600_000 }: Waiting = {}): Promise<SentFile> {
    const time = new Time(signal, limitMs)
    // asked twice, there is one link more, and no run begins with it
    const info = await this.call<FileInfo>('files.link', {}, { signal, limitMs: time.left(), body: { place, path }, headers: { 'idempotency-key': crypto.randomUUID() } })
    return await this.#lookedAt(info.name, info, time, signal)
  }

  async #lookedAt(name: string, info: FileInfo, time: Time, signal: AbortSignal | undefined): Promise<SentFile> {
    while (info.state === 'coming' || info.state === 'waiting') {
      await time.sleep(1000)
      info = await this.call('files.get', { file: info.id }, { signal, limitMs: time.left() })
    }
    if (info.state === 'refused') throw new FileRefused(name, info.problem?.code ?? '', info.problem?.message ?? '')
    return new SentFile(info.id, info)
  }

  /** The Runtime knows of it. With `digest` it sees whether all of it has come as it was. */
  async #begun(name: string, blob: Blob, waiting: Waiting): Promise<FileInfo> {
    const digest = await hexDigest(await blob.arrayBuffer())
    return await this.call('files.begin', { name, size: blob.size, digest }, { ...waiting, body: new Uint8Array(), headers: { ...BYTES, 'idempotency-key': crypto.randomUUID() } })
  }

  /** The bytes of a file. */
  async fetchFile(file: string | SentFile, waiting: Waiting = {}): Promise<Uint8Array> {
    const id = typeof file === 'string' ? file : file.id
    const { digest } = await this.call<FileInfo>('files.get', { file: id }, waiting)
    return await this.bytes(this.#route('files.content', { file: id }).path, digest, waiting)
  }

  /** @internal */
  async bytes(path: string, digest: string | null, { signal, limitMs }: Waiting): Promise<Uint8Array> {
    return await this.line.open('GET', path, { headers: { accept: '*/*' } }, new Time(signal, limitMs), async (answer) => {
      const bytes = await answer.bytes()
      // as when the line had broken: it is fetched once more
      if (digest !== null && (await hexDigest(bytes)) !== digest) throw new Error('the file did not come whole')
      return new Uint8Array(bytes)
    })
  }

  /** A workflow or an agent that an administrator has opened for other platforms (docs/agents/asked-by-others.md): for questions, approvals and conversations. */
  agent = (name: string, options?: AgentOptions): Agent => new Agent(this, name, options)

  /** Checks for a program with a model of its own (docs/agents/checks-for-programs.md), by one or several policies of the area: `finance.guard(['shop']).prompt(text)`. */
  guard = (policies: string[], options: GuardOptions = {}): Guard => new Guard(this, policies, options)
}

const hexDigest = async (bytes: ArrayBuffer): Promise<string> => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((byte) => byte.toString(16).padStart(2, '0')).join('')

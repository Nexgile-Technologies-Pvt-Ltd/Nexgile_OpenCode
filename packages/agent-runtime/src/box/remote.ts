/** The boxes as the Runtime sees them: a service on another machine, or in another container, that may be away. */
import { z } from 'zod'
import { BadFrame, FrameReader, piecesOf } from './frames.ts'
import { MOST_SAID } from './benches.ts'
import { MOST_ANSWER, saidOf, UNCLEAR } from './computers.ts'
import { readAnswer } from './readers.ts'
import { FRAMES, framesOfBenchAsk, framesOfCall, SAID } from './service.ts'
import { BENCH_IMAGES, type BenchAnswer, type BenchAsk, type BenchCall, type Benches, type BenchNet, type BenchOpened, BOX_LIMITS, BOX_REFUSALS, BOX_TRIAL_KINDS, BOX_WAYS, type BoxCall, type Boxes, type BoxEnd, type ComputerAnswer, type ComputerAsk, type ComputerCall, type ComputerOpened, type Computers, PACKAGE_KINDS, type PageReaders, type ReaderAnswer, type ReaderAsk, type ReaderCall, type ReaderOpened, type ServiceState } from '../contracts/index.ts'
import { whyNoName } from './names.ts'

/** How long the way there and back may take, beside the program itself and its place in the line. */
const WAY_MS = 60_000
const STATE_MS = 3_000
/** A new computer that opens the pages of the one before. */
const OPEN_MS = 180_000
/** An act, and the one before it. */
const ACT_MS = 300_000

const Count = z.number().min(0)
const Limits = z.object({ seconds: Count, memory: Count, processes: Count, disk: Count, output: Count, files: Count })
const Trial = z.object({ about: z.enum(BOX_TRIAL_KINDS), what: z.string().max(200), refused: z.boolean() })
const OneState = z.object({
  way: z.enum(BOX_WAYS).nullable(),
  why: z.string().max(2000).nullable(),
  limits: Limits,
  atWork: Count, most: Count, waiting: Count,
  startMs: Count.nullable(),
  trials: z.array(Trial).max(200),
  triedAt: z.iso.datetime().nullable(),
})
// one of before the browser says nothing about it, and one of before the computers nothing about them
const State = OneState.extend({ browser: OneState.nullable().default(null), computers: OneState.nullable().default(null), readers: OneState.nullable().default(null), benches: OneState.extend({ images: z.array(z.enum(BENCH_IMAGES)), processors: Count }).nullable().default(null) })
const Text = z.string().max(5_000)
const Net = z.object({
  net: z.array(z.discriminatedUnion('kind', [
    z.object({ kind: z.enum(['reached', 'refused']), number: Count, host: Text, port: Count, why: Text.nullable() }),
    z.object({ kind: z.literal('package'), number: Count, of: z.enum(PACKAGE_KINDS), name: Text, version: Text, digest: Text, bytes: Count, because: z.enum(['listed', 'needed', 'open']) }),
    z.object({ kind: z.literal('package_refused'), number: Count, of: z.enum(PACKAGE_KINDS), name: Text, why: Text }),
    z.object({ kind: z.literal('fetched'), number: Count, repository: Text, commits: z.array(z.object({ branch: Text, commit: z.string().max(64) })).max(1_000), bytes: Count }),
    z.object({ kind: z.literal('repository_refused'), number: Count, repository: Text, why: Text }),
  ])).max(10_000),
})
const Answered = z.object({
  is: z.literal('answer'),
  answer: z.discriminatedUnion('kind', [z.object({ kind: z.literal('said'), is: z.enum(['done', 'no']), why: Text.nullable(), head: z.record(z.string(), z.unknown()) }), z.object({ kind: z.literal('gone'), why: Text })]),
})
const Opened = z.discriminatedUnion('kind', [z.object({ kind: z.literal('open'), isNew: z.boolean(), startMs: Count }), z.object({ kind: z.literal('refused'), code: z.enum(BOX_REFUSALS), message: z.string().max(2000) })])
const ReaderIsOpen = z.discriminatedUnion('kind', [z.object({ kind: z.literal('open'), startMs: Count, seconds: Count }), z.object({ kind: z.literal('refused'), code: z.enum(BOX_REFUSALS), message: z.string().max(2000) })])
const Gone = z.object({ kind: z.literal('gone'), why: z.string().max(2000), isUnclear: z.literal(true).optional() })
const Times = z.object({ waitedMs: Count, startMs: Count, tookMs: Count })
const End = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('ended'), code: z.number().nullable(), signal: z.number().nullable(), files: z.tuple([]), times: Times }),
  z.object({ kind: z.literal('broke_off'), limit: z.enum(BOX_LIMITS), times: Times }),
  z.object({ kind: z.literal('lost'), message: z.string().max(2000), times: Times }),
  z.object({ kind: z.literal('refused'), code: z.enum(BOX_REFUSALS), message: z.string().max(2000) }),
])
const Said = z.discriminatedUnion('is', [
  z.object({ is: z.literal('output'), of: z.enum(['output', 'errors']) }),
  z.object({ is: z.literal('file'), name: z.string() }),
  z.object({ is: z.literal('end'), end: End }),
])

export interface RemoteOptions {
  /** `http://agents-boxes:4160`. */
  address: string
  key: string
  fetch?: (url: string, init: RequestInit) => Promise<Response>
  /** So long a call may stand in the line of the service. */
  waitMs?: number
}

export class RemoteBoxes implements Boxes {
  constructor(private readonly options: RemoteOptions) {}

  /** Those that stay open (SBX-4). */
  readonly computers: Computers = {
    open: (call, signal) => this.openComputer(call, signal),
    act: (id, key, ask, signal) => this.actOn({ id, key, ask }, signal),
    close: async (id) => void (await this.post('/v1/computers/close', { id }, AbortSignal.timeout(STATE_MS * 10)).catch(() => {})),
  }

  private async openComputer({ of: _of, ...call }: ComputerCall, signal?: AbortSignal): Promise<ComputerOpened> {
    const noBox = (message: string): ComputerOpened => ({ kind: 'refused', code: 'no_box', message })
    try {
      const response = await this.post('/v1/computers', call, within(signal, (this.options.waitMs ?? WAY_MS) + OPEN_MS))
      if (response.status === 401) return noBox('The service of the sealed boxes does not take the key of this Runtime.')
      if (response.status === 404) return noBox('The service of the sealed boxes is of an earlier version, which keeps no computers.')
      if (response.status === 400 || response.status === 413) return { kind: 'refused', code: 'bad_call', message: 'The service of the sealed boxes does not take this call. Is it of the same version as this Runtime?' }
      return response.ok ? Opened.parse(await response.json()) : noBox(`The service of the sealed boxes has a mistake (${response.status}).`)
    } catch (error) {
      signal?.throwIfAborted()
      return noBox(error instanceof z.ZodError ? 'The service of the sealed boxes gave no answer that makes sense.' : 'The service of the sealed boxes does not answer.')
    }
  }

  private async actOn(asked: { id: string; key: string; ask: ComputerAsk }, signal?: AbortSignal): Promise<ComputerAnswer> {
    try {
      const response = await this.post('/v1/computers/act', asked, within(signal, ACT_MS))
      if (!response.ok) return { kind: 'away', why: `The service of the sealed boxes does not do this act (${response.status}).` }
      if (response.headers.get('content-type') !== SAID) return Gone.parse(await response.json())
      const text = await response.text()
      return (text.length <= MOST_ANSWER && saidOf(text)) || UNCLEAR
    } catch (error) {
      signal?.throwIfAborted()
      return { kind: 'away', why: error instanceof z.ZodError ? 'The service of the sealed boxes gave no answer that makes sense.' : 'The service of the sealed boxes does not answer.' }
    }
  }

  /** Those that read pages for a knowledge base (KNW-3). */
  readonly readers: PageReaders = {
    open: (call, signal) => this.openReader(call, signal),
    ask: (id, page, ask, signal) => this.askReader({ id, page, ask }, signal),
    close: async (id) => void (await this.post('/v1/readers/close', { id }, AbortSignal.timeout(STATE_MS * 10)).catch(() => {})),
  }

  private async openReader(call: ReaderCall, signal?: AbortSignal): Promise<ReaderOpened> {
    const noBox = (message: string): ReaderOpened => ({ kind: 'refused', code: 'no_box', message })
    try {
      const response = await this.post('/v1/readers', call, within(signal, (this.options.waitMs ?? WAY_MS) + OPEN_MS))
      if (response.status === 401) return noBox('The service of the sealed boxes does not take the key of this Runtime.')
      if (response.status === 404) return noBox('The service of the sealed boxes is of an earlier version, which keeps no browsers that read pages.')
      if (response.status === 400 || response.status === 413) return { kind: 'refused', code: 'bad_call', message: 'The service of the sealed boxes does not take this call. Is it of the same version as this Runtime?' }
      return response.ok ? ReaderIsOpen.parse(await response.json()) : noBox(`The service of the sealed boxes has a mistake (${response.status}).`)
    } catch (error) {
      signal?.throwIfAborted()
      return noBox(error instanceof z.ZodError ? 'The service of the sealed boxes gave no answer that makes sense.' : 'The service of the sealed boxes does not answer.')
    }
  }

  private async askReader(asked: { id: string; page: string; ask: ReaderAsk }, signal?: AbortSignal): Promise<ReaderAnswer> {
    try {
      const response = await this.post('/v1/readers/ask', asked, within(signal, ACT_MS))
      if (!response.ok) return { kind: 'away', why: `The service of the sealed boxes does not do this (${response.status}).` }
      if (response.headers.get('content-type') !== SAID) return Gone.pick({ kind: true, why: true }).parse(await response.json())
      return readAnswer({ kind: 'said', line: await response.text() })
    } catch (error) {
      signal?.throwIfAborted()
      return { kind: 'away', why: error instanceof z.ZodError ? 'The service of the sealed boxes gave no answer that makes sense.' : 'The service of the sealed boxes does not answer.' }
    }
  }

  /** Those with a shell, which stay open too (TOL-4). */
  readonly benches: Benches = {
    open: (call, signal) => this.openBench(call, signal),
    ask: (id, key, ask, body, signal) => this.askBench(id, key, ask, body, signal),
    net: async (id, after) => {
      try {
        const response = await this.post('/v1/benches/net', { id, after }, AbortSignal.timeout(STATE_MS * 10))
        return response.ok ? (Net.parse(await response.json()).net as BenchNet[]) : []
      } catch {
        // asked again after the next command, from the same number on
        return []
      }
    },
    close: async (id) => void (await this.post('/v1/benches/close', { id }, AbortSignal.timeout(STATE_MS * 10)).catch(() => {})),
  }

  private async openBench(call: BenchCall, signal?: AbortSignal): Promise<BenchOpened> {
    const noBox = (message: string): BenchOpened => ({ kind: 'refused', code: 'no_box', message })
    try {
      const response = await this.post('/v1/benches', call, within(signal, (this.options.waitMs ?? WAY_MS) + OPEN_MS))
      if (response.status === 401) return noBox('The service of the sealed boxes does not take the key of this Runtime.')
      if (response.status === 404) return noBox('The service of the sealed boxes is of an earlier version, which keeps no workbenches.')
      if (response.status === 400 || response.status === 413) return { kind: 'refused', code: 'bad_call', message: 'The service of the sealed boxes does not take this call. Is it of the same version as this Runtime?' }
      return response.ok ? Opened.parse(await response.json()) : noBox(`The service of the sealed boxes has a mistake (${response.status}).`)
    } catch (error) {
      signal?.throwIfAborted()
      return noBox(error instanceof z.ZodError ? 'The service of the sealed boxes gave no answer that makes sense.' : 'The service of the sealed boxes does not answer.')
    }
  }

  private async askBench(id: string, key: string, ask: BenchAsk, body?: Uint8Array, signal?: AbortSignal): Promise<BenchAnswer> {
    try {
      const response = await this.ask('/v1/benches/ask', { method: 'POST', headers: { 'content-type': FRAMES }, body: Buffer.concat(framesOfBenchAsk(id, key, ask, body)), signal: within(signal, ACT_MS) })
      if (!response.ok) return { kind: 'away', why: `The service of the sealed boxes does not do this (${response.status}).` }
      const reader = new FrameReader()
      const pieces: Uint8Array[] = []
      let answer: z.infer<typeof Answered>['answer'] | null = null
      let room = MOST_SAID + MOST_ANSWER
      for await (const piece of piecesOf(response.body)) {
        room -= piece.byteLength
        if (room < 0) throw new BadFrame('The answer is too long.')
        for (const frame of reader.push(piece)) {
          if (answer === null) answer = Answered.parse(frame.head).answer
          else pieces.push(frame.body)
        }
      }
      if (answer === null) throw new BadFrame('The answer has no head.')
      return answer.kind === 'gone' ? answer : { ...answer, body: new Uint8Array(Buffer.concat(pieces)) }
    } catch (error) {
      signal?.throwIfAborted()
      return { kind: 'away', why: error instanceof z.ZodError || error instanceof BadFrame ? 'The service of the sealed boxes gave no answer that makes sense.' : 'The service of the sealed boxes does not answer.' }
    }
  }

  private post(path: string, body: object, signal: AbortSignal): Promise<Response> {
    return this.ask(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal })
  }

  /** How the service is. Null: nobody can say. */
  async state(): Promise<ServiceState | null> {
    return (await this.look()).state
  }

  /** The same, and why there is none. Whoever reads "does not answer" looks at the network, and the reason may be the key. */
  async look(): Promise<{ state: ServiceState } | { state: null; why: string | null }> {
    try {
      const response = await this.ask('/v1/state', { signal: AbortSignal.timeout(STATE_MS) })
      if (response.status === 401) return { state: null, why: 'The service of the sealed boxes does not take the key of this Runtime.' }
      if (!response.ok) return { state: null, why: `The service of the sealed boxes has a mistake (${response.status}).` }
      return { state: State.parse(await response.json()) }
    } catch (error) {
      const isOdd = error instanceof z.ZodError || error instanceof SyntaxError
      return { state: null, why: isOdd ? 'The service of the sealed boxes gave no answer that makes sense. Is it of the same version as this Runtime?' : null }
    }
  }

  async run(call: BoxCall, signal?: AbortSignal): Promise<BoxEnd> {
    signal?.throwIfAborted()
    const from = performance.now()
    const time = AbortSignal.timeout(call.limits.seconds * 1000 + (this.options.waitMs ?? WAY_MS) + WAY_MS)
    const noBox = (message: string): BoxEnd => ({ kind: 'refused', code: 'no_box', message })
    let isThere = false
    try {
      const response = await this.ask('/v1/run', { method: 'POST', headers: { 'content-type': FRAMES }, body: Buffer.concat(framesOfCall(call)), signal: signal ? AbortSignal.any([signal, time]) : time })
      isThere = true
      if (response.status === 401) return noBox('The service of the sealed boxes does not take the key of this Runtime.')
      if (response.status === 400 || response.status === 413) return { kind: 'refused', code: 'bad_call', message: 'The service of the sealed boxes does not take this call. Is it of the same version as this Runtime?' }
      if (!response.ok) return noBox(`The service of the sealed boxes has a mistake (${response.status}).`)
      return await endOf(response, call)
    } catch (error) {
      signal?.throwIfAborted()
      // a line that never came about has begun nothing; one that broke has perhaps, and in a box nothing counts twice
      if (!isThere && isRefused(error)) return noBox('The service of the sealed boxes does not answer.')
      return { kind: 'lost', message: error instanceof BadFrame || error instanceof z.ZodError ? 'The service of the sealed boxes gave no answer that makes sense.' : 'The line to the sealed box broke.', times: { waitedMs: 0, startMs: 0, tookMs: Math.round(performance.now() - from) } }
    }
  }

  private ask(path: string, init: RequestInit): Promise<Response> {
    const { address, key, fetch: way = fetch } = this.options
    // in the closed network of the company, without its proxy. A program may say nothing for longer than Bun waits by itself: the signals end it
    return way(`${address}${path}`, { ...init, headers: { ...init.headers, authorization: `Bearer ${key}` }, proxy: false, timeout: false } as RequestInit)
  }
}

const within = (signal: AbortSignal | undefined, ms: number): AbortSignal => (signal ? AbortSignal.any([signal, AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms))
const isRefused = (error: unknown): boolean => ['ConnectionRefused', 'ECONNREFUSED', 'ENOTFOUND', 'FailedToOpenSocket', 'ConnectionClosed', 'EHOSTUNREACH'].includes(String((error as { code?: unknown }).code))

async function endOf(response: Response, { limits }: BoxCall): Promise<BoxEnd> {
  const reader = new FrameReader()
  const texts = { output: [] as Uint8Array[], errors: [] as Uint8Array[] }
  const files = new Map<string, Uint8Array[]>()
  let room = limits.disk + limits.output + 4 * 1024 * 1024
  for await (const piece of piecesOf(response.body)) {
    room -= piece.byteLength
    if (room < 0) throw new BadFrame('The answer is larger than its limits.')
    for (const { head, body } of reader.push(piece)) {
      const said = Said.parse(head)
      if (said.is === 'output') texts[said.of].push(body)
      else if (said.is === 'file') {
        if (whyNoName(said.name) !== null || (files.size >= limits.files && !files.has(said.name))) throw new BadFrame('The answer has a file that it cannot have.')
        files.set(said.name, [...(files.get(said.name) ?? []), body])
      } else {
        const { end } = said
        const text = { output: Buffer.concat(texts.output).toString('utf8'), errors: Buffer.concat(texts.errors).toString('utf8') }
        if (end.kind === 'ended') return { ...end, ...text, files: [...files].map(([name, pieces]) => ({ name, bytes: new Uint8Array(Buffer.concat(pieces)) })) }
        return end.kind === 'broke_off' ? { ...end, ...text } : end
      }
    }
  }
  throw new BadFrame('The answer has no end.')
}

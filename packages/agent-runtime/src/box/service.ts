/**
 * The service that makes the boxes, as a program of its own (SBX-1). It alone reaches the Docker Engine or the cluster, and the Runtime asks it
 * over HTTP with a key. It has no database, no secret but this key, and knows neither areas nor runs: whether a call may be made at all, the
 * Runtime has decided before.
 */
import { createHash, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { BadFrame, fileFrames, frameOf, FrameReader, piecesOf } from './frames.ts'
import { type BoxKeeper, MOST_PROGRAM } from './keeper.ts'
import type { BenchKeeper } from './benches.ts'
import type { ComputerKeeper } from './computers.ts'
import type { ReaderKeeper } from './readers.ts'
import { BENCH_IMAGES, type BenchAnswer, type BenchAsk, type BenchOpened, BOX_LANGUAGES, type BoxCall, type BoxEnd, BROWSER, COMPUTER_KEYS, MOST_OF_GIT, PACKAGE_KINDS, type ComputerAsk, type ComputerOpened, type ReaderOpened, type ServiceState } from '../contracts/index.ts'

/** The type of what goes to the service and comes back: frames (`frames.ts`). */
export const FRAMES = 'application/x-nexgile-box'

const Limit = z.number().positive()
export const CallHead = z.object({
  do: z.literal('call'),
  language: z.enum([...BOX_LANGUAGES, BROWSER]),
  sites: z.array(z.string().max(300)).max(1000),
  never: z.array(z.string().max(300)).max(1000).optional(),
  limits: z.object({ seconds: Limit, memory: Limit, processes: Limit, disk: Limit, output: Limit, files: Limit }),
  writtenBy: z.enum(['people', 'agent']),
})
const FileHead = z.object({ do: z.literal('file'), name: z.string().max(1000) })

export function framesOfCall({ program, files, ...head }: BoxCall): Uint8Array[] {
  return [frameOf({ do: 'call', ...head }, Buffer.from(program)), ...files.flatMap(({ name, bytes }) => [...fileFrames({ do: 'file', name }, bytes)])]
}

async function callOf(body: ReadableStream<Uint8Array> | null, mostBytes: number): Promise<BoxCall> {
  const reader = new FrameReader()
  let call: Omit<BoxCall, 'files'> | null = null
  const files = new Map<string, Uint8Array[]>()
  let room = mostBytes
  for await (const piece of piecesOf(body)) {
    room -= piece.byteLength
    if (room < 0) throw new BadFrame('The call is larger than a box.')
    for (const { head, body: bytes } of reader.push(piece)) {
      if (call === null) {
        const { do: _, ...known } = CallHead.parse(head)
        call = { ...known, program: Buffer.from(bytes).toString('utf8') }
        continue
      }
      const { name } = FileHead.parse(head)
      files.set(name, [...(files.get(name) ?? []), bytes])
    }
  }
  if (call === null) throw new BadFrame('The call has no program.')
  return { ...call, files: [...files].map(([name, pieces]) => ({ name, bytes: new Uint8Array(Buffer.concat(pieces)) })) }
}

function framesOfEnd(end: BoxEnd): Uint8Array[] {
  if (end.kind === 'refused' || end.kind === 'lost') return [frameOf({ is: 'end', end })]
  const { output, errors, ...rest } = end
  const files = end.kind === 'ended' ? end.files : []
  return [
    ...fileFrames({ is: 'output', of: 'output' }, Buffer.from(output)),
    ...fileFrames({ is: 'output', of: 'errors' }, Buffer.from(errors)),
    ...files.flatMap(({ name, bytes }) => [...fileFrames({ is: 'file', name }, bytes)]),
    frameOf({ is: 'end', end: { ...rest, ...(end.kind === 'ended' ? { files: [] } : {}) } }),
  ]
}

/** The type of the answer to an act on a computer, and to what a page is asked: the line of the program in the box, which the Runtime reads for itself. */
export const SAID = 'application/x-nexgile-computer'
const Id = z.string().min(1).max(500)
const Sites = z.array(z.string().max(300)).max(1000)
const Yes = z.object({ seal: z.string().max(200), says: z.array(z.string().max(20_000)).max(100) }).optional()
const Name = z.string().max(5_000)
const ComputerCallBody = z.object({
  id: Id, sites: Sites, never: Sites, forms: Sites, free: z.array(z.string().max(500)).max(500), language: z.string().max(100).nullable(), saved: z.string().max(8 * 1024 * 1024).nullable(), keepSeconds: z.number().positive().max(86_400),
})
const Ask = z.discriminatedUnion('do', [
  z.object({ do: z.literal('look') }), z.object({ do: z.literal('open'), address: Name, yes: Yes }),
  z.object({ do: z.literal('press'), on: Name, yes: Yes }), z.object({ do: z.literal('enter'), on: Name, yes: Yes }),
  z.object({ do: z.literal('fill'), on: Name, with: z.string().max(200_000) }), z.object({ do: z.literal('choose'), on: Name, with: Name }),
  z.object({ do: z.literal('attach'), on: Name, name: z.string().max(500), type: z.string().max(200), bytes: z.base64() }),
  z.object({ do: z.literal('back') }), z.object({ do: z.literal('tab'), tab: z.int().min(1).max(100), close: z.boolean().optional() }),
  z.object({ do: z.literal('sign_in'), site: z.string().max(300), name: Name, password: Name }), z.object({ do: z.literal('code'), code: z.string().max(200) }),
  z.object({ do: z.literal('point'), x: z.number().min(0).max(10_000), y: z.number().min(0).max(10_000), yes: Yes }), z.object({ do: z.literal('type'), text: z.string().max(200_000) }),
  z.object({ do: z.literal('key'), name: z.enum(COMPUTER_KEYS), yes: Yes }), z.object({ do: z.literal('scroll'), down: z.number().min(-10_000).max(10_000) }),
]).and(z.object({ by: z.enum(['agent', 'person', 'self']), aim: z.boolean().optional() }))
const ActBody = z.object({ id: Id, key: Id, ask: Ask })
const NO_COMPUTERS: ComputerOpened = { kind: 'refused', code: 'no_box', message: 'The service of the sealed boxes keeps no computers here.' }

// --- workbenches (TOL-4): what is asked and what is answered goes as frames, because a part of a folder can be in it

const FilePath = z.string().min(1).max(5_000)
const Whole = z.int().min(0)
const BenchCallBody = z.object({
  id: Id, image: z.enum(BENCH_IMAGES), sites: Sites, never: Sites,
  packages: z.array(z.object({ kind: z.enum(PACKAGE_KINDS), address: z.url({ protocol: /^https?$/ }).max(2_000), only: z.array(z.string().max(300)).max(5_000).nullable(), hosts: Sites, login: z.object({ name: Name, password: Name }).optional() })).max(10),
  repositories: z.array(z.object({ path: z.string().min(1).max(1_000), address: z.url({ protocol: /^https?$/ }).max(2_000), headers: z.record(z.string().max(200), z.string().max(20_000)), ca: z.string().max(200_000).optional(),
    given: z.object({ mainBranch: z.string().max(1_000), refs: z.record(z.string().max(1_000), z.string().max(64)), pack: z.base64() }).optional(),
  })).max(200).default([]),
  author: z.object({ name: z.string().max(300), email: z.string().max(300), committer: z.string().max(300) }).nullable().default(null),
  limits: z.object({ memory: Limit, disk: Limit, processes: Limit, processors: Limit }), keepSeconds: z.number().positive().max(86_400),
})
const BenchAskBody = z.discriminatedUnion('do', [
  z.object({ do: z.literal('run'), id: Id, seconds: z.number().positive().max(86_400), folder: FilePath.optional(), background: z.boolean().optional() }),
  z.object({ do: z.literal('look'), id: Id, after: Whole.optional(), wait: Whole.max(120_000).optional(), most: Whole.optional() }),
  z.object({ do: z.literal('stop'), id: Id, why: z.string().max(100).optional() }), z.object({ do: z.literal('state') }),
  z.object({ do: z.literal('read'), path: FilePath, from: z.int().optional(), lines: Whole.optional(), most: Whole.optional() }),
  z.object({ do: z.literal('write'), path: FilePath }), z.object({ do: z.literal('change'), path: FilePath, old: Whole, all: z.boolean().optional() }),
  z.object({ do: z.literal('list'), path: FilePath.optional(), depth: Whole.optional(), most: Whole.optional() }),
  z.object({ do: z.literal('find'), path: FilePath.optional(), name: z.string().max(1_000).optional(), pattern: z.boolean().optional(), any_case: z.boolean().optional(), hidden: z.boolean().optional() }),
  z.object({ do: z.literal('bytes_of'), path: FilePath, at: Whole.optional(), most: Whole.optional() }), z.object({ do: z.literal('put_all'), list: Whole }),
  z.object({ do: z.literal('put'), path: FilePath, mode: Whole.optional(), time: z.number().optional(), first: z.boolean(), last: z.boolean() }),
  z.object({ do: z.literal('changes'), all: z.boolean().optional() }), z.object({ do: z.literal('changed_bytes'), number: Whole, at: Whole, most: Whole }),
  z.object({ do: z.literal('kept'), number: Whole.optional(), asItIs: z.boolean().optional() }), z.object({ do: z.literal('begin_in'), folder: FilePath }),
  z.object({ do: z.literal('git'), id: Id, args: z.array(z.string().max(5_000)).min(1).max(1_000), folder: FilePath, seconds: z.number().positive().max(3_600), most: Whole.max(MOST_OF_GIT) }),
])
const BenchAskHead = z.object({ do: z.literal('ask'), id: Id, key: Id, ask: BenchAskBody })
/** Of what is asked: a command, or a piece of a file. The keeper says no to more than 1 MB, in words for whoever wrote it. */
const MOST_ASKED = 8 * 1024 * 1024
const NO_BENCHES: BenchOpened = { kind: 'refused', code: 'no_box', message: 'The service of the sealed boxes keeps no workbenches here.' }

export const framesOfBenchAsk = (id: string, key: string, ask: BenchAsk, body?: Uint8Array): Uint8Array[] => [frameOf({ do: 'ask', id, key, ask }), ...(body ? fileFrames({ do: 'body' }, body) : [])]
const framesOfBenchAnswer = (answer: BenchAnswer): Uint8Array[] => {
  if (answer.kind !== 'said') return [frameOf({ is: 'answer', answer })]
  const { body, ...rest } = answer
  return [frameOf({ is: 'answer', answer: rest }), ...fileFrames({ is: 'body' }, body)]
}

const PartHeaders = z.record(z.string().max(500), z.string().max(100_000))
const ReaderCallBody = z.object({ id: Id, language: z.string().max(100).nullable(), agent: z.string().max(500), keepSeconds: z.number().positive().max(86_400) })
const Answered = { status: z.int().min(100).max(599).nullable(), headers: PartHeaders, bytes: z.base64() }
const ReaderAskBody = z.object({
  id: Id, page: z.string().min(1).max(100),
  ask: z.discriminatedUnion('do', [
    z.object({ do: z.literal('begin'), address: Name, document: z.object(Answered), waitsFor: z.string().max(1_000).nullable(), most: Whole, withPicture: z.boolean(), pauseMs: z.number().min(0) }),
    z.object({ do: z.literal('next'), ms: Whole.max(60_000) }), z.object({ do: z.literal('give'), parts: z.array(z.object({ number: Whole, ...Answered })).max(1_000) }), z.object({ do: z.literal('end') }),
  ]),
})
/** Of what a page is given in one ask: its document, or a script. */
const MOST_GIVEN = 64 * 1024 * 1024
const NO_READERS: ReaderOpened = { kind: 'refused', code: 'no_box', message: 'The service of the sealed boxes keeps no browsers that read pages here.' }

const sameKey = (one: string, other: string): boolean => timingSafeEqual(createHash('sha256').update(one).digest(), createHash('sha256').update(other).digest())

type Keeper = Pick<BoxKeeper, 'run' | 'state' | 'stop'> & { hasTried?: boolean }
const NO_BROWSER: BoxEnd = { kind: 'refused', code: 'no_box', message: 'The service of the sealed boxes has no box with a browser here.' }

export interface ServiceOptions {
  keeper: Keeper
  /** Of the boxes with a browser. Without it, there are none. */
  browser?: Keeper
  /** The computers that stay open, and the keeper of their boxes. Without it, there are none. */
  computers?: { boxes: Keeper; keeper: Pick<ComputerKeeper, 'open' | 'act' | 'close' | 'stop'> }
  /** The workbenches, and the keeper of their boxes. Without it, there are none. */
  benches?: { boxes: Keeper; keeper: Pick<BenchKeeper, 'open' | 'ask' | 'net' | 'close' | 'stop' | 'images' | 'processors'> }
  /** The browsers that read pages, and the keeper of their boxes. Without it, there are none. */
  readers?: { boxes: Keeper; keeper: Pick<ReaderKeeper, 'open' | 'ask' | 'close' | 'stop'> }
  /** The Runtime sends it with each request. */
  key: string
  listen: { host: string; port: number }
  onError(error: unknown): void
}

/** Opens the port. */
export function serveBoxes({ keeper, browser, computers, benches, readers, key, listen, onError }: ServiceOptions): { url: string; stop(): Promise<void> } {
  const mostBytes = Math.max(keeper.state.limits.disk + MOST_PROGRAM, benches ? MOST_ASKED : 0, readers ? MOST_GIVEN : 0) + 4 * 1024 * 1024
  const server = Bun.serve({
    hostname: listen.host,
    port: listen.port,
    reusePort: false,
    development: false,
    maxRequestBodySize: mostBytes,
    async fetch(request, own) {
      const { pathname } = new URL(request.url)
      // whether it lives, and not whether boxes work: a new start of the service makes no Docker
      if (pathname === '/health/live') return new Response('ok')
      if (!sameKey(request.headers.get('authorization') ?? '', `Bearer ${key}`)) return Response.json({ error: 'This key is not right.' }, { status: 401 })
      if (pathname === '/v1/state' && request.method === 'GET') return Response.json({ ...keeper.state, browser: browser?.state ?? null, computers: computers?.boxes.state ?? null, readers: readers?.boxes.state ?? null, benches: benches ? { ...benches.boxes.state, images: benches.keeper.images, processors: benches.keeper.processors } : null, hasTried: keeper.hasTried && browser?.hasTried !== false && computers?.boxes.hasTried !== false && benches?.boxes.hasTried !== false } satisfies ServiceState & { hasTried?: boolean })
      if (pathname.startsWith('/v1/computers') && request.method === 'POST') {
        // an act may wait for the one before it, and for a site
        own.timeout(request, 0)
        return ofComputers(pathname, request, computers?.keeper)
      }
      if (pathname.startsWith('/v1/benches') && request.method === 'POST') {
        own.timeout(request, 0)
        return ofBenches(pathname, request, benches?.keeper)
      }
      if (pathname.startsWith('/v1/readers') && request.method === 'POST') {
        own.timeout(request, 0)
        return ofReaders(pathname, request, readers?.keeper)
      }
      if (pathname !== '/v1/run' || request.method !== 'POST') return Response.json({ error: 'There is nothing here.' }, { status: 404 })
      // a program may take longer than a line may be silent
      own.timeout(request, 0)
      let call: BoxCall
      try {
        call = await callOf(request.body, mostBytes)
      } catch (error) {
        if (error instanceof BadFrame || error instanceof z.ZodError) return Response.json({ error: 'This is no call for a box.' }, { status: 400 })
        throw error
      }
      try {
        return new Response(Buffer.concat(framesOfEnd(await (call.language !== BROWSER ? keeper.run(call, request.signal) : (browser?.run(call, request.signal) ?? NO_BROWSER)))), { headers: { 'content-type': FRAMES } })
      } catch (error) {
        // nobody waits for the answer any more
        if (request.signal.aborted) return new Response(null, { status: 499 })
        throw error
      }
    },
    error(error) {
      onError(error)
      return Response.json({ error: 'The service has a mistake.' }, { status: 500 })
    },
  })
  return {
    url: `http://${listen.host.includes(':') ? `[${listen.host}]` : listen.host}:${server.port}`,
    async stop() {
      await server.stop(true)
      await Promise.all([computers?.keeper.stop(), benches?.keeper.stop(), readers?.keeper.stop()])
      await Promise.all([keeper.stop(), browser?.stop(), computers?.boxes.stop(), benches?.boxes.stop(), readers?.boxes.stop()])
    },
  }
}

async function ofComputers(path: string, request: Request, keeper?: Pick<ComputerKeeper, 'open' | 'act' | 'close'>): Promise<Response> {
  const read = <T>(schema: z.ZodType<T>, given: unknown): T => schema.parse(given)
  try {
    const given: unknown = await request.json()
    switch (path) {
      case '/v1/computers': {
        const call = read(ComputerCallBody, given)
        return Response.json(keeper ? await keeper.open(call, request.signal) : NO_COMPUTERS)
      }
      case '/v1/computers/act': {
        const { id, key, ask } = read(ActBody, given)
        const answer = keeper ? await keeper.act(id, key, ask as ComputerAsk, request.signal) : { kind: 'gone' as const, why: 'There are no computers here.' }
        return answer.kind === 'said' ? new Response(answer.line, { headers: { 'content-type': SAID } }) : Response.json(answer)
      }
      case '/v1/computers/close':
        await keeper?.close(read(z.object({ id: Id }), given).id)
        return Response.json({})
      default:
        return Response.json({ error: 'There is nothing here.' }, { status: 404 })
    }
  } catch (error) {
    // nobody waits for the answer any more. The act goes on, and its answer is there for whoever asks again
    if (request.signal.aborted) return new Response(null, { status: 499 })
    if (error instanceof z.ZodError || error instanceof SyntaxError) return Response.json({ error: 'This is no call for a computer.' }, { status: 400 })
    throw error
  }
}

async function ofReaders(path: string, request: Request, keeper?: Pick<ReaderKeeper, 'open' | 'ask' | 'close'>): Promise<Response> {
  try {
    const given: unknown = await request.json()
    switch (path) {
      case '/v1/readers': {
        const call = ReaderCallBody.parse(given)
        return Response.json(keeper ? await keeper.open(call, request.signal) : NO_READERS)
      }
      case '/v1/readers/ask': {
        const { id, page, ask } = ReaderAskBody.parse(given)
        const answer = keeper ? await keeper.ask(id, page, ask, request.signal) : { kind: 'gone' as const, why: 'There are no such browsers here.' }
        return answer.kind === 'said' ? new Response(answer.line, { headers: { 'content-type': SAID } }) : Response.json(answer)
      }
      case '/v1/readers/close':
        await keeper?.close(z.object({ id: Id }).parse(given).id)
        return Response.json({})
      default:
        return Response.json({ error: 'There is nothing here.' }, { status: 404 })
    }
  } catch (error) {
    // nobody waits for the answer any more
    if (request.signal.aborted) return new Response(null, { status: 499 })
    if (error instanceof z.ZodError || error instanceof SyntaxError) return Response.json({ error: 'This is no call for a browser that reads pages.' }, { status: 400 })
    throw error
  }
}

async function ofBenches(path: string, request: Request, keeper?: Pick<BenchKeeper, 'open' | 'ask' | 'net' | 'close'>): Promise<Response> {
  try {
    switch (path) {
      case '/v1/benches':
        return Response.json(keeper ? await keeper.open(BenchCallBody.parse(await request.json()), request.signal) : NO_BENCHES)
      case '/v1/benches/ask': {
        const { id, key, ask, body } = await askOf(request.body)
        const answer: BenchAnswer = keeper ? await keeper.ask(id, key, ask, body, request.signal) : { kind: 'gone', why: 'There are no workbenches here.' }
        return new Response(Buffer.concat(framesOfBenchAnswer(answer)), { headers: { 'content-type': FRAMES } })
      }
      case '/v1/benches/net': {
        const { id, after } = z.object({ id: Id, after: Whole }).parse(await request.json())
        return Response.json({ net: (await keeper?.net(id, after)) ?? [] })
      }
      case '/v1/benches/close':
        await keeper?.close(z.object({ id: Id }).parse(await request.json()).id)
        return Response.json({})
      default:
        return Response.json({ error: 'There is nothing here.' }, { status: 404 })
    }
  } catch (error) {
    // nobody waits for the answer any more. What was begun goes on in the box
    if (request.signal.aborted) return new Response(null, { status: 499 })
    if (error instanceof z.ZodError || error instanceof SyntaxError || error instanceof BadFrame) return Response.json({ error: 'This is no call for a workbench.' }, { status: 400 })
    throw error
  }
}

async function askOf(stream: ReadableStream<Uint8Array> | null): Promise<{ id: string; key: string; ask: BenchAsk; body?: Uint8Array }> {
  const reader = new FrameReader()
  const pieces: Uint8Array[] = []
  let head: z.infer<typeof BenchAskHead> | null = null
  let room = MOST_ASKED
  for await (const piece of piecesOf(stream)) {
    room -= piece.byteLength
    if (room < 0) throw new BadFrame('This is too long.')
    for (const frame of reader.push(piece)) {
      if (head === null) head = BenchAskHead.parse(frame.head)
      else pieces.push(frame.body)
    }
  }
  if (head === null) throw new BadFrame('Nothing is asked.')
  const { id, key, ask } = head
  return { id, key, ask: ask as BenchAsk, ...(pieces.length > 0 && { body: new Uint8Array(Buffer.concat(pieces)) }) }
}

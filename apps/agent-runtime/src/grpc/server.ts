/**
 * The port of the gRPC interface (BLD-11). Each call becomes the request of its route and goes the way of every request: the same rights, limits,
 * rules, record, counts and log. Nothing is decided here. What this adds is the way in and out: messages for JSON, a stream of messages for a
 * stream of events, statuses for errors, and certificates.
 */
import { type EventEmitter, once } from 'node:events'
import * as grpc from '@grpc/grpc-js'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import { HttpError } from '../http/errors.ts'
import { requestHandler } from '../http/handler.ts'
import { type Route, RouteTable } from '../http/routes.ts'
import { errorWords } from '../log.ts'
import type { Runtime } from '../runtime.ts'
import { readiness } from '../routes/health.ts'
import { ROUTES } from '../routes/index.ts'
import { type Call, CALLS, methodPath } from './calls.ts'
import { CodecError, decode, encode, namesOf } from './codec.ts'
import { CallError, toldAs, type ToldError, TRAILERS } from './errors.ts'
import { HEALTH, isStream, REFLECTION, reflected } from './reflection.ts'
import { CertificateProblem, type Certificates, type GrpcSettings, namesIn, readCertificates } from './settings.ts'
import { type Came, callerOver } from './who.ts'

type Json = Record<string, unknown>

/** A piece of a file has 4 MB, and its frame a little more. Whatever is larger is refused before it is read. */
const MOST_IN_A_MESSAGE = 4 * 1024 * 1024 + 64 * 1024
/** What `TakeFile` puts into one message. */
const PIECE_BYTES = 256 * 1024
/** After a stream that brought nothing ended at once, the next one waits. */
const PAUSE_MS = 1_000
/** Where nothing can be followed, `Wait` looks again after so long. */
const LOOKS_MS = [250, 500, 1_000, 2_000, 5_000] as const
const LOOK_AT_FILES_MS = 60_000
/** From so many days before its end on, the log says every day that the certificate ends. */
const ENDS_SOON_DAYS = 14
const DAY_MS = 86_400_000

const comeBack = (): CallError => toldAs({ code: 'unavailable', reason: 'stopping', message: 'This program of the Runtime stops for an update. Come back at once: another one answers, and nothing is lost.' }, '1')
const badRequest = (message: string, fields?: ToldError['fields']): CallError => toldAs({ code: 'bad_request', message, ...(fields && { fields }) }, null)

interface Asked {
  runtime: Runtime
  call: Call
  came: Came
  headers: Record<string, string>
  /** Aborted when nobody waits for the answer any more. */
  signal: AbortSignal
  handle(request: Request): Promise<Response>
}
interface Asking {
  body?: ReadableStream<Uint8Array> | object
  headers?: Record<string, string>
  signal?: AbortSignal
}

let known: ReadonlyMap<string, Route> | null = null
/** Made with the first request: the routes and the program know each other. */
const routeOf = (id: string): Route => (known ??= new Map(ROUTES.map((route) => [route.id, route as Route]))).get(id)!

/** One request of a route, as REST has it. */
async function ask(asked: Asked, id: string, json: Json, { body, headers, signal = asked.signal }: Asking = {}): Promise<Response> {
  const route = routeOf(id)
  const { path, secure: _, origin: __ } = asked.runtime.settings.address
  const left = new Map(Object.entries(json))
  const at = route.path.replace(/:([a-z]+)/gi, (_, name: string) => {
    const value = left.get(name)
    left.delete(name)
    if (typeof value !== 'string' || value === '') throw badRequest(`"${name}" is missing.`, [{ field: name, message: 'is missing' }])
    return encodeURIComponent(value)
  })
  const url = new URL(`http://grpc.invalid${path}${at}`)
  const isInAddress = !route.body
  if (isInAddress) for (const [name, value] of left) if (value !== undefined) url.searchParams.set(name, String(value))
  const sent = body ?? (isInAddress ? undefined : Object.fromEntries(left))
  const isStreamed = sent instanceof ReadableStream
  return await asked.handle(new Request(url.href, {
    method: route.method, signal,
    headers: { ...asked.headers, ...(sent !== undefined && { 'content-type': isStreamed ? 'application/octet-stream' : 'application/json' }), ...headers },
    ...(sent !== undefined && { body: isStreamed ? sent : JSON.stringify(sent) }),
  }))
}

/** The JSON of an answer. Throws what the caller is told when it is an error. */
async function jsonOf(response: Response): Promise<Json> {
  if (response.ok) return response.status === 204 || response.body === null ? {} : ((await response.json()) as Json)
  const { error } = (await response.json().catch(() => ({}))) as { error?: ToldError }
  throw toldAs(error ?? { code: 'internal', message: 'Something went wrong in the Runtime.' }, response.headers.get('retry-after'))
}

/** What the call takes that is not a field of its route. */
function ownParts(request: Json): { json: Json; key: string | undefined; stopWithCall: boolean } {
  const { key, stopWithCall, ...json } = request
  if (key !== undefined && (typeof key !== 'string' || !/^[\x21-\xff](?:[\x20-\xff]*[\x21-\xff])?$/.test(key))) throw badRequest('"key" has to be 1 to 255 plain characters, without a blank at its beginning or end.', [{ field: 'key', message: 'is not a key' }])
  return { json, key, stopWithCall: stopWithCall === true }
}
const withKey = (key: string | undefined): Asking => (key === undefined ? {} : { headers: { 'idempotency-key': key } })

/** The names of the call back into those of its route. */
function forRoute({ fixed, named, route }: Call, json: Json): Json {
  const all = { ...json, ...fixed }
  for (const [name, here] of Object.entries(named ?? {})) {
    all[name] = all[here]
    delete all[here]
  }
  if (route !== 'questions.answer') return all
  const { noAnswer, ...rest } = all as Json
  if (noAnswer === true && rest.answer !== undefined) throw badRequest('Send "answer" or "no_answer", and not both.', [{ field: 'no_answer', message: 'stands beside an answer' }])
  return noAnswer === true ? { ...rest, answer: null } : rest
}

interface StreamEvent { id: string | null; type: string; data: Json }

/** The events of one answer that stays open, as they come, until `signal`. Whoever takes no more of them closes the answer. */
async function* eventsIn(body: ReadableStream<Uint8Array>, signal: AbortSignal): AsyncGenerator<StreamEvent> {
  const reader = body.getReader()
  const leave = (): void => void reader.cancel().catch(() => {})
  signal.addEventListener('abort', leave)
  try {
    if (signal.aborted) return
    let rest = ''
    const text = new TextDecoder()
    for (let piece = await reader.read(); !piece.done; piece = await reader.read()) {
      rest += text.decode(piece.value, { stream: true })
      for (let end = rest.indexOf('\n\n'); end >= 0; end = rest.indexOf('\n\n')) {
        let [id, type, data] = [null as string | null, 'message', '']
        for (const line of rest.slice(0, end).split('\n')) {
          if (line.startsWith('data: ')) data = line.slice(6)
          else if (line.startsWith('event: ')) type = line.slice(7)
          else if (line.startsWith('id: ')) id = line.slice(4)
        }
        rest = rest.slice(end + 2)
        if (data !== '') yield { id, type, data: JSON.parse(data) as Json }
      }
    }
  } finally {
    signal.removeEventListener('abort', leave)
    leave()
  }
}

const sleep = async (ms: number, signal: AbortSignal): Promise<void> => {
  if (signal.aborted) return
  await new Promise<void>((done) => {
    const over = (): void => {
      clearTimeout(timer)
      signal.removeEventListener('abort', over)
      done()
    }
    const timer = setTimeout(over, ms)
    signal.addEventListener('abort', over)
  })
}

/**
 * What a route tells in an answer that stays open, for as long as the call lasts. REST ends such an answer after ten minutes, and a browser comes
 * again with the last id: here this does so, and asks anew each time who calls. `from`: the id of the last event that the caller has.
 */
async function* followed(asked: Asked, id: string, json: Json, from: string | null): AsyncGenerator<StreamEvent> {
  let last = from
  const { came, runtime: { clock } } = asked
  for (;;) {
    const began = performance.now()
    const over = new AbortController()
    const signal = AbortSignal.any([asked.signal, over.signal])
    const response = await ask(asked, id, last === null ? json : { ...json, after: last }, { signal, headers: { accept: 'text/event-stream' } })
    if (response.status === 204) return
    if (!response.ok || !response.body || !response.headers.get('content-type')?.startsWith('text/event-stream')) {
      await jsonOf(response)
      throw toldAs({ code: 'not_found', reason: 'part_off', message: 'Nothing can be followed in this area: the part "programs" is off. An administrator turns it on on the page "New parts".' }, null)
    }
    let count = 0
    // when the token ends, it is asked again who calls: whoever has no other one hears that they are not signed in
    const ends = came.until && setTimeout(() => over.abort(), Math.max(1, came.until.getTime() - clock.now().getTime()))
    try {
      for await (const event of eventsIn(response.body, signal)) {
        if (event.type !== 'alive') count++
        yield event
        if (event.id !== null) last = event.id
      }
    } catch (error) {
      // the answer broke because its reader was too slow or left: whoever is still there goes on behind the last event
      if (error instanceof CallError || asked.signal.aborted) throw error
    } finally {
      clearTimeout(ends)
    }
    if (asked.signal.aborted) return
    if (asked.runtime.stopping) throw comeBack()
    if (count === 0 && performance.now() - began < PAUSE_MS) await sleep(PAUSE_MS, asked.signal)
  }
}

const isOver = (state: unknown): boolean => ['done', 'failed', 'canceled', 'overdue'].includes(state as string)

async function waited(asked: Asked, json: Json): Promise<Json> {
  let run = await jsonOf(await ask(asked, 'runs.get', json))
  for (let look = 0; !isOver(run.state) && !asked.signal.aborted; look++) {
    if (asked.runtime.stopping) throw comeBack()
    const response = await ask(asked, 'runs.events', { ...json, after: run.events }, { headers: { accept: 'text/event-stream' } })
    if (response.ok && response.headers.get('content-type')?.startsWith('text/event-stream')) {
      for await (const { type } of eventsIn(response.body!, asked.signal)) if (type === 'run.done' || type === 'run.failed') break
    } else {
      // so many are open for this caller that this one looks from time to time
      if (response.status === 429) await response.body?.cancel()
      else await jsonOf(response)
      if (response.status !== 204) await sleep(LOOKS_MS[Math.min(look, LOOKS_MS.length - 1)]!, asked.signal)
    }
    run = await jsonOf(await ask(asked, 'runs.get', json))
  }
  return run
}

/** Says something to an agent, and everything that belongs to its answer until this is over. */
async function* talked(asked: Asked, { json, key }: { json: Json; key: string | undefined }, began: (turn: { area: string; conversation: string; turn: number }) => void): AsyncGenerator<Json> {
  const area = json.area as string
  const { package: pack, agent, conversation: old, ...said } = json
  if (old === undefined && (pack === undefined || agent === undefined)) throw badRequest('Send "conversation" to go on with one, or "package" and "agent" to begin one.', [{ field: 'conversation', message: 'is missing' }])
  if (old !== undefined && (pack !== undefined || agent !== undefined)) throw badRequest('A conversation keeps its agent. Leave "package" and "agent" out, or leave "conversation" out to begin another one.', [{ field: 'agent', message: 'stands beside a conversation' }])
  // from here on is new what comes after the message
  const before = old === undefined ? 0 : ((await jsonOf(await ask(asked, 'conversations.events', { area, conversation: old, as: 'list' }))).last as number)
  const taken = await jsonOf(old === undefined ? await ask(asked, 'conversations.begin', { area, package: pack, agent, ...said }, withKey(key)) : await ask(asked, 'conversations.send', { area, conversation: old, ...said }, withKey(key)))
  const [conversation, turn, isNew] = [taken.conversation as string, taken.turn as number, taken.isNew as boolean]
  began({ area, conversation, turn })
  yield { type: 'conversation', number: 0, turn, conversation, run: taken.run, isNew }
  for await (const { type, data } of followed(asked, 'conversations.events', { area, conversation }, String(isNew ? before : 0))) {
    if (type === 'alive') continue
    if (type === 'again') {
      // its events are not kept for ever, and its words are
      const { messages } = await jsonOf(await ask(asked, 'conversations.messages', { area, conversation, after: 2 * turn - 1, limit: 1 }))
      const parts = answered((messages as Json[]).find((one) => one.role === 'agent' && one.turn === turn))
      yield* parts ?? []
      if (parts) return
      continue
    }
    if (data.turn !== turn) continue
    yield data
    if (type === 'turn.ended' || type === 'turn.failed') return
  }
}
/** The parts of an answer that is over, out of the message. Null: it is still on its way. */
function answered(message: Json | undefined): Json[] | null {
  if (!message || !['answered', 'stopped', 'failed'].includes(message.state as string)) return null
  const { turn } = message
  const parts: Json[] = []
  let at = 0
  for (const { kind, text, ...more } of message.parts as Json[]) {
    if (kind === 'text') {
      parts.push({ type: 'text', number: 0, turn, from: at, text })
      at += (text as string).length
    } else if (kind === 'source') parts.push({ type: 'source', number: 0, turn, source: more })
  }
  return [...parts, message.state === 'failed' ? { type: 'turn.failed', number: 0, turn, problem: message.problem, canTryAgain: message.canTryAgain } : { type: 'turn.ended', number: 0, turn, state: message.state }]
}

type Incoming = AsyncIterator<Buffer>
/** Takes a file out of the pieces of a call. */
async function given(asked: Asked, incoming: Incoming, tell: (file: string) => void): Promise<Json> {
  const { call } = asked
  const [name] = namesOf(`${call.service}.${call.name}`)
  const read = async (): Promise<Json | null> => {
    const next = await incoming.next()
    return next.done ? null : decode(name, next.value, { isRequest: true })
  }
  const first = await read()
  if (!first) throw badRequest('Nothing came. The first message says which file it is.')
  const { data, file: old, received, ...about } = first as { data: Uint8Array; file?: string; received?: number } & Json
  /** The next piece that has something in it. Null: that was all. */
  const more = async (): Promise<Uint8Array | null> => {
    for (;;) {
      const message = await read()
      if (!message) return null
      const { data: piece, ...rest } = message as { data: Uint8Array } & Json
      if (Object.values(rest).some((value) => value !== '' && value !== undefined)) throw badRequest('Only the first message says which file it is. The others have "data" and nothing else.')
      if (piece.length > 0) return piece
    }
  }
  let next = data.length > 0 ? data : await more()
  let problem: unknown = null
  const bytes = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const piece = next ?? (await more())
        next = null
        if (piece) controller.enqueue(piece)
        else controller.close()
      } catch (error) {
        problem = error
        controller.error(error)
      }
    },
  }, { highWaterMark: 0 })
  const take = async (response: Response): Promise<Json> => {
    // what was wrong with a message says more than that the bytes ended
    if (problem !== null && !response.ok) throw problem
    return await jsonOf(response)
  }
  if (call.route !== 'files.begin') return await take(await ask(asked, call.route, about, { body: bytes }))
  const { area } = about
  let file = old
  if (file === undefined) {
    if (received !== undefined) throw badRequest('"received" stands beside "file": the number of the file with which you go on.', [{ field: 'file', message: 'is missing' }])
    if (about.size === undefined) throw badRequest('"size" is missing: say with the first message how large the whole file is.', [{ field: 'size', message: 'is missing' }])
    const begun = await jsonOf(await ask(asked, 'files.begin', about))
    file = begun.id as string
    tell(file)
    if (next === null) return begun
  } else {
    if (received === undefined) throw badRequest('"received" is missing: say how much of the file was here when you asked "GetFile", because your bytes begin behind that.', [{ field: 'received', message: 'is missing' }])
    tell(file)
    if (next === null) return await jsonOf(await ask(asked, 'files.get', { area, file }))
  }
  // where the bytes begin says the caller, who has them. When more came in the meantime, the route refuses it
  return await take(await ask(asked, 'files.go_on', { area, file, from: received ?? 0 }, { body: bytes }))
}

export interface GrpcServer {
  port: number
  healthPort: number | null
  /** The certificate that new callers see. Null: there is none of its own. */
  certificates(): Certificates | null
  /** Looks now whether somebody has put other files in their place, as it does every minute. */
  look(): void
  /** Takes nothing new and lets what is on its way come to its end, for so long. */
  stop(patienceMs: number): Promise<void>
}

/** The routes behind the calls, and no other one. What `stop_with_call` does is `Runs.Stop`. */
const BEHIND: ReadonlySet<string> = new Set(CALLS.flatMap(({ route, also = [] }) => [route, ...also]))

/** Opens the port. Throws a `CertificateProblem`, or an error with the code of the system when the port cannot be used. */
export async function openGrpc(runtime: Runtime, settings: GrpcSettings, { clock, closing }: { clock: Clock; closing: AbortSignal }): Promise<GrpcServer> {
  const { log } = runtime
  const callers = new WeakMap<Request, Came>()
  const answer = requestHandler(runtime, new RouteTable(ROUTES.filter(({ id }) => BEHIND.has(id))), async (request) => {
    const caller = await callerOver(runtime, settings, callers.get(request)!, areaOf(request))
    // a person can do what their browser can: the wall against other sites is for browsers, and no other site can make this call
    if (caller.kind === 'person') request.headers.set('origin', runtime.settings.address.origin)
    return caller
  }, null, { over: 'grpc' })
  const base = runtime.settings.address.path.split('/').length + 3
  const areaOf = (request: Request): string => decodeURIComponent(new URL(request.url).pathname.split('/')[base] ?? '')

  let running = 0
  /** What every call has in common: who comes, how long there is time, and what is said when something goes wrong. */
  async function begun(call: Call, server: grpc.ServerUnaryCall<Buffer, Buffer> | grpc.ServerWritableStream<Buffer, Buffer> | grpc.ServerReadableStream<Buffer, Buffer>, work: (asked: Asked, stopsWith: (stop: () => Promise<unknown>) => void) => Promise<void>, fail: (error: CallError) => void): Promise<void> {
    const gone = new AbortController()
    const deadline = Number(server.getDeadline())
    const line = lineOf(server)
    let stop: (() => Promise<unknown>) | null = null
    let isDone = false
    let isBroken = false
    const leave = (): void => {
      if (isDone || gone.signal.aborted) return
      isBroken = !line.isThere() && Date.now() < deadline
      gone.abort()
    }
    ;(server as EventEmitter).on('cancelled', leave)
    const [authorization] = server.metadata.get('authorization')
    const asked: Asked = {
      runtime, call, signal: gone.signal,
      came: { authorization: typeof authorization === 'string' ? authorization : null, names: settings.authorities === null ? null : namesIn(server.getAuthContext().sslPeerCertificate ?? {}) },
      headers: Object.fromEntries(['traceparent', 'tracestate'].flatMap((name) => (typeof server.metadata.get(name)[0] === 'string' ? [[name, server.metadata.get(name)[0] as string]] : []))),
      handle: async (request) => {
        callers.set(request, asked.came)
        return await answer(request)
      },
    }
    running++
    try {
      if (deadline <= Date.now()) throw new CallError(grpc.status.DEADLINE_EXCEEDED, 'The time that you gave was over before the call was here. Nothing was done.')
      await work(asked, (how) => (stop = how))
      isDone = true
    } catch (error) {
      isDone = !gone.signal.aborted
      if (isDone) fail(asCallError(error))
    } finally {
      running--
    }
    if (gone.signal.aborted && stop && !isBroken) await (stop as () => Promise<unknown>)().catch((error: unknown) => log.warn('grpc_not_stopped', { route: call.route, ...errorWords(error) }))
  }
  function asCallError(error: unknown): CallError {
    if (error instanceof CallError) return error
    if (error instanceof CodecError) return badRequest(error.message)
    if (error instanceof HttpError) return toldAs({ code: error.code, message: error.message }, error.more.headers?.['retry-after'] ?? null)
    log.error('grpc_failed', errorWords(error))
    return toldAs({ code: 'internal', message: 'Something went wrong in the Runtime. The log has the details.' }, null)
  }

  /** What `stop_with_call` does. It is asked for with the rights of the caller, when nobody waits for its answer. */
  const stopRun = (asked: Asked, { area, run }: Json) => async (): Promise<unknown> =>
    await jsonOf(await ask(asked, 'stops.set', { area, covers: 'run', id: run, form: 'end', reason: 'The program that waited for this run has canceled its call.' }, { signal: AbortSignal.timeout(30_000) }))

  const one = (call: Call): grpc.handleUnaryCall<Buffer, Buffer> => (server, done) => {
    const [request, answered] = namesOf(`${call.service}.${call.name}`)
    void begun(call, server, async (asked, stopsWith) => {
      const { json, key, stopWithCall } = ownParts(decode(request, server.request, { isRequest: true }))
      if (stopWithCall) stopsWith(stopRun(asked, json))
      const result = call.kind === 'wait' ? await waited(asked, json) : await jsonOf(await ask(asked, call.route, forRoute(call, json), withKey(key)))
      done(null, encode(answered, result))
    }, (error) => done(error))
  }

  const many = (call: Call): grpc.handleServerStreamingCall<Buffer, Buffer> => (server) => {
    const [request, answered] = namesOf(`${call.service}.${call.name}`)
    void begun(call, server, async (asked, stopsWith) => {
      const { json, key, stopWithCall } = ownParts(decode(request, server.request, { isRequest: true }))
      const { signal } = asked
      const write = async (message: Buffer): Promise<void> => {
        // whoever reads slowly gets the next one when there is room again, and nothing piles up here
        if (!signal.aborted && !server.write(message) && !signal.aborted) await once(server, 'drain', { signal }).catch(() => {})
      }
      server.sendMetadata(new grpc.Metadata())
      if (call.kind === 'take') {
        const response = await ask(asked, call.route, json)
        if (!response.ok) await jsonOf(response)
        for await (const piece of response.body as unknown as AsyncIterable<Uint8Array>) for (let at = 0; at < piece.length && !signal.aborted; at += PIECE_BYTES) await write(encode(answered, { data: piece.subarray(at, at + PIECE_BYTES) }))
      } else if (call.kind === 'talk') {
        const parts = talked(asked, { json, key }, ({ area, conversation, turn }) => {
          if (stopWithCall) stopsWith(async () => await jsonOf(await ask(asked, 'conversations.stop', { area, conversation, turn }, { signal: AbortSignal.timeout(30_000) })))
        })
        for await (const part of parts) await write(encode(answered, part))
      } else {
        const { after, ...rest } = json
        if (stopWithCall) stopsWith(stopRun(asked, json))
        let place: string | null = null
        for await (const { id, type, data } of followed(asked, call.route, rest, after === undefined ? null : String(after))) {
          if (call.route === 'runs.events') {
            if (type !== 'alive') await write(encode(answered, { ...data, type }))
          } else if (type !== 'alive' || (id !== null && id !== place)) await write(encode(answered, { ...data, type, place: id }))
          place = id ?? place
        }
      }
      if (!signal.aborted) server.end()
    }, (error) => void server.emit('error', error))
  }

  const taking = (call: Call): grpc.handleClientStreamingCall<Buffer, Buffer> => (server, done) => {
    const [, answered] = namesOf(`${call.service}.${call.name}`)
    // the stream breaks when the caller goes, and `begun` knows that
    server.on('error', () => {})
    void begun(call, server, async (asked) => {
      const file = await given(asked, server[Symbol.asyncIterator]() as Incoming, (id) => {
        const metadata = new grpc.Metadata()
        metadata.set(TRAILERS.file, id)
        server.sendMetadata(metadata)
      })
      done(null, encode(answered, file))
    }, (error) => done(error))
  }

  const bytes = (value: Buffer): Buffer => value
  const definition = (path: string, { asks, answers }: { asks: boolean; answers: boolean }): grpc.MethodDefinition<Buffer, Buffer> => ({ path, requestStream: asks, responseStream: answers, requestSerialize: bytes, requestDeserialize: bytes, responseSerialize: bytes, responseDeserialize: bytes })

  const server = new grpc.Server({
    'grpc.max_receive_message_length': MOST_IN_A_MESSAGE,
    'grpc.max_send_message_length': -1,
    // a line that is dead is noticed, and one in which nothing moves is not cut by what stands between
    'grpc.keepalive_time_ms': 30_000,
    'grpc.keepalive_timeout_ms': 20_000,
    'grpc.max_concurrent_streams': 1_000,
  })
  for (const service of new Set(CALLS.map((call) => call.service))) {
    const calls = CALLS.filter((call) => call.service === service)
    server.addService(
      Object.fromEntries(calls.map((call) => [call.name, definition(methodPath(call), isStream(call))])),
      Object.fromEntries(calls.map((call) => [call.name, isStream(call).asks ? taking(call) : isStream(call).answers ? many(call) : one(call)])) as grpc.UntypedServiceImplementation,
    )
  }
  if (settings.reflection) {
    for (const name of [REFLECTION, REFLECTION.replace('.v1.', '.v1alpha.')]) {
      server.addService({ Look: definition(`/${name}/ServerReflectionInfo`, { asks: true, answers: true }) }, {
        Look: ((stream) => {
          const look = async (): Promise<void> => {
            const [authorization] = stream.metadata.get('authorization')
            const names = settings.authorities === null ? null : namesIn(stream.getAuthContext().sslPeerCertificate ?? {})
            if (!(await mayLook({ authorization: typeof authorization === 'string' ? authorization : null, names }))) throw toldAs({ code: 'not_signed_in', message: 'Sign in first: this is said only to a program that has an access key here.' }, null)
            stream.on('data', (question: Buffer) => {
              try {
                stream.write(encode('grpc.reflection.v1.ServerReflectionResponse', reflected(decode('grpc.reflection.v1.ServerReflectionRequest', question, { isRequest: false }))))
              } catch (error) {
                stream.emit('error', asCallError(error))
              }
            })
            stream.on('end', () => stream.end())
          }
          stream.on('error', () => {})
          look().catch((error: unknown) => void stream.emit('error', asCallError(error)))
        }) as grpc.handleBidiStreamingCall<Buffer, Buffer>,
      })
    }
  }
  /** Whoever may call something in one of the areas. A no of one area says nothing of the next one: a certificate is mostly joined to a key of one. */
  async function mayLook(came: Came): Promise<boolean> {
    for (const { id } of runtime.settings.areas) {
      const caller = await callerOver(runtime, settings, came, id).catch((error: unknown) => {
        if (error instanceof HttpError && (error.code === 'not_signed_in' || error.code === 'not_found' || error.code === 'forbidden')) return null
        throw error
      })
      if (caller && caller.kind !== 'nobody') return true
    }
    return false
  }

  const isReady = async (): Promise<boolean> => (await readiness(runtime)).ready
  const SERVING = 1
  const NOT_SERVING = 2
  const health = {
    definition: { Check: definition(`/${HEALTH}/Check`, { asks: false, answers: false }), Watch: definition(`/${HEALTH}/Watch`, { asks: false, answers: true }) },
    implementation: {
      Check: ((call, done) => {
        const { service } = decode('grpc.health.v1.HealthCheckRequest', call.request, { isRequest: false })
        if (service !== '' && !CALLS.some((one) => methodPath(one).startsWith(`/${String(service)}/`))) return done({ code: grpc.status.NOT_FOUND, details: 'There is no such service here.' })
        isReady().then((ready) => done(null, encode('grpc.health.v1.HealthCheckResponse', { status: ready ? SERVING : NOT_SERVING })), () => done(null, encode('grpc.health.v1.HealthCheckResponse', { status: NOT_SERVING })))
      }) as grpc.handleUnaryCall<Buffer, Buffer>,
      Watch: ((call) => {
        let before: boolean | null = null
        const look = async (): Promise<void> => {
          const ready = await isReady().catch(() => false)
          if (ready !== before && !call.cancelled) call.write(encode('grpc.health.v1.HealthCheckResponse', { status: ready ? SERVING : NOT_SERVING }))
          before = ready
        }
        const timer = setInterval(() => void look(), 5_000)
        const last = (): void => void look()
        closing.addEventListener('abort', last, { once: true })
        call.on('cancelled', () => {
          clearInterval(timer)
          closing.removeEventListener('abort', last)
        })
        void look()
      }) as grpc.handleServerStreamingCall<Buffer, Buffer>,
    },
  }
  server.addService(health.definition, health.implementation)

  let certificates = readCertificates(settings, clock.now())
  const contextOf = ({ certificate, key, authorities }: Certificates) => ({ cert: [certificate], key: [key], ...(authorities && { ca: authorities }) })
  const credentials = certificates
    ? grpc.ServerCredentials.createSsl(certificates.authorities, [{ private_key: certificates.key, cert_chain: certificates.certificate }], certificates.authorities !== null)
    : grpc.ServerCredentials.createInsecure()
  /** Files that were exchanged count for whoever comes from then on, without a new start. */
  let said = 0
  const lookAtFiles = (): void => {
    if (!certificates) return
    try {
      const next = readCertificates(settings, clock.now())!
      if (!next.certificate.equals(certificates.certificate) || !next.key.equals(certificates.key) || !(next.authorities ?? Buffer.alloc(0)).equals(certificates.authorities ?? Buffer.alloc(0))) {
        ;(credentials as unknown as { updateSecureContextOptions(options: object): void }).updateSecureContextOptions(contextOf(next))
        log.info('grpc_certificate_new', { until: next.until.toISOString() })
      }
      certificates = next
    } catch (error) {
      if (!(error instanceof CertificateProblem)) throw error
      if (clock.now().getTime() - said >= DAY_MS / 24) log.error('grpc_certificate_wrong', { setting: error.field, message: error.message })
      else return
      said = clock.now().getTime()
      return
    }
    const days = Math.floor((certificates.until.getTime() - clock.now().getTime()) / DAY_MS)
    if (days >= ENDS_SOON_DAYS || clock.now().getTime() - said < DAY_MS) return
    said = clock.now().getTime()
    log.warn('grpc_certificate_ends', { until: certificates.until.toISOString() })
  }

  const listen = async (what: grpc.Server, { host, port }: { host: string; port: number }, how: grpc.ServerCredentials): Promise<number> =>
    await new Promise((done, failed) => what.bindAsync(`${host.includes(':') ? `[${host}]` : host}:${port}`, how, (error, at) => (error ? failed(error) : done(at))))
  const port = await listen(server, settings.listen, credentials)
  let probe: grpc.Server | null = null
  let healthPort: number | null = null
  if (settings.health) {
    probe = new grpc.Server({ 'grpc.max_receive_message_length': 4_096 })
    probe.addService(health.definition, health.implementation)
    try {
      healthPort = await listen(probe, settings.health, grpc.ServerCredentials.createInsecure())
    } catch (error) {
      server.forceShutdown()
      throw Object.assign(new Error('health', { cause: error }), { isHealth: true })
    }
  }
  const timer = setInterval(lookAtFiles, LOOK_AT_FILES_MS)
  lookAtFiles()
  log.info('grpc_listening', { host: settings.listen.host, port, tls: certificates !== null, certificates: settings.authorities !== null, reflection: settings.reflection, ...(healthPort !== null && { health: healthPort }) })

  return {
    port, healthPort,
    certificates: () => certificates,
    look: lookAtFiles,
    async stop(patienceMs) {
      clearInterval(timer)
      const end = performance.now() + patienceMs
      // everybody hears that no new call goes here, and what is on its way comes to its end
      const over = Promise.all([server, probe].map((one) => one && new Promise<void>((done) => one.tryShutdown(() => done()))))
      await Promise.race([over, Bun.sleep(patienceMs)])
      while (running > 0 && performance.now() < end) await Bun.sleep(20)
      server.forceShutdown()
      probe?.forceShutdown()
    },
  }
}

/** The line on which a call came. It can break, or its other end can be told that the call is not wanted any more: only the second one was said by somebody. */
function lineOf(call: unknown): { isThere(): boolean } {
  type Stream = { session?: { destroyed?: boolean; closed?: boolean } }
  let inner = (call as { call?: unknown }).call as { stream?: Stream; nextCall?: unknown } | undefined
  while (inner && !inner.stream && inner.nextCall) inner = inner.nextCall as typeof inner
  const session = inner?.stream?.session
  return { isThere: () => session !== undefined && session.destroyed !== true && session.closed !== true }
}

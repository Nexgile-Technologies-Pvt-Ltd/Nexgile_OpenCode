/**
 * The three requests of an action worker (ADK-4), as docs/agents/worker-protocol.md describes them, and what operators see of the workers.
 * Everything in that page holds for programs in other languages: a change here is a change there, and only adds.
 */
import { ObjectDataSchema } from '@nexgile/agent-spec/schema'
import { isNoDeeperThan, type JsonObject } from '@nexgile/agent-runtime/contracts'
import { listWaitingFor, type OfferedFunction } from '@nexgile/agent-runtime/store'
import { type GivesBack, type NoFile, type NotAtWork, type SaidEnd, type WorkerExchange, type WorkerKey, WorkerRefused } from '@nexgile/agent-runtime/workers'
import { MOST_OF_A_FILE } from '@nexgile/agent-runtime/files'
import { z } from 'zod'
import { type Caller, type KeyCaller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { Id, Name, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { savedAs } from '../inbox/given-file.ts'
import { streamOf } from './files.ts'

const MOST_FUNCTIONS = 200
const LONGEST_WAIT_S = 25
/** For the shapes of one function, as JSON. */
const MOST_SHAPE_BYTES = 64_000
/** For all of a request for work. Each one that waits is read and checked in the one thread of the program. */
const MOST_OFFER_BYTES = 1_000_000
/** The largest result. A larger one gets 413, and the worker sends an error in its place. */
const MOST_RESULT_BYTES = 10_000_000
const MOST_MESSAGE = 2_000
/** Deeper than any value of a package can be. */
const MOST_LEVELS = 200

const FunctionName = z.string().min(1).max(200).regex(/^\P{Cc}*$/u, 'has signs in it that nobody can see')
const Kind = z.enum(['read', 'action'])
/** Checked by the schema of the package format; the description of the API says only that it is an object. */
const Shape = z.record(z.string(), z.unknown()).superRefine((value, ctx) => {
  const checked = ObjectDataSchema.safeParse(value)
  if (!checked.success) for (const issue of checked.error.issues.slice(0, 5)) ctx.addIssue({ code: 'custom', path: issue.path as (string | number)[], message: issue.message })
})
const Offered = z.strictObject({ name: FunctionName, version: FunctionName, kind: Kind, input: Shape.optional(), output: Shape.optional() }).superRefine(({ input = {}, output = {} }, ctx) => {
  const bytes = Buffer.byteLength(JSON.stringify(input)) + Buffer.byteLength(JSON.stringify(output))
  if (bytes > MOST_SHAPE_BYTES) ctx.addIssue({ code: 'custom', message: `has shapes of ${bytes} bytes, and at most ${MOST_SHAPE_BYTES} go` })
})

const Ask = z.strictObject({
  worker: Name.max(100),
  connection: z.string().regex(/^[a-z][a-z0-9-]{0,62}$/, 'is not the name of a connection'),
  functions: z
    .array(Offered)
    .min(1)
    .max(MOST_FUNCTIONS)
    .superRefine((functions, ctx) => {
      const seen = new Set<string>()
      for (const [index, { name, version }] of functions.entries()) {
        const one = JSON.stringify([name, version])
        if (seen.has(one)) ctx.addIssue({ code: 'custom', path: [index], message: `"${name}" stands here twice with the version "${version}"` })
        seen.add(one)
      }
    }),
  waitSeconds: z.number().min(0).max(LONGEST_WAIT_S),
})

const Call = z.object({
  ticket: z.string(),
  function: z.string(),
  version: z.string(),
  kind: Kind,
  input: z.unknown(),
  secrets: z.record(z.string(), z.string()),
  key: z.string(),
  attempt: z.int(),
  timeoutSeconds: z.number(),
  run: Id,
  step: z.string(),
  /** Only in a test of a package: the system that was made for this test. */
  system: z.string().optional(),
})

const Result = z
  .strictObject({
    output: z.unknown().optional(),
    error: z
      .strictObject({
        code: z.string().regex(/^[a-z0-9_]{1,60}$/, 'is a short word of small letters, digits and "_"'),
        message: z.string().refine((text) => Array.from(text).length <= MOST_MESSAGE, `has more than ${MOST_MESSAGE} characters`),
        again: z.boolean().optional(),
        nothingHappened: z.boolean().optional(),
      })
      .optional(),
    givenBack: z.literal(true).optional(),
  })
  .refine((value) => [Object.hasOwn(value, 'output'), value.error !== undefined, value.givenBack !== undefined].filter(Boolean).length === 1, 'has either "output", "error" or "givenBack"')

const Why = z.enum(['canceled', 'too_late', 'unknown'])
const TicketPath = z.object({ ticket: z.string().min(1).max(200) })

const keyOf = (caller: Caller): KeyCaller => caller as KeyCaller

/** Without the sign 0 and half characters, which the database does not take. */
const words = (text: string): string => text.replaceAll('\0', '\uFFFD').toWellFormed()

function endOf({ output, error, givenBack }: z.output<typeof Result>): SaidEnd | GivesBack {
  if (givenBack) return { givenBack }
  if (error) return { error: { code: error.code, message: words(error.message), again: error.again ?? true, nothingHappened: error.nothingHappened ?? false } }
  // that it happened is not lost with an answer that nobody can use
  return { output: isNoDeeperThan(output, MOST_LEVELS) ? (output as JsonObject) : null }
}

/** The worker cannot go on with this key, or not now. */
function refused(error: unknown): never {
  if (!(error instanceof WorkerRefused)) throw error
  if (error.code === 'too_many') throw new HttpError('too_many', error.message, { headers: { 'retry-after': '30' } })
  throw new HttpError(error.code === 'key_ended' ? 'not_signed_in' : 'forbidden', error.message)
}

const WHY_NOT: Record<NotAtWork, string> = {
  canceled: 'Nobody waits for this call any more.',
  too_late: 'The time of this call was over, or another worker has it.',
  unknown: 'There is no such call for this key.',
  not_begun: 'Say first that the function begins: calls/<ticket>/alive.',
}
/** 409 is about this one file or call, and never about the key: a worker that hears 403 ends. */
function noFile(no: NoFile): never {
  if (!('message' in no)) throw new HttpError('conflict', WHY_NOT[no.why], { reason: no.why })
  throw new HttpError(no.why === 'not_there' ? 'not_found' : 'conflict', no.message, { reason: no.why })
}

/** Waits for a call for these functions, and gives it as the protocol names its parts. */
export async function nextCall(workers: Pick<WorkerExchange, 'next'>, key: WorkerKey, { worker, connection, functions, waitSeconds }: z.output<typeof Ask>, signal: AbortSignal): Promise<{ call: z.input<typeof Call> | null }> {
  // taken out of the request, which stays in memory while the worker waits: `next` keeps them once for all workers that offer the same
  const offered = { worker, connection, functions: functions.splice(0) as OfferedFunction[], waitMs: waitSeconds * 1_000 }
  const given = await workers.next(key, offered, signal).catch(refused)
  if (!given) return { call: null }
  const { name, timeoutMs, runId, ...call } = given
  return { call: { ...call, function: name, timeoutSeconds: timeoutMs / 1_000, run: runId } }
}

export const workerRoutes = [
  route({
    id: 'worker.next',
    method: 'POST',
    path: '/api/v1/worker/next',
    who: { kind: 'worker' },
    summary: 'An action worker asks for work. The answer comes as soon as there is some, and at the latest after `waitSeconds`.',
    body: Ask,
    maxBody: MOST_OFFER_BYTES,
    errors: ['too_many'],
    answer: z.object({ call: Call.nullable() }),
    handle: async ({ runtime, request, caller, body }) => {
      const { id, area, worker } = keyOf(caller)
      const { connection, functions } = body
      if (worker?.connection !== connection) throw new HttpError('forbidden', `This access key is for the connection "${worker?.connection}", and not for "${connection}".`)
      const other = functions.find(({ name }) => !worker.functions.includes(name))
      if (other) throw new HttpError('forbidden', `This access key may not offer the function "${other.name}". An administrator makes one that names it.`)
      // else the worker would ask again at once
      if (runtime.stopping) throw new HttpError('unavailable', 'This Runtime ends. Ask again in a moment.', { headers: { 'retry-after': '1' } })
      return nextCall(runtime.workers, { id, area }, body, request.signal)
    },
  }),
  route({
    id: 'worker.alive',
    method: 'POST',
    path: '/api/v1/worker/calls/:ticket/alive',
    who: { kind: 'worker' },
    summary: 'The worker asks whether it may begin, once before the function begins, and says every 10 seconds that it still runs.',
    params: TicketPath,
    body: z.strictObject({}),
    answer: z.object({ goOn: z.boolean(), why: Why.optional() }),
    handle: async ({ runtime, caller, params }) => {
      const why = await runtime.workers.alive(keyOf(caller), params.ticket)
      return why === null ? { goOn: true } : { goOn: false, why }
    },
  }),
  route({
    id: 'worker.result',
    method: 'POST',
    path: '/api/v1/worker/calls/:ticket/result',
    who: { kind: 'worker' },
    summary: 'The worker gives what the function gave, or why it failed, or gives the call back because it has to stop. The same once more changes nothing.',
    params: TicketPath,
    body: Result,
    anyText: 'what it did in the business system is not lost for one sign: a message is kept without it, and the output goes into the run as it came',
    maxBody: MOST_RESULT_BYTES,
    answer: z.object({ taken: z.boolean(), why: Why.optional() }),
    handle: async ({ runtime, caller, params, body }) => {
      const why = await runtime.workers.result(keyOf(caller), params.ticket, endOf(body))
      return why === null ? { taken: true } : { taken: false, why }
    },
  }),
  route({
    id: 'worker.file',
    method: 'GET',
    path: '/api/v1/worker/calls/:ticket/files/:file',
    who: { kind: 'worker' },
    summary: 'The bytes of a file whose number stands in the input of the call, for the worker that has begun with it. What the rules of the area hide or ask about does not go out in a file.',
    params: TicketPath.extend({ file: z.string().min(1).max(200) }),
    answer: { own: 'The bytes of the file, with its type, its name in `Content-Disposition` and its SHA-256 in `Repr-Digest`', type: '*/*' },
    errors: ['conflict', 'not_found'],
    async handle({ runtime, request, caller, params }) {
      const given = await runtime.workerFiles.give(keyOf(caller), params.ticket, params.file, request.signal)
      if (!('file' in given)) return noFile(given)
      const { name, mediaType, digest, read } = given.file
      const body = await streamOf(read(request.signal))
      if (body === null) {
        runtime.log.error('given_file_lost', { area: keyOf(caller).area, file: params.file })
        throw new HttpError('not_found', 'This file is not there any more as it was given.', { reason: 'file_lost' })
      }
      return new Response(body, { headers: { ...savedAs(name), 'content-type': mediaType, 'repr-digest': `sha-256=:${Buffer.from(digest, 'hex').toString('base64')}:` } })
    },
  }),
  route({
    id: 'worker.hand_over',
    method: 'POST',
    path: '/api/v1/worker/calls/:ticket/files',
    who: { kind: 'worker' },
    summary: 'Takes a file that the function has made. The answer has the text that stands for it in the output of the result. One that no result names is deleted after a while.',
    params: TicketPath,
    query: z.object({ name: z.string().min(1).max(1000), /** What it is. The Runtime looks for itself. */ type: z.string().max(200).optional() }),
    pieces: { type: 'application/octet-stream', max: MOST_OF_A_FILE },
    answer: z.object({ file: z.string(), size: z.int(), /** SHA-256 of what has arrived, in hexadecimal. */ sha256: z.string() }),
    status: 201,
    errors: ['conflict', 'not_found'],
    async handle({ runtime, pieces, caller, params, query }) {
      const [hash, seen] = [new Bun.CryptoHasher('sha256'), { size: 0 }]
      async function* counted(): AsyncGenerator<Uint8Array> {
        for await (const piece of pieces) {
          hash.update(piece)
          seen.size += piece.length
          yield piece
        }
      }
      const taken = await runtime.workerFiles.take(keyOf(caller), params.ticket, { name: query.name, mediaType: query.type ?? null }, counted())
      if (!('file' in taken)) return noFile(taken)
      return { file: taken.file, size: seen.size, sha256: hash.digest('hex') }
    },
  }),
  route({
    id: 'workers.list',
    method: 'GET',
    path: '/api/v1/areas/:area/workers',
    who: { kind: 'roles', roles: ['operator', 'administrator', 'auditor', 'builder'] },
    summary: 'The action workers of the area that are there, what they offer, and what waits for a worker.',
    answer: z.object({
      workers: z.array(z.object({ name: z.string(), connection: z.string(), key: Id, functions: z.array(z.object({ name: z.string(), version: z.string(), kind: Kind })), firstAt: Time, seenAt: Time })),
      waiting: z.array(z.object({ connection: z.string(), function: z.string(), version: z.string(), kind: Kind, count: z.int(), since: Time })),
    }),
    handle: async ({ runtime, area }) => {
      const workers = await runtime.workers.here(area)
      const waiting = await runtime.store.inArea(area, (tx) => listWaitingFor(tx))
      return { workers: workers.map(({ keyId, ...one }) => ({ ...one, key: keyId })), waiting: waiting.map(({ name, ...one }) => ({ ...one, function: name })) }
    },
  }),
]

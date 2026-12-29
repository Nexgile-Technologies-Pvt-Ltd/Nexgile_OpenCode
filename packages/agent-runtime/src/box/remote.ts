/** The boxes as the Runtime sees them: a service on another machine, or in another container, that may be away. */
import { z } from 'zod'
import { BadFrame, FrameReader, piecesOf } from './frames.ts'
import { FRAMES, framesOfCall } from './service.ts'
import { BOX_LIMITS, BOX_REFUSALS, BOX_TRIAL_KINDS, BOX_WAYS, type BoxCall, type Boxes, type BoxEnd, type ServiceState } from '../contracts/index.ts'
import { whyNoName } from './names.ts'

/** How long the way there and back may take, beside the program itself and its place in the line. */
const WAY_MS = 60_000
const STATE_MS = 3_000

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
// one of before the browser says nothing about it
const State = OneState.extend({ browser: OneState.nullable().default(null) })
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

  /** How the service is. Null: it does not answer. */
  async state(): Promise<ServiceState | null> {
    try {
      const response = await this.ask('/v1/state', { signal: AbortSignal.timeout(STATE_MS) })
      return response.ok ? State.parse(await response.json()) : null
    } catch {
      return null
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

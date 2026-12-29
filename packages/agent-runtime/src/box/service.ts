/**
 * The service that makes the boxes, as a program of its own (SBX-1). It alone reaches the Docker Engine or the cluster, and the Runtime asks it
 * over HTTP with a key. It has no database, no secret but this key, and knows neither areas nor runs: whether a call may be made at all, the
 * Runtime has decided before.
 */
import { createHash, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { BadFrame, fileFrames, frameOf, FrameReader, piecesOf } from './frames.ts'
import { type BoxKeeper, MOST_PROGRAM } from './keeper.ts'
import { BOX_LANGUAGES, type BoxCall, type BoxEnd, BROWSER, type ServiceState } from '../contracts/index.ts'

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

const sameKey = (one: string, other: string): boolean => timingSafeEqual(createHash('sha256').update(one).digest(), createHash('sha256').update(other).digest())

type Keeper = Pick<BoxKeeper, 'run' | 'state' | 'stop'> & { hasTried?: boolean }
const NO_BROWSER: BoxEnd = { kind: 'refused', code: 'no_box', message: 'The service of the sealed boxes has no box with a browser here.' }

export interface ServiceOptions {
  keeper: Keeper
  /** Of the boxes with a browser. Without it, there are none. */
  browser?: Keeper
  /** The Runtime sends it with each request. */
  key: string
  listen: { host: string; port: number }
  onError(error: unknown): void
}

/** Opens the port. */
export function serveBoxes({ keeper, browser, key, listen, onError }: ServiceOptions): { url: string; stop(): Promise<void> } {
  const mostBytes = keeper.state.limits.disk + MOST_PROGRAM + 4 * 1024 * 1024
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
      if (pathname === '/v1/state' && request.method === 'GET') return Response.json({ ...keeper.state, browser: browser?.state ?? null, hasTried: keeper.hasTried && browser?.hasTried !== false } satisfies ServiceState & { hasTried?: boolean })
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
      await Promise.all([keeper.stop(), browser?.stop()])
    },
  }
}

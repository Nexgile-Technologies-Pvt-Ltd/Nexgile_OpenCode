/**
 * MCH-9 (#2334): the doors through which the runners of this machine reach Nexgile. Each workspace has its own: a Unix socket in a folder of its own, which only
 * its network gateway gets (./egress.ts). The runner speaks plain HTTP to `platform.machine.internal`; the gateway puts that on the socket, and here each request
 * becomes a stream of the machine's one connection. The platform lets through what a runner needs and nothing else (`own-machines/inward.ts`).
 *
 * While the machine is away a request is answered with 503 at once: a runner tries again by itself, and goes on working meanwhile.
 */
import { chmodSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { Server } from 'bun'
import { HTTP_HEADERS, HttpAnswer, readAs, StreamOpen } from '../../platform-api/src/modules/own-machines/wire/messages.ts'
import { PART_BYTES, type MuxStream } from '../../platform-api/src/modules/own-machines/wire/mux.ts'
import { errorWords, type Log } from './log.ts'

export interface DoorsOptions {
  begin(header: StreamOpen): MuxStream | null
  log: Log
}

/** What a program gets that asked for something that did not reach Nexgile, in the shape of the platform's own errors. */
const problem = (status: number, code: string, message: string): Response => Response.json({ error: { code, message } }, { status, headers: status === 503 ? { 'retry-after': '2' } : {} })
const HAS_NO_BODY = new Set([204, 205, 304])

/** One request of a runner of `workspace`, through the connection. */
export async function through(o: DoorsOptions, workspace: string, request: Request): Promise<Response> {
  const url = new URL(request.url)
  const headers: Record<string, string> = {}
  for (const name of HTTP_HEADERS) {
    const value = request.headers.get(name)
    if (value !== null) headers[name] = value
  }
  const header = StreamOpen.safeParse({ k: 'http', workspace, method: request.method, path: url.pathname + url.search, headers })
  if (!header.success) return problem(400, 'validation_failed', 'This request cannot be passed on.')
  const stream = o.begin(header.data)
  if (!stream) return problem(503, 'service_unavailable', 'The machine has no connection to Nexgile at the moment.')

  const isShort = request.method === 'HEAD'
  let answered!: (response: Response) => void
  const answer = new Promise<Response>((resolve) => (answered = resolve))
  let body: ReadableStreamDefaultController<Uint8Array> | null = null
  let isDone = false
  let taken: (() => void) | null = null
  const go = () => (taken?.(), void (taken = null))
  stream.handle({
    async onMessage(message) {
      if (body === null) {
        const head = readAs(HttpAnswer, message)
        if (!head) return stream.close(1002, 'no answer')
        // its length is that of the parts that come, which the server here counts itself
        const { 'content-length': length, ...rest } = head.headers
        if (isShort || HAS_NO_BODY.has(head.status)) {
          isDone = true
          answered(new Response(null, { status: head.status, headers: isShort && length !== undefined ? { ...rest, 'content-length': length } : rest }))
          return
        }
        const parts = new ReadableStream<Uint8Array>({ start: (c) => void (body = c), pull: go, cancel: () => ((isDone = true), go(), stream.close(1000, 'not wanted')) }, { highWaterMark: 8 })
        answered(new Response(parts, { status: head.status, headers: rest }))
        return
      }
      if (isDone || typeof message === 'string' || message.byteLength === 0) return
      body.enqueue(message)
      if ((body.desiredSize ?? 0) <= 0) await new Promise<void>((resolve) => (taken = resolve))
    },
    onEnd() {
      if (!isDone) body?.close()
      isDone = true
    },
    onClose() {
      if (body && !isDone) body.error(new Error('the connection to Nexgile ended'))
      isDone = true
      go()
      answered(problem(503, 'service_unavailable', 'The connection to Nexgile ended.'))
    },
  })
  request.signal.addEventListener('abort', () => stream.close(1000, 'not wanted', { now: true }))

  void (async () => {
    if (request.body) {
      const reader = request.body.getReader()
      for (let part = await reader.read(); !part.done && !stream.closed; part = await reader.read()) {
        for (let at = 0; at < part.value.byteLength; at += PART_BYTES * 4) stream.send(part.value.slice(at, at + PART_BYTES * 4))
        await stream.ready()
      }
    }
    stream.end()
  })().catch(() => stream.close(1001, 'the runner went away', { now: true }))
  return answer
}

/** Longer than every body that the platform takes: it says itself what is too long. */
const BODY_BYTES = 8 * 1024 ** 3
export const SOCKET = 'platform.sock'

export class Doors {
  private readonly open_ = new Map<string, Server<undefined>>()

  constructor(
    private readonly folder: string,
    private readonly o: DoorsOptions,
  ) {
    mkdirSync(folder, { recursive: true, mode: 0o711 })
  }

  folderOf(workspace: string): string {
    return join(this.folder, workspace)
  }

  /** The folder with the door of a workspace. A door that is open stays as it is. */
  open(workspace: string): string {
    const folder = this.folderOf(workspace)
    if (this.open_.has(workspace)) return folder
    mkdirSync(folder, { recursive: true, mode: 0o755 })
    const path = join(folder, SOCKET)
    // of the program before this one: the gateway has the folder, so it finds the new one
    rmSync(path, { force: true })
    const server = Bun.serve({
      unix: path,
      // Bun's types say that a Unix socket has none; it has, and it is ten seconds: a stream of events is silent for longer
      idleTimeout: 0,
      maxRequestBodySize: BODY_BYTES,
      development: false,
      fetch: (request: Request) => through(this.o, workspace, request),
      error: (err: unknown) => {
        this.o.log.warn('door.failed', { workspace, ...errorWords(err) })
        return problem(500, 'internal', 'The request could not be passed on.')
      },
    } as object as Bun.Serve.Options<undefined>)
    // the gateway is no root; nobody else on this machine gets into the folder above
    chmodSync(path, 0o666)
    this.open_.set(workspace, server)
    return folder
  }

  close(workspace: string): void {
    this.open_.get(workspace)?.stop(true)
    this.open_.delete(workspace)
    rmSync(this.folderOf(workspace), { recursive: true, force: true })
  }

  /** The workspaces with a folder here, also of the program before this one. */
  all(): string[] {
    return readdirSync(this.folder)
  }

  stop(): void {
    for (const server of this.open_.values()) server.stop(true)
    this.open_.clear()
  }
}

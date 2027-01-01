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
import { askThrough } from '../../platform-api/src/modules/own-machines/wire/http.ts'
import { HTTP_HEADERS, HttpAnswer, readAs, StreamOpen } from '../../platform-api/src/modules/own-machines/wire/messages.ts'
import type { MuxStream } from '../../platform-api/src/modules/own-machines/wire/mux.ts'
import { writeWhole } from './identity.ts'
import { errorWords, type Log } from './log.ts'

export interface DoorsOptions {
  begin(header: StreamOpen): MuxStream | null
  log: Log
}

/** What a program gets that asked for something that did not reach Nexgile, in the shape of the platform's own errors. */
const problem = (status: number, code: string, message: string): Response => Response.json({ error: { code, message } }, { status, headers: status === 503 ? { 'retry-after': '2' } : {} })
const withoutLength = ({ 'content-length': _length, ...headers }: Record<string, string>): Record<string, string> => headers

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
  return askThrough(stream, request, {
    headOf(message) {
      const head = readAs(HttpAnswer, message)
      // the length is that of the parts that come, which the server here counts itself
      return head && { status: head.status, headers: new Headers(request.method === 'HEAD' ? head.headers : withoutLength(head.headers)) }
    },
    gone: () => problem(503, 'service_unavailable', 'The connection to Nexgile ended.'),
  })
}

/** Longer than every body that the platform takes: it says itself what is too long. */
const BODY_BYTES = 8 * 1024 ** 3
export const SOCKET = 'platform.sock'
const PORT_FILE = 'port'

export class Doors {
  private readonly open_ = new Map<string, Server<undefined>>()

  constructor(
    private readonly folder: string,
    private readonly o: DoorsOptions,
    /** MCH-11: without containers it is a port of this machine's own address, and the file says which. */
    private readonly kind: 'socket' | 'port' = 'socket',
  ) {
    mkdirSync(folder, { recursive: true, mode: 0o711 })
  }

  folderOf(workspace: string): string {
    return join(this.folder, workspace)
  }

  /** Where the port stands (`kind: 'port'`). */
  portFileOf(workspace: string): string {
    return join(this.folderOf(workspace), PORT_FILE)
  }

  /** The folder with the door of a workspace. A door that is open stays as it is. */
  open(workspace: string): string {
    const folder = this.folderOf(workspace)
    if (this.open_.has(workspace)) return folder
    mkdirSync(folder, { recursive: true, mode: 0o755 })
    const path = join(folder, SOCKET)
    // of the program before this one: the gateway has the folder, so it finds the new one
    if (this.kind === 'socket') rmSync(path, { force: true })
    const server = Bun.serve({
      ...(this.kind === 'socket' ? { unix: path } : { hostname: '127.0.0.1', port: 0 }),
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
    if (this.kind === 'socket') chmodSync(path, 0o666)
    else writeWhole(this.portFileOf(workspace), String(server.port))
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

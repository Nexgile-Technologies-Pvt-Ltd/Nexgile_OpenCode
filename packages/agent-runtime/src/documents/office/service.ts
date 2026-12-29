/**
 * The service that opens files of old Office programs (`.doc`, `.xls`, `.ppt`, OpenDocument, RTF), as a program of its own. LibreOffice does it, a
 * large native program that a made-up file can bring down or take over. So it is only here: this program has no database, no secret but the key
 * that the Runtime sends, and needs no way to anywhere (docs/adr/0024-old-office-files.md). It keeps no file: each is read in a process of its
 * own, whose folder is deleted afterwards.
 */
import { createHash, timingSafeEqual } from 'node:crypto'
import { hasNoRoom } from '@nexgile/file-readers/office-run'
import { NoRoomOnDisk, type WorksOnBytes } from '../../own-process/index.ts'
import { MOST_BYTES, NO_ROOM, OfficeOrder, type OfficeState } from './order.ts'

export interface OfficeServiceOptions {
  reader: WorksOnBytes
  /** So many the reader does at the same time. As many again may wait here with their file, and more are sent away. */
  atOnce: number
  /** The Runtime sends it with each request. */
  key: string
  version: string
  listen: { host: string; port: number }
  onRead?(done: { do: string; type: string; bytes: number; ms: number; ended: string }): void
  onError(error: unknown): void
}

const sameKey = (one: string, other: string): boolean => timingSafeEqual(createHash('sha256').update(one).digest(), createHash('sha256').update(other).digest())
const no = (error: string, status: number, headers?: Record<string, string>): Response => Response.json({ error }, { status, ...(headers && { headers }) })

/** Opens the port. */
export function serveOffice({ reader, atOnce, key, version, listen, onRead, onError }: OfficeServiceOptions): { url: string; state(): OfficeState; stop(): Promise<void> } {
  let open = 0
  const state = (): OfficeState => ({ version, atWork: Math.min(open, atOnce), waiting: Math.max(0, open - atOnce), atOnce })
  const stopped = new AbortController()

  async function read(request: Request): Promise<Response> {
    let order: OfficeOrder
    let bytes: Uint8Array
    try {
      const form = await request.formData()
      const file = form.get('file')
      order = OfficeOrder.parse(JSON.parse(String(form.get('order'))))
      if (!(file instanceof Blob)) throw new Error('no file')
      bytes = await file.bytes()
    } catch {
      return no('This is no order for this service.', 400)
    }
    const signal = AbortSignal.any([request.signal, stopped.signal])
    const begun = performance.now()
    try {
      const answer = await reader.run(bytes, { args: order, signal, startsOthers: true })
      onRead?.({ do: order[0], type: order[1], bytes: bytes.byteLength, ms: Math.round(performance.now() - begun), ended: answer.ok ? 'read' : answer.why })
      return Response.json(answer)
    } catch (error) {
      // nobody waits for the answer any more, or this program ends, and whoever has asked asks the next one
      if (signal.aborted) return no('The service is stopping.', 503)
      if (error instanceof NoRoomOnDisk) return no(error.message, NO_ROOM)
      throw error
    }
  }

  const server = Bun.serve({
    hostname: listen.host,
    port: listen.port,
    reusePort: false,
    development: false,
    maxRequestBodySize: MOST_BYTES,
    async fetch(request, own) {
      const { pathname } = new URL(request.url)
      if (pathname === '/health/live') return new Response('ok')
      if (!sameKey(request.headers.get('authorization') ?? '', `Bearer ${key}`)) return no('This key is not right.', 401)
      if (pathname === '/v1/state' && request.method === 'GET') return (await hasNoRoom(0)) ? no(new NoRoomOnDisk().message, NO_ROOM) : Response.json(state())
      if (pathname !== '/v1/read' || request.method !== 'POST') return no('There is nothing here.', 404)
      // each file that waits is in the memory of this program
      if (open >= atOnce * 2) return no('Too many files wait here already.', 503, { 'retry-after': '2' })
      // a file may take longer than a line may be silent
      own.timeout(request, 0)
      open++
      try {
        return await read(request)
      } finally {
        open--
      }
    },
    error(error) {
      onError(error)
      return no('The service has a mistake.', 500)
    },
  })
  return {
    url: `http://${listen.host.includes(':') ? `[${listen.host}]` : listen.host}:${server.port}`,
    state,
    async stop() {
      stopped.abort(new Error('The service is stopping.'))
      // the answers to those who wait still go out
      await Promise.race([server.stop(), Bun.sleep(5_000)])
      await server.stop(true)
    },
  }
}

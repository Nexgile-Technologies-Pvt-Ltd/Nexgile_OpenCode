/**
 * A made-up store of large files: it answers `HEAD` and `GET` as Amazon S3 does, and as strictly. The bytes of a file are made for each question, so that one of
 * three gigabytes lies in no memory and on no disk.
 *
 * What it holds to, read on 31 December 2026 (https://docs.aws.amazon.com/AmazonS3/latest/API/API_GetObject.html):
 * - one range in a request, and 206 with `Content-Range`; more than one is no valid question and gets everything, as RFC 9110 has it for a header that nobody understands
 * - `If-Match` of another version: 412 `PreconditionFailed`
 * - a range behind the end: 416 `InvalidRange`
 * - nothing there: 404 `NoSuchKey`, and a wrong key 403 `AccessDenied`
 * - a file in the archive has to be restored first: 403 `InvalidObjectState`
 */
import { createHash } from 'node:crypto'

export interface LargeFile {
  size: number
  part(from: number, to: number): Uint8Array
  /** Of its content. By itself a strong tag. Null: the store says none. */
  tag?: string | null
  type?: string
  /** A server that leaves `Range` aside. */
  ranges?: boolean
  archived?: boolean
  /** The store says what it is called with `Content-Disposition`. */
  name?: string
}

/** Lines of one length, each with its number. The first one names the columns. */
export function manyRows(size: number, seed = 'hall 2'): LargeFile {
  const WIDTH = 32
  const line = (row: number): string => (row === 0 ? 'row;place;value'.padEnd(WIDTH - 1) : `${String(row).padStart(10, '0')};${seed.slice(0, 8).padEnd(8)};${String((row * 7919) % 100_000).padStart(5, '0')}.25`.padEnd(WIDTH - 1)) + '\n'
  return {
    size, type: 'text/csv', tag: `"${createHash('md5').update(`${seed}/${size}`).digest('hex')}"`,
    part(from, to) {
      const first = Math.floor(from / WIDTH)
      const lines: string[] = []
      for (let row = first; row * WIDTH < to; row++) lines.push(line(row))
      return new TextEncoder().encode(lines.join('')).subarray(from - first * WIDTH, to - first * WIDTH)
    },
  }
}
export const ofBytes = (bytes: Uint8Array, type = 'application/octet-stream'): LargeFile => ({ size: bytes.length, type, tag: `"${createHash('md5').update(bytes).digest('hex')}"`, part: (from, to) => bytes.slice(from, to) })

/** An archive with some small files and one that fills it up: nobody has to read that one to open another. */
export function withFiller(size: number, archive: (fillerSize: number) => { head: Uint8Array; tail: Uint8Array }): LargeFile {
  let filler = size
  let { head, tail } = archive(filler)
  filler = size - head.length - tail.length
  ;({ head, tail } = archive(filler))
  return {
    size, type: 'application/zip', tag: `"${createHash('md5').update(tail).digest('hex')}"`,
    part(from, to) {
      const bytes = new Uint8Array(to - from)
      const lay = (piece: Uint8Array, at: number): void => {
        const [first, last] = [Math.max(from, at), Math.min(to, at + piece.length)]
        if (first < last) bytes.set(piece.subarray(first - at, last - at), first - from)
      }
      lay(head, 0)
      lay(tail, size - tail.length)
      return bytes
    },
  }
}

type Fault = number | 'cut' | 'silent'
export interface FakeLargeFiles {
  url: string
  /** What stands in `Authorization`. */
  key: string
  files: Map<string, LargeFile>
  /** Each question for bytes: the way, and what of it. */
  asked: Array<{ method: string; path: string; from: number | null; to: number | null; status: number }>
  bytesSent(): number
  /** The next answers go wrong: with this status, the line breaks in the middle of the bytes, or no answer comes until the one who asks goes away. */
  fail(next: Fault[]): void
  stop(): Promise<void>
}

const PIECE = 256 * 1024

/** `isOpen`: whoever knows the address gets the files, as from a server in a company. */
export function startFakeLargeFiles({ port = 0, hostname = '127.0.0.1', isOpen = false }: { port?: number; hostname?: string; isOpen?: boolean } = {}): FakeLargeFiles {
  const files = new Map<string, LargeFile>()
  const asked: FakeLargeFiles['asked'] = []
  const failures: Fault[] = []
  const key = 'Bearer made-up-store-key'
  let sent = 0
  const refusal = (status: number, code: string, headers: Record<string, string> = {}): Response =>
    new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<Error><Code>${code}</Code></Error>`, { status, headers: { 'content-type': 'application/xml', ...headers } })

  function answer(request: Request): Response | Promise<Response> {
    const path = decodeURIComponent(new URL(request.url).pathname).slice(1)
    const range = request.headers.get('range')
    const [, first, last] = /^bytes=(\d+)-(\d*)$/.exec(range ?? '') ?? []
    const told = (response: Response, from: number | null = null, to: number | null = null): Response => {
      asked.push({ method: request.method, path, from, to, status: response.status })
      return response
    }
    const fault = failures.shift()
    if (fault === 'silent') return new Promise((done) => request.signal.addEventListener('abort', () => done(new Response(null, { status: 499 }))))
    // only one that has too much to do asks for time
    if (typeof fault === 'number') return told(fault === 503 ? refusal(fault, 'SlowDown', { 'retry-after': '30' }) : refusal(fault, fault < 500 ? 'AccessDenied' : 'InternalError'))
    if (!isOpen && request.headers.get('authorization') !== key) return told(refusal(403, 'AccessDenied'))
    if (request.method !== 'GET' && request.method !== 'HEAD') return told(refusal(405, 'MethodNotAllowed'))
    const file = files.get(path)
    if (!file) return told(refusal(404, 'NoSuchKey'))
    const headers: Record<string, string> = {
      'content-type': file.type ?? 'application/octet-stream', ...(file.ranges !== false && { 'accept-ranges': 'bytes' }), ...(file.tag && { etag: file.tag }),
      ...(file.name && { 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}` }),
    }
    // the comparison is the strong one: https://www.rfc-editor.org/rfc/rfc9110.html#section-13.1.1
    const wanted = request.headers.get('if-match')
    if (wanted !== null && wanted !== '*' && !wanted.split(',').some((one) => one.trim() === file.tag && !one.trim().startsWith('W/'))) return told(refusal(412, 'PreconditionFailed'))
    if (request.method === 'HEAD') return told(new Response(null, { status: 200, headers: { ...headers, 'content-length': String(file.size) } }))
    if (file.archived) return told(refusal(403, 'InvalidObjectState'))
    const isPart = file.ranges !== false && first !== undefined
    const from = isPart ? Number(first) : 0
    const end = isPart && last ? Math.min(Number(last) + 1, file.size) : file.size
    if (isPart && from >= file.size) return told(refusal(416, 'InvalidRange', { 'content-range': `bytes */${file.size}` }))
    let at = from
    const body = new ReadableStream<Uint8Array>({
      pull(out) {
        if (at >= end) {
          out.close()
          return
        }
        if (fault === 'cut' && at > from) {
          out.error(new Error('The line broke.'))
          return
        }
        const to = Math.min(at + PIECE, end)
        sent += to - at
        out.enqueue(file.part(at, to))
        at = to
      },
    })
    return told(new Response(body, { status: isPart ? 206 : 200, headers: { ...headers, 'content-length': String(end - from), ...(isPart && { 'content-range': `bytes ${from}-${end - 1}/${file.size}` }) } }), from, end)
  }

  const server = Bun.serve({ port, hostname, idleTimeout: 60, fetch: answer })
  return {
    url: `http://${hostname}:${server.port}`, key, files, asked,
    bytesSent: () => sent,
    fail: (next) => void failures.splice(0, failures.length, ...next),
    stop: () => server.stop(true),
  }
}

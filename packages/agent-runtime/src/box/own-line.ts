/**
 * One line of a box to a host that is none, which the service of the boxes answers itself: a question and its answer (https://www.rfc-editor.org/rfc/rfc9112).
 * The doors for packages (TOL-4) and for repositories (TOL-5) stand behind it.
 */
import type { OwnHost } from './sites.ts'

const MOST_HEAD = 32 * 1024

/** What the box asked for, and it is not given. The words are for whoever reads them in the box. */
export class NotGiven extends Error {
  constructor(readonly status: 400 | 403 | 404 | 405 | 413 | 502, message: string) {
    super(message)
  }
}

export interface Asked {
  method: string
  path: string
  headers: Map<string, string>
}
export type Say = (bytes: Uint8Array) => Promise<void>

/**
 * `answer` hears null when the question cannot be read. `mostBody`: a question may bring so many bytes along. With 0, they are not looked at. More than that is
 * no question.
 */
export const ownLine = (answer: (asked: Asked | null, say: Say, signal: AbortSignal, body: Uint8Array) => Promise<void>, mostBody = 0): OwnHost => (say, end) => {
  const over = new AbortController()
  let kept: Buffer | null = Buffer.alloc(0)
  let head: Asked | null = null
  const asked = (one: Asked | null, body: Uint8Array): void => {
    kept = null
    void answer(one, say, over.signal, body).catch(() => {}).finally(end)
  }
  return {
    take: (bytes) => {
      if (kept === null) return
      kept = Buffer.concat([kept, bytes])
      if (head === null) {
        const until = kept.indexOf('\r\n\r\n')
        if (until < 0 && kept.byteLength <= MOST_HEAD) return
        head = until < 0 ? null : readHead(kept.subarray(0, until).toString('latin1'))
        if (head === null || mostBody === 0) return asked(head, new Uint8Array(0))
        kept = kept.subarray(until + 4)
      }
      const body = bodyIn(kept, head.headers, mostBody)
      if (body !== 'more') asked(body === 'none' ? null : head, body === 'none' ? new Uint8Array(0) : body)
    },
    end: () => over.abort(),
  }
}

/** What stands behind the head. `more`: it is not all there yet. `none`: it is too long, or cannot be read. */
function bodyIn(bytes: Buffer, headers: ReadonlyMap<string, string>, most: number): Uint8Array | 'more' | 'none' {
  if (/\bchunked\b/i.test(headers.get('transfer-encoding') ?? '')) {
    const pieces: Buffer[] = []
    let [at, size] = [0, 0]
    for (;;) {
      const until = bytes.indexOf('\r\n', at)
      if (until < 0) return bytes.byteLength > most + MOST_HEAD ? 'none' : 'more'
      const long = /^([0-9a-f]{1,8})(?:;.*)?$/i.exec(bytes.toString('latin1', at, until))
      if (!long) return 'none'
      const length = Number.parseInt(long[1]!, 16)
      size += length
      if (size > most) return 'none'
      if (bytes.byteLength < until + 2 + length + 2) return 'more'
      if (length === 0) return Buffer.concat(pieces)
      pieces.push(bytes.subarray(until + 2, until + 2 + length))
      at = until + 2 + length + 2
    }
  }
  const size = Number(headers.get('content-length') ?? 0)
  if (!Number.isSafeInteger(size) || size < 0 || size > most) return 'none'
  return bytes.byteLength < size ? 'more' : bytes.subarray(0, size)
}

export function headOf(status: number, words: string, type: string, size: number | null): Buffer {
  // without its size the end of the line is its end
  return Buffer.from(`HTTP/1.1 ${status} ${words.replace(/[^\x20-\x7e]/g, '?')}\r\nContent-Type: ${type.replace(/[^\x20-\x7e]/g, '')}\r\n${size === null ? '' : `Content-Length: ${size}\r\n`}Connection: close\r\n\r\n`, 'latin1')
}

export function readHead(text: string): Asked | null {
  const [first = '', ...rest] = text.split('\r\n')
  const [, method, address] = /^([A-Z]{1,20}) (\S+) HTTP\/1\.[01]$/.exec(first) ?? []
  if (!method || !address) return null
  const headers = new Map(rest.flatMap((one) => {
    const colon = one.indexOf(':')
    return colon < 1 ? [] : [[one.slice(0, colon).toLowerCase(), one.slice(colon + 1).trim()] as const]
  }))
  return { method, path: address.replace(/^http:\/\/[^/]*/i, '') || '/', headers }
}

/** All of an answer, as long as it is no longer than this. */
export async function wholeOf(response: Response, most: number, tooLong: string): Promise<Uint8Array> {
  const pieces: Uint8Array[] = []
  let size = 0
  for await (const piece of (response.body ?? new Blob([]).stream()) as unknown as AsyncIterable<Uint8Array>) {
    size += piece.byteLength
    if (size > most) throw new NotGiven(502, tooLong)
    pieces.push(piece)
  }
  return new Uint8Array(Buffer.concat(pieces))
}

/**
 * Any program for viruses that speaks ICAP (RFC 3507), which most products do. The file goes there as the answer of a web server that somebody
 * has asked (`RESPMOD`). What it says about a virus has no standard: https://datatracker.ietf.org/doc/html/draft-stecher-icap-subid-00 names the headers
 * that are in use, and a program that uses none of them sends another answer in place of the file.
 */
import { createHash } from 'node:crypto'
import { type Address, askOver, PATIENCE, type Patience, saidPlainly } from './line.ts'
import { type Finding, type ScannedFile, ScannerAway, type VirusScanner } from './types.ts'

const MOST_OF_A_HEAD = 64 * 1024
const words = (text: string): Uint8Array => new TextEncoder().encode(text)

interface Answer {
  status: number
  headers: Map<string, string>
  /** The status of the web answer inside. Null: there is none. */
  web: number | null
  /** The digest of the file that came back. Null: none did. */
  digest: string | null
}

/** Reads an answer as it comes in. What comes back of a file is only counted into its digest. */
export function answerOfIcap(): (piece: Uint8Array) => Answer | null {
  const answer: Answer = { status: 0, headers: new Map(), web: null, digest: null }
  const digest = createHash('sha256')
  let rest: Buffer = Buffer.alloc(0)
  let at: 'head' | 'web' | 'size' | 'chunk' | 'end' = 'head'
  /** How many bytes stand before the body, or are left of a chunk. */
  let left = 0
  let hasBody = false
  const wrong = () => new ScannerAway('It says something that is no answer of ICAP.')

  return (piece) => {
    rest = rest.length === 0 ? Buffer.from(piece.buffer, piece.byteOffset, piece.length) : Buffer.concat([rest, piece])
    for (;;) {
      if (at === 'head') {
        const end = rest.indexOf('\r\n\r\n')
        if (end < 0) {
          if (rest.length > MOST_OF_A_HEAD) throw wrong()
          return null
        }
        const [first, ...lines] = rest.subarray(0, end).toString('latin1').split('\r\n')
        rest = rest.subarray(end + 4)
        const status = /^ICAP\/1\.\d (\d{3})(?: |$)/.exec(first!)?.[1]
        if (status === undefined) throw wrong()
        answer.status = Number(status)
        for (const line of lines) {
          const colon = line.indexOf(':')
          if (colon > 0) answer.headers.set(line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim())
        }
        const parts = new Map([...(answer.headers.get('encapsulated') ?? '').matchAll(/([\w-]+)\s*=\s*(\d+)/g)].map(([, name, place]) => [name!, Number(place)]))
        const body = parts.get('res-body')
        if (answer.status === 204 || (body === undefined && parts.get('null-body') === undefined)) return answer
        hasBody = body !== undefined
        left = body ?? parts.get('null-body')!
        if (left > MOST_OF_A_HEAD) throw wrong()
        at = 'web'
      } else if (at === 'web') {
        if (rest.length < left) return null
        const status = [...rest.subarray(0, left).toString('latin1').matchAll(/(?:^|\r\n\r\n)HTTP\/1\.\d (\d{3})/g)].at(-1)?.[1]
        answer.web = status === undefined ? null : Number(status)
        rest = rest.subarray(left)
        if (!hasBody) return answer
        at = 'size'
      } else if (at === 'size') {
        const end = rest.indexOf('\r\n')
        if (end < 0) {
          if (rest.length > 1000) throw wrong()
          return null
        }
        const size = /^([0-9a-f]{1,8})\s*(?:;.*)?$/i.exec(rest.subarray(0, end).toString('latin1'))?.[1]
        if (size === undefined) throw wrong()
        left = Number.parseInt(size, 16)
        rest = rest.subarray(end + 2)
        if (left === 0) {
          answer.digest = digest.digest('hex')
          return answer
        }
        at = 'chunk'
      } else if (at === 'chunk') {
        const taken = rest.subarray(0, left)
        digest.update(taken)
        left -= taken.length
        rest = rest.subarray(taken.length)
        if (left > 0) return null
        at = 'end'
      } else {
        if (rest.length < 2) return null
        if (rest[0] !== 13 || rest[1] !== 10) throw wrong()
        rest = rest.subarray(2)
        at = 'size'
      }
    }
  }
}

export class Icap implements VirusScanner {
  private readonly place: Address
  private readonly host: string

  /** `icap://scan.example.com:1344/avscan`, or `icaps://` for an encrypted connection. */
  constructor(private readonly address: string, private readonly patience: Patience = PATIENCE, readonly name = 'ICAP') {
    const { protocol, hostname, port } = new URL(address)
    const tls = protocol === 'icaps:'
    this.place = { host: hostname.replace(/^\[|\]$/g, ''), port: Number(port || (tls ? 11344 : 1344)), tls }
    this.host = `${hostname}:${this.place.port}`
  }

  async look({ name, size, bytes }: ScannedFile, signal?: AbortSignal): Promise<Finding> {
    const asked = words(`GET http://files.invalid/${name} HTTP/1.1\r\nHost: files.invalid\r\n\r\n`)
    const given = words(`HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\nContent-Length: ${size}\r\n\r\n`)
    const head = this.head('RESPMOD', ['Allow: 204', `Encapsulated: req-hdr=0, res-hdr=${asked.length}, res-body=${asked.length + given.length}`])
    const sent = createHash('sha256')
    async function* question(): AsyncGenerator<Uint8Array> {
      yield Buffer.concat([head, asked, given])
      for await (const piece of bytes) {
        if (piece.length === 0) continue
        sent.update(piece)
        yield words(`${piece.length.toString(16)}\r\n`)
        yield piece
        yield words('\r\n')
      }
      yield words('0\r\n\r\n')
    }
    const { answer, isEarly } = await askOver(this.place, question(), answerOfIcap(), this.patience, signal)
    const { status, headers, web, digest } = answer
    if (status !== 200 && status !== 204) throw new ScannerAway(status === 404 ? 'It has no such service. Look at the last part of its address.' : `It answered with the number ${status}.`)
    const virus = virusIn(headers)
    if (virus !== null) return { kind: 'found', virus }
    // "no change" before it has the whole file says only that it did not look
    if (status === 204) return isEarly ? { kind: 'refused', reason: 'It let the file pass before it had read all of it. Its setting for the largest file is too low.' } : { kind: 'clean' }
    // it may send every file back, also the clean ones: only one that is still the same is clean
    if (digest !== null && (web === null || web < 400) && digest === sent.digest('hex')) return { kind: 'clean' }
    return { kind: 'found', virus: 'It gave back something else than the file.' }
  }

  async check(signal?: AbortSignal): Promise<void> {
    const head = this.head('OPTIONS', ['Encapsulated: null-body=0'])
    async function* question(): AsyncGenerator<Uint8Array> {
      yield head
    }
    const { status, headers } = (await askOver(this.place, question(), answerOfIcap(), this.patience, signal)).answer
    if (status === 404) throw new ScannerAway('It has no such service. Look at the last part of its address.')
    if (status !== 200 && status !== 204) throw new ScannerAway(`It answered with the number ${status}.`)
    const methods = headers.get('methods')
    if (methods !== undefined && !/\bRESPMOD\b/i.test(methods)) throw new ScannerAway('This service takes no RESPMOD, which the Runtime sends files with. Name another one.')
  }

  private head(method: string, lines: readonly string[]): Uint8Array {
    return words([`${method} ${this.address} ICAP/1.0`, `Host: ${this.host}`, 'User-Agent: Nexgile-Agent-Runtime', 'Connection: close', ...lines, '', ''].join('\r\n'))
  }
}

/** What the program calls it. Null: no header says that it found something. */
function virusIn(headers: ReadonlyMap<string, string>): string | null {
  const found = headers.get('x-infection-found')
  if (found !== undefined) return saidPlainly(/Threat=([^;]*)/i.exec(found)?.[1] ?? found) || 'without a name'
  const id = headers.get('x-virus-id')
  if (id !== undefined && !/^(?:no threats?|none|no virus|clean)\b/i.test(id)) return saidPlainly(id) || 'without a name'
  const lines = headers.get('x-violations-found')
  return lines === undefined || /^0\b/.test(lines) ? null : saidPlainly(lines) || 'without a name'
}

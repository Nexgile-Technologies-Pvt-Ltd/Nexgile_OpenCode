/**
 * The little of Redis's protocol (RESP 2) that the runner needs for its own words with a server (MCH-6): one connection over a Unix socket, answers in
 * the order of the questions, and commands that somebody wrote into a file.
 */
import { createConnection, type Socket } from 'node:net'

export class RespError extends Error {}
export type Reply = string | number | null | RespError | Reply[]

interface Asked {
  resolve(reply: Reply): void
  reject(error: Error): void
}

export class RespClient {
  private readonly waiting: Asked[] = []
  private rest: Buffer = Buffer.alloc(0)
  private why: Error | null = null

  private constructor(private readonly socket: Socket) {
    socket.on('data', (part: Buffer) => this.read(part))
    socket.on('error', error => this.fail(error))
    socket.on('close', () => this.fail(new Error('The connection ended.')))
  }

  static connect(path: string, limitMs = 5_000): Promise<RespClient> {
    return new Promise((resolve, reject) => {
      const socket = createConnection({ path })
      const timer = setTimeout(() => socket.destroy(new Error('It did not answer in time.')), limitMs)
      socket.once('error', (error) => {
        clearTimeout(timer)
        reject(error)
      })
      socket.once('connect', () => {
        clearTimeout(timer)
        resolve(new RespClient(socket))
      })
    })
  }

  /** The answer, which may be a refusal. */
  send(args: ReadonlyArray<string | Buffer>): Promise<Reply> {
    if (this.why) return Promise.reject(this.why)
    return new Promise((resolve, reject) => {
      this.waiting.push({ resolve, reject })
      this.socket.write(written(args))
    })
  }

  /** The answer; a refusal is thrown. */
  async ask(...args: string[]): Promise<Reply> {
    const reply = await this.send(args)
    if (reply instanceof RespError) throw reply
    return reply
  }

  close(): void {
    this.fail(new Error('The connection was closed.'))
    this.socket.destroy()
  }

  private fail(error: Error): void {
    this.why ??= error
    for (const one of this.waiting.splice(0)) one.reject(this.why)
  }

  private read(part: Buffer): void {
    this.rest = this.rest.length === 0 ? part : Buffer.concat([this.rest, part])
    let at = 0
    try {
      for (let found = parsed(this.rest, at); found; found = parsed(this.rest, at)) {
        at = found.next
        this.waiting.shift()?.resolve(found.reply)
      }
    } catch (error) {
      this.fail(error as Error)
      this.socket.destroy()
      return
    }
    if (at > 0) this.rest = this.rest.subarray(at)
  }
}

export function written(args: ReadonlyArray<string | Buffer>): Buffer {
  const parts: Buffer[] = [Buffer.from(`*${args.length}\r\n`)]
  for (const arg of args) {
    const bytes = typeof arg === 'string' ? Buffer.from(arg) : arg
    parts.push(Buffer.from(`$${bytes.length}\r\n`), bytes, Buffer.from('\r\n'))
  }
  return Buffer.concat(parts)
}

/** One whole answer from `at` on, or null while a part of it is missing. */
export function parsed(bytes: Buffer, at: number): { reply: Reply; next: number } | null {
  const end = bytes.indexOf('\r\n', at)
  if (end < 0) return null
  const kind = String.fromCharCode(bytes[at]!)
  const line = bytes.toString('utf8', at + 1, end)
  const next = end + 2
  if (kind === '+') return { reply: line, next }
  if (kind === '-') return { reply: new RespError(line), next }
  if (kind === ':') return { reply: Number(line), next }
  const count = Number(line)
  if (!Number.isInteger(count) || !['$', '*'].includes(kind)) throw new Error('This is no answer of a Redis server.')
  if (count < 0) return { reply: null, next }
  if (kind === '$') return bytes.length < next + count + 2 ? null : { reply: bytes.toString('utf8', next, next + count), next: next + count + 2 }
  const all: Reply[] = []
  let place = next
  for (let i = 0; i < count; i++) {
    const one = parsed(bytes, place)
    if (!one) return null
    all.push(one.reply)
    place = one.next
  }
  return { reply: all, next: place }
}

const ESCAPES: Readonly<Record<string, number>> = { n: 10, r: 13, t: 9, b: 8, a: 7 }
const QUOTES = ['"', '\'']

/**
 * The words of a line as `redis-cli` reads them: `SET "a key" 'its value' "\x00\n"`. Null when a quotation does not end, or when something
 * follows it at once.
 */
export function wordsOf(line: string): Buffer[] | null {
  const signs = [...line]
  const isSpace = (at: number) => /\s/.test(signs[at]!)
  const words: Buffer[] = []
  let at = 0
  while (at < signs.length) {
    if (isSpace(at)) {
      at += 1
      continue
    }
    const parts: Buffer[] = []
    const quote = QUOTES.includes(signs[at]!) ? signs[at] : null
    if (quote === null) {
      const from = at
      while (at < signs.length && !isSpace(at)) at += 1
      words.push(Buffer.from(signs.slice(from, at).join('')))
      continue
    }
    at += 1
    let plain = ''
    while (signs[at] !== quote) {
      const sign = signs[at]
      const next = signs[at + 1]
      if (sign === undefined) return null
      const isEscape = sign === '\\' && next !== undefined && (quote === '"' || next === quote)
      const hex = isEscape && quote === '"' && next === 'x' ? /^[0-9a-f]{2}$/i.exec(signs.slice(at + 2, at + 4).join('')) : null
      if (hex || (isEscape && quote === '"' && next in ESCAPES)) {
        parts.push(Buffer.from(plain), Buffer.from([hex ? parseInt(hex[0], 16) : ESCAPES[next!]!]))
        plain = ''
      } else plain += isEscape ? next : sign
      at += hex ? 4 : isEscape ? 2 : 1
    }
    at += 1
    if (at < signs.length && !isSpace(at)) return null
    words.push(Buffer.concat([...parts, Buffer.from(plain)]))
  }
  return words
}

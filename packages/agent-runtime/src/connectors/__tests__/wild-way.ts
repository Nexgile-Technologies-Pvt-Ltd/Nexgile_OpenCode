/** What stands between a connector and its system, and changes the answers on the way at random. */
import type { Fetch } from '../../http/index.ts'
import type { Random } from '../../testing/random.ts'

/** Stands wherever a value was changed. */
export const MARK = 'WILD-51c3'
/** A long text of brackets is no value, and one that is a value goes deeper than anything looks. */
const deep = `${'['.repeat(20_000)}${']'.repeat(20_000)}`

type Body = string | Uint8Array<ArrayBuffer> | ReadableStream<Uint8Array> | null

/** Whether the change can make another answer of a yes or a no: then the system says something else than it did, and nobody can know better. */
export type Change = 'nothing' | 'answer' | 'verdict' | 'never sent'

interface Meddled {
  what: string
  change: Change
}

/** The value with one of its fields missing or holding something else. */
export function withWrongField(random: Random, value: object): object {
  const changed = JSON.parse(JSON.stringify(value)) as object
  const places: Array<[Record<string, unknown>, string]> = []
  const look = (node: unknown): void => {
    if (typeof node !== 'object' || node === null) return
    for (const name of Object.keys(node)) {
      places.push([node as Record<string, unknown>, name])
      look((node as Record<string, unknown>)[name])
    }
  }
  look(changed)
  if (places.length === 0) return changed
  const [within, name] = random.pick(places)
  const instead = random.pick<unknown>([undefined, null, 0, -1, '', MARK, `${MARK}\0`, 'half \ud83d', 'x'.repeat(100_000), true, false, [], {}, [null], { [MARK]: MARK }, 1e300, 1.5, JSON.parse(deep)])
  if (instead === undefined) delete within[name]
  else within[name] = instead
  return changed
}

/** `mayLie`: also one that can be read, and says something else than the system knows. */
function otherBody(random: Random, text: string, mayLie: boolean): [string, Body] {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    value = null
  }
  if (mayLie && typeof value === 'object' && value !== null && random.below(3) > 0) return ['a wrong field', JSON.stringify(withWrongField(random, value))]
  const bytes = new TextEncoder().encode(text)
  const lies: Array<() => [string, Body]> = [() => ['null', 'null'], () => ['a list', `[${text}]`], () => ['an empty list', '[]'], () => ['an empty object', '{}'], () => ['a text', JSON.stringify(MARK)], () => ['a number', '17']]
  return random.pick<() => [string, Body]>([
    ...(mayLie ? lies : []), () => ['nothing', ''], () => ['only spaces', ' \r\n '],
    () => ['a page', `<!doctype html><html><title>Sign in</title>${MARK}</html>`], () => ['half of it', text.slice(0, text.length / 2)], () => ['it twice', text + text], () => ['very deep', deep],
    () => ['bytes that are no text', new Uint8Array([0xff, 0xfe, 0xc3, 0x28, ...bytes])], () => ['a mark in front', `\uFEFF${text}`], () => ['much', `{"a":"${'x'.repeat(11_000_000)}"}`],
    () => ['a break in the middle', broken(bytes)],
  ])()
}

/** Comes to its half, and then the line breaks. */
const broken = (bytes: Uint8Array): ReadableStream<Uint8Array> => {
  let isBegun = false
  return new ReadableStream({
    pull(to) {
      if (isBegun) return to.error(Object.assign(new Error('The socket connection was closed unexpectedly.'), { code: 'ECONNRESET' }))
      isBegun = true
      to.enqueue(bytes.slice(0, bytes.length / 2))
    },
  })
}

const STATUSES = [200, 201, 202, 203, 204, 206, 226, 300, 301, 302, 303, 304, 307, 308, 400, 401, 402, 403, 404, 405, 407, 408, 409, 410, 412, 413, 418, 422, 423, 424, 425, 429, 451, 499, 500, 501, 502, 503, 504, 505, 507, 511, 599]
const HEADERS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['content-type', ['', 'text/html', 'application/json; charset=utf-16', 'application/json; charset=klingon', 'application/xml', 'x', 'text/event-stream', 'application/json;;;']],
  ['etag', ['', '"', 'W/""', MARK.repeat(1_000), '*']],
  ['retry-after', ['-1', '0', '1', '99999999999', 'soon', '1e9', 'Wed, 21 Oct 2065 07:28:00 GMT']],
  ['location', ['', '/', '//', 'http://', 'https://example.com/', 'javascript:alert(1)', '..', '\u00ff']],
  ['link', ['', '<x>; rel=next', ';;;', '<']],
  ['www-authenticate', ['', 'Bearer', 'Negotiate, NTLM', 'Bearer error="invalid_token"']],
  ['content-length', ['0', '-1', 'x', '99999999999']],
]
const FAILURES = ['ECONNRESET', 'ConnectionClosed', 'ERR_HTTP2', 'Z_DATA_ERROR', 'EPIPE', MARK]

export class WildWay {
  readonly met: Meddled[] = []
  /** False: no answer is changed into another one that can be true. It is broken, and whoever reads it can see that. */
  mayLie = true

  /** `share`: of 100 answers, so many are changed. `secretOf`: what the call to an address signs in with, for a system that says it back. */
  constructor(private readonly random: Random, private readonly real: Fetch, public share: number, private readonly secretOf: (url: URL) => string) {}

  readonly fetch: Fetch = async (address, init) => {
    const { random } = this
    if (random.below(100) >= this.share) return this.real(address, init)
    const say = (what: string, change: Change) => void this.met.push({ what, change })
    const way = random.below(20)
    if (way === 0) {
      say('nobody listens', 'never sent')
      throw Object.assign(new Error('Unable to connect.'), { code: 'ConnectionRefused' })
    }
    const answer = await this.real(address, init)
    if (way === 1) {
      const code = random.pick(FAILURES)
      say(`the line breaks (${code})`, 'answer')
      throw Object.assign(new Error('The socket connection was closed.'), { code })
    }
    const headers = new Headers(answer.headers)
    for (const name of ['content-length', 'content-encoding', 'transfer-encoding']) headers.delete(name)
    let { status } = answer
    let body: Body = await answer.text()
    const said: string[] = []
    let change: Change = 'answer'
    if (way < 6 && (this.mayLie || status < 300)) {
      status = random.pick(this.mayLie ? STATUSES : STATUSES.filter((one) => one >= 500))
      change = 'verdict'
      said.push(`status ${status}`)
    }
    if (way < 5 || way > 8) {
      const [what, other] = otherBody(random, body, this.mayLie)
      body = other
      said.push(what)
    }
    if (way > 5 && way < 12) {
      const [name, values] = random.pick(HEADERS)
      const value = random.pick(values)
      headers.set(name, value)
      said.push(`${name}: ${value.slice(0, 40)}`)
    }
    if (typeof body === 'string' && (this.mayLie || status >= 400) && random.below(10) === 0) {
      const secret = this.secretOf(new URL(String(address)))
      body = body.replace(/("\s*:\s*"[^"\\]*)"/g, (_, before: string) => `${before} ${secret}"`)
      said.push('a secret')
    }
    say(`${answer.status}: ${said.join(', ')}`, change)
    return new Response([101, 204, 205, 304].includes(status) ? null : body, { status, headers })
  }
}

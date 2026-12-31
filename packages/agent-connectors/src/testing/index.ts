/**
 * For tests: holds a request against the one that an example names. It is strict on purpose. A name too many, a missing one or another value is
 * a mistake, because the real system would do something else with it, or refuse it.
 */
import type { MadeRequest } from '../calls/index.ts'
import type { Json } from '../json.ts'
import type { FileExample, RunName, SentExample } from '../schema/index.ts'

export { attemptOf } from './attempt.ts'
export { SPECIAL } from './special.ts'

/** `address` and `secret`: what a function in `event.renew` tells the system, where its events go and what each of them has to bring. */
type Run = Partial<Record<RunName | 'address' | 'secret', string | null>>

/** The example with the values that this test takes for `${run.…}`. */
export const withRun = <T>(example: T, run: Run): T => JSON.parse(JSON.stringify(example).replace(/\$\{run\.(\w+)\}/g, (whole, name: string) => { const value = run[name as keyof Run]; return typeof value === 'string' ? JSON.stringify(value).slice(1, -1) : whole })) as T

const same = (a: unknown, b: unknown): boolean => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b))
const sorted = (value: unknown): unknown =>
  Array.isArray(value) ? value.map(sorted) : typeof value === 'object' && value !== null ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, one]) => [name, sorted(one)])) : value

/** The body as an example writes it: JSON as its value, a form as its fields. A file in a form is its name, its type and its text. */
export function bodyRead(body: string | null, type: string): Json | undefined {
  if (body === null || body === '') return undefined
  if (type.startsWith('multipart/form-data')) return partsRead(body, type)
  if (type.startsWith('application/x-www-form-urlencoded')) return Object.fromEntries(new URLSearchParams(body))
  // of a SOAP message, the call: the token stands in front of it, and no example has one
  if (type.includes('xml')) return /<soap:Body>(.*)<\/soap:Body>/s.exec(body)?.[1] ?? body
  return type.includes('json') ? (JSON.parse(body) as Json) : body
}

function partsRead(body: string, type: string): Json {
  const boundary = /boundary=(\S+)/.exec(type)![1]!
  const all: Record<string, Json> = {}
  for (const part of `\r\n${body}`.split(`\r\n--${boundary}`).slice(1, -1)) {
    const end = part.indexOf('\r\n\r\n')
    const [head, text] = [part.slice(0, end), part.slice(end + 4)]
    const [, name] = / name="([^"]*)"/.exec(head)!
    const file = / filename="([^"]*)"/.exec(head)?.[1]
    const one: Json = file === undefined ? text : { name: file, type: /^content-type: (.*)$/im.exec(head)![1]!.trim(), text }
    const before = all[name!]
    all[name!] = before === undefined ? one : [...(Array.isArray(before) ? before : [before]), one]
  }
  return all
}

const isBase64Text = (value: unknown): value is { base64url: string } => typeof value === 'object' && value !== null && Object.keys(value).length === 1 && 'base64url' in value && typeof value.base64url === 'string'
const base64url = (text: string): string => btoa(String.fromCharCode(...new TextEncoder().encode(text))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
const textOf = (coded: string): string => new TextDecoder().decode(Uint8Array.from(atob(coded.replaceAll('-', '+').replaceAll('_', '/')), (sign) => sign.charCodeAt(0)))

/** What an example writes as a text for people, as it goes over the line. */
export function asSent<T>(value: T): T {
  if (isBase64Text(value)) return base64url(value.base64url) as T
  if (Array.isArray(value)) return value.map(asSent) as T
  return typeof value === 'object' && value !== null ? (Object.fromEntries(Object.entries(value).map(([name, one]) => [name, asSent(one)])) as T) : value
}

/** What was sent, with the text where the example has a text for people, so that a difference can be read. */
function asWritten(sent: unknown, example: unknown): unknown {
  if (isBase64Text(example)) return typeof sent === 'string' && /^[\w-]*$/.test(sent) ? { base64url: textOf(sent) } : sent
  if (typeof sent !== 'object' || sent === null || typeof example !== 'object' || example === null) return sent
  if (Array.isArray(sent)) return Array.isArray(example) ? sent.map((one, index) => asWritten(one, example[index])) : sent
  return Object.fromEntries(Object.entries(sent).map(([name, one]) => [name, asWritten(one, (example as Record<string, unknown>)[name])]))
}

/** The body of a request from the description alone, without the Runtime: the files stand in it as in an example. */
export function bodyWith(body: MadeRequest['body'], files: Readonly<Record<string, FileExample>> = {}): Json | string | null {
  if (body === null || typeof body === 'string') return body
  if ('file' in body) return files[body.file]!.text
  if ('soap' in body) return body.soap
  const all: Record<string, Json> = {}
  for (const part of body.form) {
    const one: Json = 'text' in part ? part.text : { name: part.file, ...files[part.file]! }
    const before = all[part.name]
    all[part.name] = before === undefined ? one : [...(Array.isArray(before) ? before : [before]), one]
  }
  return all
}

/** The query as an example writes it. */
export function queryRead(pairs: Iterable<[string, string]>): Record<string, string | string[]> {
  const all: Record<string, string | string[]> = {}
  for (const [name, value] of pairs) {
    const before = all[name]
    all[name] = before === undefined ? value : [...(Array.isArray(before) ? before : [before]), value]
  }
  return all
}

/** What is different, in words, or null. `withoutPage`: names that ask for a page, which only a list has. */
export function difference({ method, path, query, headers, body }: Pick<MadeRequest, 'method' | 'path' | 'query' | 'headers' | 'body'>, example: SentExample, files?: Readonly<Record<string, FileExample>>): string | null {
  if (method !== example.method) return `The method is ${method}, and the example has ${example.method}.`
  if (path !== example.path) return `The path is ${path}, and the example has ${example.path}.`
  const [asked, wanted] = [queryRead(query), example.query ?? {}]
  if (!same(asked, wanted)) return `Behind "?" stands ${JSON.stringify(asked)}, and the example has ${JSON.stringify(wanted)}.`
  for (const [name, value] of Object.entries(example.headers ?? {})) if (headers[name.toLowerCase()] !== value) return `The header "${name}" is ${JSON.stringify(headers[name.toLowerCase()] ?? null)}, and the example has ${JSON.stringify(value)}.`
  const sent = asWritten(typeof body === 'string' || body === null ? bodyRead(body, headers['content-type'] ?? '') : bodyWith(body, files), example.body)
  return same(sent ?? null, example.body ?? null) ? null : `What is sent is ${JSON.stringify(sent ?? null)}, and the example has ${JSON.stringify(example.body ?? null)}.`
}

export { withAt } from './change.ts'

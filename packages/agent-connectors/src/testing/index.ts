/**
 * For tests: holds a request against the one that an example names. It is strict on purpose. A name too many, a missing one or another value is
 * a mistake, because the real system would do something else with it, or refuse it.
 */
import type { MadeRequest } from '../calls/index.ts'
import type { Json } from '../json.ts'
import type { RunName, SentExample } from '../schema/index.ts'

export { attemptOf } from './attempt.ts'

type Run = Partial<Record<RunName, string | null>>

/** The example with the values that this test takes for `${run.…}`. */
export const withRun = <T>(example: T, run: Run): T => JSON.parse(JSON.stringify(example).replace(/\$\{run\.(\w+)\}/g, (whole, name: string) => { const value = run[name as RunName]; return typeof value === 'string' ? JSON.stringify(value).slice(1, -1) : whole })) as T

const same = (a: unknown, b: unknown): boolean => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b))
const sorted = (value: unknown): unknown =>
  Array.isArray(value) ? value.map(sorted) : typeof value === 'object' && value !== null ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, one]) => [name, sorted(one)])) : value

/** The body as an example writes it: JSON as its value, a form as its fields. */
export function bodyRead(body: string | null, type: string): Json | undefined {
  if (body === null || body === '') return undefined
  if (type.includes('form')) return Object.fromEntries(new URLSearchParams(body))
  return type.includes('json') ? (JSON.parse(body) as Json) : body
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
export function difference({ method, path, query, headers, body }: Pick<MadeRequest, 'method' | 'path' | 'query' | 'headers' | 'body'>, example: SentExample): string | null {
  if (method !== example.method) return `The method is ${method}, and the example has ${example.method}.`
  if (path !== example.path) return `The path is ${path}, and the example has ${example.path}.`
  const [asked, wanted] = [queryRead(query), example.query ?? {}]
  if (!same(asked, wanted)) return `Behind "?" stands ${JSON.stringify(asked)}, and the example has ${JSON.stringify(wanted)}.`
  for (const [name, value] of Object.entries(example.headers ?? {})) if (headers[name.toLowerCase()] !== value) return `The header "${name}" is ${JSON.stringify(headers[name.toLowerCase()] ?? null)}, and the example has ${JSON.stringify(value)}.`
  const sent = bodyRead(body, headers['content-type'] ?? '')
  return same(sent ?? null, example.body ?? null) ? null : `What is sent is ${JSON.stringify(sent ?? null)}, and the example has ${JSON.stringify(example.body ?? null)}.`
}

export { withAt } from './change.ts'

/**
 * The check of a package and the request agree about what can be sent. Many calls are made up from every kind of field, in the address, behind
 * "?", in JSON, in a form and in a text. The check says about each whether it can be made, and then it is made.
 */
import { describe, expect, test } from 'bun:test'
import { checkHttpCall, checkPlace, placesOfAction, placesOfRead } from '@nexgile/agent-spec/places'
import { ActionSchema, ReadSchema, type Action, type DataSchema, type ObjectData, type Read } from '@nexgile/agent-spec/schema'
import type { Json, JsonObject } from '../../../contracts/index.ts'
import { CallFailure } from '../../failure.ts'
import { operationOf, requestOf } from '../request.ts'

/** The same numbers each time, so that a mistake comes back. */
function dice(seed: number) {
  let state = seed
  const next = () => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0
    return ((state ^ (state >>> 13)) >>> 0) / 2 ** 32
  }
  return { one: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)]!, often: (share: number) => next() < share }
}

const SHAPES: ReadonlyArray<{ schema: DataSchema; value: Json }> = [
  { schema: { type: 'string' }, value: 'a b&c' },
  { schema: { type: 'string', format: 'decimal' }, value: '40.00' },
  { schema: { type: 'string', format: 'date' }, value: '2027-01-31' },
  { schema: { type: 'integer' }, value: 7 },
  { schema: { type: 'boolean' }, value: false },
  { schema: { type: 'array', items: { type: 'string' } }, value: ['a', 'b'] },
  { schema: { type: 'array', items: { type: 'integer' } }, value: [1] },
  { schema: { type: 'array', items: { type: 'array', items: { type: 'string' } } }, value: [['a']] },
  { schema: { type: 'array', items: { type: 'object', properties: { a: { type: 'string' } }, required: ['a'] } }, value: [{ a: 'x' }] },
  { schema: { type: 'object', properties: { a: { type: 'string' } }, required: ['a'] }, value: { a: 'x' } },
]
const NAMES = ['id', 'nr', 'filter', 'more'] as const
const APPROVED = { state: 'draft', owner: 'role:lead', valid: { from: '2027-01-01', until: null }, source: { kind: 'service', ref: 'x' } } as const

interface MadeUp {
  way: 'read' | 'write'
  entry: Read | Action
  full: JsonObject
  /** Without the fields that need not be there. */
  least: JsonObject
}

function madeUp(seed: number): MadeUp {
  const { one, often } = dice(seed)
  const input: ObjectData = { type: 'object', properties: {}, required: [] }
  const [full, least]: JsonObject[] = [{}, {}]
  for (const name of NAMES) {
    if (often(0.4)) continue
    // most of them are plain, or nearly every call would have a mistake
    const { schema, value } = often(0.5) ? SHAPES[0]! : one(SHAPES)
    input.properties[name] = schema
    full![name] = value
    if (often(0.4)) continue
    input.required!.push(name)
    least![name] = value
  }
  const there = Object.keys(input.properties)
  const any = (): string => (there.length === 0 ? 'fixed' : often(0.2) ? `x \${input.${one(there)}}` : often(0.9) ? `\${input.${one(there)}}` : 'fixed')
  const query = often(0.5) ? { query: Object.fromEntries(['$filter', 'page[size]'].filter(() => often(0.7)).map((name) => [name, any()])) } : {}
  const way = one(['read', 'write'] as const)
  const method = way === 'write' ? one(['POST', 'PUT', 'PATCH', 'DELETE'] as const) : one(['GET', 'POST'] as const)
  const body = method !== 'GET' && often(0.6) ? { body: often(0.7) ? { a: any(), b: { c: any() }, ...(often(0.5) && { d: 5 }) } : often(0.3) ? [any()] : any() } : {}
  if (body.body !== undefined && often(0.4) && typeof body.body === 'object' && 'b' in body.body) Reflect.deleteProperty(body.body, 'b')
  const type = one([undefined, undefined, 'application/json; charset=utf-8', 'application/vnd.api+json', 'application/x-www-form-urlencoded', 'text/plain', 'application/xml'])
  const call = { method, path: one(['/things', '/things/{id}', '/things/{id}/parts/{nr}.json', '/x/{id}/{id}']), ...query, ...body, ...(type && method !== 'GET' && { headers: { [one(['Content-Type', 'content-type'])]: type } }) }
  const common = { id: 'one', title: 'One', connection: 'systems', call, input, ...APPROVED }
  if (way === 'read') return { way, entry: ReadSchema.parse({ ...common, output: { type: 'object', properties: {} } }), full: full!, least: least! }
  const entry = ActionSchema.parse({
    ...common, object: 'thing', effect: 'final', undo: null, key: ['${run.caseId}'], key_sent_as: one(['none', { header: 'Idempotency-Key' }, { field: 'key' }]), limit: { max: 'none', reason: 'x' },
    approval: { when: 'never', reason: 'x' }, check: { read: 'two', expect: 'true' },
  })
  return { way, entry, full: full!, least: least! }
}

function found({ entry, way }: MadeUp): { errors: string[]; warnings: string[] } {
  const places = way === 'read' ? placesOfRead(entry as Read) : placesOfAction(entry as Action, {})
  const all = [checkHttpCall(entry), ...places.filter(({ path }) => path[0] === 'call').map(checkPlace)]
  return { errors: all.flatMap(({ errors }) => errors.map(({ message }) => message)), warnings: all.flatMap(({ warnings }) => warnings.map(({ message }) => message)) }
}

function whyNotSent({ entry, way }: MadeUp, input: JsonObject): string | null {
  const { call } = entry
  const operation = { ...call, ...('key_sent_as' in entry && { key_sent_as: entry.key_sent_as }) } as JsonObject
  try {
    const { url, body } = requestOf(way, operationOf(way, operation), { input, key: way === 'write' ? 'k-1' : null, expectVersion: null }, 'https://systems.test')
    expect(`${url} ${body}`).not.toContain('[object')
    return null
  } catch (error) {
    if (error instanceof CallFailure) return error.message
    throw error
  }
}

describe('what the check says about a call, and what becomes of it', () => {
  const calls = Array.from({ length: 6000 }, (_, seed) => madeUp(seed + 1))
  const show = (one: MadeUp, more: object) => JSON.stringify({ call: one.entry.call, input: one.entry.input, ...('key_sent_as' in one.entry && { key: one.entry.key_sent_as }), ...found(one), ...more })

  test('a call without a mistake is sent when every field has a value', () => {
    const good = calls.filter((one) => found(one).errors.length === 0)
    expect(good.length).toBeGreaterThan(1500)
    expect(good.flatMap((one) => (whyNotSent(one, one.full) === null ? [] : [show(one, { why: whyNotSent(one, one.full) })])).slice(0, 3)).toEqual([])
  })

  test('without a warning, it is also sent when only the fields that have to be there are there', () => {
    const quiet = calls.filter((one) => found(one).errors.length === 0 && found(one).warnings.length === 0)
    expect(quiet.length).toBeGreaterThan(1000)
    expect(quiet.flatMap((one) => (whyNotSent(one, one.least) === null ? [] : [show(one, { why: whyNotSent(one, one.least) })])).slice(0, 3)).toEqual([])
  })

  test('a warning is no false alarm: without the fields that may be missing, nothing is sent', () => {
    const warned = calls.filter((one) => found(one).errors.length === 0 && found(one).warnings.length > 0)
    expect(warned.length).toBeGreaterThan(300)
    expect(warned.flatMap((one) => (whyNotSent(one, one.least) === null ? [show(one, { least: one.least })] : [])).slice(0, 3)).toEqual([])
  })

  test('a mistake is one: with all fields there, such a call is never sent', () => {
    const wrong = calls.filter((one) => found(one).errors.length > 0)
    expect(wrong.length).toBeGreaterThan(1500)
    expect(wrong.flatMap((one) => (whyNotSent(one, one.full) === null ? [show(one, {})] : [])).slice(0, 3)).toEqual([])
  })
})

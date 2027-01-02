/** What a page that is open while a release goes out can no longer do after it: open-pages.ts. */
import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { z } from 'zod'
import { type AllForms, brokenFor, formsOf, lendZod, main, ON_PURPOSE, openPages, type RouteForms, routesAt } from '../open-pages.ts'

setDefaultTimeout(120_000)

const ROOT = resolve(import.meta.dir, '..', '..', '..')
const folders: string[] = []
afterAll(() => { for (const folder of folders) rmSync(folder, { recursive: true, force: true }) })

type Part = 'params' | 'query' | 'body' | 'response'
const route = (parts: Partial<Record<Part, z.ZodType>>, more: Partial<RouteForms> = {}): RouteForms => {
  const form = (part: Part) => (parts[part] ? (z.toJSONSchema(parts[part], { io: part === 'response' ? 'output' : 'input', unrepresentable: 'any' }) as Record<string, unknown>) : null)
  return { method: 'GET', path: '/api/v1/things', isDeprecated: false, params: form('params'), query: form('query'), body: form('body'), response: form('response'), ...more }
}
const answers = (before: z.ZodType, now: z.ZodType) => brokenFor({ 'things.get': route({ response: before }) }, { 'things.get': route({ response: now }) })
const takes = (before: z.ZodType | undefined, now: z.ZodType | undefined) => brokenFor({ 'things.add': route(before ? { body: before } : {}) }, { 'things.add': route(now ? { body: now } : {}) })

const Id = z.string(), Name = z.string()

describe('an answer', () => {
  test('that no longer has a field which the older page needs is found, wherever it is', () => {
    const One = z.strictObject({ id: Id, name: Name }), Less = z.strictObject({ id: Id })
    expect(answers(One, Less)).toEqual(['things.get: no longer answers `name`, which the release before needs'])
    expect(answers(z.strictObject({ items: z.array(One) }), z.strictObject({ items: z.array(Less) }))).toEqual(['things.get: no longer answers `items[].name`, which the release before needs'])
    expect(answers(z.strictObject({ by: z.record(Name, One) }), z.strictObject({ by: z.record(Name, Less) }))).toEqual(['things.get: no longer answers `by.*.name`, which the release before needs'])
    expect(answers(z.strictObject({ last: One.nullable() }), z.strictObject({ last: Less.nullable() }))).toEqual(['things.get: no longer answers `last.name`, which the release before needs'])
  })

  test('with a field of its own, a new value, or without one that could be missing before, is none', () => {
    const One = z.strictObject({ id: Id, state: z.enum(['open', 'done']), note: z.string().optional() })
    expect(answers(One, z.strictObject({ id: Id, state: z.enum(['open', 'done', 'asleep']), since: z.string() }))).toEqual([])
    // the way out: it is sent on, and the schema lets it be missing
    expect(answers(One, z.strictObject({ id: Id, state: z.enum(['open', 'done']).optional() }))).toEqual([])
  })

  test('of several kinds: each is compared with itself, and a new kind is none', () => {
    const push = z.strictObject({ type: z.literal('push'), branch: z.string() }), clock = z.strictObject({ type: z.literal('clock'), at: z.string() })
    const before = z.strictObject({ trigger: z.discriminatedUnion('type', [push, clock]) })
    expect(answers(before, z.strictObject({ trigger: z.discriminatedUnion('type', [push, clock, z.strictObject({ type: z.literal('number'), numberId: Id })]) }))).toEqual([])
    expect(answers(before, z.strictObject({ trigger: z.discriminatedUnion('type', [push, z.strictObject({ type: z.literal('clock'), every: z.string() })]) }))).toEqual([
      'things.get: no longer answers `trigger.at`, which the release before needs',
    ])
  })

  test('that holds itself comes to an end', () => {
    const tree = (fields: Record<string, z.ZodType>): z.ZodType => { const node: z.ZodType = z.lazy(() => z.strictObject({ ...fields, below: z.array(node) })); return node }
    expect(answers(tree({ id: Id, name: Name }), tree({ id: Id }))[0]).toBe('things.get: no longer answers `name`, which the release before needs')
    expect(answers(tree({ id: Id }), tree({ id: Id }))).toEqual([])
  })
})

describe('a question', () => {
  test('that needs more, or no longer takes what was sent, is found', () => {
    const before = z.strictObject({ name: Name, note: z.string().optional() })
    expect(takes(before, z.strictObject({ name: Name, note: z.string().optional(), place: z.string() }))).toEqual(['things.add: needs `body.place`, which the release before may leave out'])
    expect(takes(before, z.strictObject({ name: Name, note: z.string() }))).toEqual(['things.add: needs `body.note`, which the release before may leave out'])
    expect(takes(before, z.strictObject({ name: Name }))).toEqual(['things.add: no longer takes `body.note`, which the release before may send'])
    expect(takes(undefined, z.strictObject({ name: Name }))).toEqual(['things.add: needs a body, which the release before does not send'])
    expect(takes(before, undefined)).toEqual(['things.add: no longer takes a body, which the release before sends'])
  })

  test('that takes more, or needs less, is none', () => {
    const before = z.strictObject({ name: Name, note: z.string().optional() })
    expect(takes(before, z.strictObject({ name: Name.optional(), note: z.string().optional(), place: z.string().default('here') }))).toEqual([])
    expect(takes(undefined, z.strictObject({ place: z.string().optional() }))).toEqual([])
  })
})

test('a route that is gone or has moved is found, and one that was on its way out is none', () => {
  const was = route({}), gone = { 'things.get': was }
  expect(brokenFor(gone, {})).toEqual(['things.get: GET /api/v1/things is gone'])
  expect(brokenFor(gone, { 'things.get': route({}, { method: 'POST' }) })).toEqual(['things.get: GET /api/v1/things is gone, it is POST /api/v1/things now'])
  expect(brokenFor({ 'things.get': route({}, { isDeprecated: true }) }, {})).toEqual([])
  expect(brokenFor({}, gone)).toEqual([])
})

describe('with the routes of this checkout', () => {
  let forms: AllForms | undefined
  const ours = () => (forms ??= formsOf(ROOT))

  test('they are all read, and none of them is in the way of its own pages', () => {
    expect(Object.keys(ours()).length).toBeGreaterThan(3_000)
    expect(ours()['oauth.requests.get']!.response).not.toBeNull()
    expect(brokenFor(ours(), ours())).toEqual([])
  })

  test('a release before whose page needs a field more is found', () => {
    const before = mkdtempSync(join(tmpdir(), 'nexgile-routes-earlier-'))
    folders.push(before)
    cpSync(join(ROOT, 'packages/platform-client/src'), join(before, 'packages/platform-client/src'), { recursive: true })
    lendZod(before)
    const file = join(before, 'packages/platform-client/src/schemas/oauth.ts')
    const words = readFileSync(file, 'utf8')
    writeFileSync(file, words.replace('  covered: z.boolean().optional(),\n', '  covered: z.boolean(),\n  wasHere: z.boolean(),\n'))
    expect(brokenFor(formsOf(before), ours())).toEqual(['oauth.requests.get: no longer answers `wasHere`, which the release before needs'])
  })

  test('the last commit is unpacked with its own routes and taken away again; what is no commit is refused, and never given to git as an option', () => {
    const base = routesAt('HEAD')!
    folders.push(base)
    expect(Object.keys(formsOf(base)).length).toBeGreaterThan(3_000)
    expect(() => routesAt('--output=/tmp/x')).toThrow('is not a git ref')
    expect(() => openPages('0123456789012345678901234567890123456789')).toThrow('is not in this checkout')
    expect(main([])).toBe(2)
  })
})

test('what is different on purpose says why in a sentence', () => {
  for (const [finding, why] of Object.entries(ON_PURPOSE)) {
    expect(finding).toMatch(/^[\w.]+: /)
    expect(why).toMatch(/^[A-Z].{20,}\.$/)
  }
})

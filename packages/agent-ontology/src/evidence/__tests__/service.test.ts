/** A service whose description changed, seen from the reads, actions and objects that rest on it. */
import { readFileSync } from 'node:fs'
import { brotliDecompressSync } from 'node:zlib'
import { describe, expect, test } from 'bun:test'
import { answers, draftsOf, fileOf, group, json, ref, takes, type Part } from '../../from-openapi/__tests__/api.ts'
import { changesFor, DescribedService, needsOf, type Need, type ServiceNeed } from '../index.ts'
import { evidenceIn, needsFor, packageOf, say, type Parts } from './entries.ts'

const text = { type: 'string' }
const INVOICE = group({ id: text, total: { type: 'string', format: 'decimal' }, status: { type: 'string', enum: ['open', 'paid'] } })
const input = (properties: object) => ({ type: 'object', properties })
const paths = (): Record<string, Record<string, Part>> => ({
  '/invoices': {
    get: { summary: 'List invoices', parameters: [{ name: 'customer', in: 'query', required: true, schema: text }, { name: 'limit', in: 'query', schema: { type: 'integer', maximum: 100 } }], ...answers(group({ items: { type: 'array', items: ref('Invoice') } })) },
  },
  '/invoices/{invoiceId}': { get: { parameters: [{ name: 'invoiceId', in: 'path', required: true, schema: text }], ...answers(ref('Invoice')) } },
  '/refunds': {
    post: { ...takes(group({ invoiceId: text, amount: { type: 'number' }, reason: text }, ['invoiceId', 'amount'])), parameters: [{ name: 'X-Tenant', in: 'header', required: true, schema: text }], ...answers(group({ id: text, ok: { type: 'boolean' } })) },
  },
})
type Paths = ReturnType<typeof paths>
const described = (all: Paths = paths(), schema: Part = INVOICE, more: Part = {}) => fileOf(all, { components: { schemas: { Invoice: schema } }, ...more })
/** The description after a person of the service changed something in it. */
const changed = (change: (all: Paths) => void, schema: Part = INVOICE): string => { const all = paths(); change(all); return described(all, schema) }

const service = (file: string, path?: string): DescribedService => { const found = DescribedService.read(file, path); if ('why' in found) throw new Error(found.why); return found }
const factsOf = (needs: readonly Need[], file: string) => evidenceIn(service(file).evidence(needs.find((one): one is ServiceNeed => one.kind === 'service')!))
const told = (needs: readonly Need[], before: string | null, after: string): string[] => say(changesFor(before === null ? null : factsOf(needs, before).facts, factsOf(needs, after)))

const source = { source: { kind: 'service', ref: 'ledgerly', place: 'GET /invoices/{id}' } }
const GET: Parts = { reads: { get: { ...source, connection: 'ledgerly', call: { method: 'GET', path: '/invoices/{id}' }, input: input({ id: text }), output: { type: 'object', properties: { id: text, total: { type: 'string', format: 'decimal' }, status: text } } } } }
const LIST: Parts = { reads: { list: { connection: 'ledgerly', call: { method: 'GET', path: '/invoices' }, input: input({ customer: text }), output: { type: 'object', properties: { items: { type: 'array', items: { type: 'object', properties: { total: text } } } } } } } }
const REFUND: Parts = { actions: { refund: { connection: 'ledgerly', call: { method: 'POST', path: '/refunds', body: { invoiceId: '${input.invoice}', amount: '${input.amount}' } }, key_sent_as: { header: 'Idempotency-Key' }, input: input({ invoice: text, amount: text }), output: { type: 'object', properties: { id: text } } } } }
const [get, list, refund] = [needsFor(GET), needsFor(LIST), needsFor(REFUND)]
const now = described()

describe('no effect', () => {
  test('nothing changed, or the file is written in another order', () => {
    for (const needs of [get, list, refund]) expect(told(needs, now, now)).toEqual([])
    expect(told(list, now, described(Object.fromEntries(Object.entries(paths()).toReversed())))).toEqual([])
  })
  test('new operations, new fields, new parameters that need not be there, and changes of what the entry does not use', () => {
    const file = changed((all) => {
      all['/customers'] = { get: answers(group({ id: text })) }
      all['/invoices']!.get!.parameters = [...(all['/invoices']!.get!.parameters as Part[]), { name: 'after', in: 'query', schema: text }]
      delete all['/invoices/{invoiceId}']
    }, group({ ...(INVOICE.properties as Part), tax: text, status: { type: 'integer' } }))
    expect(told(list, now, file)).toEqual([])
  })
  test('another name of the same place in the path', () => {
    expect(told(get, now, changed((all) => { all['/invoices/{number}'] = { get: { ...all['/invoices/{invoiceId}']!.get, parameters: [{ name: 'number', in: 'path', required: true, schema: text }] } }; delete all['/invoices/{invoiceId}'] }))).toEqual([])
  })
  test('the same shape behind a reference, in "allOf", or as one of several', () => {
    expect(told(get, now, described(paths(), { allOf: [group({ id: text }), group({ total: { type: 'string', format: 'decimal' }, status: { type: 'string', enum: ['open', 'paid'] } })] }))).toEqual([])
    expect(told(get, now, described(paths(), { oneOf: [INVOICE, group({ code: text })] }))).toEqual([])
  })
})

describe('broken', () => {
  test('the operation is gone, or its method is another one', () => {
    expect(told(get, now, changed((all) => { delete all['/invoices/{invoiceId}'] }))).toEqual(['broken: The operation "GET /invoices/{id}" is gone.'])
    expect(told(refund, now, changed((all) => { all['/refunds'] = { put: all['/refunds']!.post! } }))).toEqual(['broken: The operation "POST /refunds" is gone.'])
    // another version of the same operation is another operation
    expect(told(refund, now, changed((all) => { all['/v2/refunds'] = all['/refunds']!; delete all['/refunds'] }))).toEqual(['broken: The operation "POST /refunds" is gone.'])
  })
  test('a field of the answer is gone, also in a list, with a guess of its new name', () => {
    const { total, ...others } = INVOICE.properties as Part
    const file = described(paths(), group({ ...others, gross: total }))
    expect(told(get, now, file)).toEqual(['broken: The field "total" of the answer of "GET /invoices/{id}" is gone. Perhaps it is "gross" now: that is new, and also "decimal".'])
    expect(told(list, now, file)).toEqual(['broken: The field "total" of the answer of "GET /invoices" is gone. Perhaps it is "gross" now: that is new, and also "decimal".'])
    expect(told(get, now, described(paths(), group(others)))).toEqual(['broken: The field "total" of the answer of "GET /invoices/{id}" is gone.'])
  })
  test('the field of a link is gone, and no other field of the same answer matters to it', () => {
    const end = (object: string, field: string) => ({ object, fields: [field] })
    const link = needsFor({ links: { l: { from: end('invoice', 'status'), to: end('state', 'id'), many: 'from', source: { kind: 'service', ref: 'ledgerly', place: 'GET /invoices/{invoiceId} status' } } } })
    expect(link).toEqual([{ kind: 'service', ref: 'ledgerly', operations: [{ method: 'GET', path: '/invoices/{invoiceId}', sends: null, fields: ['status'] }] }])
    const { status, total, ...others } = INVOICE.properties as Part
    expect(told(link, now, described(paths(), group({ ...others, status })))).toEqual([])
    expect(told(link, now, described(paths(), group({ ...others, total })))).toEqual(['broken: The field "status" in the answer of "GET /invoices/{invoiceId}" is gone.'])
    expect(told(link, now, changed((all) => { delete all['/invoices/{invoiceId}'] }))).toEqual(['broken: The operation "GET /invoices/{invoiceId}" is gone.'])
  })
  test('a field is of another sort: a number and no text any more', () => {
    expect(told(get, now, described(paths(), group({ ...(INVOICE.properties as Part), total: { type: 'number' } })))).toEqual(['broken: The field "total" of the answer of "GET /invoices/{id}" was "decimal" and is "number" now.'])
    expect(told(get, now, described(paths(), { type: 'array', items: INVOICE }))[0]).toBe('broken: The answer of "GET /invoices/{id}" was a group and is a list now.')
    expect(told(get, now, changed((all) => { all['/invoices/{invoiceId}']!.get!.responses = { 200: { description: 'ok', content: { 'text/csv': { schema: text } } } } }))).toEqual(['broken: The answer of "GET /invoices/{id}" was a group and is "text/csv" now.'])
  })
  test('what the entry sends is not taken any more, or is of another sort', () => {
    expect(told(refund, now, changed((all) => { Object.assign(all['/refunds']!.post!, takes(group({ invoice: text, amount: { type: 'number' } }))) }))).toEqual([
      'broken: The field "invoiceId" that "POST /refunds" takes is gone. Perhaps it is "invoice" now: that is new, and also "text".',
      'broken: "POST /refunds" needs "invoice" now, and the entry does not send it.',
    ])
    expect(told(refund, now, changed((all) => { Object.assign(all['/refunds']!.post!, takes(group({ invoiceId: text, amount: { type: 'integer' } }))) }))).toEqual(['broken: The field "amount" that "POST /refunds" takes was "number" and is a whole number now.'])
    expect(told(list, now, changed((all) => { all['/invoices']!.get!.parameters = [{ name: 'customerId', in: 'query', schema: text }] }))).toEqual(['broken: The parameter "customer" of "GET /invoices" is gone. Perhaps it is "customerId" now: that is new, and also "text".'])
    expect(told(get, now, changed((all) => { all['/invoices/{invoiceId}']!.get!.parameters = [{ name: 'invoiceId', in: 'path', required: true, schema: { type: 'integer' } }] }))).toEqual(['broken: The parameter "invoiceId" of "GET /invoices/{id}" was "text" and is a whole number now.'])
  })
  test('the service needs something new: a field, a parameter or a header', () => {
    expect(told(refund, now, changed((all) => { Object.assign(all['/refunds']!.post!, takes(group({ invoiceId: text, amount: { type: 'number' }, costCenter: text }))) }))).toEqual(['broken: "POST /refunds" needs "costCenter" now, and the entry does not send it.'])
    expect(told(refund, now, changed((all) => { all['/refunds']!.post!.parameters = [{ name: 'dryRun', in: 'query', required: true, schema: text }, { name: 'X-Region', in: 'header', required: true, schema: text }] }))).toEqual(['broken: "POST /refunds" needs "dryRun" now, and the entry does not send it.', 'broken: "POST /refunds" needs "X-Region" now, and the entry does not send it.'])
    // the key of the entry goes there, and the sign-in belongs to the connection
    expect(told(refund, now, changed((all) => { all['/refunds']!.post!.parameters = [{ name: 'idempotency-key', in: 'header', required: true, schema: text }, { name: 'Authorization', in: 'header', required: true, schema: text }] }))).toEqual([])
  })
  test('what need not be there, what a wrong part of the file says, and what the operation says itself', () => {
    const refundWith = (parameters: Part[], shared: Part[] = []) => told(refund, now, changed((all) => { all['/refunds'] = { parameters: shared as unknown as Part, post: { ...all['/refunds']!.post!, parameters } } }))
    const needed = { in: 'header', required: true, schema: text }
    expect(refundWith([{ ...needed, name: 'X-Trace', required: false }])).toEqual([])
    expect(refundWith([{ $ref: '#/components/parameters/Nothing' }, { ...needed, name: 'X-Region' }])).toEqual([expect.stringContaining('"X-Region"')])
    expect(refundWith([{ ...needed, name: 'x-region', required: false }, { name: 'dryRun', in: 'query', schema: text }], [{ ...needed, name: 'X-Region' }, { name: 'dryRun', in: 'query', required: true, schema: text }])).toEqual([])
  })
  test('the parameter with the key of the connection is not one that the entry has to send', () => {
    const file = (needed: string) => fileOf({ '/invoices': { get: { ...paths()['/invoices']!.get, parameters: [{ name: 'customer', in: 'query', schema: text }, { name: needed, in: 'query', required: true, schema: text }] } } }, { components: { schemas: { Invoice: INVOICE }, securitySchemes: { key: { type: 'apiKey', in: 'query', name: 'apiKey' } } } })
    expect(told(list, now, file('apiKey')).filter((line) => line.startsWith('broken'))).toEqual([])
    expect(told(list, now, file('region')).filter((line) => line.startsWith('broken'))).toHaveLength(1)
  })
  test('of a body in several forms only what each of them needs is needed, and the one in JSON counts', () => {
    const body = (schema: Part, before: Part = {}) => changed((all) => { all['/refunds']!.post!.requestBody = { content: { ...before, ...json(schema).content as Part } } })
    const form = (own: string) => group({ invoiceId: text, amount: { type: 'number' }, region: text, [own]: text }, ['region', own])
    expect(told(refund, now, body({ oneOf: [form('a'), form('b')] })).filter((line) => line.includes('needs'))).toEqual(['broken: "POST /refunds" needs "region" now, and the entry does not send it.'])
    const right = group({ invoiceId: text, amount: { type: 'number' } }, ['invoiceId', 'amount'])
    expect(told(refund, now, body(right, { 'application/xml': { schema: group({ other: text }) } }))).toEqual([])
  })
  test('the field with the key of the entry is told once, also when its body names it too', () => {
    const keyed = needsFor({ actions: { refund: { ...REFUND.actions!['refund'], key_sent_as: { field: 'invoiceId' } } } })
    expect(told(keyed, now, changed((all) => { Object.assign(all['/refunds']!.post!, takes(group({ amount: { type: 'number' } }))) }))).toEqual(['broken: The field "invoiceId" that "POST /refunds" takes is gone.'])
  })
  test('what the owner approved without it, such as a header that nobody sends, is no news', () => { expect(told(refund, null, now)).toEqual([]) })
})

describe('maybe', () => {
  test.each([
    ['the words of the operation', (all: Paths) => { all['/invoices']!.get!.summary = 'Lists open invoices only' }, 'The description of the operation "GET /invoices" is another one. Now: "Lists open invoices only". Before: "List invoices".'],
    ['the operation goes away', (all: Paths) => { all['/invoices']!.get!.deprecated = true }, 'The operation "GET /invoices" goes away: the service says that nobody should use it any more.'],
    ['a limit', (all: Paths) => { (all['/invoices']!.get!.parameters as Part[])[0]!.schema = { ...text, maxLength: 5 } }, 'The parameter "customer" of "GET /invoices" has other limits. Now: at most 5 characters.'],
  ])('%s', (_, change, sentence) => { expect(told(list, now, changed(change))).toEqual([`maybe: ${sentence}`]) })

  test('a new possible value, a field that goes away or can be empty, and one that has to be there now', () => {
    const field = (name: string, schema: Part) => described(paths(), group({ ...(INVOICE.properties as Part), [name]: schema }))
    expect(told(get, now, field('status', { type: 'string', enum: ['open', 'paid', 'void'] }))).toEqual(['maybe: The field "status" of the answer of "GET /invoices/{id}" has other possible values. Now: "open", "paid", "void". Before: "open", "paid".'])
    expect(told(get, now, field('total', { type: 'string', format: 'decimal', deprecated: true }))).toEqual(['maybe: The field "total" of the answer of "GET /invoices/{id}" goes away: the service says that nobody should use it any more.'])
    expect(told(get, now, field('total', { type: ['string', 'null'], format: 'decimal' }))).toEqual(['maybe: The field "total" of the answer of "GET /invoices/{id}" can be empty now.'])
    const loose = changed((all) => { (all['/invoices']!.get!.parameters as Part[])[0]!.required = false })
    expect(told(list, loose, now)).toEqual(['maybe: The parameter "customer" of "GET /invoices" has to be there now.'])
    expect(told(list, now, loose)).toEqual([])
  })
  test('a field that no longer goes away is good news', () => {
    const old = described(paths(), group({ ...(INVOICE.properties as Part), total: { type: 'string', format: 'decimal', deprecated: true } }))
    expect(told(get, old, now)).toEqual([])
  })
  test('a field that the entry sends already and that has to be there now', () => {
    const loose = changed((all) => { Object.assign(all['/refunds']!.post!, takes(group({ invoiceId: text, amount: { type: 'number' } }, []))) })
    expect(told(refund, loose, now)).toEqual(['maybe: The field "invoiceId" that "POST /refunds" takes has to be there now.', 'maybe: The field "amount" that "POST /refunds" takes has to be there now.'])
  })
  test('nothing says any more what a field is', () => {
    expect(told(get, now, described(paths(), group({ ...(INVOICE.properties as Part), total: {} })))).toEqual(['maybe: The field "total" of the answer of "GET /invoices/{id}" was "decimal", and nothing says any more what it is.'])
    // of a group without names nothing can be gone
    expect(told(get, now, described(paths(), { type: 'object' }))).toEqual(['maybe: The answer of "GET /invoices/{id}" was a group, and nothing says any more what it is.'])
  })
  test('something that the first look does not find: a description can be incomplete, so the entry stays in use', () => {
    expect(told(get, null, described(paths(), group({ id: text })))).toEqual(['maybe: The field "total" of the answer of "GET /invoices/{id}" is not there.', 'maybe: The field "status" of the answer of "GET /invoices/{id}" is not there.'])
    expect(told(needsFor({ rules: { r: { source: { ...source.source, place: 'GET /nothing' } } } }), null, now)).toEqual(['maybe: The operation "GET /nothing" is not there.'])
  })
})

describe('an object', () => {
  const object = (place: string) => needsFor({ objects: { invoice: { ...source, source: { ...source.source, place }, key: ['id'], fields: { id: text, sum: { ...text, column: 'total' } } } } })
  test('rests on its fields wherever they stand in the answer, and on nothing that is sent', () => {
    for (const place of ['GET /invoices/{id}', 'GET /invoices']) {
      expect(told(object(place), now, now)).toEqual([])
      expect(told(object(place), now, described(paths(), group({ id: text })))).toEqual([`broken: The field "total" in the answer of "${place}" is gone.`])
      expect(told(object(place), now, described(paths(), group({ id: { type: 'integer' }, total: { type: 'string', format: 'decimal' } })))).toEqual([`broken: The field "id" in the answer of "${place}" was "text" and is a whole number now.`])
    }
    expect(told(object('GET /invoices'), now, changed((all) => { (all['/invoices']!.get!.parameters as Part[]).push({ name: 'x', in: 'query', required: true, schema: text }) }))).toEqual([])
  })
  test('takes the group that has most of its fields, and not one around it with the same name', () => {
    const page = (total: Part) => changed((all) => { Object.assign(all['/invoices']!.get!, answers(group({ total, items: { type: 'array', items: ref('Invoice') } }))) })
    expect(told(object('GET /invoices'), page({ type: 'integer' }), page({ type: 'string' }))).toEqual([])
  })
  test('whose fields stand in two groups of the answer, and one of an answer without any description', () => {
    const answer = (schema: Part) => changed((all) => { Object.assign(all['/invoices']!.get!, answers(schema)) })
    const two = group({ head: group({ id: text, no: text }), sums: group({ total: text }) })
    expect(told(object('GET /invoices'), answer(two), answer(two))).toEqual([])
    expect(told(object('GET /invoices'), answer(two), answer(group({ head: group({ id: text }) })))).toEqual(['broken: The field "total" in the answer of "GET /invoices" is gone.'])
    expect(told(object('GET /invoices'), answer(two), answer({}))).toEqual([expect.stringMatching(/^maybe: The answer .+ nothing says any more/)])
  })
  test('of a schema that stands inside itself ends', () => {
    const tree = (sort: string) => described(paths(), { type: 'object', properties: { id: { type: sort }, children: { type: 'array', items: ref('Invoice') } } })
    expect(told(needsFor({ objects: { t: { ...source, key: ['id'], fields: { id: text } } } }), tree('string'), tree('integer'))).toHaveLength(1)
    for (const many of ['oneOf', 'anyOf']) expect(factsOf(get, described(paths(), { [many]: [ref('Invoice'), INVOICE] })).missing).toEqual([])
  })
})

test('what a read sends stands behind "?", what an action sends is its body, and what is written is the whole truth', () => {
  const sends = (call: object, part: 'reads' | 'actions' = 'reads') => (needsFor({ [part]: { x: { connection: 'ledgerly', call: { path: '/x/{id}', ...call }, key_sent_as: { field: 'key' }, input: input({ id: text, a: text, b: text }), output: { type: 'object', properties: {} } } } })[0] as ServiceNeed).operations[0]!.sends!
  expect(sends({ method: 'GET' })).toMatchObject({ query: ['a', 'b'], body: [] })
  expect(sends({ method: 'GET', query: { q: '${input.a}' }, headers: { 'X-A': '1' } })).toMatchObject({ query: ['q'], body: [], headers: ['X-A'] })
  expect(sends({ method: 'POST', body: { find: '${input.a}' } })).toMatchObject({ query: [], body: ['find'] })
  expect(sends({ method: 'POST' }, 'actions')).toMatchObject({ query: [], body: ['a', 'b', 'key'] })
  expect(sends({ method: 'POST', query: { q: '1' } }, 'actions')).toMatchObject({ query: ['q'], body: ['key'] })
  expect(sends({ method: 'POST', body: '${input.a}' }, 'actions')).toMatchObject({ query: [], body: 'whole' })
  expect(sends({ method: 'POST', body: ['${input.a}'] }, 'actions')).toMatchObject({ query: [], body: 'whole' })
  const { operations } = needsFor({ actions: { x: { ...REFUND.actions!['refund'], call: { method: 'POST', path: '/x', headers: { 'X-A': '1' } } } } })[0] as ServiceNeed
  expect(operations[0]!.sends!.headers).toEqual(['X-A', 'Idempotency-Key'])
})

test('the address of the connection and that of the file can cut the path at different places', () => {
  const need = (path: string) => needsFor({ reads: { r: { connection: 'ledgerly', call: { method: 'GET', path }, input: input({}), output: { type: 'object', properties: { items: { type: 'array', items: { type: 'object', properties: {} } } } } } } })[0] as ServiceNeed
  const isThere = (path: string, servers: unknown, connection: string) => evidenceIn(service(described(paths(), INVOICE, { servers }), connection).evidence(need(path))).missing.length === 0
  expect(isThere('/api/invoices', [{ url: 'https://ledger.test/api/' }], '')).toBe(true)
  expect(isThere('/api/invoices', [{ url: '/api' }], '')).toBe(true)
  expect(isThere('/v2/invoices', [{ url: 'https://ledger.test/api/v2' }], '/api/')).toBe(true)
  expect(isThere('/invoices', [{ url: 'https://ledger.test/api' }], '/api')).toBe(true)
  expect(isThere('/apiary/invoices', [{ url: 'https://ledger.test/api' }], '')).toBe(false)
  expect(isThere('/api/ary/invoices', [{ url: 'https://ledger.test/api/ary' }], '')).toBe(true)
  expect(isThere('/old/invoices', [{ url: 'https://ledger.test/api' }], '')).toBe(false)
  expect(isThere('/api/invoices', [{ url: 'https://{tenant}.ledger.test/api' }], '')).toBe(false)
})

test('a text that is no description, or one without any operation, is no change', () => {
  for (const [file, why] of [['', 'This file is empty.'], ['<html>Sign in</html>', 'This file does not describe'], [fileOf({}), 'names no operation'], ['{"swagger":"2.0","paths":{}}', 'version 2.0']] as const) expect((DescribedService.read(file) as { why: string }).why).toContain(why)
  const file = fileOf({ '/invoices/{id}': { $ref: './invoices.yaml' }, '/other': { get: answers(group({ id: text })) } })
  expect(service(file).evidence(get[0] as ServiceNeed)).toEqual({ ok: false, why: 'The description of "GET /invoices/{id}" stands in another file, which is not read.' })
})

describe('the drafts of large public files', () => {
  const unpacked = (name: string) => brotliDecompressSync(readFileSync(new URL(`../../from-openapi/__tests__/public/${name}.json.br`, import.meta.url))).toString('utf8')
  test.each(['github', 'jira', 'square'])('%s: each entry finds all that it needs, and two looks at the same file are equal', async (name) => {
    const file = unpacked(name)
    const { finds } = await draftsOf(file, { choose: 'all', ref: 'ledgerly', connection: 'ledgerly' })
    const parts: Record<string, Record<string, object>> = { objects: {}, links: {}, reads: {}, actions: {} }
    for (const { kind, content } of finds) parts[`${kind}s`]![String(content['id'])] = kind === 'object' ? { key: [], ...content } : kind === 'link' ? content : { output: { type: 'object', properties: {} }, ...content }
    const all = needsOf(packageOf(parts))
    expect(all).toHaveLength(finds.length)
    const [first, second] = [service(file), service(file)]
    const wrong = all.flatMap(({ id, needs }) => {
      const [before, after] = [first, second].map((one) => evidenceIn(one.evidence(needs[0] as ServiceNeed)))
      return [...after!.missing.map(({ what }) => `${id}: ${what}`), ...say(changesFor(before!.facts, after!))]
    })
    expect(wrong).toEqual([])
  }, 60_000)
})

test('a field that two forms of an answer have, each in its own way, has the parts of both', () => {
  const form = (name: string) => group({ comment: group({ [name]: text }), own: { type: 'integer' } })
  const file = (many: string) => fileOf({ '/invoices/{id}': { get: { ...json({}), ...answers({ [many]: [form('path'), form('line')], properties: { own: text } }) } } })
  const read = needsFor({ reads: { r: { connection: 'ledgerly', call: { method: 'GET', path: '/invoices/{id}' }, input: input({ id: text }), output: { type: 'object', properties: { comment: { type: 'object', properties: { path: text, line: text } } } } } } })
  for (const many of ['oneOf', 'anyOf']) {
    const { facts, missing } = factsOf(read, file(many))
    expect(missing).toEqual([])
    expect(facts['GET /invoices/{id} answer.comment']!.sort).toBe('group')
    expect(facts['GET /invoices/{id} answer.comment.path']!.sort).toBe('text')
    // what the group says itself comes before what its forms say
    expect(facts['GET /invoices/{id} answer']!.names).toEqual({ own: 'text', comment: 'group' })
  }
  const rows = needsFor(LIST)
  const lists = (inner: string) => fileOf({ '/invoices': { get: answers(group({ items: { oneOf: [{ type: 'null' }, { type: 'array', items: group({ [inner]: text }) }] } })) } })
  expect(told(rows, lists('total'), lists('gross'))).toContainEqual(expect.stringContaining('The field "total" of the answer of "GET /invoices" is gone.'))
})

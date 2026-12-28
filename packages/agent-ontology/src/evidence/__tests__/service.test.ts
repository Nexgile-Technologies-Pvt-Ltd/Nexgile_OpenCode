/** A service whose description changed, seen from the reads, actions and objects that rest on it. */
import { readFileSync } from 'node:fs'
import { brotliDecompressSync } from 'node:zlib'
import { describe, expect, test } from 'bun:test'
import { answers, draftsOf, fileOf, group, json, ref, takes, type Part } from '../../from-openapi/__tests__/api.ts'
import { changesFor, DescribedService, needsOf, type Facts, type Need, type ServiceNeed } from '../index.ts'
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
  const lines = { type: 'array', items: input({ article: text, price: text }) }
  const sends = (call: object, part: 'reads' | 'actions' = 'reads', more: object = { key_sent_as: { field: 'key' } }) => (needsFor({ [part]: { x: { connection: 'ledgerly', call: { path: '/x/{id}', ...call }, input: input({ id: text, a: text, lines }), output: { type: 'object', properties: {} }, ...more } } })[0] as ServiceNeed).operations[0]!.sends!
  const [one, all] = [{ fields: { article: null, price: null } }, { items: { fields: { article: null, price: null } } }]
  expect(sends({ method: 'GET' })).toMatchObject({ query: ['a', 'lines'], body: 'nothing' })
  expect(sends({ method: 'GET', query: { q: '${input.a}' }, headers: { 'X-A': '1' } })).toMatchObject({ query: ['q'], body: 'nothing', headers: ['X-A'] })
  expect(sends({ method: 'POST', body: { find: '${input.a}' } })).toMatchObject({ query: [], body: { fields: { find: null } } })
  const bodyOf = (call: object, more?: object) => { const { query, body } = sends({ method: 'POST', ...call }, 'actions', more); return [query, body] }
  expect(bodyOf({})).toEqual([[], { fields: { a: null, lines: all, key: null } }])
  expect(bodyOf({ query: { q: '1' } })).toEqual([['q'], { fields: { key: null } }])
  // what is in a value, as far as the input says it
  expect(bodyOf({ body: { order: { rows: '${input.lines}', first: ['${ input.lines }'], note: 'For ${input.a}', two: ['${input.a}', '1'], other: '${input.nothing}' } } }, {})).toEqual([[], { fields: { order: { fields: { rows: all, first: { items: all }, note: null, two: null, other: null } } } }])
  expect(bodyOf({ body: '${input.lines}' })).toEqual([[], all])
  expect(bodyOf({ body: '${input.a}' })).toEqual([[], null])
  expect(bodyOf({ body: '${input.a.b}' })).toEqual([[], null])
  expect(bodyOf({ body: '${input.order.line}' }, { input: input({ id: text, order: input({ line: lines.items }) }) })).toEqual([[], one])
  // an action without anything to say sends nothing
  expect(bodyOf({}, { input: input({ id: text }) })).toEqual([[], 'nothing'])
  expect(bodyOf({ body: {} }, {})).toEqual([[], { fields: {} }])
  const { operations } = needsFor({ actions: { x: { ...REFUND.actions!['refund'], call: { method: 'POST', path: '/x', headers: { 'X-A': '1' } } } } })[0] as ServiceNeed
  expect(operations[0]!.sends!.headers).toEqual(['X-A', 'Idempotency-Key'])
})

describe('what an action sends', () => {
  const action = (call: object, inputs: object, more: object = {}) => needsFor({ actions: { order: { connection: 'ledgerly', call: { method: 'POST', ...call }, key_sent_as: { header: 'Idempotency-Key' }, input: input(inputs), output: input({ id: text }), ...more } } })
  const rows = { type: 'array', items: input({ article: text, price: text }) }
  const order = action({ path: '/orders' }, { customer: text, lines: rows })
  const close = action({ path: '/orders/{id}/close' }, { id: text })
  const line = (more: Part = {}, needed: string[] = []) => group({ article: text, price: text, ...more }, needed)
  const file = (body: Part, extra: Part = {}) => fileOf({
    '/orders': { post: { ...takes(body), ...answers(group({ id: text })) } },
    '/orders/{id}/close': { post: { parameters: [{ name: 'id', in: 'path', required: true, schema: text }], ...answers(group({ id: text })), ...extra } },
  })
  const with_ = (one: Part, more: Part = {}, needed: string[] = []) => file(group({ customer: text, lines: { type: 'array', items: one }, ...more }, needed))
  const before = with_(line())

  test('is watched inside of its groups and lists too', () => {
    expect(told(order, before, before)).toEqual([])
    expect(told(order, before, with_(group({ article: text, unitPrice: text }, [])))).toEqual(['broken: The field "lines[].price" that "POST /orders" takes is gone. Perhaps it is "unitPrice" now: that is new, and also "text".'])
    expect(told(order, before, with_(line({ tax: text }, ['tax'])))).toEqual(['broken: "POST /orders" needs "lines[].tax" now, and the entry does not send it.'])
    expect(told(order, before, with_(line({ tax: text })))).toEqual([])
    expect(told(order, before, with_(line({ price: { type: 'number' } })))).toEqual(['broken: The field "lines[].price" that "POST /orders" takes was "text" and is "number" now.'])
    expect(told(order, before, with_(line({}, ['price'])))).toEqual(['maybe: The field "lines[].price" that "POST /orders" takes has to be there now.'])
    expect(told(order, before, file(group({ customer: text, lines: line() })))).toContainEqual('broken: The field "lines" that "POST /orders" takes was a list of group and is a group now.')
    // of what only a run knows, nothing is said
    expect(told(action({ path: '/orders', body: { customer: '${input.customer}', lines: [{ article: 'a' }, { price: '1' }] } }, { customer: text }), before, with_(line({ tax: text }, ['tax'])))).toEqual([])
  })
  test('can be a list as a whole', () => {
    const many = action({ path: '/orders', body: '${input.lines}' }, { lines: rows })
    const listed = (one: Part) => file({ type: 'array', items: one })
    expect(told(many, listed(line()), listed(line()))).toEqual([])
    expect(told(many, listed(line()), listed(line({ price: { type: 'integer' }, tax: text }, ['tax'])))).toEqual(['broken: The field "[].price" that "POST /orders" takes was "text" and is a whole number now.', 'broken: "POST /orders" needs "[].tax" now, and the entry does not send it.'])
    expect(told(many, listed(line()), file(line()))).toEqual(['broken: What "POST /orders" takes was a list and is a group now.'])
  })
  test('has no field that the service fills in itself', () => {
    const own = { ...text, readOnly: true }
    expect(told(order, before, with_(line({ no: own }, ['no']), { createdAt: own }, ['createdAt']))).toEqual([])
    expect(told(order, before, file(group({ customer: text, lines: { type: 'array', items: line() }, shop: { allOf: [ref('Shop')], readOnly: true } }, ['shop'])))).toEqual([])
    expect(told(order, before, with_(line({ price: own })))).toEqual(['broken: The field "lines[].price" that "POST /orders" takes is gone. The service only gives it, and does not take it.'])
    expect(told(order, null, with_(line({ price: own })))).toEqual(['maybe: The field "lines[].price" that "POST /orders" takes is not there. The service only gives it, and does not take it.'])
  })
  test('does not come back when the service only takes it', () => {
    const secret = { ...text, writeOnly: true }
    expect(told(get, now, described(paths(), group({ id: text, total: { ...(INVOICE.properties as Record<string, Part>)['total'], writeOnly: true }, status: { type: 'string', enum: ['open', 'paid'] }, code: secret })))).toEqual(['broken: The field "total" of the answer of "GET /invoices/{id}" is gone. The service only takes it, and does not give it.'])
    const object = needsFor({ objects: { invoice: { ...source, key: ['id'], fields: { id: text, total: text } } } })
    expect(told(object, now, described(paths(), group({ id: text, total: secret })))).toEqual(['broken: The field "total" in the answer of "GET /invoices/{id}" is gone.'])
  })
  test('is nothing, and a new body needs something of it only when the body has to be there', () => {
    const reason = (required: boolean) => file(group({}), { requestBody: { ...(required ? { required } : {}), ...json(group({ reason: text, by: { ...text, readOnly: true } })) } })
    expect(told(close, before, reason(false))).toEqual([])
    expect(told(close, before, reason(true))).toEqual(['broken: "POST /orders/{id}/close" needs "reason" now, and the entry does not send it.'])
    expect(told(close, reason(false), reason(true))).toHaveLength(1)
  })
  test('is asked about when nothing says any more what the operation takes, and when a field cannot be empty any more', () => {
    const without = fileOf({ '/orders': { post: answers(group({ id: text })) } })
    expect(told(order, before, without)).toEqual(['maybe: What "POST /orders" takes was a group, and nothing says any more what it is.'])
    expect(told(order, null, without)).toEqual([])
    const empty = file(group({ customer: { type: ['string', 'null'] }, lines: { type: 'array', items: line() } }, []))
    expect(told(order, empty, before)).toEqual(['maybe: The field "customer" that "POST /orders" takes cannot be empty any more.'])
    expect(told(order, before, empty)).toEqual([])
  })
  test('and facts of an earlier version of this program, which only looked at the top, are no change', () => {
    const { facts, missing, wrong } = factsOf(order, with_(line({ tax: text }, ['tax']), { note: { type: ['string', 'null'] } }))
    const earlier: Facts = Object.fromEntries(Object.entries(facts).filter(([place]) => !place.includes('[]')).map(([place, { says: { takes_empty: empty, ...says } = {}, ...fact }]) => [place, { ...fact, says: { ...says, ...(empty ? { empty } : {}) } }]))
    expect(changesFor(earlier, { facts, missing, wrong })).toEqual([])
  })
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

test('a description in version 2.0 says the same as one in 3.1', () => {
  const old = (all: Record<string, Part>) => JSON.stringify({ swagger: '2.0', info: { title: 'Made up' }, paths: all, definitions: { Invoice: INVOICE } })
  const Invoice = { $ref: '#/definitions/Invoice' }
  const all = {
    '/invoices/{invoiceId}': { get: { parameters: [{ name: 'invoiceId', in: 'path', required: true, ...text }], responses: { 200: { description: 'ok', schema: Invoice } } } },
    '/refunds': { post: { parameters: [{ name: 'body', in: 'body', required: true, schema: group({ invoiceId: text, amount: { type: 'number' }, reason: text }, ['invoiceId', 'amount']) }, { name: 'X-Tenant', in: 'header', required: true, ...text }], responses: { 200: { description: 'ok', schema: group({ id: text, ok: { type: 'boolean' } }) } } } },
  }
  for (const needs of [get, refund]) expect(told(needs, now, old(all))).toEqual([])
  expect(told(refund, old(all), old({ '/refunds': all['/invoices/{invoiceId}'] }))).toEqual(['broken: The operation "POST /refunds" is gone.'])
})

test('a text that is no description, or one without any operation, is no change', () => {
  for (const [file, why] of [['', 'This file is empty.'], ['<html>Sign in</html>', 'This file does not describe'], [fileOf({}), 'names no operation'], ['{"swagger":"1.2","paths":{}}', 'version 1.2'], ['{"swagger":"2.0","paths":{}}', 'names no operation'],
    ['curl https://ledger.test/api/invoices', 'examples of calls'], ['{"info":{"schema":"https://schema.getpostman.com/json/collection/v2.1.0/collection.json"},"item":[{"request":"https://ledger.test/api/invoices"}]}', 'examples of calls']] as const) expect((DescribedService.read(file) as { why: string }).why).toContain(why)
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

const rows = needsFor({ reads: { list: { connection: 'ledgerly', call: { method: 'GET', path: '/invoices' }, input: input({}), output: { type: 'object', properties: { items: { type: 'array', items: { type: 'object', properties: { id: text, total: text } } } } } } } })

test('what a draft adds to a description is no word of the service, and the choices beside an empty one are watched', () => {
  const file = (choices: string[]) => fileOf({ '/orders': { post: { ...takes(group({ price: { type: 'number', exclusiveMinimum: 0, description: 'The price.' } })), ...answers(group({ status: { type: 'string', enum: choices, description: 'How it stands.' } })) } } })
  const order = needsFor({ actions: { order: { connection: 'ledgerly', call: { method: 'POST', path: '/orders', body: { price: '${input.price}' } }, input: input({ price: text }), output: { type: 'object', properties: { status: text } } } } })
  const { facts } = factsOf(order, file(['', 'open', 'paid']))
  expect(facts['POST /orders body.price']!.says).toEqual({ limits: 'not less than 0', words: 'The price.', needed: 'yes' })
  expect(facts['POST /orders answer.status']!.says).toEqual({ values: '"open", "paid"', words: 'How it stands.' })
  expect(told(order, file(['', 'open', 'paid']), file(['', 'open', 'late']))).toHaveLength(1)
})

test('a list that has several forms: the fields of a line are those of all of them', () => {
  const lists = (...forms: Part[]) => fileOf({ '/invoices': { get: answers(group({ items: { anyOf: forms.map((items) => ({ type: 'array', items })) } })) } })
  const both = lists(group({ id: text }), group({ id: text, total: text }))
  expect(factsOf(rows, both).missing).toEqual([])
  expect(told(rows, both, lists(group({ id: text }), group({ id: text, gross: text })))).toContainEqual(expect.stringContaining('The field "total" of the answer of "GET /invoices" is gone.'))
})

test('a form that only leads back to itself is read, and nothing is known about it', () => {
  const round = (name: string) => ({ $ref: `#/components/schemas/${name}` })
  const file = fileOf({ '/invoices': { get: answers(round('Round')) } }, { components: { schemas: { Round: { oneOf: [round('Round')] } } } })
  expect(factsOf(rows, file)).toMatchObject({ missing: [], facts: { 'GET /invoices answer': { sort: 'unknown' } } })
})

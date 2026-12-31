import { describe, expect, test } from 'bun:test'
import { LinkSchema, ObjectSchema, PACKAGE_LIMITS as L, ReadSchema, RuleSchema, holdsOn, sourcesOf, useOf, whyNotInUse, type BusinessObject, type Link, type Read, type Rule } from '../index.ts'
import { bookRefund, digest, long } from './examples.ts'
import { onlyProblem, places, problemsOf, valid, without } from './helpers.ts'

const entry = { state: 'draft' as const, source: { kind: 'person' as const, ref: 'Mia' }, owner: 'role:a', valid: { from: '2027-01-01', until: null } }
const read: Read = { id: 'r', title: 'R', connection: 'c', call: { method: 'GET', path: '/a' }, input: { type: 'object', properties: {} }, output: { type: 'string' }, ...entry }
const rule: Rule = {
  id: 'r',
  title: 'R',
  input: { type: 'object', properties: { amount: { type: 'string', format: 'decimal' }, country: { type: 'string' } } },
  output: { type: 'object', properties: { yes: { type: 'boolean' } } },
  table: { rows: [{ id: 'one', when: { country: 'DE' }, then: { yes: true } }] },
  ...entry,
}
const object: BusinessObject = { id: 'o', title: 'O', key: ['id'], fields: { id: { type: 'string' } }, ...entry }

describe('a read', () => {
  const call = (value: unknown) => ({ ...read, call: value })

  test('every required field says so', () => {
    for (const field of Object.keys(read) as (keyof Read)[]) expect(onlyProblem(ReadSchema, without(read, field), field)).toStartWith(`The field "${field}" is missing.`)
  })

  test('it never uses a method that changes something', () => {
    for (const method of ['PUT', 'PATCH', 'DELETE']) expect(onlyProblem(ReadSchema, call({ method, path: '/a' }), 'call.method')).toContain('"GET"')
    valid(ReadSchema, call({ method: 'POST', path: '/search', body: { q: '${input.q}' } }))
    expect(onlyProblem(ReadSchema, call({ method: 'GET', path: '/a', body: {} }), 'call.body')).toContain('Use "query"')
    expect(problemsOf(ReadSchema, call({ table: 'a', change: 'update', record: 'x', values: { a: 1 } })).length).toBeGreaterThan(0)
  })

  test('a table: at least one column, at most 1,000 rows, and a value for each condition', () => {
    const table = (change: object) => call({ table: 'shop.orders', columns: { orderId: 'ORDER_NO' }, limit: L.readRows, ...change })
    valid(ReadSchema, table({}))
    expect(places(ReadSchema, table({ limit: L.readRows + 1 }))).toEqual(['call.limit too_large'])
    expect(places(ReadSchema, table({ limit: 0 }))).toEqual(['call.limit wrong_value'])
    expect(places(ReadSchema, table({ columns: {} }))).toEqual(['call.columns wrong_value'])
    expect(places(ReadSchema, table({ where: [{ column: 'A', is: 'equals' }] }))).toEqual(['call.where[0].value wrong_value'])
    expect(places(ReadSchema, table({ where: [{ column: 'A', is: 'is_empty', value: 1 }] }))).toEqual(['call.where[0].value wrong_value'])
    expect(places(ReadSchema, table({ where: [{ column: 'A', is: 'like', value: 1 }] }))).toEqual(['call.where[0].is wrong_value'])
    const conditions = (count: number) => table({ where: Array.from({ length: count }, () => ({ column: 'A', is: 'equals', value: 1 })) })
    valid(ReadSchema, conditions(L.conditions))
    expect(places(ReadSchema, conditions(L.conditions + 1))).toEqual(['call.where too_large'])
  })

  test('only a list with a limit can say that it needs all', () => {
    const list = { type: 'array', items: { type: 'object', properties: { id: { type: 'string' } } } }
    const needs = (call: object, output: object = list) => ({ ...read, call, output, needs_all: true })
    for (const call of [
      { table: 't', columns: { id: 'ID' }, limit: 5 }, { query: 'select id as "id" from t', limit: 5 }, { action: 'find-tasks', version: '1', limit: 5 }, { files_in: 'in', limit: 5 }, { git: 'pull_requests', limit: 5 },
    ]) valid(ReadSchema, needs(call))
    const NO = 'Only a list with a "limit" can say that it needs all: rows of a table or of a query, entries of a ready connection or of a Git server, or files of a folder. Of this call nobody can say whether something is missing.'
    for (const call of [
      { method: 'GET', path: '/invoices' }, { method: 'GET', path: '/invoices', query: { limit: '5' } }, { action: 'find-tasks', version: '1' }, { search: 'refunds', limit: 5 }, { function: 'find', version: '1' },
    ]) expect(onlyProblem(ReadSchema, needs(call), 'needs_all')).toBe(NO)
    expect(places(ReadSchema, { ...needs({ table: 't', columns: { id: 'ID' }, limit: 5 }), needs_all: false })).toHaveLength(1)
  })

  test('what the documents of a search are for: "decide" gives a list that can be empty', () => {
    const search = (more: object) => ({ ...read, call: { search: '${input.q}', limit: 5 }, output: { type: 'array', items: { type: 'string' } }, ...more })
    for (const use of ['explain', 'decide']) valid(ReadSchema, search({ use }))
    valid(ReadSchema, search({}))
    expect(useOf(search({}) as never)).toBe('explain')
    expect(useOf(search({ use: 'decide' }) as never)).toBe('decide')
    expect(useOf(read as never)).toBeNull()
    expect(onlyProblem(ReadSchema, { ...read, use: 'decide' }, 'use')).toBe('Only a read of documents ("search") says what its documents are for.')
    expect(onlyProblem(ReadSchema, { ...read, use: 'explain' }, 'use')).toBe('Only a read of documents ("search") says what its documents are for.')
    const NONE = 'A read for a decision gives a list that can be empty: nobody may have approved what was found.'
    expect(onlyProblem(ReadSchema, search({ use: 'decide', output: { type: 'object', properties: {} } }), 'output')).toBe(NONE)
    expect(onlyProblem(ReadSchema, search({ use: 'decide', output: { type: 'array', items: { type: 'string' }, minItems: 1 } }), 'output')).toBe(NONE)
    valid(ReadSchema, search({ use: 'explain', output: { type: 'array', items: { type: 'string' }, minItems: 1 } }))
    expect(places(ReadSchema, search({ use: 'Decide' }))).toHaveLength(1)
  })
  test('something that is no call at all', () => {
    expect(onlyProblem(ReadSchema, call('GET /a'), 'call')).toContain('Say how the system is read')
    expect(places(ReadSchema, call({ tool: 'x', digest: digest.toUpperCase() }))).toEqual(['call.digest wrong_value'])
  })
})

describe('a link', () => {
  const side = (objectId: string, ...fields: string[]) => ({ object: objectId, fields })
  const link: Link = { id: 'invoice-customer', title: 'Its customer', from: side('invoice', 'customer_id'), to: side('customer', 'id'), many: 'from', ...entry }

  test('it has two sides, its own state and its own approval', () => {
    valid(LinkSchema, link)
    valid(LinkSchema, { ...link, state: 'draft', from: side('invoice', 'company', 'customer'), to: side('customer', 'company', 'id') })
    for (const many of ['from', 'to', 'both', 'none']) valid(LinkSchema, { ...link, many })
    for (const field of ['from', 'to', 'many', 'state', 'source', 'owner', 'valid'] as const) expect(places(LinkSchema, without(link, field))).toEqual([`${field} missing`])
    expect(places(LinkSchema, { ...link, many: true })).toEqual(['many wrong_value'])
  })

  test('both sides have the same number of fields, at least one, each one once', () => {
    expect(onlyProblem(LinkSchema, { ...link, from: side('invoice', 'a', 'b') }, 'to.fields')).toContain('"from" has 2, "to" has 1')
    expect(places(LinkSchema, { ...link, from: side('invoice', 'a', 'a'), to: side('customer', 'a', 'b') })).toEqual(['from.fields[1] wrong_value'])
    expect(places(LinkSchema, { ...link, from: side('invoice'), to: side('customer') })).toEqual(['from.fields wrong_value', 'to.fields wrong_value'])
    const many = Array.from({ length: L.keyParts + 1 }, (_, index) => `f${index}`)
    valid(LinkSchema, { ...link, from: side('invoice', ...many.slice(1)), to: side('customer', ...many.slice(1)) })
    expect(places(LinkSchema, { ...link, from: side('invoice', ...many), to: side('customer', ...many) })).toEqual(['from.fields too_large', 'to.fields too_large'])
  })

  test('it can hold only for one value of a field', () => {
    for (const equals of [1, 'person', false]) valid(LinkSchema, { ...link, when: { field: 'type', equals } })
    expect(places(LinkSchema, { ...link, when: { field: 'type' } })).toEqual(['when.equals missing'])
    expect(places(LinkSchema, { ...link, when: { field: 'type', equals: null } })).toEqual(['when.equals wrong_value'])
  })
})

describe('a business object', () => {
  test('its key names fields that exist', () => {
    valid(ObjectSchema, object)
    expect(places(ObjectSchema, { ...object, key: ['nr'] })).toEqual(['key[0] wrong_value'])
    expect(places(ObjectSchema, { ...object, key: ['id', 'id'] })).toEqual(['key[1] wrong_value'])
    expect(places(ObjectSchema, { ...object, key: [] })).toEqual(['key wrong_value'])
    expect(places(ObjectSchema, { ...object, fields: {} })).toEqual(['fields wrong_value', 'key[0] wrong_value'])
  })

  test('200 fields are possible, 201 are not', () => {
    const fields = (count: number) => ({ ...object, fields: { id: { type: 'string' }, ...Object.fromEntries(Array.from({ length: count - 1 }, (_, index) => [`f${index}`, { type: 'integer', column: `F${index}` }])) } })
    valid(ObjectSchema, fields(L.fields))
    expect(places(ObjectSchema, fields(L.fields + 1))).toEqual(['fields wrong_value'])
  })

  test('it says where it lies, with the spelling of the source', () => {
    valid(ObjectSchema, { ...object, table: '"Größen".KUNNR' })
    expect(places(ObjectSchema, { ...object, table: '' })).toEqual(['table wrong_value'])
  })

  test('the words for a field are checked as everywhere', () => {
    expect(onlyProblem(ObjectSchema, { ...object, fields: { id: { type: 'number' } } }, 'fields.id.type')).toContain('"format: decimal"')
    expect(onlyProblem(ObjectSchema, { ...object, fields: { id: { type: 'string', colum: 'X' } } }, 'fields.id.colum')).toContain('Did you mean "column"?')
  })
})

describe('a rule', () => {
  const table = (change: object) => ({ ...rule, table: { ...rule.table, ...change } })

  test('it is decided in exactly one way', () => {
    valid(RuleSchema, rule)
    valid(RuleSchema, { ...without(rule, 'table'), expressions: { yes: 'true' } })
    valid(RuleSchema, { ...without(rule, 'table'), decided_by: 'role:a' })
    expect(onlyProblem(RuleSchema, without(rule, 'table'), '')).toContain('None is there')
    expect(onlyProblem(RuleSchema, { ...rule, decided_by: 'role:a' }, '')).toContain('"table" and "decided_by"')
    expect(places(RuleSchema, { ...without(rule, 'table'), expressions: {} })).toEqual(['expressions wrong_value'])
  })

  test('rows name fields of the input and the output, and have an id each', () => {
    expect(places(RuleSchema, table({ rows: [{ id: 'a', when: { land: 'DE' }, then: { yes: true } }] }))).toEqual(['table.rows[0].when.land wrong_value'])
    expect(places(RuleSchema, table({ rows: [{ id: 'a', when: {}, then: { no: true } }] }))).toEqual(['table.rows[0].then.no wrong_value'])
    expect(places(RuleSchema, table({ rows: [{ id: 'a', when: {}, then: {} }, { id: 'a', when: {}, then: {} }] }))).toEqual(['table.rows[1].id wrong_value'])
    expect(places(RuleSchema, table({ otherwise: { no: 1 } }))).toEqual(['table.otherwise.no wrong_value'])
    expect(places(RuleSchema, table({ rows: [] }))).toEqual(['table.rows wrong_value'])
    const rows = (count: number) => table({ rows: Array.from({ length: count }, (_, index) => ({ id: `r-${index}`, when: { country: 'DE' }, then: { yes: true } })) })
    valid(RuleSchema, rows(L.rows))
    expect(places(RuleSchema, rows(L.rows + 1))).toEqual(['table.rows too_large'])
  })

  test('cells', () => {
    const cell = (value: unknown) => table({ rows: [{ id: 'a', when: { amount: value }, then: { yes: true } }] })
    for (const good of ['any text', true, 3, ['DE', 'AT'], { at_most: '5.00' }, { more: 3, less: 9 }, { at_least: '2027-01-01' }, { expr: '${input.amount} > 1' }]) valid(RuleSchema, cell(good))
    expect(onlyProblem(RuleSchema, cell(0.1), 'table.rows[0].when.amount')).toContain('Write "0.10"')
    expect(onlyProblem(RuleSchema, cell({ at_most: 0.1 }), 'table.rows[0].when.amount.at_most')).toContain('Write "0.10"')
    expect(places(RuleSchema, cell({ more: 1, at_least: 1 }))).toEqual(['table.rows[0].when.amount.at_least wrong_value'])
    expect(places(RuleSchema, cell({ less: 1, at_most: 1 }))).toEqual(['table.rows[0].when.amount.at_most wrong_value'])
    for (const bad of [{}, [], null, { from: 1 }]) expect(problemsOf(RuleSchema, cell(bad)).length).toBeGreaterThan(0)
  })
})

describe('what every entry says', () => {
  test('one source or several', () => {
    expect(sourcesOf(rule)).toHaveLength(1)
    expect(sourcesOf({ source: [entry.source, entry.source] })).toHaveLength(2)
    expect(onlyProblem(RuleSchema, { ...rule, source: 'refund-policy.pdf' }, 'source')).toContain('"kind" and "ref"')
    expect(places(RuleSchema, { ...rule, source: { ...entry.source, found_by: { method: 'match', share: 101 } } })).toEqual(['source.found_by.share too_large'])
    expect(places(RuleSchema, { ...rule, source: { ...entry.source, ref: long(L.value + 1) } })).toEqual(['source.ref wrong_value'])
  })

  test('the first and the last day count', () => {
    const valid = { valid: { from: '2027-01-01', until: '2027-12-31' } }
    expect(['2026-12-31', '2027-01-01', '2027-12-31', '2028-01-01'].map((day) => holdsOn(valid, day))).toEqual([false, true, true, false])
    expect(holdsOn(bookRefund, '9999-12-31')).toBe(true)
  })

  test('why it is not in use is a sentence with the day', () => {
    const entry = { state: 'approved', valid: { from: '2027-01-01', until: '2027-12-31' } } as const
    expect(['2026-12-31', '2027-01-01', '2027-12-31', '2028-01-01'].map((day) => whyNotInUse(entry, day))).toEqual([
      'It holds from 2027-01-01 on, and it is 2026-12-31.', null, null, 'It held until 2027-12-31, and it is 2028-01-01.',
    ])
    expect((['draft', 'tested', 'outdated'] as const).map((state) => whyNotInUse({ ...entry, state }, '2027-06-01'))).toEqual([
      'Nobody has approved it yet.', 'Nobody has approved it yet.', 'Its source has changed since it was approved.',
    ])
  })

  test('an approval names a person and the exact content', () => {
    const approved = { by: 'person:mia@acme.test', at: '2027-01-01T00:00:00Z', digest, tested: true }
    valid(RuleSchema, { ...rule, approved })
    expect(places(RuleSchema, { ...rule, approved: { ...approved, by: 'role:a' } })).toEqual(['approved.by wrong_value'])
    expect(places(RuleSchema, { ...rule, approved: without(approved, 'digest') })).toEqual(['approved.digest missing'])
  })
})

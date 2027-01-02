/** What stands in two places of a package and cannot fit: a text and the only values that are taken, a row and its columns, a limit and a list. */
import { describe, expect, test } from 'bun:test'
import { checkTemplate, checkValue, typeOfData } from '../../expr/index.ts'
import type { ObjectData } from '../../schema/data.ts'
import { swap, write, type Change } from '../examples/index.ts'
import { found } from './helpers.ts'

const said = (...changes: [Change, ...Change[]]) => found('refund', ...changes).map(({ code, severity, file, path, message, fix }) => ({ code, severity, file, path: path.join('.'), message, fix }))

describe('a text that is put together, where only some values are possible', () => {
  const from: ObjectData = {
    type: 'object',
    properties: { currency: { type: 'string', enum: ['EUR', 'USD'] }, words: { type: 'string', maxLength: 100 }, count: { type: 'integer' }, isOpen: { type: 'boolean' }, day: { type: 'string', format: 'date' } },
    required: ['currency', 'words', 'count', 'isOpen', 'day'],
  }
  const errors = (text: string, ...possible: string[]) => checkValue({ field: text }, { input: typeOfData(from) }, { type: 'object', properties: { field: { type: 'string', enum: possible } } }).errors.map(({ code, path, message }) => `${code} ${path.join('.')}: ${message}`)

  test('of a value that is one of a few: the message has the text that would come out', () => {
    expect(errors('${input.currency}x', 'EUR', 'USD')).toEqual(['wrong_type field: "EURx" is not one of the possible values: "EUR", "USD".'])
    expect(errors(' ${input.currency}', 'EUR', 'USD')).toEqual(['wrong_type field: " EUR" is not one of the possible values: "EUR", "USD".'])
    expect(errors('in-${input.currency}', 'in-EUR')).toEqual(['wrong_type field: "in-USD" is not one of the possible values: "in-EUR".'])
    expect(errors('in-${input.currency}', 'in-EUR', 'in-USD', 'other')).toEqual([])
    expect(errors('${input.currency}/${input.currency}', 'EUR/EUR', 'USD/USD', 'EUR/USD')).toEqual(['wrong_type field: "USD/EUR" is not one of the possible values: "EUR/EUR", "USD/USD", "EUR/USD".'])
  })

  test('of any other value: the message has the fixed parts', () => {
    expect(errors(' ${input.words}', 'paid', 'open')).toEqual(['wrong_type field: This text always holds " " beside its values, so it is never one of the possible values: "paid", "open". Write the reference alone, or a text that is one of them.'])
    expect(errors('Status: ${input.words} (${input.count})', 'paid')[0]).toContain('always holds "Status: " and " (" and ")" beside its values')
  })

  test('nothing is said when one of them can come out', () => {
    for (const [text, one] of [
      ['${input.words}', 'paid'], ['${input.words}${input.words}', 'paid'], ['pa${input.words}', 'paid'], ['${input.words}id', 'paid'], ['pa${input.words}id', 'paid'], ['p${input.words}i${input.words}', 'paid'],
      ['level-${input.count}', 'level-3'], ['${input.words}-${input.words}', 'a-b'], ['${input.isOpen}!', 'true!'], ['from ${input.day}', 'from 2027-01-31'],
    ] as const) expect([text, errors(text, 'other', one)]).toEqual([text, []])
  })

  test('the fixed parts have to stand in their order, and no letter counts twice', () => {
    for (const [text, one] of [['i${input.words}pa', 'paid'], ['${input.words}a${input.words}p${input.words}', 'paid'], ['pai${input.words}aid', 'paid'], ['paid${input.words}d', 'paid'], ['x${input.words}', 'paid'], ['${input.words}x', 'paid']] as const) expect([text, errors(text, one).length]).toEqual([text, 1])
  })

  test('nothing is said where any text is taken, and other types stay as they were', () => {
    const into = (field: ObjectData['properties'][string]) => checkValue({ field: ' ${input.currency}' }, { input: typeOfData(from) }, { type: 'object', properties: { field } }).errors.map(({ message }) => message)
    expect(into({ type: 'string' })).toEqual([])
    expect(into({ type: 'string', maxLength: 3 })).toEqual([])
    expect(into({ type: 'string', format: 'decimal' })).toEqual(['This has to be a number, and it is a text. Write "format: decimal" in the schema where it comes from.'])
  })

  test('many values are not written out one by one', () => {
    const many: ObjectData = { type: 'object', properties: { one: { type: 'string', enum: Array.from({ length: 100 }, (_, index) => `v${index}`) } }, required: ['one'] }
    const start = performance.now()
    expect(checkTemplate(Array.from({ length: 200 }, () => '${input.one}').join('-'), { input: typeOfData(many) })).toMatchObject({ errors: [], type: { kind: 'text' } })
    expect(checkTemplate('${input.one}-${input.one}', { input: typeOfData(many) }).type).toEqual({ kind: 'text' })
    expect(checkTemplate('${input.one}-x', { input: typeOfData(many) }).type).toMatchObject({ oneOf: expect.arrayContaining(['v0-x', 'v99-x']) })
    expect(performance.now() - start).toBeLessThan(500)
  })

  test('in a package: at the step that hands it on', () => {
    expect(said(swap('workflows/refund.yaml', 'status: ${steps.invoice.output.status}', 'status: " ${steps.invoice.output.status}"'))).toEqual([expect.objectContaining({ code: 'BLANK_AT_AN_END' }), {
      code: 'wrong_type', severity: 'error', file: 'workflows/refund.yaml', path: 'steps.2.with.status',
      message: expect.stringMatching(/^" \w+" is not one of the possible values: /),
      fix: expect.stringContaining('At "steps[2].with.status" in workflows/refund.yaml: '),
    }])
  })
})

const DATABASE = swap('connections.yaml', 'connections:\n', 'connections:\n  crm: { kind: sql, title: The customers, access: itself }\n  papers: { kind: sharepoint, title: The papers, access: itself }\n')
const read = (call: string, output: string, connection = 'crm') => write('ontology/reads/get-customer.yaml', `id: get-customer
title: Read a customer
connection: ${connection}
call: ${call}
input: { type: object, properties: { id: { type: string, maxLength: 40 } }, required: [id] }
output: ${output}
state: approved
owner: role:finance-head
source: { kind: service, ref: crm }
valid: { from: 2027-01-01, until: null }
`)
const about = (call: string, output: string, connection?: string) => said(DATABASE, read(call, output, connection)).filter(({ file }) => file === 'ontology/reads/get-customer.yaml').map(({ code, severity, path, message }) => `${severity} ${code} ${path}: ${message}`)
const table = (columns: string, limit = 1) => `{ table: sales.customers, columns: { ${columns} }, where: [{ column: NO, is: equals, value: "\${input.id}" }], limit: ${limit} }`
const ROW = (required: string) => `{ type: object, properties: { id: { type: string }, isBlocked: { type: boolean }, name: { type: string } }, required: [${required}] }`

describe('a field of the output that no column gives', () => {
  test('is an error when it is required: every answer is refused', () => {
    expect(about(table('id: NO, name: NAME'), ROW('id, isBlocked'))).toEqual(['error missing call.columns: No column gives the field "isBlocked" of the output, and it is required there. So every answer is refused.'])
  })

  test('is a warning when it is not: it is never there', () => {
    expect(about(table('id: NO, name: NAME'), ROW('id'))).toEqual(['warning never_filled call.columns: No column gives the field "isBlocked" of the output, so it is never there, and nobody hears why.'])
    expect(about(table('id: NO'), ROW('id')).length).toBe(2)
    expect(about(table('id: NO'), `{ type: array, maxItems: 1, items: ${ROW('id')} }`).length).toBe(2)
  })

  test('nothing is said when each has one', () => {
    expect(about(table('id: NO, name: NAME, isBlocked: BLOCKED'), ROW('id, isBlocked'))).toEqual([])
  })

  test('only the names of a query are not known here', () => {
    expect(about('{ query: "select 1 as id where :id = :id", limit: 1 }', ROW('id, isBlocked'))).toEqual([])
  })
})

describe('a limit above the length of the list', () => {
  const list = (maxItems: number | null) => `{ type: array,${maxItems === null ? '' : ` maxItems: ${maxItems},`} items: { type: object, properties: { id: { type: string } }, required: [id] } }`
  const TOO_MANY = 'warning may_be_too_long call.limit: Up to 50 come from this read, and its output takes only 10. When there are more, the whole read is refused. Write "limit: 10", or "maxItems: 50" in the output.'

  test('of a table and of a query', () => {
    expect(about(table('id: NO', 50), list(10))).toEqual([TOO_MANY])
    expect(about('{ query: "select no as id from sales.customers where no = :id", limit: 50 }', list(10))).toEqual([TOO_MANY])
  })

  test('of a search in documents', () => {
    const parts = (maxItems: number) => `{ type: array, maxItems: ${maxItems}, items: { type: object, properties: { text: { type: string } } } }`
    expect(about('{ search: "${input.id}", limit: 50 }', parts(10), 'papers')).toContain(TOO_MANY)
    expect(about('{ search: "${input.id}", limit: 10 }', parts(10), 'papers')).not.toContain(TOO_MANY)
  })

  test('nothing is said of the same number, of a smaller one, and of a list without a length', () => {
    for (const maxItems of [50, 51, null]) expect(about(table('id: NO', 50), list(maxItems))).toEqual([])
  })
})

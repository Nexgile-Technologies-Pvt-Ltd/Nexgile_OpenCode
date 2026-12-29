/**
 * What the check says about the call of a web service (#1536). Whether the Runtime does the same is asked in
 * packages/agent-runtime/src/connectors/http/__tests__/checked-calls.test.ts, with thousands of calls.
 */
import { describe, expect, test } from 'bun:test'
import { checkPackage } from '../../check/index.ts'
import { good } from '../../check/__tests__/helpers.ts'
import { referencesFor } from '../../forms/index.ts'
import { ActionSchema } from '../../schema/index.ts'
import { fixture } from '../../schema/__tests__/fixtures.ts'
import { checkHttpCall } from '../index.ts'

const file = 'ontology/reads/get-invoice.yaml'
const TEXT = '{ type: string }'
const files = (part: 'reads' | 'actions', call: string, fields: Record<string, string>, needed: string[], more = '') => {
  const all = new Map(good('refund'))
  const [path, find] = part === 'reads' ? [file, /^call:.*\n(?: .*\n)*input:\n(?: .*\n)*/m] : ['ontology/actions/book-refund.yaml', /^call:.*\n(?: .*\n)*input:\n(?: .*\n)*/m]
  const text = new TextDecoder().decode(all.get(path)!)
  if (!find.test(text)) throw new Error(`${path} looks different now:\n${text}`)
  const input = `input: { type: object, properties: { ${Object.entries(fields).map(([name, schema]) => `${name}: ${schema}`).join(', ')} }, required: [${needed.join(', ')}] }`
  all.set(path, new TextEncoder().encode(text.replace(find, () => `call: ${call}\n${input}\n${more}`)))
  return { all, path }
}
/** What is said about this one file, without what the rest of the package says because its input is another one now. */
function said(...given: Parameters<typeof files>): string[] {
  const { all, path } = files(...given)
  return checkPackage(all).findings.filter((one) => one.file === path && (['call', 'input'].includes(String(one.path[0])) || one.path[0] === 'key_sent_as')).map(({ severity, code, path: at, message }) => `${severity} ${code} ${at.join('.')}: ${message}`)
}

describe('behind "?"', () => {
  test('stands one value, yes or no, or a list, and a value that may be missing is only left out', () => {
    const query = '{ method: GET, path: /invoices, query: { "$filter": "${input.filter}", ids: "${input.ids}", open: "${input.open}", top: "${input.top}", from: "${input.from}", fixed: "yes" } }'
    const fields = { filter: TEXT, ids: '{ type: array, items: { type: string } }', open: '{ type: boolean }', top: '{ type: integer }', from: '{ type: string, format: date }' }
    expect(said('reads', query, fields, ['ids'])).toEqual([])
    expect(said('reads', query, fields, [])).toEqual([])
  })

  test('a value inside a longer text has to be there', () => {
    expect(said('reads', '{ method: GET, path: /invoices, query: { q: "city eq ${input.city}" } }', { city: TEXT }, ['city'])).toEqual([])
    expect(said('reads', '{ method: GET, path: /invoices, query: { q: "city eq ${input.city}" } }', { city: TEXT }, [])).toEqual([expect.stringMatching(/^warning may_be_missing call\.query\.q: \$\{input\.city\} may be missing/)])
    expect(said('reads', '{ method: GET, path: /invoices, query: { q: "in ${input.city}" } }', { city: '{ type: array, items: { type: string } }' }, ['city'])).toEqual([expect.stringMatching(/^error wrong_type call\.query\.q: A list cannot be written into a text/)])
  })

  test('no object stands there, also not in a list, and no list of lists', () => {
    const one = (schema: string) => said('reads', '{ method: GET, path: /invoices, query: { q: "${input.q}" } }', { q: schema }, ['q'])
    expect(one('{ type: object, properties: { a: { type: string } } }')).toEqual(['error wrong_type call.query.q: Behind "?" stands one value, or a list of single values. This is an object.'])
    expect(one('{ type: array, items: { type: object, properties: { a: { type: string } } } }')).toEqual(['error wrong_type call.query.q: Behind "?" stands one value, or a list of single values. This is a list, and each of its items is an object.'])
    expect(one('{ type: array, items: { type: array, items: { type: string } } }')).toEqual(['error wrong_type call.query.q: Behind "?" stands one value, or a list of single values. This is a list, and each of its items is a list.'])
  })

  test('the inputs of a read stand there by themselves when the call does not say it, and it is the same', () => {
    expect(said('reads', '{ method: GET, path: "/invoices/{id}" }', { id: TEXT, ids: '{ type: array, items: { type: string } }', open: '{ type: boolean }' }, ['id'])).toEqual([])
    expect(said('reads', '{ method: GET, path: "/invoices/{id}" }', { id: TEXT, q: '{ type: object, properties: { a: { type: string } } }' }, ['id'])).toEqual(['error wrong_type input.properties.q: This call has no "query", so this field stands behind "?". There stands one value, or a list of single values. This is an object.'])
    // a search with a body says itself what is sent
    expect(said('reads', '{ method: POST, path: /invoices, body: { q: "${input.q}" } }', { q: '{ type: object, properties: { a: { type: string } } }' }, [])).toEqual([])
  })
})

describe('the path', () => {
  test('names fields of the input', () => {
    expect(said('reads', '{ method: GET, path: "/customers/{customer}/invoices/{nr}" }', { nr: TEXT }, ['nr'])).toEqual(['error unknown_reference call.path: There is no field "customer" in the input of this read.'])
    expect(said('actions', '{ method: DELETE, path: "/invoices/{number}" }', { nr: TEXT }, ['nr'])).toEqual(['error unknown_reference call.path: There is no field "number" in the input of this action.'])
  })

  test('takes one value', () => {
    for (const [schema, what] of [['{ type: array, items: { type: string } }', 'a list'], ['{ type: object, properties: {} }', 'an object']] as const) {
      expect(said('reads', '{ method: GET, path: "/invoices/{nr}" }', { nr: schema }, ['nr'])).toEqual([`error wrong_type call.path: "{nr}" is a part of the address. It has to be one value, and it is ${what}.`])
    }
  })

  test('cannot do without its value, and the advice names the field and the place', () => {
    const { all, path } = files('reads', '{ method: GET, path: "/invoices/{nr}/lines/{line}" }', { nr: TEXT, line: '{ type: integer }' }, ['nr'])
    const [finding, ...others] = checkPackage(all).findings.filter((one) => one.file === path && one.path[0] === 'call')
    expect(others).toEqual([])
    expect(finding).toMatchObject({ severity: 'warning', code: 'may_be_missing', path: ['call', 'path'], message: '${input.line} may be missing, and it is a part of the address: then nothing is sent, and this stops the run.', fix: `At "call.path" in ${path}: name \${input.line} under "required" in the schema that it comes from.` })
    const text = new TextDecoder().decode(all.get(path)!).split('\n')[finding!.line! - 1]!
    expect(text.slice(finding!.column! - 1)).toStartWith('"/invoices/{nr}/lines/{line}"')
    // it is needed, and it may be null: that is no value
    expect(said('reads', '{ method: GET, path: "/invoices/{nr}" }', { nr: '{ type: string, nullable: true }' }, ['nr'])).toHaveLength(1)
  })

  test('a name that stands there twice is said once', () => {
    expect(said('reads', '{ method: GET, path: "/a/{nr}/b/{nr}" }', {}, [])).toHaveLength(1)
  })
})

describe('what is sent', () => {
  const GROUP = '{ type: object, properties: { a: { type: string } } }'
  const send = (headers: string, body: string, fields: Record<string, string>) => said('actions', `{ method: POST, path: /refunds, ${headers ? `headers: { Content-Type: ${headers} }, ` : ''}${body} }`, fields, Object.keys(fields))

  test('JSON takes everything', () => {
    for (const type of ['', '"application/json; charset=utf-8"', 'application/vnd.api+json']) expect(send(type, 'body: { lines: "${input.lines}" }', { lines: `{ type: array, items: ${GROUP} }` })).toEqual([])
  })

  test('a form takes single values and lists of them', () => {
    const FORM = 'application/x-www-form-urlencoded'
    expect(send(FORM, 'body: { a: "${input.a}", b: [x, y] }', { a: TEXT })).toEqual([])
    expect(send(FORM, 'body: { a: "${input.a}", b: { c: x } }', { a: GROUP })).toEqual([
      'error wrong_type call.body.a: In a form stands one value, or a list of single values. This is an object.',
      'error wrong_type call.body.b: In a form stands one value, or a list of single values. This is an object.',
    ])
    expect(send(FORM, 'body: ["${input.a}"]', { a: TEXT })).toEqual([`error wrong_type call.body: The service gets "${FORM}". That is made of fields, or it is a finished text, and this is a list.`])
    // a finished text is sent as it is
    expect(send(FORM, 'body: "a=1&b=${input.a}"', { a: TEXT })).toEqual([])
  })

  test('every other type is a text', () => {
    expect(send('text/plain', 'body: "Refund ${input.a}"', { a: TEXT })).toEqual([])
    expect(send('application/xml', 'body: { a: "${input.a}" }', { a: TEXT })).toEqual(['error wrong_type call.body: The service gets "application/xml". That is a text, and this is an object.'])
  })
})

test('a key that is a field of what is sent needs fields there', () => {
  const problems = (call: string, input: object) => checkHttpCall(ActionSchema.parse({ ...fixture('refund').actions['book-refund'], input, call: JSON.parse(call) as object, key_sent_as: { field: 'reference' } })).errors.map(({ path, message }) => `${path.join('.')}: ${message}`)
  const input = { type: 'object', properties: { ids: { type: 'array', items: { type: 'string' } } }, required: ['ids'] }
  expect(problems('{ "method": "POST", "path": "/refunds", "body": { "a": 1 } }', input)).toEqual([])
  expect(problems('{ "method": "POST", "path": "/refunds" }', { type: 'object', properties: {} })).toEqual([])
  expect(problems('{ "method": "POST", "path": "/refunds", "body": "${input.ids}" }', input)).toEqual(['key_sent_as.field: The key is written into the field "reference" of what is sent. That has no fields: it is a list.'])
  // the key alone is sent as a group too
  expect(problems('{ "method": "POST", "path": "/refunds", "headers": { "content-type": "text/plain" } }', { type: 'object', properties: {} })).toEqual(['call.headers: The service gets "text/plain". That is a text, and this is an object.'])
})

test('a value that is offered while somebody types in "query" is one that can stand there', () => {
  const { all, path } = files('reads', '{ method: GET, path: /invoices, query: { ids: "" } }', { ids: '{ type: array, items: { type: string } }', open: '{ type: boolean }', group: '{ type: object, properties: { a: { type: string } } }' }, [])
  expect(Object.fromEntries(referencesFor(all, path, ['call', 'query', 'ids']).map(({ name, fits }) => [name, fits]))).toEqual({ input: false, 'input.ids': true, 'input.open': true, 'input.group.a': true, 'input.group': false, 'run.person.email': true, 'run.person.name': true, 'run.person.id': true })
})

/** From the operation of a package and the input of a call to the request: what a value can become, and what it cannot. */
import { describe, expect, test } from 'bun:test'
import type { Json, JsonObject } from '../../../contracts/index.ts'
import { CallFailure } from '../../failure.ts'
import { type HttpRequest, isSameAddress, operationOf, requestOf } from '../request.ts'

const BASE = 'https://ledger.example.com/api/v2'
const make = (way: 'read' | 'write', operation: JsonObject, input: JsonObject = {}, { base = BASE, key = null, expectVersion = null }: { base?: string; key?: string | null; expectVersion?: string | null } = {}) => {
  const { method, url, headers, body } = requestOf(way, operationOf(way, operation), { input, key, expectVersion }, base) as Omit<HttpRequest, 'body'> & { body: string | null }
  return { method, url, headers: Object.fromEntries(headers), body: body === null ? null : body.startsWith('{') || body.startsWith('[') ? (JSON.parse(body) as Json) : body }
}
const refusal = (work: () => unknown): CallFailure => {
  try {
    work()
  } catch (error) {
    if (error instanceof CallFailure) return error
    throw error
  }
  throw new Error('It was not refused.')
}

describe('the address', () => {
  const get = { method: 'GET', path: '/invoices/{id}' }
  const urlOf = (id: Json, path = get.path) => make('read', { ...get, path }, { id }).url

  test('a value of the path stays one part of it, whatever stands in it', () => {
    expect(urlOf('inv-1')).toBe(`${BASE}/invoices/inv-1`)
    expect(urlOf('a/b?c=d#e&f;g%2Fh')).toBe(`${BASE}/invoices/a%2Fb%3Fc%3Dd%23e%26f%3Bg%252Fh`)
    expect(urlOf('你好 ✓\r\n\0')).toBe(`${BASE}/invoices/%E4%BD%A0%E5%A5%BD%20%E2%9C%93%0D%0A%00`)
    expect(urlOf(42)).toBe(`${BASE}/invoices/42`)
    expect(urlOf(false)).toBe(`${BASE}/invoices/false`)
    expect(urlOf('v1.2', '/files/{id}.pdf')).toBe(`${BASE}/files/v1.2.pdf`)
  })

  test('nothing climbs out of its part, also not for a server that decodes too early', () => {
    for (const id of ['..', '.', '../admin', 'x/../../admin', '..\\admin', 'x\\..', './x']) expect({ id, code: refusal(() => urlOf(id)).code }).toEqual({ id, code: 'bad_input' })
    // the two halves of a part
    expect(refusal(() => make('read', { method: 'GET', path: '/files/.{id}/x' }, { id: '.' })).code).toBe('bad_input')
    expect(urlOf('..x')).toBe(`${BASE}/invoices/..x`)
    expect(urlOf('%2e%2e')).toBe(`${BASE}/invoices/%252e%252e`)
  })

  test('an empty or missing value is refused, because the address without it would list all', () => {
    for (const input of [{}, { id: '' }, { id: null }, { id: ['a'] }, { id: { a: 1 } }] as JsonObject[]) {
      const { kind, code, message } = refusal(() => make('read', get, input))
      expect({ input, kind, code }).toEqual({ input, kind: 'refused', code: 'bad_input' })
      expect(message).toContain('"id"')
    }
    // nobody asked the system, so it has not said no to a write
    expect(refusal(() => make('write', { method: 'DELETE', path: get.path })).kind).toBe('not_sent')
    expect(refusal(() => urlOf('\ud83d')).code).toBe('bad_input')
  })

  test('is the one of the connection, with IPv6, a port, a path in front and a slash at the end', () => {
    for (const [base, url] of [
      ['https://[fd00::1]:8443/api/', 'https://[fd00::1]:8443/api/invoices/1'],
      ['http://127.0.0.1:4151', 'http://127.0.0.1:4151/invoices/1'],
      ['https://ledger.example.com', 'https://ledger.example.com/invoices/1'],
      ['https://ledger.example.com/a%20b//', 'https://ledger.example.com/a%20b/invoices/1'],
    ] as const) expect(make('read', get, { id: '1' }, { base }).url).toBe(url)
  })
})

describe('what stands behind "?"', () => {
  const list = { method: 'GET', path: '/customers/{id}/invoices' }
  test('is each input of a read that is not in the path; a list is the same name several times', () => {
    expect(make('read', list, { id: 'c-1', status: 'open & paid', tag: ['a', 'b'], limit: 5, all: true, none: null }).url).toBe(`${BASE}/customers/c-1/invoices?status=open+%26+paid&tag=a&tag=b&limit=5&all=true`)
    expect(make('read', list, { id: 'c-1' }).url).toBe(`${BASE}/customers/c-1/invoices`)
  })

  test('is only what the package writes, when it writes it', () => {
    const operation = { ...list, query: { filter: "status eq '${input.status}'", top: '${input.limit}', fixed: 'yes' } }
    expect(new URL(make('read', operation, { id: 'c-1', status: 'open', other: 'x' }).url).searchParams.toString()).toBe('filter=status+eq+%27open%27&fixed=yes')
    expect(refusal(() => make('read', operation, { id: 'c-1' }))).toMatchObject({ kind: 'refused', code: 'bad_input', message: 'What stands behind "?" cannot be made from this input: "filter": ${input.status} is missing.' })
  })

  test('is never an object', () => {
    for (const value of [{ a: 1 }, [{ a: 1 }], [['a']]] as Json[]) expect(refusal(() => make('read', list, { id: 'c-1', value })).message).toContain('"value" cannot stand behind "?"')
  })
})

describe('what is sent', () => {
  const book = { method: 'POST', path: '/invoices/{id}/refund' }
  test('is each input of an action that is not in the path, with its own kind', () => {
    expect(make('write', book, { id: 'i-1', amount: '12.50', count: 2, lines: [{ a: 1 }], note: null })).toEqual({
      method: 'POST', url: `${BASE}/invoices/i-1/refund`, headers: { accept: 'application/json', 'content-type': 'application/json', 'user-agent': 'Nexgile-Agents' },
      body: { amount: '12.50', count: 2, lines: [{ a: 1 }], note: null },
    })
  })

  test('is only what the package writes, when it writes the body or what stands behind "?"', () => {
    expect(make('write', { ...book, body: { value: '${input.amount}', text: 'For ${input.id}', reason: '${input.reason}', fixed: { a: [true] } } }, { id: 'i-1', amount: 12.5 }).body).toEqual({ value: 12.5, text: 'For i-1', fixed: { a: [true] } })
    expect(make('write', { ...book, query: { force: 'true' } }, { id: 'i-1', amount: '1.00' })).toMatchObject({ url: `${BASE}/invoices/i-1/refund?force=true`, body: null })
    expect(make('read', { method: 'POST', path: '/search', body: { text: '${input.text}' } }, { text: 'x', more: 1 })).toMatchObject({ url: `${BASE}/search`, body: { text: 'x' } })
  })

  test('is nothing when there is nothing to say', () => {
    const { body, headers } = make('write', { method: 'DELETE', path: '/invoices/{id}' }, { id: 'i-1' })
    expect(body).toBeNull()
    expect(headers).not.toHaveProperty('content-type')
  })

  test('is a form or a text when the package says so, and nothing that cannot be written', () => {
    const as = (type: string, body: Json) => ({ method: 'POST', path: '/x', headers: { 'Content-Type': type }, body })
    expect(make('write', as('application/x-www-form-urlencoded', { a: 'x y', b: [1, 2] })).body).toBe('a=x+y&b=1&b=2')
    expect(make('write', as('application/vnd.made-up+json; v=2', { a: 1 }))).toMatchObject({ body: { a: 1 }, headers: { 'content-type': 'application/vnd.made-up+json; v=2' } })
    expect(make('write', as('text/plain', 'Hello ${input.name}'), { name: 'Ada' }).body).toBe('Hello Ada')
    expect(refusal(() => make('write', as('application/xml', { a: 1 })))).toMatchObject({ kind: 'not_sent', code: 'bad_operation' })
    expect(refusal(() => make('write', as('application/x-www-form-urlencoded', { a: { b: 1 } }))).message).toContain('"a" cannot stand in a form')
  })
})

describe('headers', () => {
  const book = { method: 'POST', path: '/refunds' }
  test('come from the package, the key and the version, and never from an input', () => {
    const { headers, body } = make('write', { ...book, headers: { 'X-Tenant': 'made-up' }, key_sent_as: { header: 'Idempotency-Key' } }, { authorization: 'x', 'X-Tenant': 'other' }, { key: 'k-1', expectVersion: '"7"' })
    expect(headers).toEqual({ accept: 'application/json', 'content-type': 'application/json', 'user-agent': 'Nexgile-Agents', 'x-tenant': 'made-up', 'idempotency-key': 'k-1', 'if-match': '"7"' })
    expect(body).toEqual({ authorization: 'x', 'X-Tenant': 'other' })
  })

  test('the key can also be a field of what is sent', () => {
    const operation = { ...book, key_sent_as: { field: 'correlation_id' } }
    expect(make('write', operation, { amount: '1.00' }, { key: 'k-1' }).body).toEqual({ amount: '1.00', correlation_id: 'k-1' })
    expect(make('write', operation, {}, { key: 'k-1' }).body).toEqual({ correlation_id: 'k-1' })
    expect(make('write', operation, { amount: '1.00' }).body).toEqual({ amount: '1.00' })
    expect(make('write', { ...book, key_sent_as: 'none' }, { amount: '1.00' }, { key: 'k-1' })).toMatchObject({ body: { amount: '1.00' }, headers: { 'user-agent': 'Nexgile-Agents' } })
    expect(refusal(() => make('write', { ...operation, body: ['${input.a}'] }, { a: 1 }, { key: 'k-1' }))).toMatchObject({ kind: 'not_sent', code: 'bad_operation' })
  })

  test('a key that would be two headers is a mistake of the program', () => {
    expect(() => make('write', { ...book, key_sent_as: { header: 'Idempotency-Key' } }, {}, { key: 'k\r\nx: y' })).toThrow(TypeError)
  })
})

test('an operation of another kind, or a write among the reads, is a mistake of the program', () => {
  for (const operation of [{ tool: 'x', digest: 'y' }, { method: 'DELETE', path: '/x' }, { method: 'GET', path: '//evil.example' }, { method: 'GET', path: '/x', key_sent_as: 'none' }] as JsonObject[]) expect(() => operationOf('read', operation)).toThrow(TypeError)
  expect(() => operationOf('write', { method: 'GET', path: '/x' })).toThrow(TypeError)
})

describe('whether a write goes to the address of a read', () => {
  const READ = { method: 'GET', path: '/suppliers/{id}' }
  const same = (write: JsonObject, input: JsonObject, read: JsonObject = READ, asked: JsonObject = { id: 's-1' }) => isSameAddress({ operation: read, input: asked }, { operation: write, input })

  test.each<[string, boolean, JsonObject, JsonObject, { operation: JsonObject; input: JsonObject } | null]>([
    ['the same record', true, { method: 'PATCH', path: '/suppliers/{id}' }, { id: 's-1', days: 30 }, null],
    ['the same record, by another name in the input', true, { method: 'PUT', path: '/suppliers/{supplier}' }, { supplier: 's-1', days: 30 }, null],
    ['deletes it', true, { method: 'DELETE', path: '/suppliers/{id}' }, { id: 's-1' }, null],
    ['another record', false, { method: 'PATCH', path: '/suppliers/{id}' }, { id: 's-2', days: 30 }, null],
    ['something that is made from it', false, { method: 'POST', path: '/refunds' }, { id: 's-1' }, null],
    ['something in it', false, { method: 'POST', path: '/suppliers/{id}/block' }, { id: 's-1' }, null],
    ['a read with something behind "?": its version is of this view', false, { method: 'PATCH', path: '/suppliers/{id}' }, { id: 's-1' }, { operation: READ, input: { id: 's-1', fields: 'name' } }],
    ['a value that cannot stand in an address', false, { method: 'PATCH', path: '/suppliers/{id}' }, { id: '..' }, null],
    ['a value that is missing', false, { method: 'PATCH', path: '/suppliers/{id}' }, {}, null],
  ])('%s: %p', (_, expected, write, input, read) => {
    expect(same(write, input, read?.operation, read?.input)).toBe(expected)
  })

  test('an operation that is none is a mistake of our code', () => {
    expect(() => same({ method: 'LOOK' }, {})).toThrow('The operation is no write over HTTP')
  })
})

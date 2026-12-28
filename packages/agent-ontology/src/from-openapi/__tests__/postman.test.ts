/** Postman collections 2.0 and 2.1: what becomes an entry, and what of a collection is never read. */
import { describe, expect, test } from 'bun:test'
import { readApiFile } from '../file.ts'
import { serviceIn } from '../index.ts'
import { action, draftsOf, pointsOf, problemsOf, read, type Part } from './api.ts'

const collection = (item: unknown[], more: Part = {}): string => JSON.stringify({ info: { name: 'Ledger', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' }, item, ...more })
const request = (name: string, method: string, url: unknown, more: Part = {}, response: unknown[] = []): Part => ({ name, request: { method, url, ...more }, response })
const KEY = ['zq7', 'Vb2nX9', 'kLw4Rt8', 'Yp1Md6', 'Hs3Fg5'].join('')

const LEDGER = collection([
  { name: 'Refunds', item: [
    request('Refund an invoice', 'POST', { raw: '{{baseUrl}}/invoices/:invoice/refunds?dry=true', host: ['{{baseUrl}}'], path: ['invoices', ':invoice', 'refunds'], query: [{ key: 'dry', value: 'true', description: 'Only try it.' }, { key: 'old', value: '1', disabled: true }], variable: [{ key: 'invoice', value: 'inv-1001', description: 'The number on the invoice.' }] }, {
      header: [{ key: 'X-Tenant', value: 'north' }, { key: 'X-Api-Key', value: '{{key}}' }],
      body: { mode: 'raw', raw: '{\n  "amount": {{amount}},\n  "reason": "damaged"\n  // "note": "x"\n}', options: { raw: { language: 'json' } } },
      description: { content: 'Gives money back.', type: 'text/markdown' },
    }, [{ code: 201, body: '{"id":"ref-1","amount":"12.50"}' }, { code: 422, body: '{"error":"x"}' }]),
  ] },
  request('All invoices', 'GET', 'https://ledger.acme.test/api/invoices?page=1&page_size=50', {}, [{ code: 200, body: '{"items":[{"id":"inv-1","total":"5.00"}],"next":null}' }]),
], { variable: [{ key: 'baseUrl', value: 'https://ledger.acme.test/api' }, { key: 'key', value: KEY }], auth: { type: 'apikey', apikey: [{ key: 'key', value: 'X-Api-Key' }, { key: 'value', value: KEY }, { key: 'in', value: 'header' }] }, event: [{ listen: 'prerequest', script: { exec: [`pm.environment.set("key", "${KEY}")`] } }] })

describe('a collection', () => {
  test('gives reads and actions with names, folders, values and answers', async () => {
    const drafts = await draftsOf(LEDGER)
    expect(drafts.service).toMatchObject({ title: 'Ledger', openapi: null, version: null, addresses: ['https://ledger.acme.test/api'] })
    expect(action(drafts, 'POST /invoices/{invoice}/refunds')).toMatchObject({
      title: 'Refund an invoice', description: 'Gives money back.', call: { path: '/invoices/{invoice}/refunds', headers: { 'X-Tenant': 'north' }, query: { dry: '${input.dry}' } },
      input: { properties: { invoice: { type: 'string', description: 'The number on the invoice.' }, dry: { type: 'boolean', description: 'Only try it.' }, amount: {}, reason: { type: 'string', description: 'For example: damaged' } } },
    })
    expect(read(drafts, 'GET /invoices')).toMatchObject({ title: 'All invoices', output: { properties: { items: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, total: { type: 'string' } } } } } } })
    expect(problemsOf(drafts.finds)).toEqual([])
    expect(JSON.stringify(drafts)).not.toContain(KEY)
    const list = serviceIn(LEDGER)
    expect(JSON.stringify(list)).not.toContain(KEY)
    expect(list).toMatchObject({ ok: true, service: { form: 'postman', taken: [{ where: 'header', name: 'X-Api-Key' }] }, operations: [{ group: 'Refunds', becomes: 'action' }, { becomes: 'read' }] })
  })

  test('a variable without a value in the collection leaves the address open and asks nothing wrong', async () => {
    const drafts = await draftsOf(collection([request('One', 'GET', '{{host}}/things/{{thing}}')]))
    expect(drafts.service.addresses).toEqual([])
    expect(read(drafts, 'GET /things/{thing}').call).toEqual({ method: 'GET', path: '/things/{thing}' })
  })

  test('forms, files and GraphQL', async () => {
    const drafts = await draftsOf(collection([
      request('Form', 'POST', 'https://a.test/form', { body: { mode: 'urlencoded', urlencoded: [{ key: 'a', value: '1' }] } }),
      request('Parts', 'POST', 'https://a.test/parts', { body: { mode: 'formdata', formdata: [{ key: 'a', type: 'file', src: '/home/mia/a.pdf' }] } }),
      request('Xml', 'POST', 'https://a.test/xml', { body: { mode: 'raw', raw: '<a/>', options: { raw: { language: 'xml' } } } }),
      request('Query', 'POST', 'https://a.test/graphql', { body: { mode: 'graphql', graphql: { query: '{ me { id } }', variables: '{"id":"x"}' } } }),
      request('Nothing', 'POST', 'https://a.test/close', {}),
    ]))
    expect(drafts.leftOut.map(({ place, code }) => [place, code])).toEqual([['POST /form', 'body_not_json'], ['POST /parts', 'body_not_json'], ['POST /xml', 'body_not_json']])
    expect(JSON.stringify(drafts)).not.toContain('mia')
    expect(action(drafts, 'POST /graphql')['input']).toMatchObject({ properties: { query: { type: 'string' } } })
    expect(problemsOf(drafts.finds)).toEqual([])
  })

  test('two requests for one route are one entry, and say so by what is needed', async () => {
    const drafts = await draftsOf(collection([
      request('A', 'POST', 'https://a.test/orders', { body: { mode: 'raw', raw: '{"a":1,"b":2}' } }), request('B', 'POST', 'https://a.test/orders', { body: { mode: 'raw', raw: '{"a":1}' } }),
    ]))
    expect(drafts.counts.actions).toBe(1)
    expect(action(drafts, 'POST /orders')['input']).toMatchObject({ required: ['a'] })
    expect(pointsOf(drafts, action(drafts, 'POST /orders').id, 'from_example')).toHaveLength(1)
  })

  test('keys in all places of a collection stay in it', async () => {
    const text = collection([request('One', 'POST', { raw: `https://mia:${KEY}@a.test/x?token=${KEY}`, query: [{ key: 'token', value: KEY }] }, {
      auth: { type: 'bearer', bearer: [{ key: 'token', value: KEY }] }, header: [{ key: 'Authorization', value: `Bearer ${KEY}` }], body: { mode: 'raw', raw: JSON.stringify({ password: KEY, text: KEY }) }, description: `Use this token: ${KEY}`,
    }, [{ code: 200, body: JSON.stringify({ access_token: KEY }) }])], { auth: { type: 'oauth2', oauth2: { accessToken: KEY } } })
    const drafts = await draftsOf(text)
    expect(JSON.stringify([drafts, serviceIn(text)])).not.toContain(KEY)
    expect(problemsOf(drafts.finds)).toEqual([])
  })
})

describe('what is no collection of today', () => {
  test('version 1 is refused with the way out', () => {
    expect(readApiFile(JSON.stringify({ id: 'x', name: 'Old', order: [], requests: [{ url: 'https://a.test' }] }))).toMatchObject({ ok: false, code: 'other_version', message: expect.stringContaining('2.1') })
  })
  test('an empty one, folders in one another without end, and parts of a wrong kind', async () => {
    expect(serviceIn(collection([]))).toMatchObject({ ok: false, code: 'nothing_there' })
    let inside: unknown[] = [request('Deep', 'GET', 'https://a.test/x')]
    for (let level = 0; level < 500; level++) inside = [{ name: 'f', item: inside }]
    expect(serviceIn(collection(inside))).toMatchObject({ ok: false, code: 'nothing_there' })
    expect(serviceIn(collection([null, 7, 'x', { item: 'no' }, { request: null }, { request: { url: null } }, { request: { url: { raw: 5, host: 'a.test', path: 'x' }, method: 7, header: 'X-A: b\n// X-B: c', body: 'no' } }, { request: 'https://a.test/y' }] as unknown[]))).toMatchObject({ ok: true, operations: [{ place: 'GET /x' }, { place: 'GET /y' }] })
  })
})

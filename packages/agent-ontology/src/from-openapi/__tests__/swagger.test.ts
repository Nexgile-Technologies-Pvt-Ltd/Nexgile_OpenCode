/** OpenAPI 2.0: the same service written in 2.0 and in 3.0 gives the same drafts. */
import { describe, expect, test } from 'bun:test'
import { serviceIn } from '../index.ts'
import { action, answers, draftsOf, fileOf, group, problemsOf, read, ref, takes, type Part } from './api.ts'

const INVOICE = group({ id: { type: 'string' }, total: { type: 'string', pattern: '^[0-9]+\\.[0-9]{2}$' }, customerId: { type: 'string' } })
const swagger = (paths: Part, more: Part = {}): string => JSON.stringify({ swagger: '2.0', info: { title: 'Made up', version: '1' }, host: 'ledger.acme.test', basePath: '/v1', schemes: ['http', 'https'], paths, ...more })

describe('OpenAPI 2.0', () => {
  test('gives the same drafts as the same service in 3.1', async () => {
    const old = swagger({
      '/invoices': { get: { operationId: 'listInvoices', summary: 'List invoices', parameters: [{ name: 'limit', in: 'query', type: 'integer', maximum: 100, default: 20, description: 'How many.' }, { name: 'state', in: 'query', type: 'array', items: { type: 'string', enum: ['open', 'paid'] }, collectionFormat: 'multi' }], responses: { 200: { description: 'ok', schema: { type: 'array', items: { $ref: '#/definitions/Invoice' } } } } } },
      '/invoices/{invoiceId}/refund': { parameters: [{ name: 'invoiceId', in: 'path', required: true, type: 'string' }, { $ref: '#/parameters/Key' }], post: { operationId: 'refundInvoice', summary: 'Refund an invoice', parameters: [{ name: 'body', in: 'body', required: true, schema: group({ amount: { type: 'string' } }) }], responses: { 200: { description: 'ok', schema: { $ref: '#/definitions/Invoice' } } } } },
    }, { definitions: { Invoice: INVOICE }, parameters: { Key: { name: 'Idempotency-Key', in: 'header', type: 'string' } } })
    const now = fileOf({
      '/invoices': { get: { operationId: 'listInvoices', summary: 'List invoices', parameters: [{ name: 'limit', in: 'query', description: 'How many.', schema: { type: 'integer', maximum: 100, default: 20 } }, { name: 'state', in: 'query', schema: { type: 'array', items: { type: 'string', enum: ['open', 'paid'] } } }], ...answers({ type: 'array', items: ref('Invoice') }) } },
      '/invoices/{invoiceId}/refund': { parameters: [{ name: 'invoiceId', in: 'path', required: true, schema: { type: 'string' } }, { name: 'Idempotency-Key', in: 'header', schema: { type: 'string' } }], post: { operationId: 'refundInvoice', summary: 'Refund an invoice', ...takes(group({ amount: { type: 'string' } })), ...answers(ref('Invoice')) } },
    }, { components: { schemas: { Invoice: INVOICE } }, servers: [{ url: 'https://ledger.acme.test/v1' }] })
    const [a, b] = [await draftsOf(old), await draftsOf(now)]
    expect(a.finds).toEqual(b.finds)
    expect(a.open).toEqual(b.open)
    expect(a.service).toEqual({ ...b.service, openapi: '2.0' })
    expect(action(a, 'POST /invoices/{invoiceId}/refund')).toMatchObject({ key_sent_as: { header: 'Idempotency-Key' } })
    expect(problemsOf(a.finds)).toEqual([])
  })

  test('forms, files, several values in one, and what the operation says before what the path says', async () => {
    const drafts = await draftsOf(swagger({
      '/a': { post: { consumes: ['application/x-www-form-urlencoded'], parameters: [{ name: 'x', in: 'formData', type: 'string', required: true }], responses: {} } },
      '/b': { post: { parameters: [{ name: 'x', in: 'formData', type: 'file' }], responses: {} } },
      '/c': { parameters: [{ name: 'q', in: 'query', type: 'string' }], get: { produces: ['text/csv'], parameters: [], responses: { 200: { description: '', schema: { type: 'string' } } } } },
      '/d': { parameters: [{ name: 'q', in: 'query', type: 'string' }], get: { parameters: [{ name: 'q', in: 'query', type: 'integer' }, { name: 'ids', in: 'query', type: 'array', items: { type: 'string' } }], responses: { 200: { description: '', schema: { type: 'array', items: { type: 'string' } } } } } },
      '/e': { get: { responses: { 200: { description: '', schema: { type: 'file' } } } } },
    }))
    expect(drafts.leftOut.map(({ place, code }) => [place, code])).toEqual([['POST /a', 'body_not_json'], ['POST /b', 'body_not_json'], ['GET /c', 'answer_not_json'], ['GET /e', 'answer_not_json']])
    expect(read(drafts, 'GET /d')['input']).toMatchObject({ properties: { q: { type: 'integer' }, ids: { type: 'string', description: 'One value, or several with a comma between them.' } } })
  })

  test('the sign-in and the address, also when parts of them are missing or of a wrong kind', () => {
    const list = (more: Part) => serviceIn(JSON.stringify({ swagger: '2.0', info: { title: 'x' }, paths: { '/a': { get: { responses: {} } } }, ...more }))
    expect(list({ host: 'a.test', schemes: ['http'], basePath: '/', securityDefinitions: { a: { type: 'basic' }, b: { type: 'apiKey', in: 'header', name: 'X-Api-Key' }, c: { type: 'oauth2', flow: 'application', tokenUrl: 'https://a.test/token' }, d: 7 } })).toMatchObject({ ok: true, service: { version: '2.0', addresses: ['http://a.test'], signIn: [{ in: 'http', name: 'basic' }, { in: 'header', name: 'X-Api-Key' }, { in: 'oauth2', name: 'clientCredentials' }] } })
    expect(list({ basePath: '/v2' })).toMatchObject({ ok: true, service: { addresses: ['/v2'] } })
    expect(list({ host: 7, schemes: 'https', basePath: null, parameters: 'x', definitions: [] })).toMatchObject({ ok: true, service: { addresses: [] } })
  })
})

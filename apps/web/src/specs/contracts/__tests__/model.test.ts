/**
 * The contract pages without React (DSI-1): the view of an address, a file a person picked, names and paths before they
 * are sent, the words of a refused request and of a change, and the routes as the reading view lists them.
 */
import { describe, expect, test } from 'bun:test'
import { MAX_CONTRACT_BYTES, MAX_CONTRACT_NAME_CHARS } from '@nexgile/spec-model/contracts/files'
import type { ContractRouteSummary } from '@nexgile/spec-model/contracts/view'
import { en } from '../../__tests__/fixtures'
import { changePlace, changeText, contractPartOf, contractProblem, contractViewOf, contractViews, fieldWords, filterRoutes, groupRoutes, nameFault, nameOfFile, nameOfPicked, pathFault, readPickedFile, rowPrefixes } from '../model'

const refused = (status: number, code: string, details?: Record<string, unknown>) => ({ status, code, message: `${code} in English`, requestId: 'req_1', ...(details ? { details } : {}) })
const bytes = (...values: number[]) => new Blob([new Uint8Array(values)])

describe('the view of an address', () => {
  test('the source without one, for an unknown one and for a link to a comment', () => {
    expect(contractViewOf('')).toBe('source')
    expect(contractViewOf('?view=read')).toBe('read')
    expect(contractViewOf('?view=changes')).toBe('changes')
    expect(contractViewOf('?view=source')).toBe('source')
    expect(contractViewOf('?view=<script>')).toBe('source')
    expect(contractViewOf('?view=read&thread=01a2273d-97a2-7000-9e62-000000000001')).toBe('source')
    // a view that the person does not have
    expect(contractViewOf('?view=changes', ['source', 'read'])).toBe('source')
    expect(contractViewOf('?view=read', ['source', 'read'])).toBe('read')
  })
})

describe('the part that an address opens', () => {
  test('a route in the reading view, a component in the source; none in another view, and none without a name', () => {
    const route = encodeURIComponent('GET /orders/{id}')
    expect(contractPartOf(`?view=read&route=${route}`, 'read', 2)).toEqual({ kind: 'route', name: 'GET /orders/{id}', turn: 2 })
    expect(contractPartOf('?component=schemas%2FOrder', 'source')).toEqual({ kind: 'component', name: 'schemas/Order', turn: 0 })
    expect(contractPartOf(`?view=read&route=${route}`, 'source')).toBeNull()
    expect(contractPartOf('?view=read&component=schemas%2FOrder', 'read')).toBeNull()
    expect(contractPartOf(`?view=changes&route=${route}`, 'changes')).toBeNull()
    expect(contractPartOf('?view=read&route=', 'read')).toBeNull()
  })
})

describe('the views that a person has', () => {
  test('no comparison and no callers with a role on a part of the project, or as its guest: the server answers neither', () => {
    expect(contractViews({ callersOn: true, part: false })).toEqual(['source', 'read', 'changes', 'callers'])
    expect(contractViews({ callersOn: false, part: false })).toEqual(['source', 'read', 'changes'])
    expect(contractViews({ callersOn: true, part: true })).toEqual(['source', 'read'])
  })
})

describe('a picked file', () => {
  test('its text byte for byte: the byte order mark, Windows line ends and scripts stay', async () => {
    const text = '\ufeffopenapi: 3.1.0\r\ninfo: {title: "Заказы 注文 🧾"}\r\n'
    expect(await readPickedFile(new Blob([text]))).toEqual({ ok: true, text })
  })

  test('an empty file, one with only spaces, a binary one and one over 2 MB are refused, each in its words', async () => {
    expect(await readPickedFile(new Blob([]))).toEqual({ ok: false, key: 'specs.contracts.file.empty' })
    expect(await readPickedFile(new Blob([' \n\t\n']))).toEqual({ ok: false, key: 'specs.contracts.file.empty' })
    // the start of a picture, and UTF-8 with a NUL
    expect(await readPickedFile(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52))).toEqual({ ok: false, key: 'specs.contracts.file.notText' })
    expect(await readPickedFile(bytes(0x61, 0x00, 0x62))).toEqual({ ok: false, key: 'specs.contracts.file.notText' })
    expect(await readPickedFile(new Blob(['a'.repeat(MAX_CONTRACT_BYTES)]))).toMatchObject({ ok: true })
    expect(await readPickedFile(new Blob(['a'.repeat(MAX_CONTRACT_BYTES + 1)]))).toEqual({ ok: false, key: 'specs.contracts.file.tooLarge', values: { max: 2 } })
    for (const key of ['empty', 'notText', 'tooLarge']) expect(en(`specs.contracts.file.${key}`, { max: 2 })).not.toContain('specs.')
  })
})

describe('names and paths', () => {
  test('a file gives its name, made valid', () => {
    expect(nameOfFile('orders.openapi.yaml')).toBe('orders.openapi.yaml')
    expect(nameOfFile('C:\\apis\\Orders API (1).YAML')).toBe('Orders-API-1.yaml')
    expect(nameOfFile('orders - Copy (2).yaml')).toBe('orders-Copy-2.yaml')
    expect(nameOfFile('a--b.yaml')).toBe('a--b.yaml')
    expect(nameOfFile('services/orders/api/openapi.json')).toBe('openapi.json')
    expect(nameOfFile('Aufträge.yml')).toBe('Auftrage.yml')
    // nothing a name could be made of, and no kind of a contract
    expect(nameOfFile('注文.yaml')).toBe('')
    expect(nameOfFile('orders.txt')).toBe('')
    expect(nameOfFile('')).toBe('')
    for (const file of [`${'a'.repeat(300)}.yaml`, '..hidden..yaml', '-x-.json']) expect(nameFault(nameOfFile(file))).toBeNull()
    expect(nameOfFile(`${'a'.repeat(300)}.yaml`).length).toBeLessThan(MAX_CONTRACT_NAME_CHARS)
  })

  test('a file with a name in Chinese letters takes the name that the spec gives', () => {
    expect(nameOfPicked({ name: '团购.yaml', text: 'openapi: 3.1.0\n' }, '团购接口 Group API')).toBe('group-api.openapi.yaml')
    expect(nameOfPicked({ name: '消息.json', text: '{"asyncapi": "3.0.0"}' }, 'Orders')).toBe('orders.asyncapi.json')
    expect(nameOfPicked({ name: 'shop.yaml', text: 'openapi: 3.1.0\n' }, 'Orders')).toBe('shop.yaml')
  })

  test('what is wrong with a name or a path is said before it is sent', () => {
    expect(nameFault('  ')).toBe('specs.contracts.name.required')
    for (const name of ['CON.yaml', 'aux.openapi.yaml', 'Lpt1.json']) expect(nameFault(name)).toBe('specs.productDocs.new.nameDevice')
    expect(nameFault('contracts.yaml')).toBeNull()
    expect(nameFault(' orders.yaml ')).toBeNull()
    for (const name of ['orders', 'orders.txt', '../orders.yaml', 'a/b.yaml', 'or ders.yaml']) expect([name, nameFault(name)]).toEqual([name, 'specs.contracts.name.rule'])
    expect(pathFault('')).toBe('specs.contracts.path.required')
    expect(pathFault(' services/orders/openapi.yaml ')).toBeNull()
    for (const path of ['/etc/openapi.yaml', 'a/../openapi.yaml', './openapi.yaml', 'a//b.yaml', 'a\\b.yaml', 'openapi', `${'a/'.repeat(200)}b.yaml`]) expect([path, pathFault(path)]).toEqual([path, 'specs.contracts.path.rule'])
  })
})

describe('a refused request', () => {
  test('each refusal in its own sentence, at the field it is about', () => {
    expect(contractProblem(refused(409, 'name_taken'))).toEqual({ key: 'specs.contracts.errors.nameTaken', field: 'name' })
    expect(contractProblem(refused(409, 'document_locked'))).toEqual({ key: 'specs.contracts.errors.locked' })
    expect(contractProblem(refused(409, 'stale_revision'))).toEqual({ key: 'specs.contracts.errors.stale', stale: true })
    expect(contractProblem(refused(403, 'feature_disabled'))).toEqual({ key: 'specs.contracts.errors.off' })
    expect(contractProblem(refused(409, 'limit_reached', { limit: 'contracts_per_spec', max: 10 }))).toEqual({ key: 'specs.contracts.errors.tooMany', values: { max: 10 } })
    expect(contractProblem(refused(413, 'limit_reached', { limit: 'document_bytes' }))).toEqual({ key: 'specs.contracts.file.tooLarge', values: { max: 2 }, field: 'text' })
    expect(contractProblem(refused(409, 'limit_reached', { limit: 'contract_references' }))).toEqual({ key: 'specs.contracts.errors.tooManyReferences' })
    // #1327: the changes against the repository's file, when its host refuses the connection
    expect(contractProblem(refused(409, 'conflict', { reason: 'azure_devops_access_unavailable', cause: 'token_refused' }))).toEqual({ key: 'specs.repo.errors.azureDevOpsAccessUnavailable' })
    expect(contractProblem(refused(404, 'not_found', { reason: 'repository_file_missing', path: 'api/a.yaml', branch: 'main' }))).toEqual({ key: 'specs.contracts.errors.fileMissing', values: { path: 'api/a.yaml', branch: 'main' }, field: 'path' })
  })

  test('anything else has a sentence too', () => {
    for (const error of [new TypeError('Failed to fetch'), refused(500, 'internal'), refused(404, 'not_found'), refused(429, 'rate_limited')]) {
      const { key, values } = contractProblem(error)
      expect(en(key, values)).not.toBe(key)
    }
  })
})

describe('what stands under a field', () => {
  test('a file that could not be read says why, also after Add was pressed; without one the text is asked for', () => {
    const tooLarge = { key: 'specs.contracts.file.tooLarge', values: { max: 2 }, field: 'text' as const }
    expect(fieldWords('text', 'specs.contracts.add.textRequired', tooLarge)).toEqual({ key: 'specs.contracts.file.tooLarge', values: { max: 2 } })
    expect(fieldWords('text', 'specs.contracts.add.textRequired', null)).toEqual({ key: 'specs.contracts.add.textRequired' })
    expect(fieldWords('text', null, null)).toBeNull()
  })

  test('a name that cannot be right comes before what the service said about the one before; another field says nothing', () => {
    const taken = { key: 'specs.contracts.errors.nameTaken', field: 'name' as const }
    expect(fieldWords('name', 'specs.contracts.name.rule', taken)).toEqual({ key: 'specs.contracts.name.rule' })
    expect(fieldWords('name', null, taken)).toEqual({ key: 'specs.contracts.errors.nameTaken' })
    expect(fieldWords('path', null, taken)).toBeNull()
  })
})

describe('a change', () => {
  const change = (part: string, trail = '', extra: { name?: string; status?: string } = {}) => ({ where: { part, ...extra }, trail }) as Parameters<typeof changePlace>[0]

  test('where it is, from the route down to the field', () => {
    expect(changePlace(change('answer', 'items[].price', { status: '200' }), en)).toContain('items[].price')
    expect(changePlace(change('answer', '', { status: '200' }), en)).toContain('200')
    expect(changePlace(change('schema', 'price', { name: 'Order' }), en)).toBe('Order.price')
    expect(changePlace(change('schema', '[].price', { name: 'Orders' }), en)).toBe('Orders[].price')
    expect(changePlace(change('schema', '', { name: 'Order' }), en)).toBe('Order')
  })

  test('a sentence the page does not know is the one of the server', () => {
    expect(changeText({ messageKey: 'a_rule_of_tomorrow', values: {}, message: 'The colour changed.' } as never, en)).toBe('The colour changed.')
  })
})

describe('the routes', () => {
  const route = (id: string, extra: Partial<ContractRouteSummary> = {}): ContractRouteSummary => ({ id, summary: null, tag: null, requirements: [], deprecated: false, line: 1, ...extra }) as ContractRouteSummary
  const routes = [route('GET /orders', { summary: 'List the orders', tag: 'Orders', requirements: ['1.2'] }), route('GET /health'), route('POST /orders', { tag: 'Orders' }), route('GET /users', { tag: 'People' })]

  test('are found by every word, in any case, in the method, path, summary, group and requirement', () => {
    const ids = (query: string) => filterRoutes(routes, query).map((r) => r.id)
    expect(ids('')).toHaveLength(4)
    expect(ids('   ')).toHaveLength(4)
    expect(ids('get ORDERS')).toEqual(['GET /orders'])
    expect(ids('people')).toEqual(['GET /users'])
    expect(ids('1.2')).toEqual(['GET /orders'])
    expect(ids('(.*')).toEqual([])
  })

  test('are grouped by their first tag in the order of the file, those without one last', () => {
    expect(groupRoutes(routes).map((g) => [g.tag, g.routes.map((r) => r.id)])).toEqual([
      ['Orders', ['GET /orders', 'POST /orders']],
      ['People', ['GET /users']],
      [null, ['GET /health']],
    ])
    expect(groupRoutes([])).toEqual([])
  })

  test('each row is heard with the fields it is in', () => {
    expect(rowPrefixes([{ depth: 0, name: 'items' }, { depth: 1, name: '[]' }, { depth: 2, name: 'price' }, { depth: 0, name: 'next' }, { depth: 0, name: '1.' }, { depth: 1, name: 'id' }])).toEqual(['', 'items', 'items[].', '', '', '1.'])
  })
})

/** The list from which a person chooses: what each operation becomes, what to look at, and no key that somebody forgot in a file. */
import { createHash } from 'node:crypto'
import { describe, expect, test } from 'bun:test'
import { createLedgerly } from '../../../../../infra/dev/fake-business/ledgerly.ts'
import { processorTime } from '../../__tests__/processor-time.ts'
import { nameOfFile, operationsIn, sayTaken, serviceIn, type OperationToChoose } from '../index.ts'
import { action, answers, draftsOf, fileOf, group, problemsOf, ref, takes, type Part } from './api.ts'

const listOf = (text: string): OperationToChoose[] => { const found = serviceIn(text); if (!found.ok) throw new Error(found.message); return found.operations }
const codes = (list: readonly OperationToChoose[], place: string): string[] => { const one = list.find((other) => other.place === place); if (!one) throw new Error(place); return one.cannot ? [`cannot: ${one.cannot.code}`] : one.looks.map(({ code, value }) => (value === undefined ? code : `${code} ${value}`)) }
const text = { type: 'string' }
const amount = { type: 'string', pattern: '^[0-9]+\\.[0-9]{2}$' }
const id = { parameters: [{ name: 'id', in: 'path', required: true, schema: text }] }
const key = { parameters: [{ name: 'Idempotency-Key', in: 'header', schema: text }] }
const ok = answers(group({ id: text }))

describe('what to look at', () => {
  test('of a read: whether it changes nothing, and how long its answer can be', () => {
    const list = listOf(fileOf({
      '/a': { get: { parameters: [{ name: 'page', in: 'query', schema: { type: 'integer' } }, { name: 'page_size', in: 'query', schema: { type: 'integer', maximum: 100 } }], ...answers({ type: 'array', items: group({ id: text }) }) } },
      '/b': { get: { parameters: [{ name: 'limit', in: 'query', schema: { type: 'integer', default: 25 } }], ...answers({ type: 'array', items: group({ id: text }) }) } },
      '/c': { get: { parameters: [{ name: 'cursor', in: 'query', schema: text }], ...answers(group({ items: { type: 'array', items: group({ id: text }) } })) } },
      '/d': { get: { parameters: [{ name: 'sort', in: 'query', schema: text }], ...answers({ type: 'array', items: group({ id: text }) }) } },
      '/e': { get: { ...answers(group({ items: { type: 'array', items: group({ id: text }) } })) } },
      '/f/{id}': { get: { ...id, ...ok } },
      '/f/{id}/cancel': { get: { ...id, ...ok } },
    }))
    expect(['/a', '/b', '/c', '/d', '/e', '/f/{id}', '/f/{id}/cancel'].map((path) => codes(list, `GET ${path}`))).toEqual([
      ['only_reads', 'pages 100'], ['only_reads', 'pages 25'], ['only_reads', 'pages'], ['only_reads', 'no_limit'], ['only_reads', 'no_limit'], ['only_reads'], ['may_change'],
    ])
  })

  test('of an action: booked twice, taken back, amounts, bank accounts and rights', () => {
    const list = listOf(fileOf({
      '/refunds': { post: { ...takes(group({ amount })), ...ok } },
      '/payments': { post: { ...key, ...takes(group({ amount: { type: 'number', maximum: 500 } })), ...ok } },
      '/orders/{id}/lock': { post: { ...id, ...ok } }, '/orders/{id}/unlock': { post: { ...id, ...ok } },
      '/notes/{id}': { patch: { ...id, ...takes(group({ words: text })), ...ok }, delete: { ...id, ...ok } },
      '/suppliers/{id}': { put: { ...id, ...takes(group({ iban: text })), ...ok } },
      '/users/{id}': { put: { ...id, ...takes(group({ role: text })), ...ok } },
    }))
    expect(codes(list, 'POST /refunds')).toEqual(['no_key', 'final', 'no_highest_amount'])
    expect(codes(list, 'POST /payments')).toEqual(['same_key', 'final'])
    expect(codes(list, 'POST /orders/{id}/lock')).toEqual(['no_key', 'way_back POST /orders/{id}/unlock'])
    expect(codes(list, 'DELETE /notes/{id}')).toContain('final')
    expect(codes(list, 'PUT /suppliers/{id}')).toContain('bank_account')
    expect(codes(list, 'PUT /users/{id}')).toContain('rights')
  })

  test('what can be no entry says why', () => {
    const list = listOf(fileOf({
      '/old': { get: { deprecated: true, ...ok } }, '/token': { post: { requestBody: { content: { 'application/x-www-form-urlencoded': { schema: group({ grant_type: text }) } } }, ...ok } },
      '/form': { post: { requestBody: { content: { 'multipart/form-data': { schema: group({ file: { type: 'string', format: 'binary' } }) } } }, ...ok } }, '/x': { options: { ...ok } },
      '/picture': { get: { responses: { 200: { description: '', content: { 'image/png': {} } } } } },
    }))
    expect(list.map(({ place }) => [place, ...codes(list, place)])).toEqual([['GET /old', 'cannot: deprecated'], ['POST /token', 'cannot: sign_in'], ['POST /form', 'cannot: body_not_json'], ['OPTIONS /x', 'cannot: other_method'], ['GET /picture', 'cannot: answer_not_json']])
    for (const { cannot } of list) expect(cannot!.text).toMatch(/\.$/)
  })

  test('the list agrees with what is drafted then, for the whole made-up service', async () => {
    const file = JSON.stringify(createLedgerly().openApi('http://ledgerly.test'))
    const list = listOf(file)
    const drafts = await draftsOf(file)
    expect(operationsIn(file)).toEqual({ ok: true, operations: list.map(({ looks: _, cannot: _why, ...one }) => one) })
    expect(list.flatMap(({ place, cannot }) => (cannot ? [[place, cannot.code]] : []))).toEqual(drafts.leftOut.map(({ place, code }) => [place, code]))
    for (const one of list) if (one.becomes === 'action' && !one.cannot) expect(one.looks.some(({ code }) => code === 'same_key')).toBe(action(drafts, one.place).key_sent_as !== 'none')
    expect(problemsOf(drafts.finds)).toEqual([])
  })
})

describe('a file as people have it', () => {
  test('YAML with anchors, circles, oneOf, and nothing that has a name', async () => {
    const yaml = `openapi: 3.0.0
info: { title: Bäcker <b>"Süß"</b> 🥐, version: "1" }
x-page: &page
  - { name: limit, in: query, schema: { type: integer, maximum: 50 } }
paths:
  /things:
    get:
      parameters: *page
      responses: { "200": { description: ok, content: { application/json: { schema: { type: array, items: { $ref: "#/components/schemas/Thing" } } } } } }
    post:
      requestBody: { required: true, content: { application/json: { schema: { oneOf: [ { $ref: "#/components/schemas/Thing" }, { type: object, properties: { b: { type: string } }, required: [b] } ] } } } }
      responses: { "201": { description: ok } }
components:
  schemas:
    Thing: { type: object, required: [id], properties: { id: { type: string }, parent: { $ref: "#/components/schemas/Thing" }, parts: { type: array, items: { $ref: "#/components/schemas/Thing" } } } }
`
    const found = serviceIn(yaml)
    expect(found).toMatchObject({ ok: true, service: { title: 'Bäcker <b>"Süß"</b> 🥐', version: '3.0.0' }, operations: [{ place: 'GET /things' }, { place: 'POST /things' }] })
    expect(codes(listOf(yaml), 'GET /things')).toEqual(['only_reads', 'pages 50'])
    const drafts = await draftsOf(yaml)
    expect(problemsOf(drafts.finds)).toEqual([])
    // Windows writes other line ends, and some editors a mark at the beginning
    expect((await draftsOf(`\uFEFF${yaml.replaceAll('\n', '\r\n')}`)).finds).toEqual(drafts.finds)
  })

  test('with 1,200 operations the list is there within two seconds', () => {
    const paths: Part = {}
    for (let number = 0; number < 600; number++) paths[`/things${number}/{id}`] = { get: { operationId: `getThing${number}`, ...id, ...answers(ref(`T${number}`)) }, post: { operationId: `changeThing${number}`, ...id, ...takes(ref(`T${number}`)), ...answers(ref(`T${number}`)) } }
    const schemas = Object.fromEntries(Array.from({ length: 600 }, (_, number) => [`T${number}`, group({ id: text, name: { ...text, description: 'What it is called.' }, amount, other: ref(`T${(number + 1) % 600}`), days: { type: 'array', items: { type: 'string', format: 'date' } } })]))
    const file = fileOf(paths, { components: { schemas } })
    const begun = processorTime()
    expect(listOf(file)).toHaveLength(1_200)
    expect(processorTime() - begun).toBeLessThan(2_000)
  }, 20_000)

  test('the name of a file is what the drafts call it, on every system', () => {
    expect(['ledgerly.yaml', '/home/a/ledgerly.JSON', 'C:\\Users\\a\\ledgerly.v2.yml', 'refund.txt', 'ledgerly'].map(nameOfFile)).toEqual(['ledgerly', 'ledgerly', 'ledgerly.v2', 'refund.txt', 'ledgerly'])
  })
})

describe('a key that somebody forgot in a file', () => {
  const secret = ['ghp', '_', createHash('sha512').update('x').digest('hex').slice(0, 36)].join('')
  test('is in no draft, wherever it stood', async () => {
    const said = { type: 'string', description: `Try ${secret}.`, example: secret, default: secret }
    const drafts = await draftsOf(fileOf({
      '/a/{id}': { post: { summary: `Send ${secret}`, description: `Use ${secret} here.`, parameters: [...id.parameters, { name: 'X-Plan', in: 'header', required: true, schema: { type: 'string', enum: [secret] } }, { name: 'X-Partner-Key', in: 'header', required: true, schema: { type: 'string', enum: ['4711'] } }, { name: 'q', in: 'query', description: `Such as ${secret}`, schema: { type: 'string', enum: [secret, 'b'] } }], ...takes(group({ said })), ...answers(group({ id: text, said })) } },
      [`/hooks/${secret}`]: { post: { ...ok } },
    }))
    expect(JSON.stringify([drafts.finds, drafts.open])).not.toContain(secret)
    expect(JSON.stringify(drafts.finds)).not.toContain('4711')
    expect(drafts.leftOut).toMatchObject([{ code: 'bad_path' }])
    expect(problemsOf(drafts.finds)).toEqual([])
  })
  test('is named by its place, in one sentence', () => {
    expect(sayTaken([])).toBe('')
    expect(sayTaken([{ where: 'header', name: 'X-Api-Key' }, { where: 'account', name: 'user' }, { where: 'body', name: 'pin' }])).toBe('Keys and passwords were taken out of the header X-Api-Key, a name and a password, the field "pin". They belong to the connection, and no draft holds them.')
    expect(sayTaken(Array.from({ length: 30 }, (_, number) => ({ where: 'query' as const, name: `a${number}` })), 2)).toBe('Keys and passwords were taken out of "a0" in the address, "a1" in the address, 28 more places. They belong to the connection, and no draft holds them.')
  })
})

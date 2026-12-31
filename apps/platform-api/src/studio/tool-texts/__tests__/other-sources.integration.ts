/**
 * Better texts (TOL-3, docs/agents/tool-texts.md) for what is no English OpenAPI file of 46 calls: a German one, a WSDL, a Postman collection, the tools of an
 * MCP server and a file with 1,000 calls. And several people at once, the same request twice, the rules about personal data, and a look for keys in the database.
 */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { draftFromOpenApi, type FromOpenApi } from '@nexgile/agent-ontology/from-openapi'
import type { StudioToolTextsSource } from '@nexgile/platform-client'
import { until } from '../../assistant/__tests__/assistant-world.ts'
import { SHOP, SHOP_API, textsWorld, WRITER, type TextsWorld } from './texts-world.ts'

let t: TextsWorld
beforeAll(async () => {
  t = await textsWorld('texts-other')
}, 120_000)
afterAll(async () => {
  await t?.close()
})
beforeEach(() => {
  t.reader = WRITER
})
const people = () => t.c.members.A
const service = (ref: string): StudioToolTextsSource => ({ kind: 'service', ref })
const asked = (from: number) => t.questions.slice(from).map(({ text }) => text).join('\n')

const api = (title: string, paths: Record<string, unknown>) => JSON.stringify({ openapi: '3.1.0', info: { title, version: '1' }, servers: [{ url: 'https://shop.example/api' }], paths })
const answer = (properties: Record<string, unknown>) => ({ responses: { 200: { description: 'ok', content: { 'application/json': { schema: { type: 'object', properties } } } } } })
const text = { type: 'string' }

test('a German file: the model is asked in German, and its texts are German', async () => {
  const file = api('Bestellungen des Ladens', {
    '/bestellungen/{nr}/st': { get: { operationId: 'best_st_get', summary: 'Gibt den St zurück', parameters: [{ name: 'nr', in: 'path', required: true, schema: text }], ...answer({ st: text }) } },
    '/retouren': { get: { operationId: 'ret_lst', summary: 'Listet die Ret auf', parameters: [{ name: 'kd', in: 'query', schema: text }], ...answer({ anzahl: text }) } },
  })
  const from = t.questions.length
  const project = await t.shop({ text: file, ref: 'laden.json' })
  const round = await t.propose(project, 'all', service('laden.json'))
  expect(round).toMatchObject({ error: null, asked: 2, open: 2 })
  expect(asked(from)).toContain('"language":"German"')
  for (const { proposal } of await t.calls(project, '', service('laden.json'))) expect(proposal!.when).toMatch(/^Nimm|wenn /u)
})

const WSDL = `<?xml version="1.0"?>
<wsdl:definitions xmlns:wsdl="http://schemas.xmlsoap.org/wsdl/" xmlns:soap="http://schemas.xmlsoap.org/wsdl/soap/" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:tns="http://stock.example/2011" targetNamespace="http://stock.example/2011" name="Stock">
  <wsdl:types><xs:schema targetNamespace="http://stock.example/2011" elementFormDefault="qualified">
    <xs:element name="GetStk"><xs:complexType><xs:sequence><xs:element name="sku" type="xs:string"/></xs:sequence></xs:complexType></xs:element>
    <xs:element name="GetStkResponse"><xs:complexType><xs:sequence><xs:element name="qty" type="xs:int"/></xs:sequence></xs:complexType></xs:element>
  </xs:schema></wsdl:types>
  <wsdl:message name="Ask"><wsdl:part name="p" element="tns:GetStk"/></wsdl:message>
  <wsdl:message name="Say"><wsdl:part name="p" element="tns:GetStkResponse"/></wsdl:message>
  <wsdl:portType name="StockPort"><wsdl:operation name="GetStk"><wsdl:input message="tns:Ask"/><wsdl:output message="tns:Say"/></wsdl:operation></wsdl:portType>
  <wsdl:binding name="StockSoap" type="tns:StockPort"><soap:binding transport="http://schemas.xmlsoap.org/soap/http" style="document"/>
    <wsdl:operation name="GetStk"><soap:operation soapAction="http://stock.example/2011/GetStk"/><wsdl:input><soap:body use="literal"/></wsdl:input><wsdl:output><soap:body use="literal"/></wsdl:output></wsdl:operation>
  </wsdl:binding>
  <wsdl:service name="Stock"><wsdl:port name="StockSoap" binding="tns:StockSoap"><soap:address location="https://stock.example/services/stock"/></wsdl:port></wsdl:service>
</wsdl:definitions>`
const POSTMAN = JSON.stringify({
  info: { name: 'Ledger', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
  item: [{ name: 'inv st', request: { method: 'GET', url: { raw: 'https://ledger.example/v1/inv/:id/st', protocol: 'https', host: ['ledger', 'example'], path: ['v1', 'inv', ':id', 'st'], variable: [{ key: 'id', value: 'INV-778812' }] } } }],
})

test.each([
  ['a WSDL file', { text: WSDL, ref: 'stock.wsdl' }],
  ['a Postman collection', { text: POSTMAN, ref: 'ledger.postman.json' }],
])('%s: its calls get their texts as those of an OpenAPI file do', async (_, file) => {
  const from = t.questions.length
  const source = service(file.ref)
  const project = await t.shop(file)
  const before = await t.calls(project, '', source)
  expect(before.length).toBe(1)
  expect(await t.propose(project, 'all', source)).toMatchObject({ error: null, asked: 1, open: 1 })
  // the number of an invoice in the collection is an example, and stays here
  expect(asked(from)).not.toContain('INV-778812')
  const [call] = await t.calls(project, '', source)
  const { kind, id, revision, proposal } = call!
  expect((await t.take(project, { source, calls: [{ kind, id, revision }] })).taken).toBe(1)
  expect((await t.calls(project, '', source))[0]!.now).toMatchObject({ name: proposal!.name, title: proposal!.title, when: proposal!.when })
})

test('the tools of an MCP server: the texts are ours, and the call of the tool stays as it is', async () => {
  const project = await t.project([])
  const call = { connection: 'desk', tool: 'tk_get', digest: `sha256:${'5'.repeat(64)}` }
  const read = {
    title: 'tk get', source: { kind: 'tool', ref: 'desk', readAt: '2027-01-04T08:00:00.000Z' }, input: { type: 'object', properties: { id: text }, required: ['id'], additionalProperties: false },
    output: { type: 'object', properties: { state: text } }, call,
  }
  const created = await t.app.call(people().editor, 'POST', `/api/v1/orgs/${t.A}/studio/projects/${project}/map/drafts`, { from: 'from-openapi', entries: [{ kind: 'read', content: { id: 'tk-get', ...read } }] })
  expect([created.status, created.text]).toEqual([200, expect.any(String)])
  const source: StudioToolTextsSource = { kind: 'tool', ref: 'desk' }
  expect(await t.propose(project, 'all', source)).toMatchObject({ error: null, asked: 1, open: 1 })
  const [found] = await t.calls(project, '', source)
  expect((await t.take(project, { source, calls: [{ kind: found!.kind, id: found!.id, revision: found!.revision }] })).taken).toBe(1)
  const [entry] = await t.w.t.admin<{ content: { call: unknown; title: string } }[]>`select content from studio_map_entries where org_id = ${t.A} and project_id = ${project} and state <> 'removed'`
  expect(entry!.content.call).toEqual(call)
  expect(entry!.content.title).toBe(found!.proposal!.title)
})

const things = (count: number) => api('Things', Object.fromEntries(Array.from({ length: count }, (_, index) => [`/thing${index}/{id}/st`, {
  get: { operationId: `thing${index}_st`, summary: `st of thing ${index}`, parameters: [{ name: 'id', in: 'path', required: true, schema: text }], ...answer({ st: text }) },
}])))
/** In several requests, as the page sends them. */
async function takeInMany(count: number): Promise<string> {
  const project = await t.project([])
  const drafts = await draftFromOpenApi({ text: things(count), ref: 'things.json', connection: 'shop', readAt: '2027-01-04T08:00:00.000Z', choose: 'all' } satisfies FromOpenApi)
  if (!drafts.ok) throw new Error(drafts.message)
  for (let from = 0; from < drafts.finds.length; from += 100) {
    const sent = await t.app.call(people().editor, 'POST', `/api/v1/orgs/${t.A}/studio/projects/${project}/map/drafts`, { from: 'from-openapi', entries: drafts.finds.slice(from, from + 100) })
    if (sent.status !== 200) throw new Error(sent.text.slice(0, 500))
  }
  return project
}

test('1,000 calls: every answer of the page is there within a second, also with 1,000 proposals', async () => {
  const project = await takeInMany(1_000)
  const source = service('things.json')
  const times = async (): Promise<number> => {
    const took: number[] = []
    for (let nth = 0; nth < 10; nth++) {
      for (const rest of ['?kind=service&ref=things.json', `/calls?kind=service&ref=things.json&show=all&from=${nth * 20}`]) {
        const from = performance.now()
        expect((await t.texts(people().viewer, 'GET', project, rest)).status).toBe(200)
        took.push(performance.now() - from)
      }
    }
    return took.sort((a, b) => a - b)[Math.floor(took.length * 0.95)]!
  }
  expect(await times()).toBeLessThan(1_000)
  const round = await t.propose(project, 'all', source)
  expect(round).toMatchObject({ error: null, asked: 1_000, waiting: 0 })
  expect(round.open + round.none).toBe(1_000)
  const after = await times()
  console.log(`1,000 calls with their proposals: p95 ${after.toFixed(0)} ms`)
  expect(after).toBeLessThan(1_000)
  // taken over in parts, as one press does it
  expect((await t.take(project, { source, round: round.id, open: round.open })).taken).toBeGreaterThan(0)
}, 120_000)

test('two people press at once: one round, and each call is taken over once', async () => {
  const project = await t.shop()
  const { owner, editor } = people()
  const start = (who: typeof owner) => t.texts(who, 'POST', project, '/rounds', { source: SHOP, calls: 'weak' })
  const [one, other] = await Promise.all([start(owner), start(editor)])
  expect([one.status, other.status].sort()).toEqual([201, 409])
  expect(t.refused(one.status === 409 ? one : other)).toBe('running')
  const round = await t.roundEnds(project)
  const state = await t.callNow(project, 'get-ord-st')
  const body = { source: SHOP, calls: [{ kind: state.kind, id: state.id, revision: state.revision }] }
  const both = await Promise.all([owner, editor].map((who) => t.texts(who, 'POST', project, '/take', body)))
  expect(both.map(({ status }) => status).sort()).toEqual([200, 409])
  expect((await t.look(project)).round).toMatchObject({ taken: 1, open: round.open - 1 })
})

test('the same request twice is one change', async () => {
  const project = await t.shop()
  await t.propose(project)
  const { kind, id, revision } = await t.callNow(project, 'get-ord-st')
  const send = (key: string) => t.app.call(people().editor, 'POST', `/api/v1/orgs/${t.A}/studio/projects/${project}/map/tool-texts/take`, { source: SHOP, calls: [{ kind, id, revision }] }, { 'Idempotency-Key': key })
  const key = randomUUID()
  const [first, second] = [await send(key), await send(key)]
  expect([first.status, second.status, second.text]).toEqual([200, 200, first.text])
  expect((await t.look(project)).round).toMatchObject({ taken: 1 })
  expect((await send(randomUUID())).status).toBe(409)
})

test('personal data: never the words of a person, and what stands in an address follows the rules of the organisation', async () => {
  const mail = 'mira.holt@web-post.de'
  const call = (operationId: string) => ({ get: { operationId, summary: 'st', parameters: [{ name: 'id', in: 'path', required: true, schema: text }], ...answer({ st: text }) } })
  const file = api('Shop', { [`/box/${mail}/{id}/st`]: call('box_st'), '/ord/{id}/st': call('ord_st'), '/ret/{id}/st': call('ret_st') })
  const source = service('shop.json')
  try {
    for (const [rule, open, none] of [['mask', 3, 0], ['refuse', 2, 1]] as const) {
      const project = await t.shop({ text: file, ref: 'shop.json' })
      const order = (await t.calls(project, '', source)).find(({ place }) => place.includes('/ord/'))!
      await t.take(project, { source, calls: [{ kind: order.kind, id: order.id, revision: order.revision, written: { when: `When it is late, ask ${mail}` } }] })
      await t.w.t.admin`update organizations set settings = jsonb_set(settings, '{specs}', coalesce(settings->'specs', '{}'::jsonb) || ${JSON.stringify({ personalData: { email: rule } })}::text::jsonb) where id = ${t.A}`
      const from = t.questions.length
      const round = await t.propose(project, 'all', source)
      expect([rule, round]).toMatchObject([rule, { error: null, open, none, waiting: 0 }])
      expect([rule, asked(from).includes('/box/')]).toEqual([rule, rule === 'mask'])
      expect(asked(from)).not.toContain('mira.holt')
      await t.w.t.admin`update organizations set settings = settings #- '{specs,personalData}' where id = ${t.A}`
    }
  } finally {
    await t.w.t.admin`update organizations set settings = settings #- '{specs,personalData}' where id = ${t.A}`
  }
})

test('taken in again after a person changed the texts: their words stay, also for a call that got another name', async () => {
  const project = await t.shop()
  await t.propose(project)
  const { kind, id, revision } = await t.callNow(project, 'get-ord-st')
  await t.take(project, { calls: [{ kind, id, revision }] })
  await t.takeIn(project)
  const calls = await t.calls(project)
  expect(calls.length).toBe(46)
  expect(calls.filter(({ place }) => place === 'GET /v2/ord/{id}/st').map(({ now }) => [now.name, now.title])).toEqual([['read-order-state', 'Read order state']])
})

test('no key and no value of the file stands in a column, encrypted or not', async () => {
  const project = await t.shop()
  await t.propose(project, 'all')
  await until('the proposals', () => t.look(project), ({ round }) => round?.state === 'ended')
  expect(SHOP_API).toContain('sk_live')
  const columns = await t.w.t.admin<{ table: string; column: string }[]>`
    select c.table_name as table, c.column_name as column from information_schema.columns c join information_schema.tables i using (table_schema, table_name)
    where c.table_schema = 'public' and i.table_type = 'BASE TABLE' and c.data_type in ('text', 'jsonb', 'json', 'character varying', 'ARRAY', 'bytea')
      and (c.table_name like 'studio%' or c.table_name in ('audit_events', 'jobs', 'outbox', 'idempotency_keys'))`
  expect(columns.length).toBeGreaterThan(50)
  for (const { table, column } of columns) {
    const [row] = await t.w.t.admin.unsafe<{ found: number }[]>(`select count(*)::int as found from "${table}" where position('sk_live' in "${column}"::text) > 0 or position('${Buffer.from('sk_live').toString('hex')}' in "${column}"::text) > 0`)
    expect([table, column, row!.found]).toEqual([table, column, 0])
  }
})

test('a project that somebody locked: nothing is taken over, and nobody pays for a round', async () => {
  const project = await t.shop()
  const round = await t.propose(project)
  const { kind, id, revision } = await t.callNow(project, 'get-ord-st')
  const locked = await t.app.call(people().owner, 'POST', `/api/v1/orgs/${t.A}/studio/projects/${project}/locks`, { path: '', reason: 'The books are closed.' })
  expect([locked.status, locked.text]).toEqual([201, expect.any(String)])
  const asks = t.questions.length
  for (const [rest, body] of [['/take', { source: SHOP, calls: [{ kind, id, revision }] }], ['/take', { source: SHOP, round: round.id, open: round.open }], ['/rounds', { source: SHOP, calls: 'all' }], [`/rounds/${round.id}`, { do: 'measure' }]] as const) {
    expect([rest, t.refused(await t.texts(people().editor, 'POST', project, rest, body))]).toEqual([rest, 'locked'])
  }
  expect(t.questions.length).toBe(asks)
  expect((await t.look(project)).round).toMatchObject({ id: round.id, taken: 0, open: round.open })
})

/** The reads and actions of the refund example against the made-up finance system, over HTTP and with the connector that the gateway uses. */
import { afterAll, describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { checkMap, withResults, type Looks } from '@nexgile/agent-ontology/checks'
import type { BusinessMap, EntryContent, MapEntry } from '@nexgile/agent-ontology/entry'
import type { World } from '../../../../../infra/dev/fake-business.ts'
import { closedPort, closeLedgerly, openLedgerly, orderFault } from '../../connectors/http/__tests__/world.ts'
import { createHttpConnector } from '../../connectors/http/index.ts'
import type { JsonObject, ToolConnector } from '../../contracts/index.ts'
import { checkCalls, INPUTS, inputsFrom, type CallOptions } from '../calls.ts'

afterAll(closeLedgerly)

const ONTOLOGY = join(import.meta.dir, '../../../examples/refund/ontology')
const entry = (kind: MapEntry['kind'], content: EntryContent): MapEntry => ({ kind, content, state: 'draft', writtenBy: { kind: 'program', name: 'test' }, writtenAt: '2026-12-25T00:00:00Z' })
const [objects, reads, actions] = (['object', 'read', 'action'] as const).map((kind) => new Map(readdirSync(join(ONTOLOGY, `${kind}s`)).map((name) => {
  const { state: _state, ...content } = Bun.YAML.parse(readFileSync(join(ONTOLOGY, `${kind}s`, name), 'utf8')) as EntryContent
  return [content.id, content]
}))) as [Map<string, EntryContent>, Map<string, EntryContent>, Map<string, EntryContent>]
/** The refund example. `more`: other fields of an entry, by its key. */
const refund = (more: Record<string, object> = {}): BusinessMap => ({
  removed: [],
  entries: ([['object', objects], ['read', reads], ['action', actions]] as const).flatMap(([kind, all]) => [...all.values()].map((content) => entry(kind, { ...content, ...more[`${kind}/${content.id}`] } as EntryContent))),
})

const ADA = 'cus-1001'
const LEDGERLY = {
  customers: [{ id: ADA, name: 'Ada Nowhere', email: 'ada@nowhere.test' }],
  invoices: [
    { id: 'inv-1', customerId: ADA, total: '80.00', currency: 'EUR', status: 'paid', description: 'A lamp' },
    { id: 'inv-2', customerId: ADA, total: '30.00', currency: 'EUR', status: 'open', description: 'A chair' },
  ],
  refunds: [{ id: 'ref-1', invoiceId: 'inv-1', amount: '5.00', status: 'cancelled' }],
} satisfies JsonObject
const INPUT = { 'read/list-invoices': [{ customerId: ADA }], 'action/book-refund': [{ invoiceId: 'inv-1', amount: '12.50', reason: 'broken' }] }

type More = Partial<Omit<CallOptions, 'inputs' | 'systems'>> & { inputs?: Record<string, JsonObject[]>; connector?: ToolConnector }
async function check(world: World | null, { inputs = INPUT, connector, ...more }: More = {}) {
  return await checkCalls({ map: refund(), connections: { ledgerly: { kind: 'http', access: 'itself' } }, systems: new Map([['ledgerly', connector ?? connectorTo(world!.urls.ledgerly)]]), inputs: new Map(Object.entries(inputs)), ...more })
}
const connectorTo = (url: string, secret = 'made-up-ledgerly-key'): ToolConnector => createHttpConnector({ connectionOf: async () => ({ settings: { url, sign_in: { header: 'X-Api-Key' } }, secret }) })
const said = (looks: Looks, key: string) => looks.get(key)?.results.map(({ name, outcome, note }) => [name, outcome, ...(note === undefined ? [] : [note])])
const CALL = ['call', 'not_run', 'It changes something, and only the gateway of a Runtime does that. Nobody has called it here.']

describe('a map that describes the system rightly', () => {
  test('each read passes, the check of the action can be asked, and nothing is changed', async () => {
    const world = await openLedgerly(LEDGERLY)
    const before = world.state()
    const { looks, records } = await check(world, { inputs: { ...INPUT, 'read/list-refunds': [{ invoiceId: 'inv-1' }] } })
    expect(said(looks, 'read/list-invoices')).toEqual([['read', 'passed'], ['answer', 'passed']])
    expect(said(looks, 'read/get-invoice')).toEqual([['read', 'passed'], ['answer', 'passed', 'Called 2 times, for what other reads say about "invoice".']])
    expect(said(looks, 'read/list-refunds')).toEqual([['read', 'passed'], ['answer', 'passed']])
    expect(said(looks, 'action/book-refund')).toEqual([['action', 'passed'], ['check', 'passed'], CALL])
    expect([...records].map(([object, all]) => [object, all.map(({ read, records: some }) => [read, some.length])])).toEqual([['invoice', [['list-invoices', 2], ['get-invoice', 1], ['get-invoice', 1]]]])
    expect(world.state().ledgerly).toEqual(before.ledgerly)
    expect(world.calls.every(({ method }) => method === 'GET')).toBe(true)
  })
  test('an empty answer shows nothing about its shape', async () => {
    const { looks } = await check(await openLedgerly({ ...LEDGERLY, refunds: [] }), { inputs: { 'read/list-refunds': [{ invoiceId: 'inv-1' }] } })
    expect(said(looks, 'read/list-refunds')).toEqual([['read', 'passed'], ['answer', 'not_run', 'The answer was empty, so nobody knows whether its shape is right.']])
  })
  test('the records of the answers are what the object is held against', async () => {
    const { records } = await check(await openLedgerly({ ...LEDGERLY, invoices: LEDGERLY.invoices.map(({ description: _none, ...invoice }) => invoice) }))
    const map = refund()
    const about = async (all: typeof records) => (await checkMap({ map, today: '2026-12-25', databases: new Map(), records: all })).get('object/invoice')
    const found = (await about(records))!
    expect(found.results.map(({ name, outcome }) => [name, outcome])).toEqual([['records', 'passed'], ['key', 'passed'], ['fields', 'passed']])
    expect(found.object).toMatchObject({ rows: 2, all: false })
    // without an answer, nobody has looked
    expect(await about(new Map())).toBeUndefined()
  })
})

describe('an action', () => {
  const about = async (more: More, start: JsonObject = LEDGERLY): Promise<unknown[]> => {
    const world = await openLedgerly(start)
    const { looks } = await check(world, more)
    expect(world.calls.filter(({ method }) => method !== 'GET')).toEqual([])
    return said(looks, 'action/book-refund')!
  }
  const REFUND = { 'action/book-refund': INPUT['action/book-refund'] }
  test('is never called, whatever it is given, so it stays a draft', async () => {
    const map = refund()
    const { looks } = await check(await openLedgerly(LEDGERLY), { map })
    const after = await withResults(map, looks, { kind: 'program', name: 'checks' }, '2026-12-25T00:00:00Z')
    expect(after.entries.map(({ kind, content, state }) => [`${kind}/${content.id}`, state]).filter(([key]) => key === 'action/book-refund' || key === 'read/get-invoice')).toEqual([['read/get-invoice', 'tested'], ['action/book-refund', 'draft']])
  })
  test('a check that says "done" before anybody did it fails: it would call a lost answer a success', async () => {
    const FAILED = ['check', 'failed', 'It says that the action has happened, and nobody has called it. Either somebody has done this before, or the check is always true.']
    expect(await about({ map: refund({ 'action/book-refund': { check: { read: 'get-invoice', expect: 'true' } } }) })).toEqual([['action', 'passed'], FAILED, CALL])
    expect(await about({}, { ...LEDGERLY, refunds: [{ id: 'ref-1', invoiceId: 'inv-1', amount: '12.50' }] })).toEqual([['action', 'passed'], FAILED, CALL])
  })
  test('a check that nobody can ask is not known: no input, a wrong one, another system, the access of a person', async () => {
    expect(await about({ inputs: {} })).toEqual([['action', 'passed'], ['check', 'not_run', 'Nobody gave an input for it.'], CALL])
    const [, wrong] = await about({ inputs: { 'action/book-refund': [{ invoiceId: 'inv-1', amount: '12.50', reason: 'SECRET-WORD' }] } }) as [unknown, string[]]
    expect(wrong).toEqual(['check', 'not_run', expect.stringContaining('The input does not fit.')])
    expect(wrong[2]).not.toContain('SECRET-WORD')
    expect(await about({ map: refund({ 'read/get-invoice': { connection: 'archive' } }) })).toEqual([['action', 'passed'], ['check', 'not_run', 'It reads from "archive", and that connection was not given.'], CALL])
    expect(await about({ connections: { ledgerly: { kind: 'http', access: 'person' } } })).toEqual([['action', 'passed'], ['check', 'not_run', 'This connection is used with the access of a person, and nobody is signed in here.'], CALL])
  })
  test('a check that finds no record yet, or cannot be decided without one, is not known', async () => {
    expect((await about({ inputs: { 'action/book-refund': [{ invoiceId: 'inv-9', amount: '12.50', reason: 'broken' }] } }))[1]).toEqual(['check', 'not_run', 'There is nothing yet that it could look at.'])
    const number = refund({ 'action/book-refund': { check: { read: 'get-invoice', expect: 'decimal(${output.id}) > 0' } } })
    expect((await about({ map: number, inputs: REFUND }))[1]).toEqual(['check', 'not_run', 'Its expression cannot be decided for what is there now.'])
  })
  test('a check whose read does not answer is not known either', async () => {
    const world = await openLedgerly(LEDGERLY)
    await orderFault(world, { fault: 'error_500', method: 'GET', times: 20 })
    expect(said((await check(world, { inputs: REFUND })).looks, 'action/book-refund')![1]).toEqual(['check', 'not_run', 'The read "get-invoice" gives no clear answer (server_error).'])
  })
  test('a check without its read, and a mistake in the entry', async () => {
    expect(await about({ map: refund({ 'action/book-refund': { check: { read: 'get-order', expect: 'true' } } }) })).toEqual([['action', 'failed', expect.stringContaining('There is no read "get-order"')]])
    expect(await about({ map: refund({ 'action/book-refund': { check: { read: 'get-invoice', expect: '${output.colour} == 1' } } }) })).toEqual([['action', 'failed', expect.stringContaining('colour')]])
    expect(await about({ map: refund({ 'action/book-refund': { effect: 'big' } }) })).toEqual([['action', 'failed', expect.stringContaining('effect')]])
  })
  test('is not looked at when only another entry is wanted', async () => {
    const world = await openLedgerly(LEDGERLY)
    const { looks } = await check(world, { only: ({ kind }) => kind === 'read' })
    expect([...looks.keys()].sort()).toEqual(['read/get-invoice', 'read/list-invoices', 'read/list-refunds'])
    // the list, its two invoices and their refunds. Nobody asked the check of the action
    expect(world.calls).toHaveLength(5)
  })
  test('one read alone gets a result, and the others are still called, because their answers give its input', async () => {
    const { looks } = await check(await openLedgerly(LEDGERLY), { only: ({ content }) => content.id === 'get-invoice' })
    expect([...looks]).toEqual([['read/get-invoice', expect.objectContaining({ results: [expect.objectContaining({ name: 'read', outcome: 'passed' }), expect.objectContaining({ name: 'answer', outcome: 'passed' })] })]])
  })
})

describe('a map that describes the system wrongly', () => {
  const answer = async (more: More, order: JsonObject | null = null, key = 'read/get-invoice') => {
    const world = await openLedgerly(LEDGERLY)
    if (order) await orderFault(world, order)
    return said((await check(world, { inputs: { 'read/get-invoice': [{ invoiceId: 'inv-1' }] }, ...more })).looks, key)!.at(-1)!
  }
  const output = (properties: object) => ({ map: refund({ 'read/get-invoice': { output: { ...(reads.get('get-invoice')!.output as object), properties: { ...(reads.get('get-invoice')!.output as { properties: object }).properties, ...properties } } } }) })
  test('a field with another type, and a field that does not exist but is said to be always there', async () => {
    const wrongType = await answer(output({ total: { type: 'integer' } }))
    expect(wrongType.slice(0, 2)).toEqual(['answer', 'failed'])
    expect(wrongType[2]).toContain('total')
    // what the invoice says is nobody's business in a file that many can read
    expect(wrongType[2]).not.toContain('80.00')
    const missing = await answer({ map: refund({ 'read/get-invoice': { output: { type: 'object', properties: { id: { type: 'string' }, iban: { type: 'string' } }, required: ['id', 'iban'] } } }) })
    expect(missing).toEqual(['answer', 'failed', expect.stringContaining('iban')])
  })
  test('a path that is not there, a key that the system does not take, and a record that is gone', async () => {
    expect(await answer({ map: refund({ 'read/get-invoice': { call: { method: 'GET', path: '/bills/{invoiceId}' } } }) })).toEqual(['answer', 'failed', expect.stringContaining('The system refuses the call')])
    const world = await openLedgerly(LEDGERLY)
    // that is about the connection and not about the map
    expect(said((await check(null, { connector: connectorTo(world.urls.ledgerly, 'another-key') })).looks, 'read/list-invoices')!.at(-1)).toEqual(['answer', 'not_run', 'The connection cannot be used (sign_in_needed). "try-read" shows why.'])
    expect(await answer({ inputs: { 'read/get-invoice': [{ invoiceId: 'inv-1' }, { invoiceId: 'inv-404' }] } })).toEqual(['answer', 'failed', expect.stringMatching(/^Input 2: The system refuses the call/)])
  })
  test('a template that no call can be made of, and an entry with a mistake', async () => {
    expect(await answer({ map: refund({ 'read/get-invoice': { call: { method: 'GET', path: '/invoices/{number}' } } }) })).toEqual(['answer', 'failed', expect.stringContaining('"number" is empty, and it is a part of the address.')])
    expect(await answer({ map: refund({ 'read/get-invoice': { input: 7 } }) })).toEqual(['read', 'failed', expect.stringContaining('input')])
    // the action that needs this read for its check cannot be used either
    expect(await answer({ map: refund({ 'read/get-invoice': { input: 7 } }) }, null, 'action/book-refund')).toEqual(['action', 'failed', expect.stringContaining('There is no read "get-invoice"')])
  })
  test('a place of the call that names a field which the input does not have', async () => {
    expect(await answer({ map: refund({ 'read/get-invoice': { call: { method: 'GET', path: '/invoices/{invoiceId}', query: { colour: '${input.colour}' } } } }) })).toEqual(['read', 'failed', expect.stringContaining('colour')])
  })
  test('a connection that is used with the access of a person is not called', async () => {
    const world = await openLedgerly(LEDGERLY)
    expect(said((await check(world, { connections: { ledgerly: { kind: 'http', access: 'person' } } })).looks, 'read/list-invoices')!.at(-1)).toEqual(['answer', 'not_run', 'This connection is used with the access of a person, and nobody is signed in here.'])
    expect(world.calls).toHaveLength(0)
  })
  test('an input that does not fit is a mistake of the input and not of the read', async () => {
    const [name, outcome, note] = await answer({ inputs: { 'read/get-invoice': [{ invoiceId: 7 }] } })
    expect([name, outcome]).toEqual(['answer', 'not_run'])
    expect(note).toContain('The input does not fit.')
  })
})

describe('what an answer says about the entry', () => {
  /** One read that lists invoices, on a system that answers with these. */
  const answered = async (outcomes: object[], more: object = {}) => {
    const connector = { kind: 'http', read: async () => outcomes.shift() } as unknown as ToolConnector
    const map: BusinessMap = { removed: [], entries: [entry('read', { ...reads.get('list-invoices')!, ...more } as EntryContent)] }
    return said((await check(null, { map, connector, inputs: { 'read/list-invoices': outcomes.map((_, index) => ({ customerId: `c${index}` })) } })).looks, 'read/list-invoices')!.at(-1)!
  }
  const done = (output: unknown) => ({ kind: 'done', output, version: null, at: '2026-12-25T00:00:00Z', notes: [], more: false })
  const FULL = done({ items: [{ id: 'inv-1', total: '1.00', currency: 'EUR', status: 'paid' }] })
  test('a refusal is a mistake of the entry, unless it is about the connection or no answer came', async () => {
    const outcomeOf = async (kind: string, code: string) => (await answered([{ kind, code, message: 'What the system says about Kim Example' }])).slice(1).join(': ')
    for (const code of ['not_found', 'refused', 'conflict', 'not_allowed']) expect(await outcomeOf('refused', code)).toBe(`failed: The system refuses the call (${code}). "try-read" shows its words.`)
    for (const code of ['sign_in_needed', 'no_login', 'no_server', 'session_over', 'other_version', 'too_many_rights', 'redirected']) expect(await outcomeOf('refused', code)).toBe(`not_run: The connection cannot be used (${code}). "try-read" shows why.`)
    for (const code of ['timeout', 'server_error', 'not_reachable']) expect(await outcomeOf('not_known', code)).toBe(`not_run: No answer came (${code}).`)
    for (const kind of ['refused', 'not_sent']) expect(await outcomeOf(kind, 'too_many_calls')).toBe('not_run: No answer came (too_many_calls).')
  })
  test('nothing at all shows no shape, and one full answer among empty ones does', async () => {
    const EMPTY = ['answer', 'not_run', 'The answer was empty, so nobody knows whether its shape is right.']
    const output = { type: 'object', nullable: true, properties: { items: { type: 'array', items: { type: 'string' } } } }
    for (const nothing of [null, {}, { items: [] }]) expect(await answered([done(nothing)], { output })).toEqual(EMPTY)
    expect(await answered([done({ items: [] }), FULL])).toEqual(['answer', 'passed'])
  })
})

describe('a system that does not answer', () => {
  test('nobody says that an entry is wrong, and after three of them nobody asks any more', async () => {
    const connector = connectorTo(`http://127.0.0.1:${await closedPort()}`)
    const read = connector.read.bind(connector)
    let asked = 0
    connector.read = async (call, signal) => { asked++; return await read(call, signal) }
    const map = refund()
    for (const id of ['a', 'b', 'c']) map.entries.push(entry('read', { ...reads.get('list-invoices')!, id, input: { type: 'object', properties: {} } } as EntryContent))
    const { looks } = await check(null, { map, inputs: {}, connector })
    const last = [...looks.values()].map(({ results }) => results.at(-1)!)
    expect(last.every(({ outcome }) => outcome === 'not_run')).toBe(true)
    expect(asked).toBe(3)
    expect(said(looks, 'read/a')!.at(-1)![2]).toMatch(/^No answer came \([a-z_]+\)\.$/)
    expect(said(looks, 'read/get-invoice')!.at(-1)![2]).toBe('The system behind "ledgerly" did not answer 3 times in a row, so nobody asked again.')
  })
  test('one that comes back is asked again: only three in a row count', async () => {
    let call = 0
    const map: BusinessMap = { removed: [], entries: ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => entry('read', { ...reads.get('list-invoices')!, id, input: { type: 'object', properties: {} } } as EntryContent)) }
    const connector = { kind: 'http', read: async () => (++call === 3 ? { kind: 'done', output: { items: [{ id: 'inv-1', total: '1.00', currency: 'EUR', status: 'paid' }] }, version: null, at: '2026-12-25T00:00:00Z', notes: [], more: false } : { kind: 'not_known', code: 'timeout', message: 'nothing' }) } as unknown as ToolConnector
    const { looks } = await check(null, { map, inputs: {}, connector })
    expect([...looks.values()].map(({ results }) => results.at(-1)!.outcome)).toEqual(['not_run', 'not_run', 'passed', 'not_run', 'not_run', 'not_run'])
    expect(call).toBe(6)
    // also when a read has several inputs, and the first of them gets no answer
    call = 3
    const some = [{ customerId: 'a' }, { customerId: 'b' }]
    const several = await check(null, { map: { removed: [], entries: map.entries.map(({ content }) => entry('read', { ...content, input: reads.get('list-invoices')!.input } as EntryContent)) }, inputs: Object.fromEntries(map.entries.map(({ content }) => [`read/${content.id}`, some])), connector })
    expect([call, said(several.looks, 'read/a')!.at(-1)![2], said(several.looks, 'read/d')!.at(-1)![2]]).toEqual([6, 'Input 1: No answer came (timeout).', expect.stringContaining('so nobody asked again')])
  })
  test('somebody stops it: the rest gets no result', async () => {
    const stop = new AbortController()
    stop.abort()
    const world = await openLedgerly(LEDGERLY)
    expect((await check(world, { signal: stop.signal })).looks.size).toBe(0)
    expect(world.calls).toHaveLength(0)
  })
})

describe('inputs out of answers', () => {
  const records = (values: JsonObject[]) => new Map([['invoice', [{ read: 'list', fields: ['id'], records: values }]]])
  const keys = new Map([['invoice', ['id']], ['line', ['invoice', 'number']]])
  const needs = (name: string, more: { object?: string; also?: string } = {}) => ({ input: { type: 'object', properties: { [name]: { type: 'string' }, ...(more.also ? { [more.also]: { type: 'string' } } : {}) }, required: [name, ...(more.also ? [more.also] : [])] } as never, ...(more.object === undefined ? {} : { object: more.object }) })
  const names = (read: Parameters<typeof inputsFrom>[0]) => inputsFrom(read, records([{ id: 'a' }, { id: 'a' }, { id: 'b' }, { id: null }, { id: 7 }, { total: '1.00' }]), keys)?.inputs ?? null
  test('the key of an object is known by its name', () => {
    expect(names(needs('invoiceId'))).toEqual([{ invoiceId: 'a' }, { invoiceId: 'b' }])
    expect(names(needs('invoice_id'))).toHaveLength(2)
    expect(names(needs('invoice'))).toHaveLength(2)
    // "id" alone is only the one of the read's own object
    expect(names(needs('id', { object: 'invoice' }))).toHaveLength(2)
    expect(names(needs('id'))).toBeNull()
    expect(names(needs('id', { object: 'line' }))).toBeNull()
    expect(names(needs('customerId'))).toBeNull()
    // nobody asks for the record without a key, also when the read would take that
    const nullable = { input: { type: 'object', properties: { invoiceId: { type: 'string', nullable: true } }, required: ['invoiceId'] } as never }
    expect(names(nullable)).toHaveLength(2)
    expect(names(needs('invoiceId', { also: 'year' }))).toBeNull()
    // one part of a key of two finds more than one
    expect(inputsFrom(needs('line'), new Map([['line', [{ read: 'list', fields: ['invoice', 'number'], records: [{ invoice: 'a', number: 1 }] }]]]), keys)).toBeNull()
  })
  test('an answer that was asked for with the key of another one gives the next key, in whatever order the reads stand', async () => {
    const object = (id: string) => entry('object', { ...objects.get('invoice')!, id, title: id, key: ['id'], fields: { id: { type: 'string' } } } as EntryContent)
    const one = (id: string, about: string, needed?: string) => entry('read', {
      ...reads.get('list-invoices')!, id, object: about, call: { method: 'GET', path: `/${id}` },
      input: { type: 'object', properties: needed ? { [needed]: { type: 'string' } } : {}, ...(needed ? { required: [needed] } : {}) },
      output: { type: 'object', properties: { id: { type: 'string' } } },
    } as unknown as EntryContent)
    const map: BusinessMap = { removed: [], entries: [one('get-c', 'c', 'bId'), one('get-b', 'b', 'aId'), one('get-a', 'a'), object('a'), object('b'), object('c')] }
    const asked: unknown[] = []
    const connector = { kind: 'http', read: async (call: { input: JsonObject }) => { asked.push(call.input); return { kind: 'done', output: { id: `id-${asked.length}` }, version: null, at: '2026-12-25T00:00:00Z', notes: [], more: false } } } as unknown as ToolConnector
    const { looks } = await check(null, { map, inputs: {}, connector })
    expect(asked).toEqual([{}, { aId: 'id-1' }, { bId: 'id-2' }])
    expect([...looks.values()].flatMap(({ results }) => results.map(({ outcome }) => outcome))).toEqual(Array.from({ length: 6 }, () => 'passed' as const))
  })
  test(`at most ${INPUTS} are tried`, async () => {
    const invoices = Array.from({ length: INPUTS + 5 }, (_, index) => ({ ...LEDGERLY.invoices[0]!, id: `inv-${index + 1}` }))
    const world = await openLedgerly({ ...LEDGERLY, invoices })
    const { looks } = await check(world, { only: ({ kind }) => kind === 'read' })
    expect(said(looks, 'read/get-invoice')!.at(-1)![2]).toBe(`Called ${INPUTS} times, for what other reads say about "invoice".`)
  })
})

/** Which of the recorded answers a call gets (QUA-3): by what was asked, by what was done before it, and by how long the test has waited. */
import { describe, expect, test } from 'bun:test'
import { type AgentPackage, type Recorded, RecordedSchema } from '@nexgile/agent-spec/schema'
import type { JsonObject } from '../../contracts/index.ts'
import { askableFor, askedOperation, asksOf } from '../../gateway/asked.ts'
import { figureMap } from '../../testing/figures.ts'
import { recordedConnections, RecordedSystems, withRecordedSystems } from '../recorded.ts'

const text = { type: 'string' } as const
const amount = { type: 'string', format: 'decimal', currency: 'EUR', sent_as: 'number' } as const
const object = (properties: object, required: string[] = []) => ({ type: 'object', properties, required })
const pkg = {
  manifest: { name: 'refund' }, agents: {}, workflows: {}, rules: {}, tests: {}, documents: {},
  connections: { connections: { ledger: { kind: 'app', app: 'made-up', access: 'person' }, post: { kind: 'mcp', access: 'itself' }, handbook: { kind: 'documents', access: 'itself' }, base: { kind: 'knowledge', access: 'itself', base: 'b' }, library: { kind: 'sharepoint', access: 'person' } } },
  reads: {
    invoice: { id: 'invoice', connection: 'ledger', call: { action: 'get-invoice' }, input: object({ id: text, total: amount }), output: object({ status: text, total: amount }) },
    letters: { id: 'letters', connection: 'post', call: { tool: 'letters', digest: 'x' }, input: object({ of: text }), output: { type: 'array', items: text } },
    find: { id: 'find', connection: 'handbook', call: { search: '${input.q}' }, input: object({ q: text }), output: object({}) },
  },
  actions: {
    book: { id: 'book', connection: 'ledger', call: { action: 'book' }, input: object({ id: text, amount }), output: object({ number: text, amount }, ['number', 'amount']), check: { read: 'invoice', expect: "${output.status} == 'paid'" } },
    send: { id: 'send', connection: 'post', call: { tool: 'send', digest: 'x' }, input: object({ text }), check: { read: 'letters', expect: 'true' } },
  },
} as unknown as AgentPackage

let now = 0
const HOUR = 3_600_000
function systems(...recorded: Recorded[]): RecordedSystems {
  now = Date.parse('2027-03-01T08:00:00Z')
  const all = new RecordedSystems(pkg, { recorded: recorded.map((one) => RecordedSchema.parse(one)) }, () => new Date(now))
  all.begin()
  return all
}
const read = (all: RecordedSystems, id: string, input: JsonObject = {}) => {
  const said = all.call({ recorded_tool: `read:${id}` }, input)
  return said.kind === 'done' ? said.output : `${said.kind} ${said.code}`
}
const act = (all: RecordedSystems, id: string, input: JsonObject = {}) => {
  const said = all.call({ recorded_tool: `action:${id}` }, input)
  return said.kind === 'done' ? said.output : `${said.kind} ${said.code}`
}
const status = (word: string, more: Partial<Recorded> = {}): Recorded => ({ read: 'invoice', with: { id: 'i-1' }, gave: { status: word }, ...more })

describe('the answer to a read', () => {
  test('fits what was asked, and an amount is compared as the system gets it', () => {
    const all = systems({ read: 'invoice', with: { id: 'i-1', total: '5.00' }, gave: 'both' }, { read: 'invoice', with: { id: 'i-1' }, gave: 'one' }, { read: 'invoice', gave: 'any' })
    expect([read(all, 'invoice', { id: 'i-1', total: 5 }), read(all, 'invoice', { id: 'i-1', total: 6 }), read(all, 'invoice', { id: 'i-2' }), read(all, 'invoice')]).toEqual(['both', 'one', 'any', 'any'])
    expect(all.notes).toEqual([])
  })
  test('that nobody recorded is refused, and the test hears of it once', () => {
    const all = systems(status('open'))
    expect([read(all, 'invoice', { id: 'i-2' }), read(all, 'invoice', { id: 'i-2' }), read(all, 'letters')]).toEqual(['refused not_recorded', 'refused not_recorded', 'refused not_recorded'])
    expect(all.notes).toEqual([
      'The read "invoice" was asked with {"id":"i-2"}, and no answer to it is recorded. Add it to "recorded", or leave out what does not matter in "with" of an answer that is there.',
      'The read "letters" was asked with {}, and no answer to it is recorded. Add it to "recorded", or leave out what does not matter in "with" of an answer that is there.',
    ])
    expect(all.notes[0]!.length).toBeLessThan(400)
  })
  test('is the no that the system said', () => {
    expect(read(systems({ read: 'invoice', refused: { code: 'not_found', message: 'There is none.' } }), 'invoice')).toBe('refused not_found')
  })
  test('nothing found is an answer', () => {
    expect(read(systems({ read: 'letters', gave: null }), 'letters')).toBe(null)
  })
  test('changes with the action that stood before it, and not with one of another system', () => {
    const all = systems(status('open'), { action: 'send' }, { action: 'book' }, status('paid'))
    const seen = [read(all, 'invoice', { id: 'i-1' })]
    act(all, 'send')
    seen.push(read(all, 'invoice', { id: 'i-1' }))
    act(all, 'book')
    seen.push(read(all, 'invoice', { id: 'i-1' }))
    expect(seen).toEqual([{ status: 'open' }, { status: 'open' }, { status: 'paid' }])
  })
  test('does not change with an action that the system refused then', () => {
    const all = systems(status('open'), { action: 'book', with: { id: 'i-9' }, refused: { code: 'x', message: 'No.' } }, { action: 'book' }, status('paid'))
    expect(act(all, 'book', { id: 'i-9' })).toBe('refused x')
    expect(read(all, 'invoice', { id: 'i-1' })).toEqual({ status: 'open' })
  })
  test('changes with the time that a person took', () => {
    const all = systems(status('open'), status('cancelled', { after: '3h' }))
    expect(read(all, 'invoice', { id: 'i-1' })).toEqual({ status: 'open' })
    now += 3 * HOUR - 1
    expect(read(all, 'invoice', { id: 'i-1' })).toEqual({ status: 'open' })
    now += 1
    expect(read(all, 'invoice', { id: 'i-1' })).toEqual({ status: 'cancelled' })
  })
  test('of whoever asked again and again is the next one each time, and the last one stays', () => {
    const all = systems(status('waits'), status('waits too'), status('ready'))
    expect(Array.from({ length: 5 }, () => read(all, 'invoice', { id: 'i-1' }))).toEqual(['waits', 'waits too', 'ready', 'ready', 'ready'].map((word) => ({ status: word })))
  })
  test('of a later moment begins with the first one of it', () => {
    const all = systems(status('a'), { action: 'book' }, status('b'), status('c'))
    act(all, 'book')
    expect([read(all, 'invoice', { id: 'i-1' }), read(all, 'invoice', { id: 'i-1' })]).toEqual([{ status: 'b' }, { status: 'c' }])
  })
  test('is the nearest one when the release asks before it does what was done then', () => {
    expect(read(systems({ action: 'book' }, status('paid')), 'invoice', { id: 'i-1' })).toEqual({ status: 'paid' })
  })
})

describe('the answer to an action', () => {
  const booked: Recorded = { action: 'book', with: { id: 'i-1', amount: '900.00' }, gave: { number: 'r-1', amount: '900.00' } }
  test('is the recorded one, and nothing when the system gave nothing', () => {
    const all = systems(booked, { action: 'send' })
    expect([act(all, 'book', { id: 'i-1', amount: 900 }), act(all, 'send', { text: 'Hello' })]).toEqual([{ number: 'r-1', amount: '900.00' }, null])
    expect(all.notes).toEqual([])
  })
  test('of another decision says again what it was given now', () => {
    expect(act(systems(booked), 'book', { id: 'i-1', amount: '90.00' })).toEqual({ number: 'r-1', amount: '90.00' })
  })
  test('that never happened then is made up, and the test hears of it', () => {
    const all = systems(status('open'))
    const made = act(all, 'book', { id: 'i-1', amount: '90.00' }) as JsonObject
    expect(Object.keys(made)).toEqual(['number', 'amount'])
    expect(act(all, 'send', { text: 'a'.repeat(1_000) })).toBe(null)
    expect(all.notes[0]).toBe('The action "book" was done with {"id":"i-1","amount":"90.00"}, and nothing is recorded of it. What it gave back is made up.')
    expect(all.notes[1]!.length).toBeLessThan(450)
  })
  test('that the system refused then is no answer to another decision', () => {
    const all = systems({ ...booked, gave: undefined, refused: { code: 'too_much', message: 'No.' } } as Recorded)
    expect(act(all, 'book', { id: 'i-1', amount: 900 })).toBe('refused too_much')
    expect(Object.keys(act(all, 'book', { id: 'i-1', amount: '90.00' }) as JsonObject)).toEqual(['number', 'amount'])
  })
})

test('a function of a worker gives what it gave then', () => {
  const all = systems({ function: 'acme.check', with: { id: 'i-1' }, gave: 4 }, { function: 'acme.check', with: { id: 'i-2' }, refused: { code: 'x', message: 'No.' } })
  expect([all.function('acme.check', { id: 'i-1' }), all.function('acme.check', { id: 'i-2' }), all.function('acme.other', {})]).toEqual([
    { kind: 'done', output: 4 }, { kind: 'failed', code: 'x', message: 'No.' }, { kind: 'failed', code: 'not_recorded', message: 'No answer to this is there.' },
  ])
  expect(all.notes).toEqual([expect.stringContaining('The function "acme.other" was asked with {}')])
})

test('the test itself looks into the same answers, in the shape of the read, and into its documents as always', () => {
  const all = systems({ read: 'invoice', with: { total: '5.00' }, gave: { status: 'paid', colour: 'red' } })
  expect(all.look('invoice', { total: '5.00' })).toMatchObject({ kind: 'done', output: { status: 'paid' } })
  expect(all.look('invoice', { total: '5.00' })).not.toHaveProperty('output.colour')
  expect(all.look('invoice', { total: '6.00' })).toMatchObject({ kind: 'refused', code: 'not_recorded' })
  expect(all.look('find', { q: 'a' })).toBe(null)
})

describe('the package that such a test runs', () => {
  const inTest = withRecordedSystems(pkg, { recorded: [] })
  test('reaches no system, and its documents stay where they are', () => {
    expect(recordedConnections(pkg, {})).toEqual([])
    expect(recordedConnections(pkg, { recorded: [] })).toEqual(['ledger', 'post'])
    const { connections } = inTest.connections!
    expect(Object.entries(connections).map(([name, { kind, access, app }]) => [name, kind, access, app])).toEqual([['ledger', 'http', 'person', undefined], ['post', 'http', 'itself', undefined], ['handbook', 'documents', 'itself', undefined], ['base', 'knowledge', 'itself', undefined], ['library', 'sharepoint', 'person', undefined]])
    expect([inTest.reads.invoice!.call, inTest.reads.find!.call, inTest.actions.book!.call]).toEqual([{ action: 'get-invoice', recorded_tool: 'read:invoice' }, { search: '${input.q}' }, { action: 'book', recorded_tool: 'action:book' }] as never)
    expect([RecordedSystems.isOne(inTest.reads.invoice!.call as never), RecordedSystems.isOne(inTest.reads.find!.call as never)]).toEqual([true, false])
  })
  test('a question in plain language still says its tables, and the call of it says whose answer is wanted', () => {
    const { reads: { 'ask-figures': ask }, objects, links, numbers, examples } = withRecordedSystems(figureMap(), { recorded: [] })
    const asks = asksOf(ask!, { objects, links, numbers, examples }, (kind, id) => ({ entry: `${kind}/${id}` }) as never)!
    expect(asks.ids).toContain('order')
    const made = askedOperation(asks, askableFor(asks, new Set(), ['finance-lead'], '2027-06-01'), { true: 'select count(*) from order', shown: 'select count(*) from order' }, { id: 'mia', email: null, roles: ['finance-lead'] }, () => '2027-06-01')
    expect(made.ok && RecordedSystems.isOne(made.operation as never)).toBe(true)
    // and outside of a test nothing stands there
    expect(asksOf(figureMap().reads['ask-figures']!, { objects, links, numbers, examples }, () => ({}) as never)!.others).toEqual({})
  })
  test('has a proof for each action, also when a read has the same name already', () => {
    expect(inTest.actions.book!.check).toEqual({ read: 'book-is-recorded', expect: '${output.is_done}' })
    expect(inTest.reads['book-is-recorded']).toMatchObject({ id: 'book-is-recorded', connection: 'ledger' })
    expect(systems().call(inTest.reads['book-is-recorded']!.call as never, {})).toMatchObject({ kind: 'done', output: { is_done: true } })
    const long = 'b'.repeat(64)
    const taken = withRecordedSystems({ ...pkg, reads: { ...pkg.reads, 'book-is-recorded': pkg.reads.invoice!, [`${'b'.repeat(52)}-is-recorded`]: pkg.reads.invoice! }, actions: { ...pkg.actions, [long]: { ...pkg.actions.book!, id: long } } }, { recorded: [] })
    const names = Object.values(taken.actions).map(({ check }) => check.read)
    expect([new Set(names).size, names.every((name) => name.length <= 64 && taken.reads[name]!.id === name)]).toEqual([3, true])
    // the package itself is as it was
    expect(pkg.actions.book!.check.read).toBe('invoice')
  })
})

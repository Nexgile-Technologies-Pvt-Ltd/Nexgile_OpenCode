/**
 * The business system says "done", and something else stands there than what was sent (#2215): it has cut the subject after 40 letters, kept an amount without its cents, or made
 * the 14th of the 15th. The gateway holds what its check has read against what was sent: the agent hears it, a person looks when it is about money, a day or a number, and the next
 * time it is known before.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { Action, Read } from '@nexgile/agent-spec/schema'
import type { ActionRequest, ActionResult, ApprovalRequest, JsonObject, RunScope, ToolCall, ToolOutcome } from '../../contracts/index.ts'
import { shownText } from '../../people/shown.ts'
import { endOtherwise, listOtherwise, type OtherwiseRow } from '../../store/index.ts'
import { KeptBefore, KNOWN_FOR_MS } from '../kept-before.ts'
import { Refused } from '../refused.ts'
import { refundsPackage } from './package.ts'
import { codeOf, type GatewayWorld, gatewayWorld } from './world.ts'

const stands = { state: 'approved', source: { kind: 'person', ref: 'Cora' }, owner: 'role:finance-head', valid: { from: '2026-01-01', until: null } } as const
const text = { type: 'string', minLength: 1, maxLength: 2000 } as const
const euros = { type: 'string', format: 'decimal', currency: 'EUR' } as const
const day = { type: 'string', format: 'date' } as const
const FIELDS = { subject: text, name: text, amount: euros, due: day, account: text } as const

let w: GatewayWorld
let count = 0
const orders = new Map<string, JsonObject>()
/** What the system makes of what it gets. */
let keeps: (fields: JsonObject) => JsonObject = (fields) => fields
/** The answer to the next call is lost on its way. */
let losesAnswer = false
/** How often the read shows it. */
let times = 1

beforeAll(async () => {
  w = await gatewayWorld()
  const { finance } = w
  const done = (output: JsonObject): ToolOutcome => ({ kind: 'done', output: structuredClone(output), at: '2027-01-04T09:00:00.000Z', version: null, more: false, notes: [] })
  finance.read = async (call: ToolCall) => {
    finance.reads.push(call)
    return done(orders.get(String(call.input.number)) ?? { state: 'unknown', times: 0 })
  }
  finance.write = async (call: ToolCall) => {
    finance.writes.push(call)
    const { number, ...fields } = call.input
    orders.set(String(number), { ...orders.get(String(number)), ...keeps(fields), state: 'open', times })
    if (!losesAnswer) return done({})
    losesAnswer = false
    return { kind: 'not_known', code: 'connection_closed', message: 'The connection was closed.' }
  }
}, 60_000)
afterAll(() => w.drop())
beforeEach(async () => {
  keeps = (fields) => fields
  losesAnswer = false
  times = 1
  use()
  await w.people.sql`delete from kept_otherwise`
  await w.people.sql`update action_attempts set noted_by = 'otto', noted_at = now() where contradiction is not null and noted_by is null`
  w.people.clock.forward(60_000)
  w.finance.writes.length = 0
})

/** The package with an order that one action makes. `check`: what it says about it beside the usual. */
function use(check: object = {}, more: object = {}, read: object = {}): void {
  const pkg = refundsPackage()
  pkg.actions['make-order'] = {
    id: 'make-order', title: 'Make an order', object: 'invoice', connection: 'ledgerly', call: { method: 'POST', path: '/orders' }, input: { type: 'object', properties: { number: text, ...FIELDS }, required: ['number'] },
    effect: 'final', undo: null, key: ['${input.number}'], key_sent_as: 'none', check: { read: 'get-order', expect: "${output.state} == 'open'", times: '${output.times}', ...check }, limit: { max: 'none', reason: 'A test.' },
    approval: { when: 'never', reason: 'A test.' }, ...stands, ...more,
  } as unknown as Action
  pkg.reads['get-order'] = {
    id: 'get-order', title: 'Read an order', object: 'invoice', connection: 'ledgerly', call: { method: 'GET', path: '/orders/one' }, input: { type: 'object', properties: { number: text }, required: ['number'] },
    output: { type: 'object', properties: { ...Object.fromEntries(Object.entries(FIELDS).map(([name, one]) => [name, { ...one, minLength: undefined, nullable: true }])), state: { type: 'string' }, times: { type: 'integer' }, ...read } }, max_rows: 1, ...stands,
  } as unknown as Read
  for (const agent of ['refund-agent', 'second-agent']) pkg.agents[agent]!.tools.push('action:make-order' as never)
  pkg.workflows.refund!.steps.push({ id: 'make-order', title: 'Make an order', kind: 'action', action: 'make-order', with: {} } as never)
  w.package = pkg
  w.active = () => pkg
  w.restart()
}

let nth = 0
const order = (scope: RunScope, input: JsonObject, more: Partial<ActionRequest> = {}): ActionRequest =>
  ({ scope, requestKey: `work/${++nth}`, tool: { kind: 'action', id: 'make-order' }, input: { number: `A-${++count}`, ...input }, agentId: 'refund-agent', forPerson: null, observationIds: [], ...more })
const act = (one: ActionRequest): Promise<ActionResult> => w.gateway.act(one)
async function done(one: ActionRequest): Promise<Extract<ActionResult, { kind: 'done' }>> {
  const result = await act(one)
  if (result.kind !== 'done') throw new Error(JSON.stringify(result))
  return result
}
const inCase = (): Promise<RunScope> => w.newRun(undefined, 'workflow')
const known = async (): Promise<OtherwiseRow[]> => (await w.people.t.store.inArea('finance', (tx) => listOtherwise(tx, 50), 'test')).rows
const ends = async (scope: RunScope): Promise<JsonObject[]> => (await w.events(scope.runId)).filter(({ type }) => type === 'action.done') as unknown as JsonObject[]
const LONG = 'The pump of hall 2 leaks since Monday, please send somebody'
const cutAt = (most: number) => (fields: JsonObject): JsonObject => ({ ...fields, ...(typeof fields.subject === 'string' && { subject: fields.subject.slice(0, most) }) })

describe('something else stands there', () => {
  test('a cut text: the agent hears it, the record says it without a word of the text, and nobody else is asked', async () => {
    keeps = cutAt(40)
    const scope = await inCase()
    const result = await done(order(scope, { subject: LONG }))
    expect(result.notes).toEqual(['It was done, and something else stands there than what was sent: of "subject" it has kept the first 40 characters only. Say what stands there, and not what was sent. Put it right when you can.'])
    expect(await ends(scope)).toMatchObject([{ v: 8, notes: [], otherwise: [{ field: 'subject', how: 'cut', by: 40, isForPerson: false }] }])
    expect(JSON.stringify((await ends(scope))[0]!.otherwise)).not.toContain('pump')
    expect(await w.ledger.loud('finance')).toEqual([])
    expect(await known()).toMatchObject([{ package: 'refunds', action: 'make-order', connection: 'ledgerly', field: 'subject', how: 'cut', by: 40, times: 1, lastRun: scope.runId, lastAttempt: result.receipt, overAt: null }])
  })

  test('about money and a day a person looks: it is done all the same, and counts once', async () => {
    keeps = (fields) => ({ ...fields, amount: '1250', due: '2027-02-14' })
    const scope = await inCase()
    const result = await done(order(scope, { amount: '1250.49', due: '2027-02-15', subject: 'Short' }))
    expect(result.notes![0]).toContain('"amount" is rounded; "due" is a day earlier')
    const [loud, ...more] = await w.ledger.loud('finance')
    expect(more).toEqual([])
    expect(loud).toMatchObject({ attemptId: result.receipt, state: 'done', contradiction: { kind: 'kept_otherwise', times: 1, message: 'It was done, and something else stands there than what was sent, in "amount", "due".' }, otherwise: [{ field: 'amount', how: 'rounded', now: '1250' }, { field: 'due', how: 'day', by: -1, now: '2027-02-14' }] })
    expect(await w.ledger.forPeople('finance')).toBe(1)
    expect(await w.ledger.noted('finance', result.receipt, 'otto')).toBe(true)
    expect(await w.ledger.loud('finance')).toEqual([])
  })

  test('what stands there as it was sent says nothing, and the record stays as it was', async () => {
    const scope = await inCase()
    expect((await done(order(scope, { amount: '1250.49', due: '2027-02-15', subject: LONG, account: '0012345', name: 'Jürgen Example' }))).notes ?? []).toEqual([])
    expect(await ends(scope)).toMatchObject([{ v: 7 }])
    expect(await known()).toEqual([])
  })

  test('also when the answer got lost and the look alone shows that it is done', async () => {
    keeps = (fields) => ({ ...fields, name: 'J?rgen Example' })
    losesAnswer = true
    const scope = await inCase()
    expect((await done(order(scope, { name: 'Jürgen Example' }))).notes![0]).toContain('letters of "name" were lost or became others, such as ä or é')
    expect(await known()).toMatchObject([{ field: 'name', how: 'letters', by: null }])
  })

  test('another request for the same work hears it too', async () => {
    keeps = cutAt(20)
    const first = order(await inCase(), { subject: LONG })
    await done(first)
    const second = await inCase()
    const result = await done({ ...first, scope: second, requestKey: `work/${++nth}`, agentId: 'second-agent' })
    expect(result.notes![0]).toContain('of "subject" it has kept the first 20 characters only')
    expect(await ends(second)).toMatchObject([{ v: 8, before: true, otherwise: [{ field: 'subject' }] }])
    // it was done once, and is counted once
    expect(await known()).toMatchObject([{ times: 1 }])
  })

  test('twice is louder than otherwise', async () => {
    keeps = (fields) => ({ ...fields, amount: '100000' })
    times = 2
    await done(order(await inCase(), { amount: '1000.00' }))
    expect(await w.ledger.loud('finance')).toMatchObject([{ contradiction: { kind: 'more_than_once', times: 2 }, otherwise: [{ field: 'amount', how: 'larger', by: 100 }] }])
  })

  test('a check that compares the field itself cannot see it: a person is asked as before, and reads why', async () => {
    use({ expect: '${output.amount} == ${input.amount}' })
    keeps = (fields) => ({ ...fields, amount: '1250' })
    const scope = await inCase()
    const result = await act(order(scope, { amount: '1250.49' }))
    expect(result.kind).toBe('unknown')
    const [unknown] = await w.ledger.unknown('finance')
    expect(unknown).toMatchObject({ state: 'unknown', problem: { code: 'not_shown' }, otherwise: [{ field: 'amount', how: 'rounded' }] })
    expect(unknown!.problem!.message).toContain('What it shows looks like a mistake on the way: "amount" is rounded.')
    expect(await known()).toMatchObject([{ field: 'amount', how: 'rounded', times: 1 }])
    await w.ledger.settle('finance', unknown!.attemptId, { state: 'done', output: null }, { actor: { kind: 'person', id: 'otto' }, saw: 'the list of orders' })
  })

  test('a person who reads with their own access: nobody else sees what stands there', async () => {
    keeps = cutAt(20)
    const { receipt } = await done(order(await inCase(), { subject: LONG }))
    expect((await w.ledger.get('finance', receipt))!.otherwise).toMatchObject([{ now: LONG.slice(0, 20) }])
  })

  test('what stands there is gone with the values of the run, and how often it happened stays', async () => {
    keeps = cutAt(20)
    const scope = await inCase()
    const { receipt } = await done(order(scope, { subject: LONG }))
    await w.people.sql`select set_config('agent_runtime.area_id', '*', true), empty_run_values('finance', array[${scope.runId}::text])`
    expect((await w.ledger.get('finance', receipt))!.otherwise).toEqual([])
    expect(await known()).toHaveLength(1)
  })
})

describe('what the package says', () => {
  test('a field under another name that has to be the same', async () => {
    use({ same: { subject: '${output.title}' } }, {}, { title: text })
    keeps = ({ subject }) => ({ title: `Order: ${String(subject)}` })
    expect((await done(order(await inCase(), { subject: LONG }))).notes![0]).toContain('"subject" says something else')
    keeps = ({ subject }) => ({ title: subject! })
    expect((await done(order(await inCase(), { subject: LONG }))).notes ?? []).toEqual([])
  })
  test('one that may differ: nobody hears of it', async () => {
    use({ may_differ: { amount: 'The read shows the amount of the whole order.' } })
    keeps = (fields) => ({ ...fields, amount: '100000' })
    expect((await done(order(await inCase(), { amount: '1000.00' }))).notes ?? []).toEqual([])
    expect(await w.ledger.loud('finance')).toEqual([])
    expect(await known()).toEqual([])
  })
})

describe('before the next one', () => {
  test('an agent hears that its text would be cut, writes a shorter one, and that one goes out', async () => {
    keeps = cutAt(40)
    await done(order(await inCase(), { subject: LONG }))
    const scope = await inCase()
    const first = await act(order(scope, { subject: `${LONG} today` }))
    expect(codeOf(first)).toBe('refused would_be_cut')
    expect((first as { message: string }).message).toMatch(/^This system keeps only the first 40 characters of "subject", as it showed on \d{4}-\d\d-\d\d, and yours has 65\. Nothing has happened\./)
    expect(w.finance.writes).toHaveLength(1)
    expect((await done(order(scope, { subject: 'Pump of hall 2 leaks: send somebody' }))).notes ?? []).toEqual([])
    expect(w.finance.writes).toHaveLength(2)
  })

  test('who asks for the same once more gets it as it is, also when the first one came back after a restart', async () => {
    keeps = cutAt(40)
    await done(order(await inCase(), { subject: LONG }))
    const scope = await inCase()
    const first = order(scope, { subject: LONG })
    expect(codeOf(await act(first))).toBe('refused would_be_cut')
    w.restart()
    expect(codeOf(await act(first))).toBe('refused would_be_cut')
    const again = { ...first, requestKey: `work/${++nth}` }
    expect((await done(again)).notes![0]).toContain('the first 40 characters only')
    // and what is done is not refused when the same request comes back
    w.restart()
    expect((await done(again)).receipt).toBeTruthy()
    expect(w.finance.writes).toHaveLength(2)
    expect(await known()).toMatchObject([{ times: 2 }])
  })

  test('with something else that is odd, it hears both in one answer, and the same once more is taken as it is', async () => {
    keeps = cutAt(40)
    await done(order(await inCase(), { subject: LONG }))
    const { theirLanguage } = w.parts
    let isSaid = false
    w.parts.theirLanguage = { look: async () => {
      if (isSaid) return []
      isSaid = true
      throw new Refused('other_language', 'It is in German. Nothing has happened. Write it in English.')
    } }
    try {
      const scope = await inCase()
      const first = await act(order(scope, { subject: LONG }))
      expect(codeOf(first)).toBe('refused other_language')
      const { message, details } = first as { message: string; details?: JsonObject }
      expect(message).toMatch(/^2 things are odd about this.+\n1\. It is in German\. Write it in English\.\n2\. This system keeps only the first 40 characters of "subject"/s)
      expect(message.match(/Nothing has happened/g)).toHaveLength(1)
      if (details) expect(details).toMatchObject({ also: [{ code: 'would_be_cut', details: { action: 'make-order', fields: ['subject'] } }] })
      expect((await done(order(scope, { subject: LONG }))).notes![0]).toContain('the first 40 characters only')
    } finally {
      w.parts.theirLanguage = theirLanguage
    }
  })

  test('a step of a workflow has nobody who could write it shorter: it goes out, and it is noted', async () => {
    keeps = cutAt(40)
    await done(order(await inCase(), { subject: LONG }))
    expect((await done(order(await inCase(), { subject: LONG }, { agentId: null, requestKey: `make-order#${++nth}` }))).notes![0]).toContain('the first 40 characters only')
  })

  test('whoever says yes reads what the system makes of it', async () => {
    keeps = (fields) => ({ ...cutAt(40)(fields), due: '2027-02-14' })
    await done(order(await inCase(), { subject: LONG, due: '2027-02-15', name: 'Short' }))
    use({}, { approval: { when: 'always', by: 'role:finance-head', deadline: '48h', stand_in: 'role:finance-lead' } })
    const scope = await inCase()
    const input = { subject: LONG, due: '2027-02-15' }
    expect(codeOf(await act(order(scope, input)))).toBe('refused would_be_cut')
    const again = order(scope, input)
    const waiting = await act(again)
    expect(waiting.kind).toBe('waiting')
    const { approvalId } = waiting as { approvalId: string }
    const { request } = (await w.people.approvals.get('finance', approvalId))! as { request: ApprovalRequest }
    expect(request.keepsOtherwise).toMatchObject([{ field: 'due', how: 'day', by: -1, times: 1 }, { field: 'subject', how: 'cut', by: 40, times: 1 }])
    const shown = shownText(request)
    expect(shown).toContain('Its system keeps it otherwise: subject ends after 40 letters: “…The pump of hall 2 leaks since Monday, p”, as it did 1 time, the last one at ')
    expect(shown).toContain('due becomes another day')
    const given = await w.people.approvals.decide({ areaId: 'finance', approvalId, person: 'cora', answer: 'yes', reason: null })
    expect(given.kind).toBe('taken')
    expect((await done({ ...again, approvalId })).notes![0]).toContain('"due" is a day earlier')
  })

  test('the system takes more one day: a longer text that stands there whole ends it', async () => {
    keeps = cutAt(40)
    await done(order(await inCase(), { subject: LONG }))
    keeps = (fields) => fields
    const scope = await inCase()
    await act(order(scope, { subject: LONG }))
    await done(order(scope, { subject: LONG }))
    expect((await known())[0]!.overAt).not.toBeNull()
    expect(codeOf(await act(order(await inCase(), { subject: LONG })))).toBe('done')
  })

  test('after 90 days a longer text goes out once more, and the system shows whether it still cuts it', async () => {
    keeps = cutAt(40)
    await done(order(await inCase(), { subject: LONG }))
    w.people.clock.forward(KNOWN_FOR_MS + 60_000)
    expect((await done(order(await inCase(), { subject: LONG }))).notes![0]).toContain('the first 40 characters only')
    expect(codeOf(await act(order(await inCase(), { subject: LONG })))).toBe('refused would_be_cut')
  })

  test('a person says that it is put right: from then on nobody is told, until it happens again', async () => {
    keeps = cutAt(40)
    await done(order(await inCase(), { subject: LONG }))
    const [row] = await known()
    expect(await w.people.t.store.inArea('finance', (tx) => endOtherwise(tx, row!.id, 'otto', w.people.clock.now()), 'test')).toBe(true)
    expect(await w.people.t.store.inArea('finance', (tx) => endOtherwise(tx, row!.id, 'otto', w.people.clock.now()), 'test')).toBe(false)
    w.people.clock.forward(60_000)
    expect(codeOf(await act(order(await inCase(), { subject: LONG })))).toBe('done')
    expect(await known()).toMatchObject([{ times: 2, overAt: null, overBy: null }])
  })

  test('another action, another connection and another area know nothing of it', async () => {
    keeps = cutAt(40)
    await done(order(await inCase(), { subject: LONG }))
    const before = new KeptBefore({ store: w.people.t.store, keys: w.keys, clock: w.people.clock })
    const of = { package: 'refunds', action: 'make-order', connection: 'ledgerly' }
    expect(await before.ahead('finance', of, { subject: LONG })).toMatchObject([{ field: 'subject', letters: 59 }])
    for (const other of [{ ...of, action: 'book-refund' }, { ...of, connection: 'ledgerly-2' }, { ...of, package: 'orders' }]) expect(await before.known('finance', other)).toEqual([])
    expect(await before.known('support', of)).toEqual([])
  })
})

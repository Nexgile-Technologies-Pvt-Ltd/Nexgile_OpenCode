/** Somebody has said no, and the next agent asks a person or leaves it (docs/agents/said-no.md): with the real gateway, approvals, hidden values and PostgreSQL. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { SAID_NO_CHECK } from '@nexgile/agent-spec/content-rules'
import type { Action } from '@nexgile/agent-spec/schema'
import { createSealer } from '../../content-checks/seal.ts'
import { DEFAULT_CONTENT_POLICY } from '../../content-checks/index.ts'
import type { ActionRequest, ActionResult, Json, JsonObject, RunScope } from '../../contracts/index.ts'
import { refundsPackage } from '../../gateway/__tests__/package.ts'
import { book, codeOf, type GatewayWorld, gatewayWorld } from '../../gateway/__tests__/world.ts'
import { TalkTexts } from '../../conversations/texts.ts'
import { renewOnce } from '../../keys/renew.ts'
import { readCaseKey } from '../../record/index.ts'
import { addConversation, addTurn, deleteOldSaidNo, getRun, saidNoOf, type SaidNoTo } from '../../store/index.ts'
import { SaidNoDesk, SaidNoLook, type SaidNoRefused } from '../index.ts'

let w: GatewayWorld
let scope: RunScope
let desk: SaidNoDesk
const OTTO = { kind: 'person', id: 'otto' } as const

beforeAll(async () => {
  w = await gatewayWorld()
  desk = new SaidNoDesk({ store: w.people.t.store, clock: w.people.clock, keys: w.keys })
})
afterAll(() => w.drop())
beforeEach(async () => {
  w.package = refundsPackage()
  w.content = DEFAULT_CONTENT_POLICY
  const letter = w.package.actions['send-letter']!
  const text = { type: 'string', maxLength: 500 }
  w.package.actions['write-mail'] = { ...letter, id: 'write-mail', input: { type: 'object', properties: { to: text, subject: text, text, invoiceId: text }, required: ['invoiceId'] } } as unknown as Action
  w.package.agents['refund-agent']!.tools.push('action:write-mail')
  w.people.clock.forward(24 * 3_600_000)
  lookAnew()
  await w.people.sql`delete from said_no`
  scope = await w.newRun()
})

/** It keeps what a run began with, which never changes outside of a test. */
function lookAnew(): void {
  w.parts.saidNo = new SaidNoLook({ store: w.people.t.store, keys: w.keys, content: w.parts.content, observations: w.parts.observations })
  w.restart()
}

let count = 0
const invoice = (): string => `K-${9000 + ++count}`
const act = (request: ActionRequest): Promise<ActionResult> => w.gateway.act(request)
const said = async (what: SaidNoTo, kind: 'email' | 'phone' | 'number', is: string, area = 'finance'): Promise<number> => (await desk.add(area, { what, marks: [{ kind, is }], request: null }, OTTO)).number
const mail = (input: JsonObject, change: Partial<ActionRequest> = {}): ActionRequest => {
  const invoiceId = invoice()
  return { ...book(scope, { invoiceId }), tool: { kind: 'action', id: 'write-mail' }, input: { invoiceId, subject: 'Your bill', text: 'It is open.', ...input }, ...change }
}
/** The case begins with this. */
const began = async (input: Json): Promise<void> => {
  await w.people.sql`update runs set input = ${JSON.stringify(input)}::text::jsonb where id = ${scope.runId}`
  lookAnew()
}
const approval = async (result: ActionResult) => {
  if (result.kind !== 'waiting') throw new Error(`It should wait: ${JSON.stringify(result)}`)
  return (await w.parts.approvals.get('finance', result.approvalId))!
}
/** What the system says of an invoice, as the agent has read it. */
async function read(invoiceId: string, words: string): Promise<string> {
  w.finance.invoices.set(invoiceId, { invoiceId, amount: '100.00', words })
  const seen = await act({ ...book(scope, { invoiceId }), requestKey: `read/${invoiceId}`, tool: { kind: 'read', id: 'get-invoice' }, input: { invoiceId } })
  if (seen.kind !== 'done') throw new Error(JSON.stringify(seen))
  return seen.receipt
}

describe('no program decides about them alone', () => {
  test('a person is asked with the reason, and with their yes it is done once', async () => {
    const number = await said('decide', 'number', 'k 4711')
    const request = book(scope, { invoiceId: 'K-4711' })
    const first = await act(request)
    const asked = await approval(first)
    expect(asked.request).toMatchObject({ askedBy: 'said-no', together: null, checks: [{ check: SAID_NO_CHECK, reason: `The person whom this is about has said that no program decides about them alone (no. ${number}).` }] })
    expect(w.finance.refunds.has('K-4711')).toBe(false)
    expect((await w.people.approvals.decide({ areaId: 'finance', approvalId: asked.approvalId, person: 'ben', answer: 'yes', reason: null })).kind).toBe('taken')
    expect(codeOf(await act({ ...request, approvalId: asked.approvalId }))).toBe('done')
  })

  test('somebody else is not asked about, and neither is anybody after it was taken back', async () => {
    const number = await said('decide', 'number', 'K-4712')
    expect(codeOf(await act(book(scope, { invoiceId: invoice() })))).toBe('done')
    await desk.end('finance', number, OTTO)
    expect(codeOf(await act(book(scope, { invoiceId: 'K-4712' })))).toBe('done')
  })

  test('the case is about them, and the action itself does not name them', async () => {
    await said('decide', 'email', 'Otto.Meier@northwind.test')
    await began({ from: 'otto.meier+bills@NORTHWIND.test', words: 'Where is my money?' })
    expect((await approval(await act(book(scope, { invoiceId: invoice() })))).request.askedBy).toBe('said-no')
  })

  test('a case about a hundred customers is about none of them, and the action about this one is', async () => {
    await said('decide', 'number', 'K-4713')
    await began({ customers: Array.from({ length: 100 }, (_, index) => ({ number: `K-${4700 + index}` })) })
    expect(codeOf(await act(book(scope, { invoiceId: invoice() })))).toBe('done')
    expect(codeOf(await act(book(scope, { invoiceId: 'K-4713' })))).toBe('waiting')
  })

  test('the answer of a system on which it rests names them, and it is looked at each time', async () => {
    const [mine, other] = [invoice(), invoice()]
    const [about, without] = [await read(mine, 'Mr Meier, tel. 0170 1234567'), await read(other, 'Mrs Huber, tel. 0170 7654321')]
    expect(codeOf(await act(book(scope, { invoiceId: other, observationIds: [about, without], requestKey: 'before' })))).toBe('done')
    await said('decide', 'phone', '+49 170 1234567')
    for (const requestKey of ['once', 'twice']) expect(codeOf(await act(book(scope, { invoiceId: mine, observationIds: [about, without], requestKey })))).toBe('waiting')
    expect(codeOf(await act(book(scope, { invoiceId: invoice(), observationIds: [without] })))).toBe('done')
  })

  test('somebody has named them in a conversation', async () => {
    // the case gets its key with the first event
    await act(book(scope, { invoiceId: invoice() }))
    const number = await said('decide', 'email', 'otto@northwind.test')
    const { store } = w.people.t
    await w.people.sql`update runs set workflow = 'chat:refund-agent' where id = ${scope.runId}`
    const key = await store.inArea('finance', (tx) => readCaseKey(w.keys, tx, scope))
    const words = await new TalkTexts(store.objects).closeSaid({ areaId: 'finance', runId: scope.runId }, key!, { text: 'Please refund otto@northwind.test.' } as never)
    const at = w.people.clock.now()
    await store.inArea('finance', async (tx) => {
      const { releaseId } = (await getRun(tx, scope.runId))!
      const id = `talk-${number}`
      await addConversation(tx, { id, personId: 'ada', package: 'refunds', agent: 'refund-agent', caseId: scope.caseId, firstRunId: scope.runId, releaseId, title: null, beginKey: null, keepMs: 30 * 86_400_000, at })
      await addTurn(tx, { conversationId: id, number: 1, runId: scope.runId, key: 'said', body: 'b', said: words, at, isNewer: false })
    })
    expect(await w.parts.saidNo!.holds({ scope, input: { amount: '5' }, observationIds: [], forEmail: null })).toEqual({ says: 'ask', what: 'decide', numbers: [number] })
  })
})

describe('no agent writes to them', () => {
  test('to their address nothing goes, however it is written, and nobody is asked either', async () => {
    const number = await said('write', 'email', 'otto@northwind.test')
    for (const to of ['otto@northwind.test', 'Otto Meier <OTTO@Northwind.test>', 'ina@northwind.test, otto+bills@northwind.test']) {
      const refused = await act(mail({ to }))
      expect(refused).toMatchObject({ kind: 'refused', code: 'said_no', message: expect.stringContaining(`under no. ${number}`) })
      expect(JSON.stringify(refused)).not.toContain('northwind')
    }
    expect(codeOf(await act(mail({ to: 'ina@northwind.test' })))).toBe('done')
  })

  test('a letter about them waits, and what is no letter goes on', async () => {
    await said('write', 'number', 'K-4714')
    expect(codeOf(await act({ ...book(scope, { invoiceId: 'K-4714' }), tool: { kind: 'action', id: 'send-letter' }, input: { invoiceId: 'K-4714' } }))).toBe('waiting')
    await began({ customer: 'K-4714' })
    expect((await approval(await act(mail({ to: 'somebody@northwind.test' })))).request.checks![0]!.reason).toContain('no agent writes to them')
    expect(codeOf(await act(book(scope, { invoiceId: invoice() })))).toBe('done')
  })
})

describe('no agent does anything about them', () => {
  test('it is refused when the action or the case is about them, and a person looks when they are only named on the way', async () => {
    const [number, by] = [await said('use', 'number', 'K-4715'), invoice()]
    expect(await act(book(scope, { invoiceId: 'K-4715' }))).toMatchObject({ kind: 'refused', code: 'said_no', message: expect.stringContaining(`no. ${number}`) })
    const seen = await read(by, 'As in K-4715')
    expect((await approval(await act(book(scope, { invoiceId: by, observationIds: [seen] })))).request.askedBy).toBe('said-no')
    await began({ customer: 'K-4715' })
    expect(codeOf(await act(book(scope, { invoiceId: invoice() })))).toBe('refused said_no')
  })

  test('the strictest of several holds', async () => {
    await said('decide', 'email', 'otto@northwind.test')
    const number = await said('use', 'email', 'otto@northwind.test')
    expect(await act(mail({ to: 'otto@northwind.test' }))).toMatchObject({ kind: 'refused', message: expect.stringContaining(`no. ${number}.`) })
  })
})

describe('whoever decides is a person', () => {
  test('an operator takes back what was done for somebody who has said no since', async () => {
    const invoiceId = invoice()
    const done = await act(book(scope, { invoiceId }))
    if (done.kind !== 'done') throw new Error(codeOf(done))
    await said('use', 'number', invoiceId)
    expect(codeOf((await w.gateway.undo({ areaId: 'finance', attemptId: done.receipt, person: 'otto' })) as ActionResult)).toBe('done')
  })

  test('the work for somebody waits when others have begun it, and not when it is their own wish', async () => {
    await said('decide', 'email', 'ada@acme.test')
    const request = book(scope, { invoiceId: invoice(), forPerson: 'ada' })
    await w.people.sql`update runs set started_by = 'ada' where id = ${scope.runId}`
    expect(codeOf(await act(request))).toBe('done')
    await w.people.sql`update runs set started_by = 'ben' where id = ${scope.runId}`
    w.restart()
    expect(codeOf(await act(book(scope, { invoiceId: invoice(), forPerson: 'ada' })))).toBe('waiting')
  })
})

test('what the area hides is known again by its true value, in the action and in the case', async () => {
  const { places } = DEFAULT_CONTENT_POLICY
  w.content = { ...DEFAULT_CONTENT_POLICY, places: { ...places, input: { ...places.input, email: 'hide' } } }
  const hidden = await w.parts.content.check({ areaId: 'finance', caseId: scope.caseId, place: 'input', value: { to: 'otto@northwind.test' } } as never)
  expect(JSON.stringify(hidden.value)).not.toContain('otto@')
  await said('write', 'email', 'otto@northwind.test')
  expect(codeOf(await act(mail(hidden.value as JsonObject)))).toBe('refused said_no')
  await began(hidden.value as Json)
  expect(codeOf(await act(mail({ to: 'somebody@northwind.test' })))).toBe('waiting')
})

test('a no in one area says nothing in another one', async () => {
  await said('use', 'number', 'K-4716', 'sales')
  expect(codeOf(await act(book(scope, { invoiceId: 'K-4716' })))).toBe('done')
  expect((await desk.list('finance', { state: 'open', text: 'K-4716', limit: 10 })).list).toEqual([])
  expect((await desk.list('sales', { state: 'open', text: 'K-4716', limit: 10 })).list).toHaveLength(1)
})

test('when nobody can find out whether somebody has said no, nothing is done', async () => {
  const before = w.parts.saidNo
  w.parts.saidNo = { holds: () => Promise.reject(new Error('the database does not answer')) }
  try {
    const request = book(scope, { invoiceId: invoice() })
    expect(codeOf(await act(request))).not.toBe('done')
    expect(w.finance.refunds.has(String(request.input.invoiceId))).toBe(false)
  } finally {
    w.parts.saidNo = before!
  }
})

describe('the list', () => {
  const refused = (given: Parameters<SaidNoDesk['add']>[1]): Promise<SaidNoRefused['code']> => desk.add('finance', given, OTTO).then(() => Promise.reject(new Error('it was taken')), (error: SaidNoRefused) => error.code)

  test('the same told every night stays one, and more about them is one more', async () => {
    const marks = [{ kind: 'email', is: 'otto@northwind.test' }, { kind: 'phone', is: '+49 170 1234567' }] as const
    const first = await desk.add('finance', { what: 'write', marks, request: null }, { kind: 'access_key', id: 'crm' })
    expect(first.isNew).toBe(true)
    expect(await desk.add('finance', { what: 'write', marks: [marks[1]], request: null }, OTTO)).toEqual({ number: first.number, isNew: false })
    expect(await desk.add('finance', { what: 'write', marks: [{ kind: 'email', is: 'OTTO@northwind.test' }], request: null }, OTTO)).toEqual({ number: first.number, isNew: false })
    for (const other of [{ what: 'decide', marks }, { what: 'write', marks: [...marks, { kind: 'number', is: 'K-4717' }] }] as const) expect((await desk.add('finance', { ...other, request: null }, OTTO)).isNew).toBe(true)
    const { list, counts } = await desk.list('finance', { state: 'open', limit: 10 })
    expect(list.map(({ what, kinds, notedBy }) => [what, kinds, notedBy])).toEqual([['write', ['email', 'phone', 'number'], 'otto'], ['decide', ['email', 'phone'], 'otto'], ['write', ['email', 'phone'], 'key:crm']])
    expect(counts).toEqual({ open: 3, over: 0 })
    expect((await desk.list('finance', { state: 'open', text: ' 0170/1234567 ', what: 'write', limit: 10 })).list.map(({ number }) => number)).toEqual([list[0]!.number, first.number])
    for (const text of ['!!', 'ina@northwind.test']) expect((await desk.list('finance', { state: 'open', text, limit: 10 })).list).toEqual([])
    expect(await w.people.t.store.inArea('finance', (tx) => saidNoOf(tx, ['a'.repeat(64)]))).toEqual([])
  })

  test('two at the same moment get two numbers, and the same two one', async () => {
    const added = await Promise.all(Array.from({ length: 12 }, (_, index) => desk.add('finance', { what: 'use', marks: [{ kind: 'number', is: `K-480${index % 6}` }], request: null }, OTTO)))
    expect(new Set(added.map(({ number }) => number)).size).toBe(6)
    expect(added.filter(({ isNew }) => isNew)).toHaveLength(6)
  })

  test('what it does not take', async () => {
    expect(await refused({ what: 'use', marks: [], request: null })).toBe('no_marks')
    expect(await refused({ what: 'use', marks: [{ kind: 'email', is: 'otto' }], request: null })).toBe('not_one')
    expect(await refused({ what: 'use', marks: [{ kind: 'phone', is: '0170 1234567' }], request: null })).toBe('no_country')
    expect(await refused({ what: 'use', marks: [{ kind: 'number', is: '12' }], request: null })).toBe('too_short')
    expect(await refused({ what: 'use', marks: [{ kind: 'number', is: 'K-4718' }], request: 77 })).toBe('no_request')
    await expect(desk.end('finance', 999, OTTO)).rejects.toMatchObject({ code: 'not_there' })
    expect((await desk.list('finance', { state: 'open', limit: 10 })).list).toEqual([])
  })

  test('nobody reads in the database who it is, and nothing of it is left when it is taken back', async () => {
    const number = await said('decide', 'email', 'otto@northwind.test')
    const rows = async (): Promise<number[]> => (await Promise.all([w.people.sql`select 1 from said_no_marks`, w.people.sql`select 1 from said_no_prints`])).map((some) => (some as unknown[]).length)
    expect(await rows()).toEqual([1, 1])
    const [stored] = (await w.people.sql`select convert_from(written, 'LATIN1') as written, (select print from said_no_prints) as print from said_no_marks`) as [{ written: string; print: string }]
    expect(stored.written).not.toContain('otto')
    expect(stored.print).toMatch(/^[0-9a-f]{64}$/)
    await desk.end('finance', number, OTTO)
    await expect(desk.end('finance', number, OTTO)).rejects.toMatchObject({ code: 'over' })
    expect(await rows()).toEqual([0, 0])
    expect((await desk.list('finance', { state: 'over', limit: 10 })).list).toMatchObject([{ number, what: 'decide', kinds: [], notedBy: 'otto', endedBy: 'otto' }])
    const events = (await w.people.sql`select type, details::text as details from area_events where area_id = 'finance' and type like 'no.%' order by number desc limit 2`) as Array<{ type: string }>
    expect(events.map(({ type }) => type)).toEqual(['no.ended', 'no.said'])
    expect(JSON.stringify(events)).not.toContain('northwind')
    // the last one stays, so that its number is not given again
    await said('use', 'number', 'K-4719')
    expect(await w.people.t.store.inArea('finance', (tx) => deleteOldSaidNo(tx, new Date(w.people.clock.at + 1)))).toBe(1)
  })

  test('with another key it holds on, also when the old key is gone', async () => {
    const number = await said('use', 'phone', '+49 170 1234567')
    const keys = { current: 'new', keys: new Map([['new', new Uint8Array(32).fill(8)], ...w.keys.keys]) }
    const { store } = w.people.t
    const lookWith = (some: typeof keys) => new SaidNoLook({ store, keys: some, content: w.parts.content, observations: w.parts.observations }).holds({ scope, input: { tel: '01701234567' }, observationIds: [], forEmail: null })
    const held = { says: 'refuse', what: 'use', numbers: [number] }
    expect(await lookWith(keys)).toEqual(held as never)
    const failed: unknown[] = []
    await renewOnce({ store, keys, renewSession: () => null }, { notOpened: (one) => void failed.push(one) })
    expect(failed).toEqual([])
    const onlyNew = { current: 'new', keys: new Map([['new', keys.keys.get('new')!]]) }
    expect(createSealer(onlyNew)).toBeDefined()
    expect(await lookWith(onlyNew)).toEqual(held as never)
    expect(await lookWith(w.keys as typeof keys)).toBeNull()
  })
})

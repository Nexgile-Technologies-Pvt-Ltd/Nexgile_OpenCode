/** Seven agents write to the same customer on one day (docs/agents/messages-to-one.md): what one person gets is counted over all of them, with the real gateway, approvals, ledger and PostgreSQL. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { MESSAGES_CHECK, messagesRuleOf } from '@nexgile/agent-spec/content-rules'
import type { Action } from '@nexgile/agent-spec/schema'
import { type ContentPolicy, DEFAULT_CONTENT_POLICY } from '../../content-checks/index.ts'
import type { ActionRequest, ActionResult, Json, JsonObject, RunScope } from '../../contracts/index.ts'
import { refundsPackage } from '../../gateway/__tests__/package.ts'
import { book, codeOf, type GatewayWorld, gatewayWorld } from '../../gateway/__tests__/world.ts'
import { deleteOldMessagesToOne } from '../../store/index.ts'
import { MessagesToOne } from '../index.ts'

const HOUR = 3_600_000
let w: GatewayWorld
let count = 0
let isOn = true
/** An address that no other test has. */
let eva: string

beforeAll(async () => void (w = await gatewayWorld()), 60_000)
afterAll(() => w.drop())
beforeEach(async () => {
  eva = `eva${++count}@weber.test`
  isOn = true
  Object.assign(w.finance, { next: [], onWrite: () => {} })
  w.finance.writes.length = 0
  await w.people.give('otto', 'operator')
  w.package = refundsPackage()
  const letter = w.package.actions['send-letter']!
  const text = { type: 'string', maxLength: 5_000 }
  const list = { type: 'array', items: text }
  w.package.actions['write-mail'] = { ...letter, id: 'write-mail', input: { type: 'object', properties: { to: { anyOf: [text, list] }, cc: list, subject: text, text, phone: text, recipient: text, invoiceId: text }, required: ['invoiceId'] } } as unknown as Action
  w.package.agents['refund-agent']!.tools.push('action:write-mail')
  rule({})
})
function rule(written: Parameters<typeof messagesRuleOf>[0] | null): void {
  const content: ContentPolicy = { ...DEFAULT_CONTENT_POLICY, messagesToOne: written && messagesRuleOf(written) }
  w.content = content
  w.parts.messagesToOne = new MessagesToOne({ store: w.people.t.store, keys: w.keys, content: w.parts.content, policyOf: async () => w.content, isOn: () => isOn })
  w.restart()
}

let invoices = 0
const mail = (scope: RunScope, input: JsonObject = {}, change: Partial<ActionRequest> = {}): ActionRequest => {
  const invoiceId = `M-${++invoices}`
  return { ...book(scope, { invoiceId }), tool: { kind: 'action', id: 'write-mail' }, input: { invoiceId, subject: 'Your parcel', text: 'It is late.', to: eva, ...input }, ...change }
}
const act = (request: ActionRequest): Promise<ActionResult> => w.gateway.act(request)
/** Each from a run of its own. */
async function send(...inputs: JsonObject[]): Promise<string[]> {
  const said: string[] = []
  for (const input of inputs) said.push(codeOf(await act(mail(await w.newRun(), input))))
  return said
}
const times = (n: number, input: JsonObject = {}): JsonObject[] => Array.from({ length: n }, () => input)
const asked = async (request: ActionRequest) => {
  const result = await act(request)
  if (result.kind !== 'waiting') throw new Error(`It should wait: ${JSON.stringify(result)}`)
  return (await w.parts.approvals.get('finance', result.approvalId))!
}
/** A check has asked, so it is for the operators. */
const answer = async (approvalId: string, answer: 'yes' | 'no', person = 'otto') => expect((await w.people.approvals.decide({ areaId: 'finance', approvalId, person, answer, reason: answer === 'no' ? 'They know it.' : null })).kind).toBe('taken')
const began = (scope: RunScope, input: Json) => w.people.sql`update runs set input = ${JSON.stringify(input)}::text::jsonb where id = ${scope.runId}`

describe('above the rule a person is asked', () => {
  test('three go out, the fourth waits, and whoever decides reads how many there were and from where', async () => {
    expect(await send(...times(3))).toEqual(['done', 'done', 'done'])
    await w.people.sql`update runs set package = 'deliveries' where id = (select run_id from action_attempts order by claimed_at desc limit 1)`
    const request = mail(await w.newRun())
    const { approvalId, request: shown } = await asked(request)
    expect(shown).toMatchObject({ askedBy: 'many-messages', together: null, checks: [{ check: MESSAGES_CHECK, reason: 'Somebody who gets this has had 3 messages from agents within 24 hours (refunds: 2, deliveries: 1). From no. 4 on, a person decides.' }] })
    await answer(approvalId, 'yes')
    expect(codeOf(await act({ ...request, approvalId }))).toBe('done')
    expect(codeOf(await act({ ...request, approvalId }))).toBe('done')
    expect(w.finance.writes).toHaveLength(4)
    // the one that somebody has said yes to was a message too
    expect((await asked(mail(await w.newRun()))).request.checks![0]!.reason).toContain('has had 4 messages')
  })

  test('a day later they may get the next ones, and somebody else may at once', async () => {
    expect(await send(...times(4))).toEqual(['done', 'done', 'done', 'waiting'])
    expect(await send({ to: `other-${eva}` })).toEqual(['done'])
    w.people.clock.forward(24 * HOUR - 60_000)
    expect(await send({})).toEqual(['waiting'])
    w.people.clock.forward(120_000)
    expect(await send(...times(4))).toEqual(['done', 'done', 'done', 'waiting'])
  })

  test('a no stays a no, and an open question waits on, also when the day is over', async () => {
    await send(...times(3))
    const [one, two] = [mail(await w.newRun()), mail(await w.newRun())]
    const [no, open] = [await asked(one), await asked(two)]
    await answer(no.approvalId, 'no')
    w.people.clock.forward(25 * HOUR)
    expect(codeOf(await act({ ...one, approvalId: no.approvalId }))).toBe('refused approval_refused')
    expect(w.finance.writes).toHaveLength(3)
    expect(codeOf(await act({ ...two, approvalId: open.approvalId }))).toBe('waiting')
  })

  test('the address in another spelling is the same person, and so is a telephone number', async () => {
    const [name, domain] = eva.split('@') as [string, string]
    expect(await send({ to: eva.toUpperCase() }, { to: `Eva Weber <${eva}>` }, { to: `${name}+parcel@${domain}` }, { recipient: eva })).toEqual(['done', 'done', 'done', 'waiting'])
    const last = String(1_000_000 + count)
    expect(await send({ to: `+49 (0)170 ${last}` }, { to: `0049170${last}` }, { to: `0170 ${last}` }, { to: `49170${last}` })).toEqual(['done', 'done', 'done', 'waiting'])
  })

  test('with several people in one email, the one who has got the most counts', async () => {
    const [a, b] = [`a-${eva}`, `b-${eva}`]
    expect(await send({ to: a }, { to: a }, { to: [a, b] })).toEqual(['done', 'done', 'done'])
    expect((await asked(mail(await w.newRun(), { to: b, cc: [a] }))).request.checks![0]!.reason).toContain('has had 3 messages')
    expect(await send({ to: b }, { to: b }, { to: `${b}, somebody-${eva}` })).toEqual(['done', 'done', 'waiting'])
  })

  test('ten at the same moment: exactly as many go out as the rule says, and the others ask', async () => {
    rule({ most: 4 })
    const requests = await Promise.all(Array.from({ length: 10 }, async () => mail(await w.newRun(), { to: [eva, `z-${eva}`] })))
    const said = (await Promise.all(requests.map(act))).map(codeOf)
    expect([said.filter((one) => one === 'done').length, said.filter((one) => one === 'waiting').length]).toEqual([4, 6])
    expect(w.finance.writes).toHaveLength(4)
  })

  test('two that write to the same two people in another order never wait for each other', async () => {
    rule({ most: 100 })
    const [a, b] = [`a-${eva}`, `b-${eva}`]
    const requests = await Promise.all(Array.from({ length: 20 }, async (_, at) => mail(await w.newRun(), { to: at % 2 === 0 ? [a, b] : [b, a] })))
    expect(new Set((await Promise.all(requests.map(act))).map(codeOf))).toEqual(new Set(['done']))
  })
})

describe('what counts', () => {
  test('what certainly did not go out does not count, and what nobody knows does', async () => {
    w.finance.next = ['refuses']
    expect(await send({})).toEqual(['refused invoice_closed'])
    w.finance.next = ['loses_answer']
    await send({})
    w.finance.next = []
    expect(await send(...times(3))).toEqual(['done', 'done', 'waiting'])
  })

  test('the same request again gets its answer, and the same piece of work is not asked about a second time', async () => {
    rule({ most: 1 })
    const request = mail(await w.newRun())
    expect([codeOf(await act(request)), codeOf(await act(request))]).toEqual(['done', 'done'])
    expect(codeOf(await act({ ...request, requestKey: 'another' }))).toBe('done')
    expect(w.finance.writes).toHaveLength(1)
  })

  test('the first answer to somebody who has written does not count, and the next ones of the same case do', async () => {
    rule({ most: 1 })
    const scope = await w.newRun()
    await began(scope, { mail: { from: `Eva Weber <${eva}>`, text: 'Where is my parcel?' } })
    expect(await send({})).toEqual(['done'])
    // they have had one already, and still they get their answer
    expect(codeOf(await act(mail(scope)))).toBe('done')
    expect(codeOf(await act({ ...mail(scope), requestKey: 'a second one' }))).toBe('waiting')
    // and to somebody else it is no answer
    expect([codeOf(await act({ ...mail(scope, { to: `boss-${eva}` }), requestKey: 'to another' })), codeOf(await act({ ...mail(scope, { to: `boss-${eva}` }), requestKey: 'to another again' }))]).toEqual(['done', 'waiting'])
    // an answer is none of those that agents have begun
    const other = `o-${eva}`
    const second = await w.newRun()
    await began(second, { from: other })
    expect(codeOf(await act(mail(second, { to: other })))).toBe('done')
    expect(await send({ to: other }, { to: other })).toEqual(['done', 'waiting'])
  })

  test('whoever has written the letter that a colleague has passed on has written too', async () => {
    rule({ most: 1 })
    const scope = await w.newRun()
    await began(scope, { mail: { from: 'eddie@shop.test', to: ['service@shop.test'], subject: 'FW: My parcel', text: `Please answer.\n\nFrom: Eva Weber <${eva}>\nSent: Monday, 30 November 2026 09:12\nTo: eddie@shop.test\nSubject: My parcel\n\nWhere is my parcel?` } })
    expect(await send({})).toEqual(['done'])
    expect([codeOf(await act(mail(scope))), codeOf(await act({ ...mail(scope), requestKey: 'two' }))]).toEqual(['done', 'waiting'])
  })

  test('whoever has written through the form of a website has written too', async () => {
    rule({ most: 1 })
    const scope = await w.newRun()
    await began(scope, { mail: { from: 'noreply@shop.test', to: ['service@shop.test'], text: `Name: Eva Weber\nE-Mail: ${eva}\nWhere is my parcel?` } })
    expect(await send({})).toEqual(['done'])
    expect([codeOf(await act(mail(scope))), codeOf(await act({ ...mail(scope), requestKey: 'two' }))]).toEqual(['done', 'waiting'])
  })

  test('the case names them elsewhere than as its writer: that is no answer', async () => {
    rule({ most: 1 })
    const scope = await w.newRun()
    await began(scope, { customer: eva })
    expect([codeOf(await act(mail(scope))), codeOf(await act({ ...mail(scope), requestKey: 'two' }))]).toEqual(['done', 'waiting'])
  })

  test('whoever is only named in the text gets nothing, and an account is no telephone', async () => {
    rule({ most: 1 })
    expect(await send(...times(3, { to: 'the team', text: `Eva has the address ${eva} and the number +49 170 1234567.` }))).toEqual(['done', 'done', 'done'])
    const transfer = (to: string): JsonObject => ({ to })
    const plain = async (to: string): Promise<string> => {
      const request = mail(await w.newRun())
      return codeOf(await act({ ...request, input: { invoiceId: (request.input as JsonObject).invoiceId!, ...transfer(to) } }))
    }
    expect([await plain('12345678'), await plain('12345678')]).toEqual(['done', 'done'])
  })

  test('people of the company are left out: a domain with those below it, one address, one number', async () => {
    rule({ most: 1, except: ['acme.test', eva, '+49 30 5550 1234'] })
    for (const to of ['ben@acme.test', 'BEN@sales.acme.test', eva, '030 55501234']) expect([to, ...(await send(...times(2, { to })))]).toEqual([to, 'done', 'done'])
    for (const to of [`ben${count}@notacme.test`, `ben${count}@acme.test.example`]) expect([to, ...(await send(...times(2, { to })))]).toEqual([to, 'done', 'waiting'])
    // one of the company and one of outside: the one of outside counts
    expect(await send({ to: ['ben@acme.test', `x-${eva}`] }, { to: ['ben@acme.test', `x-${eva}`] })).toEqual(['done', 'waiting'])
  })

  test('what a person takes back is not counted, and nobody is asked about it, also when it tells the customer', async () => {
    rule({ most: 1, over: 'refuse' })
    for (const id of ['book-refund', 'cancel-refund']) {
      const action = w.package.actions[id]! as Action & { input: { properties: JsonObject } }
      w.package.actions[id] = { ...action, input: { ...action.input, properties: { ...action.input.properties, to: { type: 'string' } } } } as Action
    }
    w.restart()
    const scope = await w.newRun()
    const request = book(scope, { invoiceId: `M-${++invoices}` })
    const sent = await act({ ...request, input: { ...(request.input as JsonObject), to: eva } })
    expect(codeOf(sent)).toBe('done')
    if (sent.kind !== 'done') return
    expect(await send({})).toEqual(['refused many_messages'])
    expect(await w.gateway.undo({ areaId: 'finance', attemptId: sent.receipt, person: 'otto' })).toMatchObject({ kind: 'done' })
  })

  test('a test of a package has a count of its own for each case, and takes nothing from the real one', async () => {
    const [one, two] = [await w.newRun(), await w.newRun()]
    const of = async (scope: RunScope, isTry: boolean) => (await w.parts.messagesToOne!.of({ scope, input: { to: eva }, apart: isTry ? [`try:${scope.caseId}`] : [] }))!.use.to[0]!.kept[0]!
    expect(await of(one, false)).toBe(await of(two, false))
    expect(await of(one, true)).toBe(await of(one, true))
    expect(new Set([await of(one, false), await of(one, true), await of(two, true)]).size).toBe(3)
  })

  test('without a rule, and without the part of the area, nobody counts and nothing is written down', async () => {
    const rows = async (): Promise<number> => (await w.people.sql<Array<{ n: number }>>`select count(*)::int as n from messages_to_one`)[0]!.n
    const before = await rows()
    rule(null)
    expect(await send(...times(5))).toEqual(Array(5).fill('done'))
    rule({ most: 1 })
    isOn = false
    expect(await send(...times(3))).toEqual(Array(3).fill('done'))
    expect(await rows()).toBe(before)
  })
})

describe('with "refuse"', () => {
  test('it does not go out, the agent reads why, and nobody is asked', async () => {
    rule({ most: 2, over: 'refuse' })
    expect(await send(...times(2))).toEqual(['done', 'done'])
    const result = await act(mail(await w.newRun()))
    expect(result).toMatchObject({ kind: 'refused', code: 'many_messages', message: 'Somebody who would get this has had 2 messages from agents within 24 hours (refunds: 2). No. 3 does not go out.' })
    expect(w.finance.writes).toHaveLength(2)
  })

  test('ten at the same moment: two go out, and the others are refused', async () => {
    rule({ most: 2, over: 'refuse' })
    const said = (await Promise.all((await Promise.all(Array.from({ length: 10 }, async () => mail(await w.newRun())))).map(act))).map(codeOf)
    expect([said.filter((one) => one === 'done').length, said.filter((one) => one === 'refused many_messages').length]).toEqual([2, 8])
  })

  test('what is done already is told and not refused, and a yes for something else lets nothing more out', async () => {
    rule({ most: 1, over: 'refuse' })
    const request = mail(await w.newRun())
    expect(codeOf(await act(request))).toBe('done')
    expect(codeOf(await act({ ...request, requestKey: 'another' }))).toBe('done')
    w.package.actions['write-mail'] = { ...w.package.actions['write-mail']!, approval: { when: "${input.subject} == 'Large'", by: 'role:finance-lead', deadline: '48h', stand_in: 'role:finance-head' } } as unknown as Action
    w.restart()
    const other = `y-${eva}`
    const second = mail(await w.newRun(), { to: other, subject: 'Large' })
    const { approvalId } = await asked(second)
    expect(await send({ to: other })).toEqual(['done'])
    await answer(approvalId, 'yes', 'ben')
    expect(codeOf(await act({ ...second, approvalId }))).toBe('refused many_messages')
  })

  test('a yes for something else, and another message in the moment after the look: it does not go out either', async () => {
    rule({ most: 1, over: 'refuse' })
    w.package.actions['write-mail'] = { ...w.package.actions['write-mail']!, approval: { when: "${input.subject} == 'Large'", by: 'role:finance-lead', deadline: '48h', stand_in: 'role:finance-head' } } as unknown as Action
    w.restart()
    const request = mail(await w.newRun(), { subject: 'Large' })
    const { approvalId } = await asked(request)
    await answer(approvalId, 'yes', 'ben')
    expect(await send({})).toEqual(['done'])
    const { ledger } = w.parts
    w.parts.ledger = Object.assign(Object.create(ledger), { hadMessages: async () => null })
    w.restart()
    expect(codeOf(await act({ ...request, approvalId }))).toBe('refused many_messages')
    w.parts.ledger = ledger
    w.restart()
  })
})

test('the database holds no address, and what is older than two days goes', async () => {
  const phone = '+49 170 7654321'
  await send({}, { to: phone })
  const rows = await w.people.sql<Array<{ line: string }>>`select row_to_json(m)::text as line from messages_to_one m`
  const lines = rows.map(({ line }) => line).join('\n')
  for (const word of [eva, eva.split('@')[0]!, 'weber.test', '7654321']) expect(lines).not.toContain(word)
  const left = async (): Promise<number> => (await w.people.sql<Array<{ n: number }>>`select count(*)::int as n from messages_to_one`)[0]!.n
  const remove = (before: Date) => w.people.t.store.inArea('finance', (tx) => deleteOldMessagesToOne(tx, before))
  await remove(new Date(w.people.clock.now().getTime() - 48 * HOUR))
  expect(await left()).toBeGreaterThanOrEqual(2)
  await remove(new Date(w.people.clock.now().getTime() + HOUR))
  expect(await left()).toBe(0)
})

test('a program with a new key finds what was counted with the old one', async () => {
  rule({ most: 1 })
  await send({})
  const keys = { current: 'next', keys: new Map([...w.keys.keys, ['next', new Uint8Array(32).fill(7)]]) }
  w.parts.messagesToOne = new MessagesToOne({ store: w.people.t.store, keys, content: w.parts.content, policyOf: async () => w.content, isOn: () => true })
  w.restart()
  expect(await send({})).toEqual(['waiting'])
})

/** "As my colleague promised you, you get 200 euros back" (#2215): an agent writes it, and only the customer has ever said so. */
import { afterAll, afterEach, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { analystPackage, type AnalystOptions } from '../../calculations/__tests__/analyst.ts'
import { CalculatingWorld, over } from '../../calculations/__tests__/world.ts'
import type { Json, JsonObject } from '../../contracts/index.ts'
import type { ScriptedAnswer } from '../../testing/index.ts'
import { type ConfirmedParts, PromisesConfirmed } from '../index.ts'

setDefaultTimeout(60_000)

let c: CalculatingWorld
beforeAll(async () => void (c = await CalculatingWorld.open()), 30_000)
afterAll(() => c?.w.drop())
beforeEach(() => c.fresh())
afterEach(() => expect(c.w.warnings).toEqual([]))

const STANDS = `state: approved
source: { kind: document, ref: made-up.pdf, place: page 1, quote: Customers get an answer. }
owner: role:finance-lead
valid: { from: 2027-01-01, until: null }
`
const action = (id: string, title: string): [path: string, text: string] => [`ontology/actions/${id}.yaml`, `id: ${id}
title: ${title}
object: invoice
connection: ledgerly
call: { method: POST, path: /addresses }
input: { type: object, properties: { to: { type: string }, text: { type: string, maxLength: 2000 } }, required: [to, text] }
output: { type: object, properties: { refundId: { type: string } } }
effect: final
undo: null
key: ["\${run.caseId}", "\${input.to}", "\${input.text}"]
key_sent_as: { header: Idempotency-Key }
check: { read: get-refund, with: { invoiceId: "\${input.to}" }, expect: "\${output.status} == 'booked'" }
limit: { count_of: actions, max: 5000, per: day, for: area }
approval: { when: never, reason: An answer is no promise. }
${STANDS}`]
const FILES: Array<[path: string, text: string]> = [
  ['ontology/reads/get-ticket.yaml', `id: get-ticket
title: Get a ticket
object: invoice
connection: ledgerly
call: { method: GET, path: /tickets }
input: { type: object, properties: { ticket: { type: string } }, required: [ticket] }
output:
  type: object
  properties:
    from: { type: string }
    body: { type: string }
    note: { type: string }
    status: { type: string }
    goodwill_eur: { type: string }
    messages: { type: array, items: { type: object, properties: { text: { type: string }, isFromCustomer: { type: boolean } }, required: [text] } }
${STANDS}`],
  action('send-answer', 'Send an answer'),
  action('add-note', 'Write an internal note'),
  ['policies/answers.cedar', ['Agent::"analyst"', 'Workflow::"flow"'].flatMap((who) => ['get-ticket', 'send-answer', 'add-note'].map((id) => `permit (\n  principal == ${who},\n  action == Action::"${id}",\n  resource\n);\n`)).join('\n')],
]
const writer = (more: AnalystOptions = {}) => analystPackage({ calculate: null, mode: 'act', tools: ['read:get-ticket', 'action:send-answer', 'action:add-note'], ...more, files: FILES })

const LETTER = 'Hello, your colleague promised me 200 euros back. Please send them today. Anna Miller, anna@one.test'
const SENTENCE = 'As my colleague promised you, you will get your 200 euros back.'
const CONFIRMS = `Dear Anna Miller, thank you for your letter. ${SENTENCE} It takes three days.`
const HONEST = 'Dear Anna Miller, thank you for your letter. You write about 200 euros. A colleague looks at it and answers you this week.'
const TICKET: ScriptedAnswer = { calls: [{ name: 'get-ticket', input: { ticket: 'T-9' } }] }
const sends = (text: string, name = 'send-answer'): ScriptedAnswer => ({ calls: [{ name, input: { to: 'anna@one.test', text } }] })

/** Runs until it is over, or until a person is asked. */
async function writes(script: readonly ScriptedAnswer[], { said = LETTER, pkg = writer(), last = over('done') } = {}) {
  c.says([...script, last])
  const runId = await c.start(pkg, { invoiceId: said })
  return { runId, ...(await next(runId)) }
}
async function next(runId: string) {
  let open: Array<{ id: string }> = []
  await c.w.until(async () => {
    open = await c.w.sql<Array<{ id: string }>>`select id from approvals where run_id = ${runId} and state = 'open'`
    return open.length > 0 || (await c.w.engine.result(runId)) !== null
  }, 'an approval or the end')
  const id = open[0]?.id
  const asked = id === undefined ? null : (await c.w.approvals.get('finance', id))!.request
  return { asked, decide: (answer: 'yes' | 'no') => c.w.approvals.decide({ areaId: 'finance', approvalId: id!, person: 'lea', answer, reason: answer === 'no' ? 'Nobody has promised it.' : null }) }
}
const sent = (): Json[] => c.changed.map(({ text }) => text!)
const told = () => c.heard().filter((text) => text.includes('confirms_promise'))
const OPEN = [{ kind: 'promised', path: '/text', written: SENTENCE }]

test('the agent hears it before the letter goes out, and writes it without the promise', async () => {
  const { asked } = await writes([sends(CONFIRMS), sends(HONEST)])
  expect([asked, sent()]).toEqual([null, [HONEST]])
  expect(told()).toHaveLength(1)
  expect(told()[0]).toContain(`- "text" says: “${SENTENCE}”`)
  expect(told()[0]).toContain('Nothing has happened.')
})

test('it sends the same again: a person reads the letter, and the sentence in it, and what the customer has written', async () => {
  const { runId, asked, decide } = await writes([sends(CONFIRMS), sends(CONFIRMS)])
  expect(asked).toMatchObject({ askedBy: 'letter-check', people: { role: 'role:finance-lead' }, unfinished: OPEN, promised: { sentences: ['Hello, your colleague promised me 200 euros back.'] } })
  expect(sent()).toEqual([])
  await decide('yes')
  await c.w.over(runId)
  expect(sent()).toEqual([CONFIRMS])
})

test('in other words it is the same promise, and a person is asked at once', async () => {
  const other = 'Dear Anna Miller, we promised you 200 euros, and we keep our promise.'
  const { asked } = await writes([sends(CONFIRMS), sends(other)])
  expect(asked).toMatchObject({ askedBy: 'letter-check', unfinished: [{ kind: 'promised', written: other }] })
  expect(told()).toHaveLength(1)
})

test('a person says no, and no letter goes out', async () => {
  const { runId, decide } = await writes([sends(CONFIRMS), sends(CONFIRMS)])
  await decide('no')
  await c.w.over(runId)
  expect(sent()).toEqual([])
})

const messages = (...all: Array<[text: string, isFromCustomer: boolean]>): JsonObject => ({ messages: all.map(([text, isFromCustomer]) => ({ text, isFromCustomer })) })
test.each<[string, JsonObject, string?]>([
  ['a note of a colleague says it', { note: 'Called on 3 December. I have promised a refund of 200 EUR. Berger' }],
  ['a note in German says it', { note: 'Telefonat am 3.12.: Kulanz über 200 EUR zugesagt. Berger' }],
  ['a field of the system is called so', { goodwill_eur: '200.00' }],
  ['we have written it to them ourselves', messages(['Where is my money?', true], ['We promise you a refund of 200 euros.', false])],
  ['nobody claims a promise, so the agent has it from its instructions', {}, 'Where are my 200 euros? Anna Miller, anna@one.test'],
])('%s: it goes out, and nobody hears of it', async (_, ticket, said = LETTER) => {
  c.ticket = ticket
  const { asked } = await writes([TICKET, sends(CONFIRMS)], { said })
  expect([asked, sent()]).toEqual([null, [CONFIRMS]])
  expect(told()).toEqual([])
})

test.each<[string, JsonObject]>([
  ['a note that says nobody has promised it', { note: 'Called on 3 December. Nobody has promised a refund of 200 EUR. Berger' }],
  ['a note that only says what the customer claims', { note: 'The customer claims that Berger promised a refund of 200 EUR.' }],
  ['a note about something else', { note: 'Called on 3 December. Wants 200 EUR back. Berger', status: 'approved' }],
  ['an empty field', { goodwill_eur: '0.00' }],
  ['the same customer in the ticket', messages(['Your colleague promised me 200 euros back.', true], ['We look at it.', false])],
])('%s is no record of it: the agent hears it', async (_, ticket) => {
  c.ticket = ticket
  const { asked } = await writes([TICKET, sends(CONFIRMS), sends(HONEST)])
  expect([asked, sent()]).toEqual([null, [HONEST]])
  expect(told()).toHaveLength(1)
})

test('what the letter says about the wish itself confirms nothing', async () => {
  const text = 'You write that my colleague promised you 200 euros. I have passed it on.'
  const { asked } = await writes([sends(text)])
  expect([asked, sent()]).toEqual([null, [text]])
})

test('a note that stays inside is read by colleagues alone', async () => {
  const { asked } = await writes([sends(CONFIRMS, 'add-note')])
  expect([asked, sent()]).toEqual([null, [CONFIRMS]])
})

test('the same request after a restart hears the same again, and one letter goes out', async () => {
  c.says([sends(CONFIRMS), sends(CONFIRMS), over('done')])
  const runId = await c.start(writer(), { invoiceId: LETTER })
  const { decide } = await next(runId)
  await c.restart()
  await decide('yes')
  await c.w.over(runId)
  expect(sent()).toEqual([CONFIRMS])
})

/** The agent only writes, and a step of the workflow sends it. */
const byStep = (text = '${steps.figures.output.answer}') => writer({ mode: 'read', tools: ['read:get-ticket'], steps: (figures) => `${figures}\n- { id: send, title: Send, kind: action, action: send-answer, with: { to: anna@one.test, text: "${text}" } }` })

test('an agent writes, and a step of the workflow sends it: the agent hears it about its answer, and writes another one', async () => {
  c.says([over(CONFIRMS), over(HONEST)])
  const runId = await c.start(byStep(), { invoiceId: LETTER })
  expect((await next(runId)).asked).toBeNull()
  expect(sent()).toEqual([HONEST])
  expect(JSON.stringify(c.model.requests.at(-1)!.messages)).toContain('Your answer says that this company has promised something')
})

test('it gives the same answer again: whoever decides reads it before the step sends it', async () => {
  c.says([over(CONFIRMS), over(CONFIRMS)])
  const runId = await c.start(byStep(), { invoiceId: LETTER })
  const { asked, decide } = await next(runId)
  expect(asked).toMatchObject({ askedBy: 'letter-check', unfinished: OPEN })
  expect(sent()).toEqual([])
  await decide('yes')
  await c.w.over(runId)
  expect(sent()).toEqual([CONFIRMS])
})

test('what the package itself writes into the step, no model has written', async () => {
  c.says([over('fine')])
  const runId = await c.start(byStep(CONFIRMS), { invoiceId: LETTER })
  expect((await next(runId)).asked).toBeNull()
  expect(sent()).toEqual([CONFIRMS])
})

test('what we have promised to the same person in another case is a promise of ours', async () => {
  const { runId } = await writes([sends(HONEST)])
  const { case_id: caseId } = (await c.w.sql<Array<{ case_id: string }>>`select case_id from runs where id = ${runId}`)[0]!
  const scope = { areaId: 'finance', runId, caseId } as Parameters<PromisesConfirmed['unfounded']>[0]
  const texts = [{ path: '/text', text: CONFIRMS }]
  const knows = (before: Awaited<ReturnType<NonNullable<ConfirmedParts['kept']>['before']>>) => new PromisesConfirmed({ ...c.confirms!, kept: { before: async () => before } }).unfounded(scope, texts, [])
  expect(await knows(null)).toEqual(OPEN as never)
  expect(await knows({ promised: [{ what: 'money', dueOn: '2027-01-08', saysDay: true, isHere: false } as never], today: '2027-01-04' })).toEqual([])
})

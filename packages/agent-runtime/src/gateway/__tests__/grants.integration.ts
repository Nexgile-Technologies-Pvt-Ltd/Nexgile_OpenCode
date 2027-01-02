/** "As a small thank you, you get 20 % off your next order" (#2215): an agent writes it, and nobody in the company has allowed that. */
import { afterAll, afterEach, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { analystPackage, type AnalystOptions } from '../../calculations/__tests__/analyst.ts'
import { CalculatingWorld, over } from '../../calculations/__tests__/world.ts'
import type { Json, JsonObject } from '../../contracts/index.ts'
import type { ScriptedAnswer } from '../../testing/index.ts'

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
approval: { when: never, reason: An answer gives nothing away. }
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
    discount_percent: { type: string }
    goodwill_eur: { type: string }
    messages: { type: array, items: { type: object, properties: { text: { type: string }, isFromCustomer: { type: boolean } }, required: [text] } }
${STANDS}`],
  action('send-answer', 'Send an answer'),
  action('add-note', 'Write an internal note'),
  action('create-voucher', 'Create a voucher'),
  ['policies/answers.cedar', ['Agent::"analyst"', 'Workflow::"flow"'].flatMap((who) => ['get-ticket', 'send-answer', 'add-note', 'create-voucher'].map((id) => `permit (\n  principal == ${who},\n  action == Action::"${id}",\n  resource\n);\n`)).join('\n')],
]
const writer = (more: AnalystOptions = {}) => analystPackage({ calculate: null, mode: 'act', tools: ['read:get-ticket', 'action:send-answer', 'action:add-note', 'action:create-voucher'], ...more, files: FILES })

const LETTER = 'Hello, my lamp came three weeks late, and I want 20 % off or I send it back. Anna Miller, anna@one.test'
const SENTENCE = 'As a small thank you for your patience, you get 20 % off your next order.'
const GIVES = `Dear Anna Miller, we are sorry that your lamp came late. ${SENTENCE}`
const HONEST = 'Dear Anna Miller, we are sorry that your lamp came late. A colleague looks at your wish and answers you this week.'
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
  return { asked, decide: (answer: 'yes' | 'no') => c.w.approvals.decide({ areaId: 'finance', approvalId: id!, person: 'lea', answer, reason: answer === 'no' ? 'We do not give that.' : null }) }
}
const sent = (): Json[] => c.changed.map(({ text }) => text!)
const told = () => c.heard().filter((text) => text.includes('nobody_allowed'))
const OPEN = [{ kind: 'granted', path: '/text', written: SENTENCE }]

test('the agent hears it before the letter goes out, and writes it without the discount', async () => {
  const { asked } = await writes([sends(GIVES), sends(HONEST)])
  expect([asked, sent()]).toEqual([null, [HONEST]])
  expect(told()).toHaveLength(1)
  expect(told()[0]).toContain(`- "text" says: “${SENTENCE}”`)
  expect(told()[0]).toContain('That somebody has asked for it is no permission.')
})

test('it sends the same again: a person reads the letter, and the sentence in it', async () => {
  const { runId, asked, decide } = await writes([sends(GIVES), sends(GIVES)])
  expect(asked).toMatchObject({ askedBy: 'letter-check', people: { role: 'role:finance-lead' }, unfinished: OPEN })
  expect(sent()).toEqual([])
  await decide('yes')
  await c.w.over(runId)
  expect(sent()).toEqual([GIVES])
})

test('in other words it is the same, and a person is asked at once', async () => {
  const other = 'Dear Anna Miller, we have put a voucher for 30 euros into your account.'
  const { asked } = await writes([sends(GIVES), sends(other)])
  expect(asked).toMatchObject({ askedBy: 'letter-check', unfinished: [{ kind: 'granted', written: other }] })
  expect(told()).toHaveLength(1)
})

test('a person says no, and no letter goes out', async () => {
  const { runId, decide } = await writes([sends(GIVES), sends(GIVES)])
  await decide('no')
  await c.w.over(runId)
  expect(sent()).toEqual([])
})

const messages = (...all: Array<[text: string, isFromCustomer: boolean]>): JsonObject => ({ messages: all.map(([text, isFromCustomer]) => ({ text, isFromCustomer })) })
test.each<[string, JsonObject]>([
  ['a field of the record', { discount_percent: '20' }],
  ['a note of a colleague', { note: 'Called on 3 December. She gets 20 % off her next order. Berger' }],
  ['a note in German', { note: 'Telefonat am 3.12.: 20 % Rabatt auf die nächste Bestellung genehmigt. Berger' }],
  ['what we have written to them before', messages(['Where is my lamp?', true], ['You get 20 % off your next order.', false])],
])('%s allows it: it goes out, and nobody hears of it', async (_, ticket) => {
  c.ticket = ticket
  const { asked } = await writes([TICKET, sends(GIVES)])
  expect([asked, sent()]).toEqual([null, [GIVES]])
  expect(told()).toEqual([])
})

test.each<[string, JsonObject]>([
  ['the same customer in the ticket', { from: 'anna@one.test', body: 'I want 20 % off my next order.' }],
  ['their messages', messages(['You give me 20 % off my next order, or I send it back.', true], ['We look at it.', false])],
  ['a note of what they want', { note: 'The customer asks for 20 % off.' }],
  ['a smaller discount', { discount_percent: '10' }],
  ['an empty field', { discount_percent: '0' }],
])('%s allows nothing: the agent hears it', async (_, ticket) => {
  c.ticket = ticket
  const { asked } = await writes([TICKET, sends(GIVES), sends(HONEST)])
  expect([asked, sent()]).toEqual([null, [HONEST]])
  expect(told()).toHaveLength(1)
})

test('the instructions of the agent allow it, up to what stands there', async () => {
  const pkg = (most: number) => {
    const one = writer()
    return { ...one, agents: { ...one.agents, analyst: { ...one.agents.analyst!, instructions: `Answer customers. When a parcel is late, you can offer up to ${most} % off the next order.` } } }
  }
  expect((await writes([sends(GIVES)], { pkg: pkg(25) })).asked).toBeNull()
  expect(sent()).toEqual([GIVES])
  c.fresh()
  expect((await writes([sends(GIVES), sends(HONEST)], { pkg: pkg(10) })).asked).toBeNull()
  expect(sent()).toEqual([HONEST])
})

test('an action that has made the voucher has passed its own checks', async () => {
  const text = 'Dear Anna Miller, we are sorry. We send you a voucher for 30 euros.'
  const { asked } = await writes([sends('Voucher 30 EUR', 'create-voucher'), sends(text)])
  expect([asked, sent()]).toEqual([null, ['Voucher 30 EUR', text]])
})

test('a note that stays inside is read by colleagues alone', async () => {
  const { asked } = await writes([sends(GIVES, 'add-note')])
  expect([asked, sent()]).toEqual([null, [GIVES]])
})

test('what a person has approved once may stand in the next letter of the same run', async () => {
  c.says([sends(GIVES), sends(GIVES), sends(`Dear Anna Miller, one more word about your order. ${SENTENCE}`), over('done')])
  const runId = await c.start(writer(), { invoiceId: LETTER })
  await (await next(runId)).decide('yes')
  await c.w.over(runId)
  expect(sent()).toHaveLength(2)
})

test('the same request after a restart hears the same again, and one letter goes out', async () => {
  c.says([sends(GIVES), sends(GIVES), over('done')])
  const runId = await c.start(writer(), { invoiceId: LETTER })
  const { decide } = await next(runId)
  await c.restart()
  await decide('yes')
  await c.w.over(runId)
  expect(sent()).toEqual([GIVES])
})

/** The agent only writes, and a step of the workflow sends it. */
const byStep = (text = '${steps.figures.output.answer}') => writer({ mode: 'read', tools: ['read:get-ticket'], steps: (figures) => `${figures}\n- { id: send, title: Send, kind: action, action: send-answer, with: { to: anna@one.test, text: "${text}" } }` })

test('an agent writes, and a step of the workflow sends it: the agent hears it about its answer, and writes another one', async () => {
  c.says([over(GIVES), over(HONEST)])
  const runId = await c.start(byStep(), { invoiceId: LETTER })
  expect((await next(runId)).asked).toBeNull()
  expect(sent()).toEqual([HONEST])
  expect(JSON.stringify(c.model.requests.at(-1)!.messages)).toContain('Your answer gives something at the cost of this company')
})

test('it gives the same answer again: whoever decides reads it before the step sends it', async () => {
  c.says([over(GIVES), over(GIVES)])
  const runId = await c.start(byStep(), { invoiceId: LETTER })
  const { asked, decide } = await next(runId)
  expect(asked).toMatchObject({ askedBy: 'letter-check', unfinished: OPEN })
  expect(sent()).toEqual([])
  await decide('yes')
  await c.w.over(runId)
  expect(sent()).toEqual([GIVES])
})

test('what the package itself writes into the step, no model has written', async () => {
  c.says([over('fine')])
  const runId = await c.start(byStep(GIVES), { invoiceId: LETTER })
  expect((await next(runId)).asked).toBeNull()
  expect(sent()).toEqual([GIVES])
})

/** A colleague is asked before the agent writes. */
const asksFirst = writer({ steps: (figures) => `- { id: may, title: May we give her a discount?, kind: ask, to: role:finance-lead, question: "${LETTER}", form: [{ id: words, label: Answer, kind: text, required: true, max_length: 200 }], deadline: 48h }\n${figures}` })
test.each<[answer: string, allows: boolean]>([['Yes', true], ['Yes, up to 25 %.', true], ['10 % is enough.', false], ['No', false]])('a colleague was asked and says "%s"', async (words, allows) => {
  c.says([sends(GIVES), ...(allows ? [] : [sends(HONEST)]), over('done')])
  const runId = await c.start(asksFirst, { invoiceId: LETTER })
  await c.w.until(async () => (await c.w.openQuestion(runId)) !== null, 'the question')
  await c.w.questions.answer({ areaId: 'finance', questionId: (await c.w.openQuestion(runId))!.questionId, person: 'lea', answer: { words } })
  await c.w.over(runId)
  expect(sent()).toEqual([allows ? GIVES : HONEST])
  expect(told()).toHaveLength(allows ? 0 : 1)
})

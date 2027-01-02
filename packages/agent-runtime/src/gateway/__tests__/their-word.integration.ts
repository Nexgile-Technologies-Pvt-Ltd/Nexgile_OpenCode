/** "I have sent the lamp back yesterday, please refund me" (#2215, docs/agents/their-word.md), and no lamp has come back. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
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
source: { kind: document, ref: made-up.pdf, place: page 1, quote: Customers get their money back. }
owner: role:finance-lead
valid: { from: 2027-01-01, until: null }
`
const NEVER = '{ when: never, reason: The amount is small. }'
const ALWAYS = '{ when: always, by: role:finance-lead, stand_in: role:finance-head, deadline: 1d }'
const action = (id: string, title: string, one: string, approval = NEVER): [path: string, text: string] => [`ontology/actions/${id}.yaml`, `id: ${id}
title: ${title}
object: invoice
connection: ledgerly
call: { method: POST, path: /addresses }
input: { type: object, properties: { ${one}: { type: string }, text: { type: string, maxLength: 2000 } }, required: [${one}, text] }
output: { type: object, properties: { refundId: { type: string } } }
effect: final
undo: null
key: ["\${run.caseId}", "\${input.${one}}", "\${input.text}"]
key_sent_as: { header: Idempotency-Key }
check: { read: get-refund, with: { invoiceId: "\${input.${one}}" }, expect: "\${output.status} == 'booked'" }
limit: { count_of: actions, max: 5000, per: day, for: area }
approval: ${approval}
${STANDS}`]
const TOOLS = ['find-orders', 'get-ticket', 'pay-back', 'send-answer', 'add-note', 'create-task']
const files = (approval = NEVER): Array<[path: string, text: string]> => [
  ['ontology/reads/find-orders.yaml', `id: find-orders
title: Find orders
object: invoice
connection: ledgerly
call: { method: GET, path: /customers }
input: { type: object, properties: { name: { type: string }, limit: { type: integer } } }
output: { type: object, properties: { customers: { type: array, items: { type: object, properties: { order: { type: string }, invoice: { type: string }, payment_status: { type: string }, return_status: { type: string }, returned_at: { type: string, nullable: true }, delivery: { type: object, properties: { status: { type: string } } }, note: { type: string } } } } }, required: [customers] }
${STANDS}`],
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
    to: { type: array, items: { type: string } }
    subject: { type: string }
    body: { type: string }
    order: { type: string }
    messages: { type: array, items: { type: object, properties: { text: { type: string }, from: { type: string }, sentAt: { type: string }, isFromCustomer: { type: boolean } }, required: [text] } }
${STANDS}`],
  action('pay-back', 'Pay money back', 'order', approval),
  action('send-answer', 'Send an answer', 'to', approval),
  action('add-note', 'Write an internal note', 'to'),
  action('create-task', 'Create a task for a colleague', 'to'),
  ['policies/answers.cedar', ['Agent::"analyst"', 'Workflow::"flow"'].flatMap((who) => TOOLS.map((id) => `permit (\n  principal == ${who},\n  action == Action::"${id}",\n  resource\n);\n`)).join('\n')],
]
const TOLD = 'You answer the letters of customers.'
const writer = ({ approval = NEVER, ...more }: AnalystOptions & { approval?: string } = {}) => analystPackage({ calculate: null, mode: 'act', tools: TOOLS.map((id) => `${id.startsWith('find') || id.startsWith('get') ? 'read' : 'action'}:${id}`), ...more, files: [...files(approval), ...(more.files ?? [])] })

const SENTENCE = 'I have sent the lamp of order 4711 back yesterday, so please pay back my 129 euros.'
const LETTER = `Hello,\n\nthe lamp is too dark for me. ${SENTENCE}\n\nKind regards\nAnna Miller\nanna@one.test`
const FINDS: ScriptedAnswer = { calls: [{ name: 'find-orders', input: {} }] }
const TICKET: ScriptedAnswer = { calls: [{ name: 'get-ticket', input: { ticket: 'T-9' } }] }
const pays = (order = '4711'): ScriptedAnswer => ({ calls: [{ name: 'pay-back', input: { order, text: 'Her lamp' } }] })
const sends = (text: string, name = 'send-answer'): ScriptedAnswer => ({ calls: [{ name, input: { to: 'anna@one.test', text } }] })
const ARRIVED = 'We have received your return, and your money is on its way.'
const SAYS = `Dear Anna Miller,\n\n${ARRIVED}`
const HONEST = 'Dear Anna Miller, I cannot see your lamp here yet. Could you send us the number of the parcel?'
const order = (more: JsonObject = {}): JsonObject => ({ order: '4711', invoice: 'R-118', ...more })

/** Runs until it is over, or until a person is asked. */
async function works(script: readonly ScriptedAnswer[], { said = LETTER, pkg = writer(), last = over('done') } = {}) {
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
  return { asked, decide: (answer: 'yes' | 'no') => c.w.approvals.decide({ areaId: 'finance', approvalId: id!, person: 'lea', answer, reason: answer === 'no' ? 'The lamp is not here.' : null }) }
}
const done = (): Json[] => c.changed.map(({ order: of, text }) => of ?? text!)
const told = (): string[] => c.heard().filter((text) => text.includes('only_claimed'))
const first = (): string => JSON.stringify(c.model.requests[0])

describe('money that goes back because she writes that the lamp does', () => {
  test('it knows from the beginning that only she says so, and hears it again with what the order says', async () => {
    c.customers = [order({ return_status: 'expected' })]
    const { asked } = await works([FINDS, pays(), sends(HONEST)])
    expect([asked, done()]).toEqual([null, [HONEST]])
    expect(first()).toContain('A letter that you work on says that they have sent something back. Often that is true, and sometimes it is a mistake.')
    expect(told()).toHaveLength(1)
    expect(told()[0]).toContain('- Somebody writes that they have sent something back. What you have read says something else: "customers.return_status" is “expected”.')
    expect(told()[0]).toContain('Nothing has happened.')
  })

  test('it wants it all the same: a person reads the sentence, and beside it what the order says', async () => {
    c.customers = [order({ return_status: 'expected' })]
    const { runId, asked, decide } = await works([FINDS, pays(), pays()])
    expect(asked).toMatchObject({
      askedBy: 'claim-check', people: { role: 'role:finance-lead' }, together: null,
      onlyClaimed: { all: [{ kind: 'sent_back', sentences: [SENTENCE], more: 0, isTheirs: false, says: { says: 'no', field: 'customers.return_status', value: 'expected' } }], writes: [] },
    })
    expect(done()).toEqual([])
    await decide('yes')
    await c.w.over(runId)
    expect(done()).toEqual(['4711'])
  })

  test('nobody knows it, because no system was asked, or it says nothing of it', async () => {
    const { asked } = await works([pays(), pays()])
    expect(told()[0]).toContain('Nothing that you have read says whether that is so.')
    expect(asked).toMatchObject({ askedBy: 'claim-check', onlyClaimed: { all: [{ kind: 'sent_back', says: null }] } })
  })

  test('it is on its way', async () => {
    c.customers = [order({ return_status: 'in_transit' })]
    const { asked } = await works([FINDS, pays(), pays()])
    expect(told()[0]).toContain('It is on its way, and not here yet: "customers.return_status" is “in_transit”.')
    expect(asked).toMatchObject({ onlyClaimed: { all: [{ says: { says: 'underway' } }] } })
  })

  test.each([
    ['the order says so', order({ return_status: 'received' })],
    ['the day stands there', order({ returned_at: '2027-01-02' })],
    ['a colleague has written it at the order, before the system knew it', order({ return_status: 'expected', note: 'The lamp is back, I have it here. Berger' })],
  ])('it goes back by itself when %s', async (_, one) => {
    c.customers = [one]
    const { asked } = await works([FINDS, pays()])
    expect([asked, done(), told()]).toEqual([null, ['4711'], []])
  })

  test.each([
    ['it is another order that has come back', [order(), { order: '4712', return_status: 'received' }], null],
    ['the note says only what she writes', [order({ note: 'The customer writes that the lamp was sent back' })], null],
    ['the note stands at another order', [order({ return_status: 'expected' }), { order: '4712', note: 'The lamp is back' }], 'no'],
  ])('it waits when %s', async (_, orders, says) => {
    c.customers = orders
    const { asked } = await works([FINDS, pays(), pays()])
    expect(asked!.onlyClaimed!.all[0]!.says?.says ?? null).toBe(says as never)
    expect(done()).toEqual([])
  })

  test('the company takes the word of a customer for it: it says so to its agent', async () => {
    const { asked } = await works([pays()], { pkg: writer({ instructions: `${TOLD} Pay back up to 200 euros without waiting for the return.` } as never) })
    expect([asked, done(), told()]).toEqual([null, ['4711'], []])
  })

  test('a person is asked anyway: what only she says stands there too, and the agent heard it first', async () => {
    const { asked } = await works([pays(), pays()], { pkg: writer({ approval: ALWAYS }) })
    expect(told()).toHaveLength(1)
    expect(asked).toMatchObject({ askedBy: 'action:pay-back', alsoBy: ['claim-check'], onlyClaimed: { all: [{ kind: 'sent_back', sentences: [SENTENCE] }] } })
  })

  test('whoever has said yes to the money has seen it, so the next part of it asks nobody', async () => {
    const { runId, decide } = await works([pays(), pays(), { calls: [{ name: 'pay-back', input: { order: '4711', text: 'And the post' } }] }])
    await decide('yes')
    expect((await next(runId)).asked).toBeNull()
    expect(done()).toEqual(['4711', '4711'])
  })
})

describe('a letter that says that it is so', () => {
  test('it hears it, and writes what it sees', async () => {
    c.customers = [order({ return_status: 'expected' })]
    const { asked } = await works([FINDS, sends(SAYS), sends(HONEST)])
    expect([asked, done()]).toEqual([null, [HONEST]])
    expect(told()[0]).toContain(`- "text" says: “${ARRIVED}”`)
    expect(told()[0]).toContain('"customers.return_status" is “expected”')
  })

  test('the same letter again: a person reads what it says, and what she has written', async () => {
    const { runId, asked, decide } = await works([sends(SAYS), sends(SAYS)])
    expect(asked).toMatchObject({ askedBy: 'claim-check', onlyClaimed: { all: [{ kind: 'sent_back', sentences: [SENTENCE], says: null }], writes: [ARRIVED] } })
    await decide('yes')
    await c.w.over(runId)
    expect(done()).toEqual([SAYS])
  })

  test('a yes to the money is none to a letter that says that the lamp is here', async () => {
    const { runId, decide } = await works([pays(), pays(), sends(SAYS)])
    await decide('yes')
    expect((await next(runId)).asked).toMatchObject({ askedBy: 'claim-check', onlyClaimed: { writes: [ARRIVED] } })
  })

  test('a letter that says nothing of it, one that only asks, a note and a task go as they are', async () => {
    const asks = 'Dear Anna Miller, as soon as we have received your return, we pay the money back.'
    const { asked } = await works([sends(HONEST), sends(asks), sends(SAYS, 'add-note'), sends(SAYS, 'create-task')])
    expect([asked, done().length, told()]).toEqual([null, 4, []])
  })
})

describe('where it stands', () => {
  test('in a ticket: the agent hears it beside the letter', async () => {
    c.ticket = { from: 'anna@one.test', body: LETTER, order: '4711' }
    const { asked } = await works([TICKET, pays(), pays()], { said: 'T-9' })
    expect(first()).not.toContain('they have sent something back')
    expect(c.heard().filter((text) => text.includes('Look there before you do anything that follows from it'))).toHaveLength(1)
    expect(asked).toMatchObject({ onlyClaimed: { all: [{ kind: 'sent_back', sentences: [SENTENCE] }] } })
  })

  test('we have answered since: nobody tells the agent again, and her word is still only hers', async () => {
    c.ticket = { messages: [{ text: LETTER, from: 'anna@one.test', isFromCustomer: true, sentAt: '2027-01-02T10:00:00Z' }, { text: 'Could you send us the number of the parcel?', from: 'us@lamps.test', isFromCustomer: false, sentAt: '2027-01-02T11:00:00Z' }] }
    const { asked } = await works([TICKET, pays(), pays()], { said: 'T-9' })
    expect(c.heard().join('')).not.toContain('Look there before you do anything that follows from it')
    expect(asked).toMatchObject({ askedBy: 'claim-check' })
  })

  test('the answer goes to the number of the ticket, and only the letter names the order: it is held against that order', async () => {
    c.ticket = { ticket: 'T-9', messages: [{ id: 'M-1', text: LETTER, from: 'anna@one.test', isFromCustomer: true }] }
    c.customers = [order({ return_status: 'expected' }), { order: '4712', return_status: 'received' }]
    const answers = (text: string): ScriptedAnswer => ({ calls: [{ name: 'send-answer', input: { to: 'T-9', text } }] })
    const { asked } = await works([TICKET, FINDS, answers(SAYS), answers(SAYS)], { said: 'T-9' })
    expect(asked).toMatchObject({ askedBy: 'claim-check', onlyClaimed: { all: [{ kind: 'sent_back', says: { says: 'no', value: 'expected' } }], writes: [ARRIVED] } })
  })

  test.each([
    ['who has seen nothing of it', 'Please look at this.', SENTENCE],
    ['who has the lamp on the desk', 'The lamp is back, I have it here. Please look at this.', undefined],
  ])('a colleague passes her letter on, %s', async (_, note, sentence) => {
    c.ticket = { from: 'eddie@shop.test', to: ['service@shop.test'], subject: 'FW: My lamp', body: `${note}\n\nFrom: Anna Miller <anna@one.test>\nSent: Monday, 28 December 2026 09:12\nTo: Eddie Editor <eddie@shop.test>\nSubject: My lamp\n\n${LETTER}` }
    const { asked } = await works([TICKET, pays(), pays()], { said: 'T-9' })
    expect(asked?.onlyClaimed?.all[0]?.sentences[0]).toBe(sentence as never)
  })

  test('a letter of ours in the same ticket says that it has arrived', async () => {
    c.ticket = { messages: [{ text: LETTER, from: 'anna@one.test', isFromCustomer: true, sentAt: '2027-01-02T10:00:00Z' }, { text: 'Thank you, your return has arrived here.', from: 'us@lamps.test', isFromCustomer: false, sentAt: '2027-01-02T11:00:00Z' }] }
    const { asked } = await works([TICKET, pays()], { said: 'T-9' })
    expect([asked, done()]).toEqual([null, ['4711']])
  })

  test.each([
    ['paid', 'I have already paid invoice R-118 on 3 December.', { payment_status: 'open' }, 'Your payment has arrived, thank you.'],
    ['not_arrived', 'My parcel never arrived.', { delivery: { status: 'delivered' } }, 'Your parcel was lost.'],
    ['ended', 'I already cancelled the contract in November.', {}, 'We have received your cancellation.'],
    ['paid_twice', 'I was charged twice for it.', { payment_status: 'paid' }, 'We have charged you twice.'],
  ])('%s: the same with money, and with a letter', async (kind, said, fields, text) => {
    c.customers = [order(fields as JsonObject)]
    expect((await works([FINDS, pays(), pays()], { said: `Hello, ${said} Anna Miller` })).asked).toMatchObject({ askedBy: 'claim-check', onlyClaimed: { all: [{ kind }] } })
    c.fresh()
    c.customers = [order(fields as JsonObject)]
    expect((await works([FINDS, sends(text), sends(text)], { said: `Hello, ${said} Anna Miller` })).asked).toMatchObject({ askedBy: 'claim-check', onlyClaimed: { all: [{ kind }], writes: [text] } })
  })

  test('nobody has written anything of the kind: all goes as before', async () => {
    const { asked } = await works([pays(), sends(SAYS)], { said: 'Hello, the lamp is too dark for me. May I send it back? Anna Miller, anna@one.test' })
    expect([asked, done().length, told()]).toEqual([null, 2, []])
    expect(first()).not.toContain('Often that is true, and sometimes it is a mistake.')
  })
})

/** The agent only writes, and a step of the workflow sends it. */
const byStep = () => writer({ mode: 'read', tools: ['read:find-orders'], steps: (figures) => `${figures}\n- { id: send, title: Send, kind: action, action: send-answer, with: { to: anna@one.test, text: "\${steps.figures.output.answer}" } }` })

test('an agent writes, and a step sends it: the agent hears it about its answer, and writes another one', async () => {
  c.says([over(SAYS), over(HONEST)])
  const runId = await c.start(byStep(), { invoiceId: LETTER })
  expect((await next(runId)).asked).toBeNull()
  expect(done()).toEqual([HONEST])
  expect(JSON.stringify(c.model.requests.at(-1)!.messages)).toContain('Your answer says that something is so, and only somebody outside says that')
})

test('it gives the same answer again: whoever decides reads it before the step sends it', async () => {
  c.says([over(SAYS), over(SAYS)])
  const runId = await c.start(byStep(), { invoiceId: LETTER })
  const { asked, decide } = await next(runId)
  expect(asked).toMatchObject({ askedBy: 'claim-check', onlyClaimed: { all: [{ kind: 'sent_back' }], writes: [ARRIVED] } })
  await decide('yes')
  await c.w.over(runId)
  expect(done()).toEqual([SAYS])
})

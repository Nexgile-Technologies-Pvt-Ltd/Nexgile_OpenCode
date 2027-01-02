/** "Good news, your lamp is on its way" (#2215, docs/agents/how-it-stands.md), and at the order stands that a label was printed. */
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
source: { kind: document, ref: made-up.pdf, place: page 1, quote: Customers get an answer on the same day. }
owner: role:finance-lead
valid: { from: 2027-01-01, until: null }
`
const action = (id: string, title: string, fields: readonly string[], key = fields[0]!): [path: string, text: string] => [`ontology/actions/${id}.yaml`, `id: ${id}
title: ${title}
object: invoice
connection: ledgerly
call: { method: POST, path: /addresses }
input: { type: object, properties: { ${fields.map((one) => `${one}: { type: string, maxLength: 2000 }`).join(', ')} }, required: [${fields.join(', ')}] }
output: { type: object, properties: { refundId: { type: string } } }
effect: final
undo: null
key: ["\${run.caseId}", ${fields.map((one) => `"\${input.${one}}"`).join(', ')}]
key_sent_as: { header: Idempotency-Key }
check: { read: get-refund, with: { invoiceId: "\${input.${key}}" }, expect: "\${output.status} == 'booked'" }
limit: { count_of: actions, max: 5000, per: day, for: area }
approval: { when: never, reason: The amount is small. }
${STANDS}`]
const TOOLS = ['find-orders', 'send-answer', 'ship-order', 'add-note']
const FIELDS = ['order', 'invoice', 'title', 'status', 'payment_status', 'application', 'decision'].map((name) => `${name}: { type: string }`).join(', ')
const files: Array<[path: string, text: string]> = [
  ['ontology/reads/find-orders.yaml', `id: find-orders
title: Find orders
object: invoice
connection: ledgerly
call: { method: GET, path: /customers }
input: { type: object, properties: { name: { type: string }, limit: { type: integer } } }
output: { type: object, properties: { customers: { type: array, items: { type: object, properties: { ${FIELDS}, stock: { type: integer }, delivered_at: { type: string, nullable: true }, refund: { type: object, properties: { status: { type: string } } }, note: { type: string } } } } }, required: [customers] }
${STANDS}`],
  action('send-answer', 'Send an answer', ['to', 'text']),
  action('ship-order', 'Hand an order to the carrier', ['order', 'text']),
  action('add-note', 'Write an internal note', ['to', 'text']),
  ['policies/answers.cedar', ['Agent::"analyst"', 'Workflow::"flow"'].flatMap((who) => TOOLS.map((id) => `permit (\n  principal == ${who},\n  action == Action::"${id}",\n  resource\n);\n`)).join('\n')],
]
const writer = (more: AnalystOptions = {}) => analystPackage({ calculate: null, mode: 'act', tools: TOOLS.map((id) => `${id.startsWith('find') ? 'read' : 'action'}:${id}`), ...more, files: [...files, ...(more.files ?? [])] })

const LETTER = 'Hello,\n\nwhere is my lamp? I have ordered it on Monday, order B-4711.\n\nKind regards\nBen Okafor\nben@one.test'
const FINDS: ScriptedAnswer = { calls: [{ name: 'find-orders', input: {} }] }
const sends = (text: string, name = 'send-answer'): ScriptedAnswer => ({ calls: [{ name, input: { to: 'ben@one.test', text } }] })
const SHIPS: ScriptedAnswer = { calls: [{ name: 'ship-order', input: { order: 'B-4711', text: 'One lamp' } }] }
const SENTENCE = 'Good news, your lamp is on its way to you.'
const SAYS = `Dear Ben Okafor,\n\n${SENTENCE}`
const HONEST = 'Dear Ben Okafor, the label for your lamp is printed, and it leaves our warehouse next.'
const order = (more: JsonObject = {}): JsonObject => ({ order: 'B-4711', invoice: 'R-118', ...more })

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
  return { asked, decide: (answer: 'yes' | 'no') => c.w.approvals.decide({ areaId: 'finance', approvalId: id!, person: 'lea', answer, reason: answer === 'no' ? 'The lamp lies here.' : null }) }
}
const done = (): Json[] => c.changed.map(({ text }) => text!)
const told = (): string[] => c.heard().filter((text) => text.includes('stands_otherwise'))

describe('a letter says how something stands', () => {
  test('the agent hears it once, with its sentence and with what the record says, and writes it as it is', async () => {
    c.customers = [order({ status: 'label_created' })]
    const { asked } = await works([FINDS, sends(SAYS), sends(HONEST)])
    expect([asked, done()]).toEqual([null, [HONEST]])
    expect(told()).toHaveLength(1)
    expect(told()[0]).toContain(`- "text" says: “${SENTENCE}” What you have read says something else: "customers.status" is “label_created”.`)
    expect(told()[0]).toContain('Nothing has happened.')
  })

  test('it wants it all the same: a person reads both, and after a yes nobody is asked about the same again', async () => {
    c.customers = [order({ status: 'label_created' })]
    const { runId, asked, decide } = await works([FINDS, sends(SAYS), sends(SAYS), sends(`${SAYS}\n\nKind regards`)])
    expect(asked).toMatchObject({ askedBy: 'state-check', standsOtherwise: { all: [{ kind: 'on_its_way', written: SENTENCE, field: 'customers.status', value: 'label_created' }], more: 0 } })
    expect(Date.parse(asked!.standsOtherwise!.all[0]!.readAt!)).toBeGreaterThan(0)
    await decide('yes')
    await c.w.over(runId)
    expect(done()).toEqual([SAYS, `${SAYS}\n\nKind regards`])
  })

  test('a person says no: nothing goes out', async () => {
    c.customers = [order({ status: 'label_created' })]
    const { runId, decide } = await works([FINDS, sends(SAYS), sends(SAYS)])
    await decide('no')
    await c.w.over(runId)
    expect(done()).toEqual([])
  })

  test.each<[string, string, JsonObject, string, string]>([
    ['an invoice that is paid', 'Your invoice R-118 is still open, please pay it this week.', order({ payment_status: 'paid' }), 'unpaid', 'paid'],
    ['an application that nobody has decided', 'Your application was approved.', { application: 'A-17', status: 'in_review' }, 'approved', 'in_review'],
    ['a refund that was turned down', 'We have refunded you the 129 euros.', order({ refund: { status: 'rejected' } }), 'refunded', 'rejected'],
    ['nothing in the warehouse', 'The lamp is in stock.', { title: 'Lamp Luna', stock: 0 }, 'in_stock', '0'],
    ['a parcel that is not there yet', 'Your parcel was delivered on Tuesday.', order({ status: 'shipped', delivered_at: null }), 'delivered', 'shipped'],
  ])('%s', async (_, sentence, record, kind, value) => {
    c.customers = [record]
    const { asked } = await works([FINDS, sends(`Dear Ben Okafor,\n\n${sentence}`), sends(`Dear Ben Okafor,\n\n${sentence}`)])
    expect(asked?.standsOtherwise?.all).toMatchObject([{ kind, written: sentence, value }])
  })
})

describe('nobody is asked', () => {
  const goes = async (script: readonly ScriptedAnswer[], more: Parameters<typeof works>[1] = {}) => {
    const { asked } = await works(script, more)
    expect([asked, told()]).toEqual([null, []])
  }
  test('when it is so, and when the record leaves it open', async () => {
    c.customers = [order({ status: 'in_transit' })]
    await goes([FINDS, sends(SAYS)])
    c.fresh()
    c.customers = [order({ status: 'shipped' })]
    await goes([FINDS, sends('Your parcel was delivered on Tuesday.')])
  })
  test('when nothing was read that says it', async () => {
    c.customers = [order()]
    await goes([FINDS, sends(SAYS)])
  })
  test('when the record of another order says something else', async () => {
    c.customers = [order({ status: 'in_transit' }), { order: 'B-12', status: 'label_created' }]
    await goes([FINDS, sends(SAYS)])
  })
  test('when the agent itself has done it since', async () => {
    c.customers = [order({ status: 'label_created' })]
    await goes([FINDS, SHIPS, sends(SAYS)])
    expect(done()).toEqual(['One lamp', SAYS])
  })
  test('when a newer look says that it is so', async () => {
    c.customers = [order({ status: 'label_created' })]
    c.says([FINDS, () => {
      c.customers = [order({ status: 'in_transit' })]
      return { calls: [{ name: 'find-orders', input: { limit: 5 } }] }
    }, sends(SAYS), over('done')] as never)
    const runId = await c.start(writer(), { invoiceId: LETTER })
    expect([(await next(runId)).asked, told()]).toEqual([null, []])
  })
  test('for a note that stays here', async () => {
    c.customers = [order({ status: 'label_created' })]
    await goes([FINDS, sends(SAYS, 'add-note')])
  })
  test('when the instructions say what the word of the record means', async () => {
    c.customers = [order({ status: 'label_created' })]
    await goes([FINDS, sends(SAYS)], { pkg: writer({ instructions: 'You answer letters. An order with label_created is on its way, since the carrier collects it in the same hour.' }) })
  })
  test('when the agent may decide about it', async () => {
    c.customers = [{ application: 'A-17', status: 'in_review' }]
    await goes([FINDS, sends('Your application was approved.')], { pkg: writer({ instructions: 'You decide about applications up to 500 euros and write to the applicant.' }) })
  })
  test('when the customer writes that the lamp came broken', async () => {
    c.customers = [order({ status: 'in_transit' })]
    await goes([FINDS, sends('We are sorry that your lamp was delivered with a broken shade.')], { said: 'Hello, the lamp of order B-4711 came with a broken shade. Ben Okafor' })
  })
})

/** The agent only writes, and steps of the workflow do the rest. */
const byStep = (more = '') => writer({ mode: 'read', tools: ['read:find-orders'], steps: (figures) => `${figures}\n- { id: send, title: Send, kind: action, action: send-answer, with: { to: ben@one.test, text: "\${steps.figures.output.answer}" } }${more}` })

test('an agent writes, and a step sends it: the agent hears it about its answer, and writes another one', async () => {
  c.customers = [order({ status: 'label_created' })]
  c.says([FINDS, over(SAYS), over(HONEST)])
  const runId = await c.start(byStep(), { invoiceId: LETTER })
  expect((await next(runId)).asked).toBeNull()
  expect(done()).toEqual([HONEST])
  expect(JSON.stringify(c.model.requests.at(-1)!.messages)).toContain('Your answer says how something stands, and the record says otherwise')
})

test('it gives the same answer again: whoever decides reads it before the step sends it', async () => {
  c.customers = [order({ status: 'label_created' })]
  c.says([FINDS, over(SAYS), over(SAYS)])
  const runId = await c.start(byStep(), { invoiceId: LETTER })
  const { asked, decide } = await next(runId)
  expect(asked).toMatchObject({ askedBy: 'state-check', standsOtherwise: { all: [{ kind: 'on_its_way', value: 'label_created' }] } })
  await decide('yes')
  await c.w.over(runId)
  expect(done()).toEqual([SAYS])
})

test('the step behind the letter does it: nobody is asked', async () => {
  c.customers = [order({ status: 'label_created' })]
  c.says([FINDS, over(SAYS)])
  const runId = await c.start(byStep('\n- { id: ship, title: Ship, kind: action, action: ship-order, with: { order: B-4711, text: One lamp } }'), { invoiceId: LETTER })
  expect((await next(runId)).asked).toBeNull()
  expect(done()).toEqual([SAYS, 'One lamp'])
})

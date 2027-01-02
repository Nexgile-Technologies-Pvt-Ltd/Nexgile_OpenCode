/** "You get 84.03 euros back", and Anna has paid 100 (#2215): the agent took the number out of `net_amount`. */
import { afterAll, afterEach, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { analystPackage, type AnalystOptions } from '../../calculations/__tests__/analyst.ts'
import { CalculatingWorld, over } from '../../calculations/__tests__/world.ts'
import type { Json, JsonObject } from '../../contracts/index.ts'
import type { ScriptedAnswer } from '../../testing/index.ts'

setDefaultTimeout(60_000)

const ORDER = { id: 'O-1', name: 'Lamp', buyer: 'anna@one.test', net_amount: '84.03', tax_amount: '15.97', gross_amount: '100.00', currency: 'EUR' }

let c: CalculatingWorld
beforeAll(async () => void (c = await CalculatingWorld.open()), 30_000)
afterAll(() => c?.w.drop())
beforeEach(() => {
  c.fresh()
  c.customers = [ORDER]
})
afterEach(() => expect(c.w.warnings).toEqual([]))

const STANDS = `state: approved
source: { kind: document, ref: made-up.pdf, place: page 1, quote: Customers get an answer. }
owner: role:finance-lead
valid: { from: 2027-01-01, until: null }
`
const MONEY = ', amount: { type: string, format: decimal, currency: EUR }'
const action = (id: string, title: string, more = ''): [path: string, text: string] => [`ontology/actions/${id}.yaml`, `id: ${id}
title: ${title}
object: invoice
connection: ledgerly
call: { method: POST, path: /addresses }
input: { type: object, properties: { to: { type: string }, text: { type: string, maxLength: 2000 }${more} }, required: [to${more === '' ? ', text' : ', amount'}] }
output: { type: object, properties: { refundId: { type: string } } }
effect: final
undo: null
key: ["\${run.caseId}", "\${input.to}", "\${input.${more === '' ? 'text' : 'amount'}}"]
key_sent_as: { header: Idempotency-Key }
check: { read: get-refund, with: { invoiceId: "\${input.to}" }, expect: "\${output.status} == 'booked'" }
limit: { count_of: actions, max: 5000, per: day, for: area }
approval: { when: never, reason: An answer is no promise. }
${STANDS}`]
const text = '{ type: string }'
const files: Array<[path: string, text: string]> = [
  ['ontology/reads/find-orders.yaml', `id: find-orders
title: Find orders
object: invoice
connection: ledgerly
call: { method: GET, path: /customers }
input: { type: object, properties: { name: { type: string }, limit: { type: integer } } }
output: { type: object, properties: { customers: { type: array, items: { type: object, properties: { id: ${text}, name: ${text}, buyer: ${text}, net_amount: ${text}, tax_amount: ${text}, gross_amount: ${text}, currency: ${text}, amount_cents: { type: integer }, total: ${text} }, required: [id] } } }, required: [customers] }
${STANDS}`],
  action('send-answer', 'Send an answer'), action('post-message', 'Post a message in the channel'), action('pay-back', 'Pay back money', MONEY), action('book-entry', 'Write an entry into the books', MONEY),
  action('pay-net', 'Pay back an amount', ', amount: { type: string, format: decimal, currency: EUR, description: The amount without VAT }'),
  ['policies/answers.cedar', ['Agent::"analyst"', 'Workflow::"flow"'].flatMap((who) => ['find-orders', 'send-answer', 'post-message', 'pay-back', 'book-entry', 'pay-net'].map((id) => `permit (\n  principal == ${who},\n  action == Action::"${id}",\n  resource\n);\n`)).join('\n')],
]
const writer = (more: AnalystOptions = {}) => analystPackage({ calculate: null, mode: 'act', tools: ['read:find-orders', 'action:send-answer', 'action:post-message', 'action:pay-back', 'action:book-entry', 'action:pay-net'], ...more, files })

const FINDS: ScriptedAnswer = { calls: [{ name: 'find-orders', input: {} }] }
const does = (name: string, input: JsonObject): ScriptedAnswer => ({ calls: [{ name, input }] })
const sends = (words: string, to = 'anna@one.test', name = 'send-answer'): ScriptedAnswer => does(name, { to, text: words })
const LETTER = 'My lamp is broken, I want my money back. Anna Miller'
const NET = 'Dear Anna, you get 84.03 euros back.'
const GROSS = 'Dear Anna, you get 100.00 euros back.'

/** Runs until it is over, or until a person is asked. */
async function writes(script: readonly ScriptedAnswer[], { said = LETTER, pkg = writer() } = {}) {
  c.says([...script, over('done')])
  const runId = await c.start(pkg, { invoiceId: said })
  return { runId, ...(await until(runId)) }
}
async function until(runId: string) {
  let open: Array<{ id: string }> = []
  await c.w.until(async () => {
    open = await c.w.sql<Array<{ id: string }>>`select id from approvals where run_id = ${runId} and state = 'open'`
    return open.length > 0 || (await c.w.engine.result(runId)) !== null
  }, 'an approval or the end')
  const id = open[0]?.id
  const asked = id === undefined ? null : (await c.w.approvals.get('finance', id))!.request
  return { asked, decide: (answer: 'yes' | 'no') => c.w.approvals.decide({ areaId: 'finance', approvalId: id!, person: 'lea', answer, reason: null }) }
}
const sent = (): Json[] => c.changed.map(({ text: words, amount }) => amount ?? words!)
const told = (): string[] => c.heard().filter((words) => words.includes('wrong_amount'))

test('the agent hears that this is the amount without the tax before anything goes out, and writes the other one', async () => {
  const { asked } = await writes([FINDS, sends(NET), sends(GROSS)])
  expect(told()).toEqual([expect.stringContaining('"text" says “84.03 euros”: you have read it in the field “net_amount”, and there the tax is not in it. With the tax it is 100.00 EUR')])
  expect([asked, sent()]).toEqual([null, [GROSS]])
})

test('when it insists a person decides, and reads how much it is', async () => {
  const { runId, asked, decide } = await writes([FINDS, sends(NET), sends(NET)])
  expect(sent()).toEqual([])
  expect(asked).toMatchObject({ askedBy: 'letter-check', people: { role: 'role:finance-lead' }, unfinished: [{ kind: 'wrong_amount', path: '/text', written: '84.03 euros', amountIs: 'without_tax', read: 'net_amount', is: '100.00 EUR' }] })
  await decide('yes')
  await c.w.over(runId)
  expect(sent()).toEqual([NET])
})

test.each<[string, string, string?, string?]>([
  ['the letter says so itself', 'Dear Anna, you get 84.03 euros plus 15.97 euros VAT back.'],
  ['the right one', GROSS],
  ['a message to colleagues, who speak of net amounts', 'The order of Anna comes to 84.03 euros.', '#sales', 'post-message'],
  ['an address that the package names itself', NET, 'books@partner.test'],
])('%s: it goes out, and nobody hears of it', async (_, words, to = 'anna@one.test', name = 'send-answer') => {
  const { asked } = await writes([FINDS, sends(words, to, name)], { pkg: writer({ instructions: 'Answer kindly. Our books are kept by books@partner.test.' }) })
  expect([asked, sent(), told()]).toEqual([null, [words], []])
})

test('francs that are taken for euros, and cents that are, also in a message to colleagues', async () => {
  c.customers = [{ id: 'O-1', name: 'Lamp', total: '120.00', currency: 'CHF' }]
  await writes([FINDS, sends('The order of Anna comes to 120 euros.', '#sales', 'post-message'), sends('The order of Anna comes to 120 francs.', '#sales', 'post-message')])
  expect(told()).toEqual([expect.stringContaining('“120 euros”: you have read it in the field “total”, and there it has another currency: 120.00 CHF')])
  expect(sent()).toEqual(['The order of Anna comes to 120 francs.'])
  c.fresh()
  c.customers = [{ id: 'O-1', name: 'Lamp', buyer: 'anna@one.test', amount_cents: 8403, currency: 'EUR' }]
  await writes([FINDS, sends('Dear Anna, we pay you 8,403 euros.'), sends('Dear Anna, we pay you 84.03 euros.')])
  expect(told()).toEqual([expect.stringContaining('“8,403 euros”: you have read it in the field “amount_cents”, and there it is counted in cents, so it is 84.03 EUR')])
  expect(sent()).toEqual(['Dear Anna, we pay you 84.03 euros.'])
})

test('the money itself: it hears it before it is gone, and a person decides what it stays with', async () => {
  const { asked } = await writes([FINDS, does('pay-back', { to: 'O-1', amount: '84.03' }), does('pay-back', { to: 'O-1', amount: '100.00' })])
  expect(told()).toEqual([expect.stringContaining('"amount" says “84.03 EUR”: you have read it in the field “net_amount”')])
  expect([asked, sent()]).toEqual([null, ['100.00']])
  c.fresh()
  c.customers = [ORDER]
  const other = await writes([FINDS, does('pay-back', { to: 'O-1', amount: '84.03' }), does('pay-back', { to: 'O-1', amount: '84.03' })])
  expect(other.asked).toMatchObject({ unfinished: [{ kind: 'wrong_amount', path: '/amount', written: '84.03 EUR', amountIs: 'without_tax', is: '100.00 EUR' }] })
  expect(sent()).toEqual([])
})

test('cents that are paid out as euros: a hundred times too much', async () => {
  c.customers = [{ id: 'O-1', name: 'Lamp', amount_cents: 8403, currency: 'EUR' }]
  const { asked } = await writes([FINDS, does('pay-back', { to: 'O-1', amount: '8403.00' }), does('pay-back', { to: 'O-1', amount: '84.03' })])
  expect(told()).toEqual([expect.stringContaining('there it is counted in cents, so it is 84.03 EUR')])
  expect([asked, sent()]).toEqual([null, ['84.03']])
})

test.each([['an entry in the books is without the tax', 'book-entry'], ['a field that says so itself', 'pay-net']])('%s: nobody hears of it', async (_, name) => {
  const { asked } = await writes([FINDS, does(name, { to: 'O-1', amount: '84.03' })])
  expect([asked, sent(), told()]).toEqual([null, ['84.03'], []])
})

/** The agent only writes, and a step of the workflow does the rest. */
async function byStep(step: string, ...answers: string[]) {
  const pkg = writer({ mode: 'read', ...(step === PAY && { answer: '{ type: string, format: decimal, currency: EUR }' }), tools: ['read:find-orders'], steps: (figures) => `${figures}\n- { id: then, title: Then, kind: action, ${step} }` })
  c.says([FINDS, ...answers.map((words) => over(words))])
  return until(await c.start(pkg, { invoiceId: 'anna@one.test' }))
}
const SEND = 'action: send-answer, with: { to: "${input.invoiceId}", text: "${steps.figures.output.answer}" }'
const PAY = 'action: pay-back, with: { to: "${input.invoiceId}", amount: "${steps.figures.output.answer}" }'

test('an agent writes, and a step of the workflow sends it: the agent hears it while it can still write anew', async () => {
  expect((await byStep(SEND, NET, GROSS)).asked).toBeNull()
  expect(c.model.requests.at(-1)!.messages.at(-1)!.text).toContain('A later step goes on with your answer as it stands, and an amount in it is something else than it says:\n- “84.03 euros”: you have read it in the field “net_amount”')
  expect(sent()).toEqual([GROSS])
})
test('a step that pays what the agent has found out: the same, and a person decides what it stays with', async () => {
  expect((await byStep(PAY, '84.03', '100.00')).asked).toBeNull()
  expect(sent()).toEqual(['100.00'])
  c.fresh()
  c.customers = [ORDER]
  expect((await byStep(PAY, '84.03', '84.03')).asked).toMatchObject({ askedBy: 'letter-check', unfinished: [{ kind: 'wrong_amount', path: '/amount', is: '100.00 EUR' }] })
  expect(sent()).toEqual([])
})

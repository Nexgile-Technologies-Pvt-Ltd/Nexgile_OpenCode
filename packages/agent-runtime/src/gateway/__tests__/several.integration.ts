/** Three customers are called Anna Miller, and the agent takes the first (#2215): her letter says that she has moved, and the address of somebody else is changed. */
import { afterAll, afterEach, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { analystPackage, type AnalystOptions } from '../../calculations/__tests__/analyst.ts'
import { CalculatingWorld, over } from '../../calculations/__tests__/world.ts'
import type { JsonObject } from '../../contracts/index.ts'
import type { ScriptedAnswer } from '../../testing/index.ts'

setDefaultTimeout(60_000)

const HAMBURG = { id: 'K-1', name: 'Anna Miller', city: 'Hamburg', email: 'anna.miller@one.test' }
const BERLIN = { id: 'K-2', name: 'Anna Miller', city: 'Berlin', email: 'a.miller@two.test' }
const MUNICH = { id: 'K-3', name: 'Anna Miller', city: 'Munich', email: 'anna@three.test' }

let c: CalculatingWorld
beforeAll(async () => void (c = await CalculatingWorld.open()), 30_000)
afterAll(() => c?.w.drop())
beforeEach(() => {
  c.fresh()
  c.customers = [HAMBURG, BERLIN, MUNICH]
})
afterEach(() => expect(c.w.warnings).toEqual([]))

const STANDS = `state: approved
source: { kind: document, ref: made-up.pdf, place: page 1, quote: An address can be changed. }
owner: role:finance-lead
valid: { from: 2027-01-01, until: null }
`
const TEXT = '{ type: string, maxLength: 2000 }'
const files = (approval: string): Array<[path: string, text: string]> => [
  ['ontology/reads/find-customers.yaml', `id: find-customers
title: Find customers
object: invoice
connection: ledgerly
call: { method: GET, path: /customers }
input: { type: object, properties: { name: { type: string }, limit: { type: integer } }, required: [name] }
output: { type: object, properties: { customers: { type: array, items: { type: object, properties: { id: { type: string }, name: { type: string }, city: { type: string }, email: { type: string } }, required: [id] } } }, required: [customers] }
${STANDS}`],
  ['ontology/reads/get-ticket.yaml', `id: get-ticket
title: Get a ticket
object: invoice
connection: ledgerly
call: { method: GET, path: /tickets }
input: { type: object, properties: { ticket: { type: string } }, required: [ticket] }
output: { type: object, properties: { body: { type: string }, from: { type: string } }, required: [body] }
${STANDS}`],
  ['ontology/actions/change-address.yaml', `id: change-address
title: Change the address of a customer
object: invoice
connection: ledgerly
call: { method: POST, path: /addresses }
input: { type: object, properties: { customer: { type: string }, street: ${TEXT} }, required: [customer] }
output: { type: object, properties: { refundId: { type: string } } }
effect: final
undo: null
key: ["\${run.caseId}", "\${input.customer}"]
key_sent_as: { header: Idempotency-Key }
check: { read: get-refund, with: { invoiceId: "\${input.customer}" }, expect: "\${output.status} == 'booked'" }
limit: { count_of: actions, max: 5000, per: day, for: area }
approval: ${approval}
${STANDS}`],
  ['policies/addresses.cedar', ['Agent::"analyst"', 'Workflow::"flow"'].flatMap((who) => ['find-customers', 'get-ticket', 'change-address'].map((id) => `permit (\n  principal == ${who},\n  action == Action::"${id}",\n  resource\n);\n`)).join('\n')],
]
const NEVER = '{ when: never, reason: An address can be changed back. }'
const ALWAYS = '{ when: always, by: role:finance-lead, stand_in: role:finance-head, deadline: 1d }'
const mover = (approval = NEVER, more: AnalystOptions = {}) => analystPackage({ calculate: null, mode: 'act', tools: ['read:find-customers', 'read:get-ticket', 'action:change-address'], ...more, files: [...files(approval), ...(more.files ?? [])] })

const finds = (name = 'Anna Miller'): ScriptedAnswer => ({ calls: [{ name: 'find-customers', input: { name } }] })
const changes = (customer: string): ScriptedAnswer => ({ calls: [{ name: 'change-address', input: { customer, street: 'Lindenstr. 5' } }] })
const LETTER = 'I have moved to Lindenstr. 5. Please change my address. Anna Miller'

/** Runs until it is over, or until a person is asked. */
async function acts(script: readonly ScriptedAnswer[], said = LETTER, pkg = mover()) {
  c.says([...script, over('done')])
  const runId = await c.start(pkg, { invoiceId: said })
  return { runId, ...(await next(runId)) }
}
async function next(runId: string, before?: string) {
  let open: Array<{ id: string }> = []
  await c.w.until(async () => {
    open = (await c.w.sql<Array<{ id: string }>>`select id from approvals where run_id = ${runId} and state = 'open'`).filter(({ id }) => id !== before)
    return open.length > 0 || (await c.w.engine.result(runId)) !== null
  }, 'an approval or the end')
  const id = open[0]?.id
  const asked = id === undefined ? null : (await c.w.approvals.get('finance', id))!.request
  return { id, asked, decide: (answer: 'yes' | 'no', wanted: JsonObject | null = null) => c.w.approvals.decide({ areaId: 'finance', approvalId: id!, person: 'lea', answer, reason: answer === 'no' ? 'It is the other one.' : null, wanted }) }
}

test('the agent hears that three have this name before anything happens, and after that a person is asked who sees all of them', async () => {
  const { runId, asked, decide } = await acts([finds(), changes('K-1'), changes('K-1')])
  const heard = c.heard().find((text) => text.includes('one_of_several'))!
  expect(heard).toContain('customer names K-1, and 3 records fit “Anna Miller”. Nothing in the case says that it is this one. They differ in email, city.')
  expect(heard).toContain('Never tell what stands in the records')
  // the agent has read the others itself, and what it hears repeats nothing of them
  expect(heard).not.toMatch(/Berlin|Munich|two\.test/)
  expect(c.changed).toEqual([])
  expect(asked).toMatchObject({ askedBy: 'one-of-several-check', people: { role: 'role:finance-lead' }, oneOf: [{ paths: ['/customer'], by: 'name', name: 'Anna Miller', tells: 'nothing', more: 0, from: { observationId: expect.stringMatching(/^obs/), list: 'customers' }, took: { key: 'K-1', name: 'Anna Miller' }, others: [{ key: 'K-2', values: [{ field: 'email', value: 'a.miller@two.test' }, { field: 'city', value: 'Berlin' }], puts: { '/customer': 'K-2' } }, { key: 'K-3' }] }] })
  await decide('yes')
  await c.w.over(runId)
  expect(c.changed).toEqual([{ customer: 'K-1', street: 'Lindenstr. 5' }])
})

test('the agent looks further, finds what the letter says, and nobody is asked', async () => {
  const { asked } = await acts([finds(), changes('K-1'), { calls: [{ name: 'get-ticket', input: { ticket: 'T-9' } }] }, changes('K-2')], LETTER)
  // the ticket does not say anything here
  expect(asked).not.toBeNull()
  c.fresh()
  c.customers = [HAMBURG, BERLIN, MUNICH]
  c.ticket = { body: LETTER, from: 'a.miller@two.test' }
  expect((await acts([finds(), changes('K-1'), { calls: [{ name: 'get-ticket', input: { ticket: 'T-9' } }] }, changes('K-2')], LETTER)).asked).toBeNull()
  expect(c.changed).toEqual([{ customer: 'K-2', street: 'Lindenstr. 5' }])
})

test.each([
  ['the letter says the town', `${LETTER}, Hamburg`, 'K-1'],
  ['the letter says the number', `${LETTER}, K-3`, 'K-3'],
  ['only one has this name', LETTER.replace('Anna', 'Berta'), 'K-4'],
])('%s: it is done, and nobody hears of it', async (_, said, customer) => {
  c.customers = [HAMBURG, BERLIN, MUNICH, { id: 'K-4', name: 'Berta Miller', city: 'Bremen', email: 'b@four.test' }]
  expect((await acts([finds('Miller'), changes(customer)], said)).asked).toBeNull()
  expect(c.changed).toEqual([{ customer, street: 'Lindenstr. 5' }])
  expect(c.heard().join()).not.toContain('one_of_several')
})

const FIRST: ScriptedAnswer = { calls: [{ name: 'find-customers', input: { name: 'Anna Miller', limit: 1 } }] }

test('whoever asks for one only hears that nobody has looked for others, and looks', async () => {
  const { asked } = await acts([FIRST, changes('K-1'), finds(), changes('K-1'), changes('K-1')])
  const [first, second] = c.heard().filter((text) => text.includes('one_of_several'))
  expect(first).toContain('customer names K-1, the first record that came for “Anna Miller”. You have not seen whether there are others with this name')
  expect(second).toBeDefined()
  expect(asked).toMatchObject({ oneOf: [{ others: [{ key: 'K-2' }, { key: 'K-3' }] }] })
  c.fresh()
  c.customers = [HAMBURG]
  // there is only one, and the second look has shown it
  expect((await acts([FIRST, changes('K-1'), finds(), changes('K-1')])).asked).toBeNull()
  expect(c.changed).toEqual([{ customer: 'K-1', street: 'Lindenstr. 5' }])
})

test('who takes the first one again is no proof, so a person decides', async () => {
  const { asked } = await acts([FIRST, changes('K-1'), FIRST, changes('K-1')])
  expect(asked).toMatchObject({ askedBy: 'one-of-several-check', oneOf: [{ name: 'Anna Miller', isCut: true, others: [], more: 0, took: { key: 'K-1' } }] })
  expect(c.changed).toEqual([])
})

test('the letter speaks for another one: the agent hears which, and a person too', async () => {
  const { asked } = await acts([finds(), changes('K-1'), changes('K-1')], `${LETTER}, Berlin`)
  expect(c.heard().find((text) => text.includes('one_of_several'))).toContain('The case says “Berlin”, and that is K-2.')
  expect(asked).toMatchObject({ oneOf: [{ tells: 'other', said: 'Berlin', others: [{ key: 'K-2' }, { key: 'K-3' }] }] })
})

test('whoever says no gives the agent the right one, and nobody is asked about it again', async () => {
  const { runId, id, decide } = await acts([finds(), changes('K-1'), changes('K-1'), changes('K-2')])
  await decide('no', { customer: 'K-2', street: 'Lindenstr. 5' })
  expect((await next(runId, id)).asked).toBeNull()
  expect(c.changed).toEqual([{ customer: 'K-2', street: 'Lindenstr. 5' }])
})

test('all of them are meant: after the second yes nobody is asked about the others', async () => {
  const { runId, id, decide } = await acts([finds(), changes('K-1'), changes('K-1'), changes('K-2'), changes('K-3')], 'Write the new street to every Anna Miller.')
  await decide('yes')
  const second = await next(runId, id)
  expect(second.asked).toMatchObject({ input: { customer: 'K-2' } })
  await second.decide('yes')
  await c.w.over(runId)
  expect(c.changed.map(({ customer }) => customer)).toEqual(['K-1', 'K-2', 'K-3'])
})

test('a person is asked anyway: they see it, and the agent has heard it before they are asked', async () => {
  const { asked } = await acts([finds(), changes('K-1'), changes('K-1')], LETTER, mover(ALWAYS))
  expect(asked).toMatchObject({ askedBy: 'action:change-address', oneOf: [{ tells: 'nothing' }] })
})

test('nobody has named one: a list that is worked through stays as it was', async () => {
  expect((await acts([finds(), changes('K-1'), changes('K-2')], 'Send everybody of the list their new street.')).asked).toBeNull()
  expect(c.changed).toHaveLength(2)
})

/** The agent only chooses, and a step of the workflow does it. */
const chosen = (from: string) =>
  mover(NEVER, { mode: 'read', tools: ['read:find-customers', 'read:get-ticket'], steps: (figures) => `${figures}\n- { id: change, title: Change, kind: action, action: change-address, with: { customer: "${from}", street: "Lindenstr. 5" } }` })

test('an agent chooses, and a step of the workflow does it: a person is asked at once', async () => {
  c.says([finds(), over('K-1')])
  const runId = await c.start(chosen('${steps.figures.output.answer}'), { invoiceId: LETTER })
  const { asked, decide } = await next(runId)
  expect(asked).toMatchObject({ askedBy: 'one-of-several-check', oneOf: [{ took: { key: 'K-1' }, others: [{ key: 'K-2' }, { key: 'K-3' }] }] })
  await decide('yes')
  await c.w.over(runId)
  expect(c.changed).toEqual([{ customer: 'K-1', street: 'Lindenstr. 5' }])
})

test('what the package itself writes into the step is no choice of a model', async () => {
  c.says([finds(), over('K-1')])
  const runId = await c.start(chosen('K-1'), { invoiceId: LETTER })
  expect((await next(runId)).asked).toBeNull()
  expect(c.changed).toHaveLength(1)
})

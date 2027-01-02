/** The letter goes to Anna, and the account number in it is Ben's (#2215). */
import { afterAll, afterEach, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { analystPackage, type AnalystOptions } from '../../calculations/__tests__/analyst.ts'
import { CalculatingWorld, over } from '../../calculations/__tests__/world.ts'
import type { Json } from '../../contracts/index.ts'
import type { ScriptedAnswer } from '../../testing/index.ts'

setDefaultTimeout(60_000)

const ANNA = { id: 'K-1001', name: 'Anna Miller', city: 'Hamburg', email: 'anna@one.test', iban: 'DE89 3704 0044 0532 0130 00' }
const BEN = { id: 'K-1002', name: 'Ben Weber', city: 'Berlin', email: 'ben@two.test', iban: 'DE02 1203 0000 0000 2020 51' }

let c: CalculatingWorld
beforeAll(async () => void (c = await CalculatingWorld.open()), 30_000)
afterAll(() => c?.w.drop())
beforeEach(() => {
  c.fresh()
  c.customers = [ANNA, BEN]
})
afterEach(() => expect(c.w.warnings).toEqual([]))

const STANDS = `state: approved
source: { kind: document, ref: made-up.pdf, place: page 1, quote: Customers get an answer. }
owner: role:finance-lead
valid: { from: 2027-01-01, until: null }
`
const TEXT = '{ type: string, maxLength: 2000 }'
const action = (id: string, title: string, approval: string): [path: string, text: string] => [`ontology/actions/${id}.yaml`, `id: ${id}
title: ${title}
object: invoice
connection: ledgerly
call: { method: POST, path: /addresses }
input: { type: object, properties: { to: { type: string }, text: ${TEXT} }, required: [to, text] }
output: { type: object, properties: { refundId: { type: string } } }
effect: final
undo: null
key: ["\${run.caseId}", "\${input.to}", "\${input.text}"]
key_sent_as: { header: Idempotency-Key }
check: { read: get-refund, with: { invoiceId: "\${input.to}" }, expect: "\${output.status} == 'booked'" }
limit: { count_of: actions, max: 5000, per: day, for: area }
approval: ${approval}
${STANDS}`]
const NEVER = '{ when: never, reason: An answer is no promise. }'
const ALWAYS = '{ when: always, by: role:finance-lead, stand_in: role:finance-head, deadline: 1d }'
const files = (approval: string): Array<[path: string, text: string]> => [
  ['ontology/reads/find-customers.yaml', `id: find-customers
title: Find customers
object: invoice
connection: ledgerly
call: { method: GET, path: /customers }
input: { type: object, properties: { name: { type: string }, limit: { type: integer } } }
output: { type: object, properties: { customers: { type: array, items: { type: object, properties: { id: { type: string }, name: { type: string }, city: { type: string }, email: { type: string }, iban: { type: string } }, required: [id] } } }, required: [customers] }
${STANDS}`],
  action('send-answer', 'Send an answer', approval),
  action('add-note', 'Write an internal note', NEVER),
  ['policies/answers.cedar', ['Agent::"analyst"', 'Workflow::"flow"'].flatMap((who) => ['find-customers', 'send-answer', 'add-note'].map((id) => `permit (\n  principal == ${who},\n  action == Action::"${id}",\n  resource\n);\n`)).join('\n')],
]
const writer = (approval = NEVER, more: AnalystOptions = {}) => analystPackage({ calculate: null, mode: 'act', tools: ['read:find-customers', 'action:send-answer', 'action:add-note'], ...more, files: files(approval) })

const FINDS: ScriptedAnswer = { calls: [{ name: 'find-customers', input: {} }] }
const sends = (text: string, to = 'anna@one.test', name = 'send-answer'): ScriptedAnswer => ({ calls: [{ name, input: { to, text } }] })
const LETTER = 'Where is my money? Anna Miller'
const WRONG = 'Dear Anna, we pay it back to DE02 1203 0000 0000 2020 51.'
const RIGHT = 'Dear Anna, we pay it back to DE89 3704 0044 0532 0130 00.'

/** Runs until it is over, or until a person is asked. */
async function writes(script: readonly ScriptedAnswer[], { said = LETTER, pkg = writer() } = {}) {
  c.says([...script, over('done')])
  const runId = await c.start(pkg, { invoiceId: said })
  let open: Array<{ id: string }> = []
  await c.w.until(async () => {
    open = await c.w.sql<Array<{ id: string }>>`select id from approvals where run_id = ${runId} and state = 'open'`
    return open.length > 0 || (await c.w.engine.result(runId)) !== null
  }, 'an approval or the end')
  const id = open[0]?.id
  const asked = id === undefined ? null : (await c.w.approvals.get('finance', id))!.request
  return { runId, asked, decide: (answer: 'yes' | 'no') => c.w.approvals.decide({ areaId: 'finance', approvalId: id!, person: 'lea', answer, reason: answer === 'no' ? 'That is the account of Ben.' : null }) }
}
const sent = (): Json[] => c.changed.map(({ text }) => text!)

test('the agent hears whose account it is before anything goes out, and takes the right one', async () => {
  const { asked } = await writes([FINDS, sends(WRONG), sends(RIGHT)])
  const heard = c.heard().find((text) => text.includes('of_somebody_else'))!
  expect(heard).toContain('"text" has the account “DE02 1203 0000 0000 2020 51”, and you have read it at Ben Weber (K-1002) alone')
  expect(asked).toBeNull()
  expect(sent()).toEqual([RIGHT])
})

test('when it insists a person decides, and reads whose it is', async () => {
  const { runId, asked, decide } = await writes([FINDS, sends(WRONG), sends(WRONG)])
  expect(sent()).toEqual([])
  expect(asked).toMatchObject({ askedBy: 'letter-check', people: { role: 'role:finance-lead' }, together: null, unfinished: [{ kind: 'of_another', path: '/text', written: 'DE02 1203 0000 0000 2020 51', read: 'Ben Weber (K-1002)' }] })
  await decide('yes')
  await c.w.over(runId)
  expect(sent()).toEqual([WRONG])
})

test('another mistake is another one: it hears that too before a person is asked', async () => {
  const { asked } = await writes([FINDS, sends(WRONG), sends('Dear Ben Weber, we pay it back.'), sends(RIGHT)])
  expect(c.heard().filter((text) => text.includes('of_somebody_else'))).toHaveLength(2)
  expect([asked, sent()]).toEqual([null, [RIGHT]])
})

test.each<[string, string, string?, string?]>([
  ['it is her own', RIGHT],
  ['she has written it herself', WRONG, 'Please pay it to my husband Ben Weber, DE02 1203 0000 0000 2020 51. Anna'],
  ['it goes to Ben', WRONG, LETTER, 'ben@two.test'],
  ['nobody knows who gets it', WRONG, 'Send it to somebody@else.test.', 'somebody@else.test'],
])('%s: it goes out, and nobody hears of it', async (_, text, said = LETTER, to = 'anna@one.test') => {
  const { asked } = await writes([FINDS, sends(text, to)], { said })
  expect([asked, sent()]).toEqual([null, [text]])
  expect(c.heard().join()).not.toContain('of_somebody_else')
})

test('a note that stays inside can name everybody', async () => {
  const { asked } = await writes([FINDS, sends(WRONG, 'anna@one.test', 'add-note')])
  expect([asked, sent()]).toEqual([null, [WRONG]])
})

test('a person is asked anyway: they see it, and the agent has heard it before they are asked', async () => {
  const { asked } = await writes([FINDS, sends(WRONG), sends(WRONG)], { pkg: writer(ALWAYS) })
  expect(asked).toMatchObject({ askedBy: 'action:send-answer', unfinished: [{ kind: 'of_another', read: 'Ben Weber (K-1002)' }] })
})

/** The agent only writes, and a step of the workflow sends it. */
const byStep = (to: string) => writer(NEVER, { mode: 'read', tools: ['read:find-customers'], steps: (figures) => `${figures}\n- { id: send, title: Send, kind: action, action: send-answer, with: { to: "${to}", text: "\${steps.figures.output.answer}" } }` })
async function sendsByStep(to: string) {
  c.says([FINDS, over(WRONG)])
  const runId = await c.start(byStep(to), { invoiceId: 'anna@one.test' })
  let open: Array<{ id: string }> = []
  await c.w.until(async () => (open = await c.w.sql<Array<{ id: string }>>`select id from approvals where run_id = ${runId} and state = 'open'`).length > 0 || (await c.w.engine.result(runId)) !== null, 'an approval or the end')
  return open[0] ? (await c.w.approvals.get('finance', open[0].id))!.request : null
}

test('an agent writes, and a step of the workflow sends it: a person is asked at once', async () => {
  expect(await sendsByStep('${input.invoiceId}')).toMatchObject({ askedBy: 'letter-check', unfinished: [{ kind: 'of_another', written: 'DE02 1203 0000 0000 2020 51', read: 'Ben Weber (K-1002)' }] })
  expect(sent()).toEqual([])
})

test('an address that the package itself names: somebody has decided who reads what', async () => {
  expect(await sendsByStep('anna@one.test')).toBeNull()
  expect(sent()).toEqual([WRONG])
})

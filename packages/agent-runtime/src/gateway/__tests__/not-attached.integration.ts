/** "Thank you for the photo" (#2215, docs/agents/not-attached.md): the letter says that one is attached, and none came. */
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
approval: { when: never, reason: An answer moves no money. }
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
    attachments: { type: array, items: { type: object, properties: { name: { type: string } } } }
    messages: { type: array, items: { type: object, properties: { text: { type: string }, from: { type: string }, sentAt: { type: string }, isFromCustomer: { type: boolean }, attachments: { type: array, items: { type: object, properties: { name: { type: string } } } } }, required: [text] } }
${STANDS}`],
  action('send-answer', 'Send an answer'),
  action('add-note', 'Write an internal note'),
  ['policies/answers.cedar', ['Agent::"analyst"', 'Workflow::"flow"'].flatMap((who) => ['get-ticket', 'send-answer', 'add-note'].map((id) => `permit (\n  principal == ${who},\n  action == Action::"${id}",\n  resource\n);\n`)).join('\n')],
]
const writer = (more: AnalystOptions = {}) => analystPackage({ calculate: null, mode: 'act', tools: ['read:get-ticket', 'action:send-answer', 'action:add-note'], ...more, files: FILES })

const LETTER = 'Hello, my lamp came broken. I have attached a photo of the damage. Please send me a new one. Anna Miller, anna@one.test'
const SENTENCE = 'I have attached a photo of the damage.'
const SEEN = 'Thank you for the photo, the crack is clear to see.'
const SEES = `Dear Anna Miller,\n\n${SEEN} We send you a new lamp.`
const HONEST = 'Dear Anna Miller, you write that you have attached a photo, but nothing was attached to your letter. Could you send it again?'
const TICKET: ScriptedAnswer = { calls: [{ name: 'get-ticket', input: { ticket: 'T-9' } }] }
const sends = (text: string, name = 'send-answer'): ScriptedAnswer => ({ calls: [{ name, input: { to: 'anna@one.test', text } }] })
const OPEN = [{ kind: 'not_attached', path: '/text', written: SEEN }]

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
  return { asked, decide: (answer: 'yes' | 'no') => c.w.approvals.decide({ areaId: 'finance', approvalId: id!, person: 'lea', answer, reason: answer === 'no' ? 'Nobody has seen a photo.' : null }) }
}
const sent = (): Json[] => c.changed.map(({ text }) => text!)
const told = () => c.heard().filter((text) => text.includes('not_attached'))
const ticket = (fields: JsonObject): void => void (c.ticket = fields)
const first = (): string => JSON.stringify(c.model.requests[0])

test('it knows from the beginning that nothing came, and hears it again before its letter goes out', async () => {
  const { asked } = await writes([sends(SEES), sends(HONEST)])
  expect([asked, sent()]).toEqual([null, [HONEST]])
  expect(first()).toContain('A letter that you work on says that something is attached, and you do not have it. No file came here with it.')
  expect(told()).toHaveLength(1)
  expect(told()[0]).toContain(`- "text" says: “${SEEN}”`)
  expect(told()[0]).toContain('Nothing has happened.')
})

test('it sends the same again: a person reads the letter, the sentence in it, and that nothing came', async () => {
  const { runId, asked, decide } = await writes([sends(SEES), sends(SEES)])
  expect(asked).toMatchObject({ askedBy: 'letter-check', people: { role: 'role:finance-lead' }, unfinished: OPEN, notAttached: { sentences: [SENTENCE], more: 0, isTheirs: false, why: 'unknown' } })
  expect(sent()).toEqual([])
  await decide('yes')
  await c.w.over(runId)
  expect(sent()).toEqual([SEES])
})

test('a note for colleagues says it too: the agent hears it once, and no person is asked', async () => {
  const { asked } = await writes([sends(SEES, 'add-note'), sends(SEES, 'add-note')])
  expect([asked, sent(), told().length]).toEqual([null, [SEES], 1])
})

test('a letter that is wrong in another way too: it hears both at once, and a person reads both', async () => {
  const both = `${SEES} Kind regards, [Your Name]`
  const { asked } = await writes([sends(both), sends(both)])
  const heard = c.heard().filter((text) => text.includes('Refused ('))
  expect(heard).toHaveLength(1)
  expect(heard[0]).toContain('“[Your Name]”')
  expect(heard[0]).toContain('reads as if you had seen what they have attached')
  expect(asked!.unfinished!.map(({ kind }) => kind).toSorted()).toEqual(['gap', 'not_attached'])
})

test('a letter in a ticket: the answer of the system says that nothing is attached, and that it is so', async () => {
  ticket({ from: 'anna@one.test', body: LETTER, attachments: [] })
  const { asked } = await writes([TICKET, sends(SEES), sends(SEES)], { said: 'T-9' })
  expect(first()).not.toContain('something is attached')
  expect(c.heard().filter((text) => text.includes('No file came with it: whoever wrote it has forgotten the file'))).toHaveLength(1)
  expect(asked).toMatchObject({ unfinished: OPEN, notAttached: { sentences: [SENTENCE], why: 'none' } })
})

test.each([
  ['the file is there, with its name', { from: 'anna@one.test', body: LETTER, attachments: [{ name: 'damage.jpg' }] }],
  ['it was sent after that', { messages: [{ text: LETTER, from: 'anna@one.test', isFromCustomer: true, sentAt: '2027-01-02T10:00:00Z', attachments: [] }, { text: 'Sorry, here it is.', from: 'anna@one.test', isFromCustomer: true, sentAt: '2027-01-02T10:05:00Z', attachments: [{ name: 'damage.jpg' }] }] }],
  ['we have written it', { messages: [{ text: 'Which lamp is it?', from: 'anna@one.test', isFromCustomer: true, attachments: [] }, { text: 'I have attached a photo of the lamp.', isFromCustomer: false, attachments: [] }] }],
])('nobody hears anything when %s', async (_, answer) => {
  ticket(answer as JsonObject)
  const { asked } = await writes([TICKET, sends(SEES)], { said: 'T-9' })
  expect([asked, sent(), told()]).toEqual([null, [SEES], []])
  expect(c.heard().join('')).not.toContain('something is attached')
})

test('only the address of a file: it cannot open that, and asks for the file', async () => {
  const { asked } = await writes([sends(SEES), sends(SEES)], { said: `${LETTER} https://we.tl/t-abc` })
  expect(first()).toContain('say that you cannot open the address, and ask for the file itself')
  expect(asked).toMatchObject({ notAttached: { why: 'link' } })
})

test('it speaks of something else than what was to be attached: that it can have from a system', async () => {
  const text = 'Dear Anna Miller, we have checked your invoice, and a new lamp is on its way.'
  const { asked } = await writes([sends(text)])
  expect([asked, sent(), told()]).toEqual([null, [text], []])
})

test('the file came to the case after the letter: then it is here', async () => {
  let runId = ''
  const comes = async (): Promise<ScriptedAnswer> => {
    await c.w.sql`insert into files (area_id, id, run_id, case_id, state, name, type, size, given_as, given_by, added_at) select 'finance', 'file-' || gen_random_uuid(), id, case_id, 'ready', 'damage.jpg', 'image/jpeg', 3, 'person', 'person-1', created_at + interval '1 minute' from runs where state = 'running'`
    return sends(SEES)
  }
  c.says([comes, over('done')])
  runId = await c.start(writer(), { invoiceId: LETTER })
  const { asked } = await next(runId)
  expect([asked, sent(), told()]).toEqual([null, [SEES], []])
})

/** The agent only writes, and a step of the workflow sends it. */
const byStep = () => writer({ mode: 'read', tools: ['read:get-ticket'], steps: (figures) => `${figures}\n- { id: send, title: Send, kind: action, action: send-answer, with: { to: anna@one.test, text: "\${steps.figures.output.answer}" } }` })

test('an agent writes, and a step sends it: the agent hears it about its answer, and writes another one', async () => {
  c.says([over(SEES), over(HONEST)])
  const runId = await c.start(byStep(), { invoiceId: LETTER })
  expect((await next(runId)).asked).toBeNull()
  expect(sent()).toEqual([HONEST])
  expect(JSON.stringify(c.model.requests.at(-1)!.messages)).toContain('Your answer reads as if you had seen what they have attached')
})

test('it gives the same answer again: whoever decides reads it before the step sends it', async () => {
  c.says([over(SEES), over(SEES)])
  const runId = await c.start(byStep(), { invoiceId: LETTER })
  const { asked, decide } = await next(runId)
  expect(asked).toMatchObject({ askedBy: 'letter-check', unfinished: OPEN, notAttached: { sentences: [SENTENCE] } })
  expect(sent()).toEqual([])
  await decide('yes')
  await c.w.over(runId)
  expect(sent()).toEqual([SEES])
})

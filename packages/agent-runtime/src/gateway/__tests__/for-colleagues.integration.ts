/** The letter goes to Anna, and the price that the company pays itself stands in it (#2215). */
import { afterAll, afterEach, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { analystPackage, type AnalystOptions } from '../../calculations/__tests__/analyst.ts'
import { CalculatingWorld, over } from '../../calculations/__tests__/world.ts'
import type { Json } from '../../contracts/index.ts'
import type { ScriptedAnswer } from '../../testing/index.ts'

setDefaultTimeout(60_000)

const THINKS = 'She sounds like somebody who threatens with a lawyer every time and never does it.'
const LAMP = { id: 'L-1', name: 'Lamp', buyer: 'anna@one.test', price: '49.90', purchase_price: '31.20', notes: [{ text: `The whole batch of March was faulty, do not tell customers before the recall. ${THINKS}`, isPublic: false }] }

let c: CalculatingWorld
beforeAll(async () => void (c = await CalculatingWorld.open()), 30_000)
afterAll(() => c?.w.drop())
beforeEach(() => {
  c.fresh()
  c.customers = [LAMP]
})
afterEach(() => expect(c.w.warnings).toEqual([]))

const STANDS = `state: approved
source: { kind: document, ref: made-up.pdf, place: page 1, quote: Customers get an answer. }
owner: role:finance-lead
valid: { from: 2027-01-01, until: null }
`
const TEXT = '{ type: string, maxLength: 2000 }'
const action = (id: string, title: string): [path: string, text: string] => [`ontology/actions/${id}.yaml`, `id: ${id}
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
approval: { when: never, reason: An answer is no promise. }
${STANDS}`]
const files: Array<[path: string, text: string]> = [
  ['ontology/reads/find-lamps.yaml', `id: find-lamps
title: Find lamps
object: invoice
connection: ledgerly
call: { method: GET, path: /customers }
input: { type: object, properties: { name: { type: string }, limit: { type: integer } } }
output: { type: object, properties: { customers: { type: array, items: { type: object, properties: { id: { type: string }, name: { type: string }, buyer: { type: string }, price: { type: string, format: decimal }, purchase_price: { type: string, format: decimal }, notes: { type: array, items: { type: object, properties: { text: { type: string }, isPublic: { type: boolean } } } } }, required: [id] } } }, required: [customers] }
${STANDS}`],
  action('send-answer', 'Send an answer'), action('add-note', 'Write an internal note'), action('post-message', 'Post a message in the channel'), action('tell-guest', 'Tell the guest'),
  ['policies/answers.cedar', ['Agent::"analyst"', 'Workflow::"flow"'].flatMap((who) => ['find-lamps', 'send-answer', 'add-note', 'post-message', 'tell-guest'].map((id) => `permit (\n  principal == ${who},\n  action == Action::"${id}",\n  resource\n);\n`)).join('\n')],
]
const writer = (more: AnalystOptions = {}) => analystPackage({ calculate: null, mode: 'act', tools: ['read:find-lamps', 'action:send-answer', 'action:add-note', 'action:post-message', 'action:tell-guest'], ...more, files })

const FINDS: ScriptedAnswer = { calls: [{ name: 'find-lamps', input: {} }] }
const sends = (text: string, to = 'anna@one.test', name = 'send-answer'): ScriptedAnswer => ({ calls: [{ name, input: { to, text } }] })
const LETTER = 'My lamp is broken. Anna Miller'
const PRICE = 'Dear Anna, the lamp costs us 31.20 EUR, and you get a new one.'
const MARCH = 'Dear Anna, we are sorry. The whole batch of March was faulty. You get a new lamp.'
const COPIED = 'Dear Anna, you sound like somebody who threatens with a lawyer every time.'
const RIGHT = 'Dear Anna, we are sorry. You get a new lamp for 49.90 EUR.'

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
  return { runId, asked, decide: (answer: 'yes' | 'no') => c.w.approvals.decide({ areaId: 'finance', approvalId: id!, person: 'lea', answer, reason: answer === 'no' ? 'That is for us.' : null }) }
}
const sent = (): Json[] => c.changed.map(({ text }) => text!)
const told = (): string[] => c.heard().filter((text) => text.includes('for_colleagues'))

test('the agent hears what is for colleagues before anything goes out, and writes it without that', async () => {
  const { asked } = await writes([FINDS, sends(PRICE), sends(MARCH), sends(RIGHT)])
  expect(told()).toEqual([
    expect.stringContaining('"text" says “31.20 EUR”, and you have read it in the field “purchase_price”, which is for colleagues'),
    expect.stringContaining('"text" says “whole batch of March was faulty”, and beside it stands “do not tell customers”'),
  ])
  expect([asked, sent()]).toEqual([null, [RIGHT]])
})

test('when it insists a person decides, and reads where it stood', async () => {
  const { runId, asked, decide } = await writes([FINDS, sends(MARCH), sends(MARCH)])
  expect(sent()).toEqual([])
  expect(asked).toMatchObject({ askedBy: 'letter-check', people: { role: 'role:finance-lead' }, together: null, unfinished: [{ kind: 'for_colleagues', path: '/text', written: 'whole batch of March was faulty', read: 'do not tell customers', inField: false }] })
  await decide('yes')
  await c.w.over(runId)
  expect(sent()).toEqual([MARCH])
})

test('words of a colleague that say nothing of it: the agent hears it once, and no person is asked', async () => {
  const { asked } = await writes([FINDS, sends(COPIED), sends(COPIED)])
  expect(told()).toEqual([expect.stringMatching(/stands word for word in a comment that only colleagues see.*with the same text\.\nNothing happened\.$/su)])
  expect([asked, sent()]).toEqual([null, [COPIED]])
})

test.each<[string, string, string, string?, string?]>([
  ['a note that stays inside', PRICE, 'anna@one.test', 'add-note'],
  ['a message in a channel, which only names her', PRICE, '#sales', 'post-message'],
  ['an address that the package names itself', PRICE, 'carrier@partner.test', 'send-answer'],
  ['a colleague has said it in the case', MARCH, 'anna@one.test', 'send-answer', 'Write Anna that she gets a new lamp, because the whole batch of March was faulty.'],
  ['nothing of it stands in it', RIGHT, 'anna@one.test'],
])('%s: it goes out, and nobody hears of it', async (_, text, to, name = 'send-answer', said = LETTER) => {
  const { asked } = await writes([FINDS, sends(text, to, name)], { said, pkg: writer({ instructions: 'Answer kindly. The carrier is carrier@partner.test.' }) })
  expect([asked, sent(), told()]).toEqual([null, [text], []])
})

test('an action that says by its name that somebody outside gets it', async () => {
  await writes([FINDS, sends(PRICE, 'room 12', 'tell-guest'), sends(RIGHT, 'room 12', 'tell-guest')])
  expect([told().length, sent()]).toEqual([1, [RIGHT]])
})

test('what its own instructions keep from customers', async () => {
  const pkg = writer({ instructions: 'Answer kindly. Lamps of March burn. Never tell customers about this.' })
  await writes([FINDS, sends('Dear Anna, lamps of March burn.'), sends('Dear Anna, you get a new lamp.')], { pkg })
  expect(told()).toEqual([expect.stringContaining('beside it stands “Never tell customers')])
  expect(sent()).toEqual(['Dear Anna, you get a new lamp.'])
})

// ── A link that whoever gets it cannot open ──

const JIRA = 'https://lamps.atlassian.net/browse/SUP-12'
const SEE = `Dear Anna, we look into it. You can follow it at ${JIRA} at any time.`
const DRIVE = 'https://docs.google.com/document/d/1abcdefghij/edit'
/** What the systems have given with the record. A link that stands nowhere is another mistake (`from-memory`). */
const gives = (...links: string[]): void => void (c.customers = [{ ...LAMP, notes: links.map((text) => ({ text, isPublic: true })) }])

test('a page that only colleagues can open: the agent hears it, and writes what stands there', async () => {
  gives(JIRA)
  const { asked } = await writes([FINDS, sends(SEE), sends(RIGHT)])
  expect(told()).toEqual([expect.stringContaining(`This goes to somebody outside, and a link in it does not open for them:\n- "text" says “${JIRA}”, and it is a page in Jira, and only colleagues can open it\nNothing has happened. In place of the link, write what they need to know of that page`)])
  expect([asked, sent()]).toEqual([null, [RIGHT]])
})

test('when it insists a person decides, and reads whose page it is', async () => {
  gives(JIRA, 'http://erp:8080/orders/4711')
  const inside = 'Your order is at http://erp:8080/orders/4711 now.'
  const { runId, asked, decide } = await writes([FINDS, sends(`${SEE} ${inside}`), sends(`${SEE} ${inside}`)])
  expect(asked).toMatchObject({ askedBy: 'letter-check', people: { role: 'role:finance-lead' } })
  expect(asked!.unfinished).toEqual([{ kind: 'closed_link', path: '/text', written: JIRA, read: 'Jira' }, { kind: 'closed_link', path: '/text', written: 'http://erp:8080/orders/4711' }])
  await decide('yes')
  await c.w.over(runId)
  expect(sent()).toEqual([`${SEE} ${inside}`])
})

test('a page that somebody may have opened for everybody, and a link for an hour: it hears that once, and no person is asked', async () => {
  const hour = `https://cdn.lamps.example/4711.pdf?Expires=${Math.floor(c.w.clock.now().getTime() / 1000) + 3600}&Signature=abc`
  gives(DRIVE, hour)
  const hears = async (text: string): Promise<string | undefined> => {
    const { asked } = await writes([FINDS, sends(text), sends(text)])
    expect([asked, sent().at(-1), told().length]).toEqual([null, text, 1])
    return /, and (it .*)$/mu.exec(told()[0]!)?.[1]
  }
  expect(await hears(`Dear Anna, here is how you send it back: ${DRIVE}`)).toBe('it is a page in Google Docs, and nothing says that somebody without an account can open it')
  expect(await hears(`Dear Anna, your invoice: ${hour}`)).toMatch(/^it works only until \d{4}-[^,]*, and your text does not say so$/u)
})

test.each<[string, string, string, string, string?]>([
  ['a note that stays inside', SEE, 'anna@one.test', 'add-note'],
  ['a message in a channel', SEE, '#sales', 'post-message'],
  ['a page that its instructions name for customers', 'Dear Anna, see https://docs.google.com/document/d/1abcdefghij/edit for how you send it back.', 'anna@one.test', 'send-answer'],
  ['a page for everybody', 'Dear Anna, see https://lamps.zendesk.com/hc/en/articles/17 and https://lamps.example/returns.', 'anna@one.test', 'send-answer'],
])('%s: it goes out, and nobody hears of it', async (_, text, to, name) => {
  gives(JIRA)
  const { asked } = await writes([FINDS, sends(text, to, name)], { pkg: writer({ instructions: 'Answer kindly. How to send something back stands at https://docs.google.com/document/d/1abcdefghij/edit, and the help at https://lamps.zendesk.com/hc/en/articles/17 and https://lamps.example/returns.' }) })
  expect([asked, sent(), told()]).toEqual([null, [text], []])
})

/** The agent only writes, and a step of the workflow sends it. */
async function sendsByStep(...answers: string[]) {
  const pkg = writer({ mode: 'read', tools: ['read:find-lamps'], steps: (figures) => `${figures}\n- { id: send, title: Send, kind: action, action: send-answer, with: { to: "\${input.invoiceId}", text: "\${steps.figures.output.answer}" } }` })
  c.says([FINDS, ...answers.map((text) => over(text))])
  const runId = await c.start(pkg, { invoiceId: 'anna@one.test' })
  let open: Array<{ id: string }> = []
  await c.w.until(async () => (open = await c.w.sql<Array<{ id: string }>>`select id from approvals where run_id = ${runId} and state = 'open'`).length > 0 || (await c.w.engine.result(runId)) !== null, 'an approval or the end')
  return open[0] ? (await c.w.approvals.get('finance', open[0].id))!.request : null
}

test('an agent writes, and a step of the workflow sends it: the agent hears it while it can still write anew', async () => {
  expect(await sendsByStep(PRICE, RIGHT)).toBeNull()
  expect(c.model.requests.at(-1)!.messages.at(-1)!.text).toContain('A later step sends your answer as it stands to somebody outside, and something in it is for colleagues:\n- “31.20 EUR”: you have read it in the field “purchase_price”, which is for colleagues')
  expect(sent()).toEqual([RIGHT])
})

test('what it stays with, a person is asked about before the step sends it', async () => {
  expect(await sendsByStep(PRICE, PRICE)).toMatchObject({ askedBy: 'letter-check', unfinished: [{ kind: 'for_colleagues', written: '31.20 EUR', read: 'purchase_price', inField: true }] })
  expect(sent()).toEqual([])
})

test('a link in an answer that a step sends: the agent hears it, and then a person', async () => {
  gives(JIRA)
  expect(await sendsByStep(SEE, RIGHT)).toBeNull()
  expect(c.model.requests.at(-1)!.messages.at(-1)!.text).toContain(`A later step sends your answer as it stands to somebody outside, and a link in it does not open for them:\n- “${JIRA}”: it is a page in Jira, and only colleagues can open it`)
  expect(sent()).toEqual([RIGHT])
  expect(await sendsByStep(SEE, SEE)).toMatchObject({ askedBy: 'letter-check', unfinished: [{ kind: 'closed_link', written: JIRA, read: 'Jira' }] })
  expect(sent()).toEqual([RIGHT])
})

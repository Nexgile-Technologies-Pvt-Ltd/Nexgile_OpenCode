/** The form on the website sends from `noreply@shop.test`, and the answer goes there (#2215): nobody opens that mailbox, and Anna waits. */
import { afterAll, afterEach, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { analystPackage, type AnalystOptions } from '../../calculations/__tests__/analyst.ts'
import { CalculatingWorld, over } from '../../calculations/__tests__/world.ts'
import { DEFAULT_CONTENT_POLICY } from '../../content-checks/index.ts'
import type { JsonObject } from '../../contracts/index.ts'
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
const action = (id: string, title: string, input: string, approval = '{ when: never, reason: It is only written down. }'): [path: string, text: string] => [`ontology/actions/${id}.yaml`, `id: ${id}
title: ${title}
object: invoice
connection: ledgerly
call: { method: POST, path: /addresses }
input: ${input}
output: { type: object, properties: { refundId: { type: string } } }
effect: final
undo: null
key: ["\${run.caseId}", "\${input.text}"]
key_sent_as: { header: Idempotency-Key }
check: { read: get-refund, with: { invoiceId: "\${run.caseId}" }, expect: "\${output.status} == 'booked'" }
limit: { count_of: actions, max: 5000, per: day, for: area }
approval: ${approval}
${STANDS}`]
const LETTER = '{ type: object, properties: { to: { type: string }, from: { type: string }, cc: { type: array, items: { type: string } }, text: { type: string, maxLength: 2000 } }, required: [to, text] }'
const TICKET_FIELDS = '{ type: object, properties: { customer_email: { type: string }, text: { type: string, maxLength: 2000 } }, required: [text] }'
const ACTIONS = ['send-answer', 'note-sender', 'open-ticket', 'remove-contact', 'ask-first', 'tell-machine']
const FILES: Array<[path: string, text: string]> = [
  ['ontology/reads/get-mail.yaml', `id: get-mail
title: Get a mail
object: invoice
connection: ledgerly
call: { method: GET, path: /tickets }
input: { type: object, properties: { mail: { type: string } }, required: [mail] }
output:
  type: object
  properties:
    from: { type: string }
    to: { type: array, items: { type: string } }
    answersTo: { type: array, items: { type: string } }
    subject: { type: string }
    text: { type: string }
    mails: { type: array, items: { type: object, properties: { mail: { type: string }, from: { type: string }, text: { type: string } } } }
${STANDS}`],
  action('send-answer', 'Send an answer', LETTER),
  action('note-sender', 'Write an internal note', LETTER),
  action('open-ticket', 'Open a ticket', TICKET_FIELDS),
  action('remove-contact', 'Remove a contact', TICKET_FIELDS),
  action('ask-first', 'Write to the customer', LETTER, '{ when: always, by: role:finance-lead, deadline: 24h, stand_in: role:finance-head }'),
  action('tell-machine', 'Tell the list orders-noreply@lists.test to stop', LETTER),
  ['policies/answers.cedar', ['Agent::"analyst"', 'Workflow::"flow"'].flatMap((who) => ['get-mail', ...ACTIONS].map((id) => `permit (\n  principal == ${who},\n  action == Action::"${id}",\n  resource\n);\n`)).join('\n')],
]
const TOOLS = ['read:get-mail', ...ACTIONS.map((id) => `action:${id}`)]
const service = (more: AnalystOptions = {}) => analystPackage({ calculate: null, mode: 'act', tools: TOOLS, ...more, files: FILES })

const FORM_ADDRESS = 'noreply@shop.test'
const ANNA = 'anna@hill.test'
const FORM = { from: FORM_ADDRESS, to: ['service@shop.test'], subject: 'Message from the website', text: 'Name: Anna Miller\nE-Mail: anna@hill.test\nMessage: My lamp is broken.' }
const READS: ScriptedAnswer = { calls: [{ name: 'get-mail', input: { mail: 'M-1' } }] }
const sends = (to: string, { text = 'We are sorry about the lamp.', name = 'send-answer', ...more }: JsonObject & { text?: string; name?: string } = {}): ScriptedAnswer => ({ calls: [{ name, input: { to, text, ...more } }] })

async function works(script: readonly ScriptedAnswer[], { mail = FORM, input = {}, pkg = service() }: { mail?: JsonObject; input?: JsonObject; pkg?: ReturnType<typeof service> } = {}) {
  c.ticket = mail
  c.says([READS, ...script, over('done')])
  const runId = await c.start(pkg, { invoiceId: 'Answer the mail M-1.', ...input })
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
  return { asked, decide: (answer: 'yes' | 'no', wanted?: JsonObject) => c.w.approvals.decide({ areaId: 'finance', approvalId: id!, person: 'lea', answer, reason: answer === 'no' ? 'Nobody reads that.' : null, ...(wanted && { wanted }) }) }
}
const went = (): unknown[] => c.changed.map((one) => one.to ?? one.customer_email)
const told = () => c.heard().filter((text) => text.includes('nobody_reads'))

test('the agent hears who has written, and the answer goes to them', async () => {
  const { asked } = await works([sends(FORM_ADDRESS), sends(ANNA)])
  expect([asked, went()]).toEqual([null, [ANNA]])
  expect(told()).toHaveLength(1)
  expect(told()[0]).toContain('"to": “noreply@shop.test” is a mailbox that nobody opens. The one who waits for an answer is most likely “anna@hill.test”.')
  expect(told()[0]).toContain('Nothing has happened.')
})

test('it sends the same again: a person reads who waits, and a yes sends it', async () => {
  const { runId, asked, decide } = await works([sends(FORM_ADDRESS), sends(FORM_ADDRESS)])
  expect(asked).toMatchObject({ askedBy: 'no-reply-check', people: { role: 'role:finance-lead' }, nobodyReads: [{ path: '/to', address: FORM_ADDRESS, why: 'name', written: null, near: [ANNA], isHidden: false }] })
  expect(went()).toEqual([])
  await decide('yes')
  await c.w.over(runId)
  expect(went()).toEqual([FORM_ADDRESS])
})

test('after a yes, the next mail to the same address goes without a question, and one to another mailbox of this kind does not', async () => {
  const { runId, decide } = await works([sends(FORM_ADDRESS), sends(FORM_ADDRESS), sends(FORM_ADDRESS, { text: 'And one thing more.' }), sends('no-reply@other.test', { text: 'Hello' }), sends('no-reply@other.test', { text: 'Hello' })])
  await decide('yes')
  await c.w.until(async () => went().length === 2, 'the second mail')
  const second = await next(runId)
  expect(second.asked).toMatchObject({ askedBy: 'no-reply-check', nobodyReads: [{ address: 'no-reply@other.test', near: [] }] })
  await second.decide('no')
  await c.w.over(runId)
  expect(went()).toEqual([FORM_ADDRESS, FORM_ADDRESS])
})

test('with one press the person takes the right address, and nobody is asked once more', async () => {
  const { runId, decide } = await works([sends(FORM_ADDRESS), sends(FORM_ADDRESS), sends(ANNA)])
  await decide('no', { to: ANNA, text: 'We are sorry about the lamp.' })
  await c.w.over(runId)
  expect(went()).toEqual([ANNA])
})

test('nothing says who has written: the agent hears that as well', async () => {
  await works([sends(FORM_ADDRESS), sends(ANNA)], { mail: { ...FORM, text: 'My lamp is broken.' } })
  expect(told()[0]).toContain('Nothing that you have read says who waits for an answer.')
  expect(told()[0]).toContain('Do not guess one.')
})

test('the address for the answers in the head of the mail, and a website that writes from an ordinary address', async () => {
  const { asked } = await works([sends('website@shop.test'), sends('website@shop.test')], { mail: { ...FORM, from: 'website@shop.test', answersTo: [ANNA], text: 'My lamp is broken.' } })
  expect(told()[0]).toContain('“website@shop.test” is a program that has passed on what somebody else has written. The one who waits for an answer is most likely “anna@hill.test”.')
  expect(asked).toMatchObject({ askedBy: 'no-reply-check', nobodyReads: [{ address: 'website@shop.test', why: 'form', near: [ANNA] }] })
})

test('a mail that says it itself', async () => {
  const { asked } = await works([sends('orders@market.test'), sends('orders@market.test')], { mail: { ...FORM, from: 'orders@market.test', text: 'You have sold a lamp! Please do not reply to this email. Your market' } })
  expect(told()[0]).toContain('the mail from “orders@market.test” says itself that nobody reads an answer to it')
  expect(asked).toMatchObject({ askedBy: 'no-reply-check', nobodyReads: [{ address: 'orders@market.test', why: 'says', written: 'Please do not reply to this email.', near: [] }] })
})

test('of a whole mailbox, the mail that is answered says who waits', async () => {
  const mails = [{ mail: 'M-1', from: FORM_ADDRESS, text: 'E-Mail: anna@hill.test\nMy lamp is broken.' }, { mail: 'M-2', from: FORM_ADDRESS, text: 'E-Mail: ben@one.test\nWhere is my parcel?' }]
  const { asked } = await works([sends(FORM_ADDRESS), sends(FORM_ADDRESS)], { mail: { mails } })
  expect(asked).toMatchObject({ nobodyReads: [{ near: [ANNA, 'ben@one.test'] }] })
})

test('a copy to such an address, and not the sender of our own letter', async () => {
  expect((await works([sends(ANNA, { cc: [FORM_ADDRESS] }), sends(ANNA, { cc: [FORM_ADDRESS] })])).asked).toMatchObject({ nobodyReads: [{ path: '/cc/0', address: FORM_ADDRESS }] })
  c.fresh()
  expect((await works([sends(ANNA, { from: 'noreply@shop.test' })])).asked).toBeNull()
  expect([told(), went()]).toEqual([[], [ANNA]])
})

test('a ticket for the form: its system would write to nobody. A note, and whoever takes the form out of a list, do not', async () => {
  const ticket = (name: string): ScriptedAnswer => ({ calls: [{ name, input: { customer_email: FORM_ADDRESS, text: 'The lamp is broken.' } }] })
  expect((await works([ticket('open-ticket'), ticket('open-ticket')])).asked).toMatchObject({ askedBy: 'no-reply-check', nobodyReads: [{ path: '/customer_email', near: [ANNA] }] })
  for (const one of [ticket('remove-contact'), sends(FORM_ADDRESS, { name: 'note-sender' })]) {
    c.fresh()
    const { asked } = await works([one])
    expect([asked, told(), went()]).toEqual([null, [], [FORM_ADDRESS]])
  }
})

test('an address that the package names itself is right', async () => {
  const { asked } = await works([sends('orders-noreply@lists.test', { name: 'tell-machine' })])
  expect([asked, told(), went()]).toEqual([null, [], ['orders-noreply@lists.test']])
})

test('whoever is asked about the letter anyway reads it too, and it waits alone', async () => {
  const { asked } = await works([sends(FORM_ADDRESS, { name: 'ask-first' }), sends(FORM_ADDRESS, { name: 'ask-first' })])
  expect(asked).toMatchObject({ askedBy: 'action:ask-first', alsoBy: ['no-reply-check'], nobodyReads: [{ near: [ANNA] }], together: null })
})

test('a step of the workflow answers the sender of the mail: a person decides at once', async () => {
  const steps = (figures: string): string => `${figures}\n- { id: answer, title: Answer, kind: action, action: send-answer, with: { to: "\${input.invoiceId}", text: "We have got your message." } }`
  c.ticket = FORM
  c.says([over('done')])
  const runId = await c.start(service({ mode: 'read', tools: ['read:get-mail'], steps }), { invoiceId: FORM_ADDRESS, mail: FORM })
  const { asked, decide } = await next(runId)
  expect(asked).toMatchObject({ askedBy: 'no-reply-check', nobodyReads: [{ path: '/to', address: FORM_ADDRESS, near: [ANNA] }] })
  await decide('yes')
  await c.w.over(runId)
  expect(went()).toEqual([FORM_ADDRESS])
})

test('the same request after a restart hears the same again, and it goes once', async () => {
  const { runId, decide } = await works([sends(FORM_ADDRESS), sends(FORM_ADDRESS)])
  await c.restart()
  await decide('yes')
  await c.w.over(runId)
  expect(went()).toEqual([FORM_ADDRESS])
})

test('in an area that hides addresses, neither the agent nor the card learns one, and the sign of the right one stands there', async () => {
  const { places } = DEFAULT_CONTENT_POLICY
  c.checks({ ...DEFAULT_CONTENT_POLICY, places: { ...places, from_outside: { ...places.from_outside, email: 'hide' } } })
  c.ticket = FORM
  let signs: string[] = []
  const again = (request: { messages: unknown }): ScriptedAnswer => {
    signs = [...new Set(JSON.stringify(request.messages).match(/\[email[ \u00A0]\d+[ \u00A0][^\]\\]+\]/gu) ?? [])]
    return sends(signs[0]!)
  }
  c.says([READS, again as never, again as never, over('done')])
  const runId = await c.start(service(), { invoiceId: 'Answer the mail M-1.' })
  const { asked } = await next(runId)
  expect(signs).toHaveLength(3)
  expect(told()[0]).toContain(`“${signs[0]}” is a mailbox that nobody opens`)
  expect(told()[0]).not.toContain('@')
  expect(asked).toMatchObject({ askedBy: 'no-reply-check', nobodyReads: [{ address: signs[0], near: [signs[2]] }] })
})

/** The form on the website sends from `noreply@shop.test`, and the answer goes there (#2215): nobody opens that mailbox, and Anna waits. */
import { afterAll, afterEach, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { CalculatingWorld, over } from '../../calculations/__tests__/world.ts'
import { DEFAULT_CONTENT_POLICY } from '../../content-checks/index.ts'
import type { JsonObject } from '../../contracts/index.ts'
import type { ScriptedAnswer } from '../../testing/index.ts'
import { mailService, READS, sends, service } from './mail-service.ts'

setDefaultTimeout(60_000)

let c: CalculatingWorld
beforeAll(async () => void (c = await CalculatingWorld.open()), 30_000)
afterAll(() => c?.w.drop())
beforeEach(() => c.fresh())
afterEach(() => expect(c.w.warnings).toEqual([]))

const FORM_ADDRESS = 'noreply@shop.test'
const ANNA = 'anna@hill.test'
const FORM = { from: FORM_ADDRESS, to: ['service@shop.test'], subject: 'Message from the website', text: 'Name: Anna Miller\nE-Mail: anna@hill.test\nMessage: My lamp is broken.' }
const { works: worksOn, next, went, told } = mailService(() => c)
const works = (script: readonly ScriptedAnswer[], { mail = FORM, ...more }: Partial<Parameters<typeof worksOn>[1]> = {}) => worksOn(script, { mail, ...more })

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

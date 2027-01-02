/** Eddie passes on what Anna has written to him, and the answer to Anna goes to Eddie (#2215, docs/agents/passed-on.md). */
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

const [ANNA, EDDIE] = ['anna@hill.test', 'eddie@shop.test']
const below = (note: string, head = 'From: Anna Miller <anna@hill.test>\nSent: Monday, 30 November 2026 09:12\nTo: Eddie Editor <eddie@shop.test>\nSubject: Cancellation'): string =>
  `${note}\n\n${head}\n\nDear Mr Editor,\n\nI cancel my contract K-4711.\n\nKind regards\nAnna Miller`
const LETTER = { from: EDDIE, fromName: 'Eddie Editor', to: ['service@shop.test'], subject: 'FW: Cancellation', text: below('Please look at this.') }
const FOR_ANNA = { text: 'Dear Anna Miller,\n\nwe have cancelled your contract.' }
const { works: worksOn, next, went, told } = mailService(() => c)
const works = (script: readonly ScriptedAnswer[], { mail = LETTER, ...more }: Partial<Parameters<typeof worksOn>[1]> = {}) => worksOn(script, { mail, ...more })
const learned = (): string[] => c.heard().filter((text) => text.includes('A colleague has passed on what somebody else has written'))

test('whoever reads the mail reads whose letter it is, and of which day', async () => {
  await works([])
  expect(learned()).toHaveLength(1)
  expect(learned()[0]).toContain('- Anna Miller (“anna@hill.test”) has written the letter, on 30 November 2026. “eddie@shop.test”, a colleague, has passed it on.')
  expect(learned()[0]).toContain('take the day on which it was written')
})

test('an ordinary mail, and the invoice of somebody else that a customer passes on, say nothing of the kind', async () => {
  for (const mail of [{ ...LETTER, text: 'Where is the lamp of Anna Miller?' }, { ...LETTER, from: 'ben@one.test', fromName: 'Ben' }]) {
    c.fresh()
    await works([sends(mail.from, FOR_ANNA)], { mail })
    expect([learned(), told(), went()]).toEqual([[], [], [mail.from]])
  }
})

test('a day that can be read in two ways, and one that nobody can read', async () => {
  for (const [sent, says] of [['03/04/2026', 'on 3 April 2026 or 4 March 2026'], ['5 minutes ago, at 10:12', 'on a day that no program can read']] as const) {
    c.fresh()
    await works([], { mail: { ...LETTER, text: below('', `From: anna@hill.test\nSent: ${sent}\nTo: eddie@shop.test\nSubject: Cancellation`) } })
    expect(learned()[0]).toContain(`“anna@hill.test” has written the letter, ${says}.`)
  }
})

test('the answer to Anna goes to Eddie: the agent hears it, and writes to her', async () => {
  const { asked } = await works([sends(EDDIE, FOR_ANNA), sends(ANNA, FOR_ANNA)])
  expect([asked, went()]).toEqual([null, [ANNA]])
  expect(told()).toHaveLength(1)
  expect(told()[0]).toContain('What you have written is for a customer, and it would go to the colleague who has passed their letter on:\n- "to": “eddie@shop.test” has only passed the letter on. The one who waits for an answer is most likely “anna@hill.test”.')
  expect(told()[0]).not.toContain('Nobody would read this')
})

test('it sends the same again: a person reads who waits, and a yes sends it. Nobody is asked about the next draft for Eddie', async () => {
  const { runId, asked, decide } = await works([sends(EDDIE, FOR_ANNA), sends(EDDIE, FOR_ANNA), sends(EDDIE, { text: 'Dear Anna Miller,\n\nand one thing more.' })])
  expect(asked).toMatchObject({ askedBy: 'passed-on-check', people: { role: 'role:finance-lead' }, nobodyReads: [{ path: '/to', address: EDDIE, why: 'colleague', written: null, near: [ANNA], isHidden: false }], together: null })
  expect(went()).toEqual([])
  await decide('yes')
  await c.w.over(runId)
  expect(went()).toEqual([EDDIE, EDDIE])
  expect(told()).toHaveLength(1)
})

test('with one press the person takes the address of Anna', async () => {
  const { runId, decide } = await works([sends(EDDIE, FOR_ANNA), sends(EDDIE, FOR_ANNA), sends(ANNA, FOR_ANNA)])
  await decide('no', { to: ANNA, ...FOR_ANNA })
  await c.w.over(runId)
  expect(went()).toEqual([ANNA])
})

test('what is for Eddie goes to Eddie, and so does a copy of what Anna gets', async () => {
  for (const [one, to] of [
    [sends(EDDIE, { text: 'Hello Eddie,\n\nthe contract of Anna Miller ends on 31 December.' }), EDDIE],
    [sends(EDDIE, { text: 'Hi Eddie,\n\nhere is a draft:\n\nDear Anna Miller,\n\nwe have cancelled your contract.' }), EDDIE],
    [sends(EDDIE, { text: 'The contract has ended.' }), EDDIE],
    [sends(EDDIE, { text: 'Draft for you to send:\n\nDear Anna Miller,\n\nwe have cancelled your contract.' }), EDDIE],
    [sends(ANNA, { ...FOR_ANNA, cc: [EDDIE] }), ANNA],
    [sends(EDDIE, { ...FOR_ANNA, name: 'note-sender' }), EDDIE],
  ] as const) {
    c.fresh()
    const { asked } = await works([one])
    expect([asked, told(), went()]).toEqual([null, [], [to]])
  }
})

test('a yes to a note for Eddie is no yes to an answer to Anna that goes to him', async () => {
  const { runId, asked, decide } = await works([sends(EDDIE, { text: 'Hello Eddie, it is done.', name: 'ask-first' }), sends(EDDIE, FOR_ANNA), sends(EDDIE, FOR_ANNA)])
  expect(asked).toMatchObject({ askedBy: 'action:ask-first' })
  await decide('yes')
  await c.w.until(async () => told().length === 1, 'the agent hears it')
  const second = await next(runId)
  expect(second.asked).toMatchObject({ askedBy: 'passed-on-check', nobodyReads: [{ address: EDDIE, near: [ANNA] }] })
})

test('a colleague of another company of the group, whom the area knows', async () => {
  const mail = { ...LETTER, from: 'eddie@group.test', to: ['service@shop.test'] }
  await works([], { mail })
  expect(learned()).toEqual([])
  c.fresh()
  await c.w.sql`insert into people (id, issuer, subject, email, name, created_at) values ('mia-group', 'https://id.example.com', 'mia-group', 'mia@group.test', 'Mia', now()) on conflict do nothing`
  await c.w.sql`insert into area_roles (area_id, person_id, role, source, given_by, given_at) values ('finance', 'mia-group', 'operator', 'hand', 'mia-group', now()) on conflict do nothing`
  await works([sends('eddie@group.test', FOR_ANNA), sends(ANNA, FOR_ANNA)], { mail })
  expect([learned().length, told().length, went()]).toEqual([1, 1, [ANNA]])
})

/** A step of the workflow reads the mail, and hands it to the agent. */
const HANDED = service({
  steps: (figures) => `- { id: mail, title: Mail, kind: read, read: get-mail, with: { mail: M-1 } }\n${figures}`, with: '{ question: "${input.invoiceId}", mail: "${steps.mail.output}" }',
  input: '    mail: { type: object, properties: { from: { type: string }, to: { type: array, items: { type: string } }, answersTo: { type: array, items: { type: string } }, subject: { type: string }, text: { type: string }, mails: { type: array, items: { type: object, properties: { mail: { type: string }, from: { type: string }, text: { type: string } } } } } }',
})
const HEADING = '# Who has written the letter'
test('an agent whose work begins with the mail reads whose letter it is, and one that begins with an ordinary mail does not', async () => {
  for (const [mail, count] of [[LETTER, 2], [{ ...LETTER, text: 'Where is my lamp?' }, 1]] as const) {
    c.fresh()
    c.ticket = mail
    c.says([over('done')])
    await c.w.over(await c.start(HANDED, { invoiceId: 'Answer the mail.' }))
    const { instructions } = c.model.requests[0]!
    expect(instructions.split(HEADING)).toHaveLength(count)
    expect(instructions.includes('Anna Miller (“anna@hill.test”) has written the letter, on 30 November 2026. “eddie@shop.test”, a colleague, has passed it on.')).toBe(count === 2)
  }
})

test('whoever is asked about the letter anyway reads it too', async () => {
  const { asked } = await works([sends(EDDIE, { ...FOR_ANNA, name: 'ask-first' }), sends(EDDIE, { ...FOR_ANNA, name: 'ask-first' })])
  expect(asked).toMatchObject({ askedBy: 'action:ask-first', alsoBy: ['passed-on-check'], nobodyReads: [{ why: 'colleague', near: [ANNA] }], together: null })
})

test('the same request after a restart hears the same again, and it goes once', async () => {
  const { runId, decide } = await works([sends(EDDIE, FOR_ANNA), sends(EDDIE, FOR_ANNA)])
  await c.restart()
  await decide('yes')
  await c.w.over(runId)
  expect(went()).toEqual([EDDIE])
})

test('a step of the workflow sends it to the sender of the mail: a person decides at once', async () => {
  const steps = (figures: string): string => `${figures}\n- { id: answer, title: Answer, kind: action, action: send-answer, with: { to: "\${input.invoiceId}", text: "Dear customer, we have got your letter." } }`
  c.says([over('done')])
  const runId = await c.start(service({ mode: 'read', tools: ['read:get-mail'], steps }), { invoiceId: EDDIE, mail: LETTER })
  const { asked, decide } = await next(runId)
  expect(asked).toMatchObject({ askedBy: 'passed-on-check', nobodyReads: [{ path: '/to', address: EDDIE, near: [ANNA] }] })
  await decide('yes')
  await c.w.over(runId)
  expect(went()).toEqual([EDDIE])
})

test('in an area that hides addresses, neither the agent nor the card learns one', async () => {
  const { places } = DEFAULT_CONTENT_POLICY
  c.checks({ ...DEFAULT_CONTENT_POLICY, places: { ...places, from_outside: { ...places.from_outside, email: 'hide' } } })
  c.ticket = LETTER
  let signs: string[] = []
  const again = (request: { messages: unknown }): ScriptedAnswer => {
    signs = [...new Set(JSON.stringify(request.messages).match(/\[email[ \u00A0]\d+[ \u00A0][^\]\\]+\]/gu) ?? [])]
    return sends(signs[0]!, FOR_ANNA)
  }
  c.says([READS, again as never, again as never, over('done')])
  const runId = await c.start(service(), { invoiceId: 'Answer the mail M-1.' })
  const { asked } = await next(runId)
  expect(signs).toHaveLength(3)
  expect(learned()[0]).toContain(`Anna Miller (“${signs[2]}”) has written the letter, on 30 November 2026. “${signs[0]}”, a colleague, has passed it on.`)
  for (const text of [...learned(), ...told()]) expect(text.slice(text.indexOf('passed'))).not.toContain('hill.test')
  expect(asked).toMatchObject({ askedBy: 'passed-on-check', nobodyReads: [{ address: signs[0], near: [signs[2]] }] as JsonObject[] })
})

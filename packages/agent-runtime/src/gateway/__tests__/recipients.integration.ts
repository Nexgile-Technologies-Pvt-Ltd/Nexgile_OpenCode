/** Who gets an email that an agent sends, and who reads whose address (#2215, docs/agents/who-gets-it.md). */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { analystPackage, type AnalystOptions } from '../../calculations/__tests__/analyst.ts'
import { CalculatingWorld, over } from '../../calculations/__tests__/world.ts'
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
const PEOPLE = '{ type: array, items: { type: string, format: email } }'
const action = (id: string, call: string, fields: string, approval = '{ when: never, reason: An answer is no promise. }') => `id: ${id}
title: Send a mail
object: invoice
connection: mail
call: { action: ${call} }
input:
  type: object
  properties:
${fields}
effect: final
undo: null
key: ["\${run.caseId}", "\${input.subject}"]
key_sent_as: connection
check: { read: read-mail, expect: "true" }
limit: { count_of: actions, max: 5000, per: day, for: area }
approval: ${approval}
${STANDS}`
const MAIL = `    to: ${PEOPLE}
    cc: ${PEOPLE}
    bcc: ${PEOPLE}
    subject: { type: string }
    text: { type: string }
  required: [to, subject, text]`
const files = (approval?: string): Array<[path: string, text: string]> => [
  ['connections.yaml', `connections:
  ledgerly: { kind: http, title: Ledgerly, access: itself }
  mail: { kind: app, app: google-workspace, title: The mailbox, access: itself }
`],
  ['ontology/reads/read-mail.yaml', `id: read-mail
title: Read the mails
object: invoice
connection: mail
call: { action: find-mails, version: "2", limit: 10 }
input: { type: object, properties: { words: { type: string } } }
output: { type: array, items: { type: object, properties: { from: { type: string }, to: { type: array, items: { type: string } }, cc: { type: array, items: { type: string } }, text: { type: string } } } }
${STANDS}`],
  ['ontology/actions/send-mail.yaml', action('send-mail', 'send-mail, version: "2"', MAIL, approval)],
  ['ontology/actions/invite.yaml', action('invite', 'make-event, version: "1", values: { title: "${input.subject}", guests: "${input.guests}", from: "2027-03-01T09:00:00Z", until: "2027-03-01T10:00:00Z" }', `    guests: ${PEOPLE}
    subject: { type: string }
  required: [guests, subject]`)],
  ['policies/mail.cedar', ['Agent::"analyst"', 'Workflow::"flow"'].flatMap((who) => ['read-mail', 'send-mail', 'invite'].map((id) => `permit (\n  principal == ${who},\n  action == Action::"${id}",\n  resource\n);\n`)).join('\n')],
]
const writer = ({ approval, ...more }: AnalystOptions & { approval?: string } = {}) => analystPackage({ calculate: null, mode: 'act', tools: ['read:read-mail', 'action:send-mail', 'action:invite'], ...more, files: [...files(approval), ...(more.files ?? [])] })

const sends = (to: string[], more: JsonObject = {}): ScriptedAnswer => ({ calls: [{ name: 'send-mail', input: { to, subject: 'Your lamps', text: 'They are on their way.', ...more } }] })
const invites = (...guests: string[]): ScriptedAnswer => ({ calls: [{ name: 'invite', input: { guests, subject: 'Lamps' } }] })
const reads: ScriptedAnswer = { calls: [{ name: 'read-mail', input: {} }] }

/** Runs until it is over, or until a person is asked. What was asked, and null when nobody was. */
async function acts(script: readonly ScriptedAnswer[], said = 'Write to them.', pkg = writer()) {
  c.says([...script, over('sent')])
  const runId = await c.start(pkg, { invoiceId: said })
  let open: Array<{ id: string }> = []
  await c.w.until(async () => {
    open = await c.w.sql`select id from approvals where run_id = ${runId} and state = 'open'`
    return open.length > 0 || (await c.w.engine.result(runId)) !== null
  }, 'an approval or the end')
  const id = open[0]?.id
  const asked = id === undefined ? null : (await c.w.approvals.get('finance', id))!.request
  return { runId, asked, decide: (answer: 'yes' | 'no', wanted: JsonObject | null = null) => c.w.approvals.decide({ areaId: 'finance', approvalId: id!, person: 'lea', answer, reason: answer === 'no' ? 'It is the other one.' : null, wanted }) }
}
const [MARA, BO, CLEO] = ['mara@hill.test', 'bo@harbour.test', 'cleo@gmail.com']
const ALL = `The customers are ${MARA}, ${BO} and ${CLEO}.`

describe('an address that the agent has read nowhere', () => {
  test('is told to the agent once, with the one that it has read, and the right one goes out with nobody asked', async () => {
    const { asked } = await acts([sends(['mara@hil.test']), sends([MARA])], `Please answer ${MARA}.`)
    expect(asked).toBeNull()
    expect(c.mails).toMatchObject([{ to: [MARA] }])
    expect(c.heard()[0]).toStartWith('Refused (address_not_read): Nothing that you have read says "mara@hil.test". You have read "mara@hill.test".')
  })

  test('goes to a person when the agent stays with it, who sees which address was read, and decides', async () => {
    const wrong = sends(['mara@hil.test'])
    const { runId, asked, decide } = await acts([wrong, wrong], `Please answer ${MARA}.`)
    expect(asked).toMatchObject({ askedBy: 'address-check', unread: [{ path: '/to/0', address: 'mara@hil.test', near: [MARA] }], together: null, people: { role: 'role:finance-lead' } })
    expect(c.mails).toEqual([])
    await decide('yes')
    expect(await c.w.over(runId)).toMatchObject({ result: 'done' })
    expect(c.mails).toMatchObject([{ to: ['mara@hil.test'] }])
  })

  test('a person who takes the other one: the agent hears it and sends it there', async () => {
    const wrong = sends(['mara@hil.test'])
    const { runId, decide } = await acts([wrong, wrong, sends([MARA])], `Please answer ${MARA}.`)
    await decide('no', { to: [MARA], subject: 'Your lamps', text: 'They are on their way.' })
    expect(await c.w.over(runId)).toMatchObject({ result: 'done' })
    expect(c.mails).toMatchObject([{ to: [MARA] }])
  })

  test('one that a system has said is none of these', async () => {
    c.inbox = [{ from: `Mara Hill <${MARA}>`, to: ['lamps@acme.test'], text: 'Where are my lamps?' }]
    expect((await acts([reads, sends([MARA], { subject: 'One' })])).asked).toBeNull()
    expect(c.mails).toHaveLength(1)
  })

  test('stands in the answer of an agent, and a later step of the workflow sends it: the agent hears of it first, and then a person is asked', async () => {
    const answer = '{ type: string, format: email }'
    const steps = (figures: string) => `${figures}\n- { id: mail, title: Mail, kind: action, action: send-mail, with: { to: ["\${steps.figures.output.answer}"], subject: Lamps, text: They are on their way. } }`
    const pkg = writer({ answer, steps, tools: [], mode: 'read' })
    c.says([over('mara@hil.test'), over(MARA)])
    await c.run(pkg, { invoiceId: `Who is it? ${MARA}` })
    expect(c.mails).toMatchObject([{ to: [MARA] }])

    const { asked } = await acts([over('mara@hil.test'), over('mara@hil.test')], `Who is it? ${MARA}`, pkg)
    expect(asked).toMatchObject({ askedBy: 'address-check', unread: [{ path: '/to/0', address: 'mara@hil.test', near: [MARA] }] })
    expect(c.mails).toHaveLength(1)
  })
})

describe('people who do not know each other', () => {
  test('would read the addresses of one another: the agent hears it once, and with hidden copies nobody is asked', async () => {
    const { asked } = await acts([sends([MARA, BO], { cc: [CLEO] }), sends(['lamps@acme.test'], { bcc: [MARA, BO, CLEO] })], `${ALL} We are lamps@acme.test.`)
    expect(asked).toBeNull()
    expect(c.heard()[0]).toContain('Refused (strangers): Everybody would read the addresses of all the others (mara@hill.test, bo@harbour.test, cleo@gmail.com)')
    expect(c.mails).toMatchObject([{ to: ['lamps@acme.test'], bcc: [MARA, BO, CLEO] }])
  })

  test('a person decides when the agent sends it the same once more', async () => {
    const open = sends([MARA, BO])
    const { runId, asked, decide } = await acts([open, open], ALL)
    expect(asked).toMatchObject({ askedBy: 'system-check', asksFirst: ['strangers'] })
    expect(asked).not.toHaveProperty('unread')
    await decide('yes')
    expect(await c.w.over(runId)).toMatchObject({ result: 'done' })
    expect(c.mails).toMatchObject([{ to: [MARA, BO] }])
  })

  test('the guests of an event are such people too', async () => {
    expect((await acts([invites(MARA, BO), invites(MARA)], ALL)).asked).toBeNull()
    expect(c.heard()[0]).toContain('Refused (strangers)')
    expect(c.mails).toMatchObject([{ action: 'make-event', guests: [MARA] }])
  })

  test('nobody is asked about people of one company, about colleagues, and about those who stood in one mail before', async () => {
    expect((await acts([sends([MARA, 'office@hill.test'], { subject: '1' })], `${ALL} And office@hill.test.`)).asked).toBeNull()
    expect((await acts([sends([MARA, 'lea@acme.test', 'otto@sales.acme.test'], { subject: '2' })], `${ALL} Lea is lea@acme.test, Otto is otto@sales.acme.test.`)).asked).toBeNull()
    c.ours = ['shop@lamps.test']
    expect((await acts([sends([MARA, 'ada@lamps.test'], { subject: '3' })], `${ALL} Ada is ada@lamps.test.`)).asked).toBeNull()
    c.inbox = [{ from: MARA, to: ['lamps@acme.test', BO], text: 'Bo brings them.' }, { from: CLEO, to: ['lamps@acme.test'], text: 'And mine?' }]
    expect((await acts([reads, sends([MARA, BO], { subject: '4' })])).asked).toBeNull()
    expect(c.mails).toHaveLength(4)
    // whoever wrote another mail of the same list is none of them
    expect((await acts([reads, sends([MARA, BO, CLEO], { subject: '5' }), sends([MARA, BO], { subject: '5' })])).asked).toBeNull()
    expect(c.heard()[1]).toContain('Refused (strangers)')
  })

  test('a step of the workflow sends to whom the company has said, and nobody is asked', async () => {
    const steps = (figures: string) => `${figures}\n- { id: mail, title: Mail, kind: action, action: send-mail, with: { to: [${MARA}, ${BO}], subject: Lamps, text: They are on their way. } }`
    expect((await acts([], 'R-1', writer({ steps, tools: [], mode: 'read' }))).asked).toBeNull()
    expect(c.mails).toMatchObject([{ to: [MARA, BO] }])
  })
})

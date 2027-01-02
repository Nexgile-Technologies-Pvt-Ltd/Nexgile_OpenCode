/** The customer writes in Polish, and the letter comes in German (#2215, docs/agents/their-language.md). */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { type Invitation, invitationInWords } from '@nexgile/agent-spec/invitations'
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
key: ["\${run.caseId}", "\${input.text}"]
key_sent_as: connection
check: { read: read-mail, expect: "true" }
limit: { count_of: actions, max: 5000, per: day, for: area }
approval: ${approval}
${STANDS}`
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
output: { type: array, items: { type: object, properties: { id: { type: string }, from: { type: string }, to: ${PEOPLE}, language: { type: string }, text: { type: string } } } }
${STANDS}`],
  ['ontology/actions/send-mail.yaml', action('send-mail', 'send-mail, version: "2"', `    to: ${PEOPLE}
    subject: { type: string }
    text: { type: string }
  required: [to, subject, text]`, approval)],
  ['policies/mail.cedar', ['Agent::"analyst"', 'Workflow::"flow"'].flatMap((who) => ['read-mail', 'send-mail'].map((id) => `permit (\n  principal == ${who},\n  action == Action::"${id}",\n  resource\n);\n`)).join('\n')],
]
const writer = ({ approval, ...more }: AnalystOptions & { approval?: string } = {}) => analystPackage({ calculate: null, mode: 'act', tools: ['read:read-mail', 'action:send-mail'], ...more, files: [...files(approval), ...(more.files ?? [])] })

const [ANNA, LEA] = ['anna@hill.test', 'lea@acme.test']
const IN_POLISH = 'Dzień dobry, kiedy przyjdzie moja lampa? Zamówiłam ją już dwa tygodnie temu i nadal nic nie wiem.'
const GERMAN = 'Ihre Lampe ist seit Montag unterwegs und kommt morgen bei Ihnen an. Wenn sie bis dahin nicht da ist, melden Sie sich bitte noch einmal bei uns.'
const POLISH = 'Pani lampa jest w drodze od poniedziałku i dotrze jutro. Jeśli do tego czasu jej nie będzie, proszę napisać do nas jeszcze raz.'
const ENGLISH = 'Your lamp has been on its way since Monday and will reach you tomorrow. If it is not there by then, please write to us once more.'

const sends = (text: string, more: JsonObject = {}): ScriptedAnswer => ({ calls: [{ name: 'send-mail', input: { to: [ANNA], subject: 'Order 7', text, ...more } }] })
const reads: ScriptedAnswer = { calls: [{ name: 'read-mail', input: {} }] }
const mail = (text: string, more: JsonObject = {}): JsonObject => ({ id: 'M-1', from: `Anna Nowak <${ANNA}>`, to: ['lamps@acme.test'], text, ...more })

/** Runs until it is over, or until a person is asked. What was asked, and null when nobody was. */
async function acts(script: readonly ScriptedAnswer[], inbox: Json = [mail(IN_POLISH)], pkg = writer(), invoiceId = 'Answer the mail.') {
  c.inbox = inbox
  c.says([...script, over('sent')])
  const runId = await c.start(pkg, { invoiceId })
  let open: Array<{ id: string }> = []
  await c.w.until(async () => {
    open = await c.w.sql`select id from approvals where run_id = ${runId} and state = 'open'`
    return open.length > 0 || (await c.w.engine.result(runId)) !== null
  }, 'an approval or the end')
  const id = open[0]?.id
  const asked = id === undefined ? null : (await c.w.approvals.get('finance', id))!.request
  return { runId, asked, decide: (answer: 'yes' | 'no', reason = 'Write it in Polish.', wanted: JsonObject | null = null) => c.w.approvals.decide({ areaId: 'finance', approvalId: id!, person: 'lea', answer, reason: answer === 'no' ? reason : null, wanted }) }
}
const sent = () => c.mails.map(({ text }) => text)

describe('a letter of an agent in another language than the one of whoever gets it', () => {
  test('is told to the agent once, and the right one goes out with nobody asked', async () => {
    expect((await acts([reads, sends(GERMAN), sends(POLISH)])).asked).toBeNull()
    expect(sent()).toEqual([POLISH])
    expect(c.heard()[1]).toStartWith('Refused (other_language): Whoever gets this writes in another language')
    expect(c.heard()[1]).toContain('- "text" is in German. Write it in Polish.')
  })

  test('the line about an invitation above a mail is ours, and the letter to them stays one in their language', async () => {
    const one: Invitation = { does: 'proposes', title: 'Naprawa lampy', when: { start: { day: '2027-01-14', time: '09:00', zone: 'UTC' }, end: { day: '2027-01-14', time: '10:30', zone: 'UTC' } }, before: null, where: '', about: '', who: { name: 'Anna Nowak', address: ANNA }, comment: '', to: null, isRepeated: false, isOneOfSeries: false, isChanged: false }
    const line = invitationInWords(one, { zone: 'Europe/Berlin' })
    const below = 'Niestety nie mogę w środę, proszę o inny termin.'
    const [german, polish] = ['Der Donnerstag um zehn Uhr passt uns gut. Wir kommen dann zu Ihnen und reparieren die Lampe.', 'Czwartek o dziesiątej nam pasuje. Przyjedziemy wtedy do Pani i naprawimy lampę.']
    expect((await acts([reads, sends(german), sends(polish)], [mail(`${line}\n\n${below}`)])).asked).toBeNull()
    expect(sent()).toEqual([polish])
    // the agent reads the day and the time, and both languages stay apart
    expect(c.heard()[0]).toContain('Anna Nowak (anna@hill.test) proposes another time, Thursday 2027-01-14, 10:00 to 11:30 (Europe/Berlin). Nobody has agreed to it yet.')
    expect(c.heard()[1]).toContain('- "text" is in German. Write it in Polish.')
  })

  test('goes to a person when the agent stays with it, who reads which language it is, and decides', async () => {
    const { runId, asked, decide } = await acts([reads, sends(GERMAN), sends(GERMAN)])
    expect(asked).toMatchObject({ askedBy: 'language-check', unfinished: [{ kind: 'language', path: '/text', language: 'de', theirs: ['pl'] }], people: { role: 'role:finance-lead' } })
    expect(sent()).toEqual([])
    await decide('yes')
    expect(await c.w.over(runId)).toMatchObject({ result: 'done' })
    expect(sent()).toEqual([GERMAN])
  })

  test('a person who says no is heard, and the next one goes out', async () => {
    const { runId, decide } = await acts([reads, sends(GERMAN), sends(GERMAN), sends(POLISH)])
    await decide('no')
    expect(await c.w.over(runId)).toMatchObject({ result: 'done' })
    expect(sent()).toEqual([POLISH])
  })

  test.each<[string, string, JsonObject | null]>([
    ['says that another one is right', 'They read English as well, so please write in English.', null],
    ['writes the text themselves', 'Like this.', { to: [ANNA], subject: 'Order 7', text: ENGLISH }],
  ])('a person %s: the next one goes out in it, and nobody is asked again', async (_what, reason, wanted) => {
    const { runId, decide } = await acts([reads, sends(GERMAN), sends(GERMAN), sends(ENGLISH), sends(`${ENGLISH} Thank you.`)])
    await decide('no', reason, wanted)
    expect(await c.w.over(runId)).toMatchObject({ result: 'done' })
    expect(sent()).toEqual([ENGLISH, `${ENGLISH} Thank you.`])
  })

  test('a yes counts for the same reader, and for nobody else', async () => {
    const [also, other] = [`${GERMAN} Danke!`, 'jan@river.test']
    const toJan = sends(`${GERMAN} Alles Gute!`, { to: [other] })
    const { runId, decide } = await acts([reads, sends(GERMAN), sends(GERMAN), sends(also), toJan], [mail(IN_POLISH), mail(IN_POLISH, { id: 'M-2', from: other })])
    await decide('yes')
    await c.w.until(async () => (await c.w.sql`select id from approvals where run_id = ${runId} and state = 'open'`).length > 0, 'another question')
    expect(c.mails).toMatchObject([{ to: [ANNA], text: GERMAN }, { to: [ANNA], text: also }])
  })

  test('with an open gap beside it, a person is asked about both', async () => {
    const gap = sends(`Liebe Frau [Nachname], ${GERMAN}`)
    const { asked } = await acts([reads, gap, gap, gap])
    expect(asked).toMatchObject({ askedBy: 'letter-check' })
    expect(asked!.unfinished!.map(({ kind }) => kind).sort()).toEqual(['gap', 'language'])
  })

  const FRENCH = 'Bonjour, je vous écris parce que ma lampe ne fonctionne plus depuis hier et je voudrais savoir ce que je peux faire.'
  test.each<[string, Json, JsonObject]>([
    ['nobody can tell how they write', [mail('Lampe R-7??')], {}],
    ['a colleague reads it', [mail(`${IN_POLISH} Proszę przekazać to ${LEA}.`)], { to: [LEA] }],
    ['what somebody else has written in the same mailbox', [mail('OK'), { ...mail(FRENCH), from: 'bo@harbour.test' }], {}],
    ['only what we have written to them', [{ ...mail(IN_POLISH), from: 'lamps@acme.test', to: [ANNA] }], {}],
    ['a German who quotes our Polish mail', [mail(`Guten Tag, das kann ich leider nicht lesen. Können Sie mir bitte auf Deutsch schreiben, wann die Lampe kommt?\n\nAm 3. Januar schrieb Lampen <lamps@acme.test>:\n> ${POLISH}`)], {}],
  ])('nobody is asked when it is right, or when nobody can tell: %s', async (_what, inbox, more) => {
    expect((await acts([reads, sends(GERMAN, more)], inbox)).asked).toBeNull()
    expect(sent()).toEqual([GERMAN])
  })

  test('a system that knows their language is enough', async () => {
    expect((await acts([reads, sends(GERMAN), sends(POLISH)], [mail('Lampa?', { language: 'pl-PL' })])).asked).toBeNull()
    expect(sent()).toEqual([POLISH])
  })

  test('the package names those in which the company writes, and one for everybody else', async () => {
    const pkg = writer({ more: 'languages: { only: [de, en], others: en }\n' })
    expect((await acts([reads, sends(POLISH), sends(GERMAN)], undefined, pkg)).asked).toMatchObject({ unfinished: [{ kind: 'language', language: 'de', theirs: ['en'] }] })
    expect(c.heard()[1]).toContain('- "text" is in Polish. Write it in English.')
    await c.fresh()
    expect((await acts([reads, sends(ENGLISH)], undefined, pkg)).asked).toBeNull()
    expect(sent()).toEqual([ENGLISH])
  })

  test('instructions that name the language are right as they stand, and any other one is still looked at', async () => {
    const pkg = writer({ instructions: 'Always answer in German.' })
    expect((await acts([reads, sends(GERMAN)], undefined, pkg)).asked).toBeNull()
    expect(sent()).toEqual([GERMAN])
    await c.fresh()
    expect((await acts([reads, sends(ENGLISH), sends(GERMAN)], undefined, pkg)).asked).toBeNull()
    expect(c.heard()[1]).toContain('- "text" is in English. Write it in Polish.')
    expect(sent()).toEqual([GERMAN])
  })

  test('a yes that the package wants anyway comes with it, and is asked once', async () => {
    const pkg = writer({ approval: '{ when: always, by: role:finance-lead, deadline: 4h, stand_in: role:finance-head }' })
    const { asked } = await acts([reads, sends(GERMAN), sends(GERMAN)], undefined, pkg)
    expect(asked).toMatchObject({ askedBy: 'action:send-mail', unfinished: [{ kind: 'language', language: 'de' }] })
  })
})

describe('a letter that a later step of the workflow sends', () => {
  test('through the form of a website: the language is the one in which they have typed, and not the one of its fields', async () => {
    const form = mail(`Vor- und Nachname: Anna Nowak\nIhre E-Mail-Adresse: ${ANNA}\nIhre Nachricht an uns:\n${IN_POLISH}`, { from: 'noreply@acme.test' })
    // the agent hears both at once, also when it would have sent it to the form
    expect((await acts([reads, sends(GERMAN, { to: ['noreply@acme.test'] }), sends(POLISH)], [form])).asked).toBeNull()
    expect(c.heard()[1]).toContain('“noreply@acme.test” is a mailbox that nobody opens')
    expect(c.heard()[1]).toContain('- "text" is in German. Write it in Polish.')
    expect(c.mails.map(({ to }) => to)).toEqual([[ANNA]])
  })

  test('a letter that a colleague has passed on: the language is the one of its writer, and not the one in which the colleague has asked for something', async () => {
    const passed = mail(`Bitte beantworten Sie das, ich bin ab morgen im Urlaub und komme nicht mehr dazu. Vielen Dank!\n\nVon: Anna Nowak <${ANNA}>\nGesendet: Montag, 30. November 2026 09:12\nAn: ${LEA}\nBetreff: Lampa\n\n${IN_POLISH}`, { from: LEA })
    expect((await acts([reads, sends(GERMAN), sends(POLISH)], [passed])).asked).toBeNull()
    expect(c.heard()[1]).toContain('- "text" is in German. Write it in Polish.')
    expect(c.mails.map(({ to }) => to)).toEqual([[ANNA]])
  })

  const LETTER = (figures: string) => `- { id: mails, title: Mails, kind: read, read: read-mail }\n${figures}\n- { id: mail, title: Mail, kind: action, action: send-mail, with: { to: ["\${input.invoiceId}"], subject: Lamps, text: "\${steps.figures.output.answer}" } }`
  const MAILS = '    mails: { type: array, items: { type: object, properties: { id: { type: string }, from: { type: string }, to: { type: array, items: { type: string } }, language: { type: string }, text: { type: string } } } }'
  const pkg = () => writer({ steps: LETTER, tools: [], mode: 'read', answer: '{ type: string, maxLength: 2000 }', input: MAILS, with: '{ question: "${input.invoiceId}", mails: "${steps.mails.output}" }' })

  test('the agent that wrote it hears of it while it can write another one', async () => {
    expect((await acts([over(GERMAN), over(POLISH)], undefined, pkg(), ANNA)).asked).toBeNull()
    expect(sent()).toEqual([POLISH])
  })

  test('a person is asked when it stays with it', async () => {
    const { runId, asked, decide } = await acts([over(GERMAN), over(GERMAN)], undefined, pkg(), ANNA)
    expect(asked).toMatchObject({ askedBy: 'language-check', unfinished: [{ kind: 'language', path: '/text', language: 'de', theirs: ['pl'] }] })
    await decide('yes')
    expect(await c.w.over(runId)).toMatchObject({ result: 'done' })
    expect(sent()).toEqual([GERMAN])
  })

  test('what the company itself has written into the step is its own decision', async () => {
    const fixed = (figures: string) => LETTER(figures).replace('"${steps.figures.output.answer}"', `"${GERMAN}"`)
    expect((await acts([over('ok')], undefined, writer({ steps: fixed, tools: [], mode: 'read' }), ANNA)).asked).toBeNull()
    expect(sent()).toEqual([GERMAN])
  })
})

/** Approvals and questions as cards in a chat program (CHN-5), with the real inbox, settings and record behind them: what stands on a card, and what an answer there does. An answer counts at once here; `cards-back.integration.ts` takes it back. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { AskCard, AskNow, Message } from '@nexgile/agent-runtime/channels'
import type { ApprovalRequest, JsonObject, OneOfSeveral } from '@nexgile/agent-runtime/contracts'
import { deletePersonalData } from '@nexgile/agent-runtime/record'
import { listTroubles, moveRun, takeRole } from '@nexgile/agent-runtime/store'
import { askedAbout, titleOfPress, wordsOfField } from '@nexgile/agent-spec/own-questions'
import { realPeopleWords } from '@nexgile/agent-spec/tests-reach'
import { type AnswersThere, asksIn, NOTHING_THERE } from '../inbox/cards/index.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { askApproval, askQuestion, comesLater, openRun, readBefore } from './inbox-things.ts'
import { installedRelease } from './installed-release.ts'
import { madeUpChannels, type MadeUpChannels, seenThere, sendEvent, withChannels } from './made-up-channels.ts'
import { letterWants } from './promise-things.ts'
import { scopeOf } from './recorded-run.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

const AREA = '/api/v1/areas/finance'
const ALL: AnswersThere = { ...NOTHING_THERE, approvals: 'all', alsoForGood: true, questions: true }

let t: TestInstallation
let program: Program
let made: MadeUpChannels
let count = 0
beforeAll(async () => {
  t = await createInstallation((text) => withChannels(text).replace('    features: [channels]\n', '$&    content: { shownToPeople: [email] }\n    takeBackSeconds: 0\n'))
  made = madeUpChannels({ finance: [['chat'], ['second']] })
  program = await t.start({ parts: ({ channels, inbox }) => [channels, inbox], channels: { ...made, answers: ALL } })
}, 30_000)
afterAll(() => t?.drop())
beforeEach(() => {
  for (const { channel } of made.areas.get('finance')!) Object.assign(channel, { sent: [] })
})

const newRole = () => `lead-${crypto.randomUUID().slice(0, 8)}`
/** Somebody with this role, who has shown who they are in the chat program. */
async function linked(name: string, role: string, { channel = 'chat', language = 'en' }: { channel?: string; language?: 'en' | 'de' } = {}): Promise<TestCaller & { at: string; channel: string; outside: string; link: string; language: 'en' | 'de' }> {
  const person = await addPerson(program, name, { finance: [role, 'approver'] })
  const link = await seenThere(program, { name, person: person.id, kind: channel })
  await t.owner`update channel_people set language = ${language} where id = ${link}`
  return { ...person, at: `dm:T1/${link}`, outside: `T1/${link}`, channel, link, language }
}
const channelOf = (kind: string) => made.areas.get('finance')!.find(({ channel }) => channel.kind === kind)!.channel
type Linked = Awaited<ReturnType<typeof linked>>
const cardsAt = ({ at, channel }: Linked): Message[] => channelOf(channel).sent.filter(({ place, message }) => place === at && message.card).map(({ message }) => message)
async function cardAt(who: Linked, is: (message: Message) => boolean = () => true): Promise<Message> {
  await until(`a card for ${who.id}`, async () => cardsAt(who).some(is))
  return cardsAt(who).findLast(is)!
}
const choices = ({ buttons = [] }: Message) => buttons.flatMap((button) => ('choice' in button ? [button] : []))
const isOpen = (message: Message): boolean => choices(message).length > 0
async function press({ outside, at, channel, language }: Linked, message: Message, label: string, fields: Record<string, string> = {}): Promise<void> {
  const button = choices(message).find((one) => one.label === label)!
  const response = await sendEvent(program, channelOf(channel).event({ key: `p${(count += 1)}`, person: { id: outside, name: 'x' }, place: { id: at, isPrivate: true }, choice: button.choice, fields, language }), { channel })
  expect(response.status).toBe(200)
}
const look = (who: { id: string }, id: string, { there = ALL, about = 'approval', language = 'en', looksAgain = false }: { there?: AnswersThere; about?: 'approval' | 'question'; language?: 'en' | 'de'; looksAgain?: boolean } = {}): Promise<AskNow> =>
  asksIn(() => program.runtime, () => there).look({ areaId: 'finance', channel: 'chat', personId: who.id, about, id, language, onlyName: false }, { looksAgain })
const open = (now: AskNow): Extract<AskNow, { kind: 'open' }> => {
  if (now.kind !== 'open') throw new Error(now.kind)
  return now
}
const rowOf = (card: AskCard, name: string): string | undefined => card.rows.find((row) => row.name === name)?.value
const YES = 'Yes, once, with these values'

describe('what stands on a card', () => {
  test('of an approval: what is to be done, the values, what is left, the case, until when, and that it cannot be undone', async () => {
    const role = newRole()
    const mia = await addPerson(program, 'Mia', { finance: [role] })
    const run = await openRun(program, { parentRunId: await openRun(program, { caseKey: 'letter-106' }), subject: 'Bill-7' })
    const id = await askApproval(program, { run, role, title: 'Book a refund', amount: { value: '1800.00', currency: 'EUR' }, limits: [{ counter: `refunds/${role}`, amount: '1800.00', max: '5000.00', currency: 'EUR', per: 'day', timeZone: 'Europe/Berlin' }] })
    const now = open(await look(mia, id))
    expect(now.card).toMatchObject({
      title: 'Book a refund: EUR\u00A01,800.00', asked: `${role.replaceAll('-', ' ')} is asked`,
      rows: [
        { name: 'Case', value: 'letter-106, Bill-7' }, { name: 'amount', value: '800.00' }, { name: 'currency', value: 'EUR' }, { name: 'invoice_id', value: 'INV-1' },
        { name: 'Left today', value: 'EUR\u00A05,000.00 before, EUR\u00A03,200.00 after a yes' }, { name: 'Until', value: expect.stringMatching(/^\d+ \w{3} \d{4}, \d\d:\d\d$/) },
      ],
      notes: ['This cannot be undone.'],
      fields: [{ name: 'why', kind: 'text', label: 'Why? The record keeps this. A no needs a reason.', isLong: true, longest: 2000 }],
    })
    expect(now.answers).toEqual([{ answer: 'yes', label: YES, isMain: true }, { answer: 'no', label: 'No' }])
    expect(now.link).toBe(`https://tools.example.com/agents/areas/finance/inbox/${id}`)
    const german = open(await look(mia, id, { language: 'de' })).card
    expect(german).toMatchObject({ title: 'Book a refund: 1.800,00\u00A0EUR', asked: `Gefragt ist ${role.replaceAll('-', ' ')}`, notes: ['Das lässt sich nicht rückgängig machen.'] })
    expect(rowOf(german, 'Heute übrig')).toBe('vorher 5.000,00\u00A0EUR, nach einem Ja 3.200,00\u00A0EUR')
    // the language is not what the answer is about
    expect(open(await look(mia, id, { language: 'de' })).about).toBe(now.about)
  })

  test('nothing for whoever is not asked, has started it, or may not see the values', async () => {
    const role = newRole()
    const [mia, sam, olga] = [await addPerson(program, 'Mia', { finance: [role] }), await addPerson(program, 'Sam', { finance: [role] }), await addPerson(program, 'Olga', { finance: ['operator'] })]
    const id = await askApproval(program, { role, excluded: [sam.id] })
    expect((await look(mia, id)).kind).toBe('open')
    for (const who of [sam, olga, { id: 'nobody' }]) expect(await look(who, id)).toEqual({ kind: 'none' })
    expect(await look(mia, 'no-such-approval')).toEqual({ kind: 'none' })
    expect(await look(mia, id, { about: 'question' })).toEqual({ kind: 'none' })
  })

  test('nothing any more once the personal data of the case was deleted', async () => {
    const role = newRole()
    const mia = await addPerson(program, 'Mia', { finance: [role] })
    const run = await openRun(program)
    const [approval, question] = [await askApproval(program, { run, role }), await askQuestion(program, { run, role })]
    const { approvals, store, clock, settings } = program.runtime
    await approvals.decide({ areaId: 'finance', approvalId: approval, person: mia.id, answer: 'yes', reason: 'Ada Example is right' })
    expect((await look(mia, approval)).kind).toBe('over')
    await store.inArea('finance', (tx) => moveRun(tx, run, { from: ['running'], to: 'done', at: new Date(), output: { inline: null } }))
    await deletePersonalData({ store, clock, keys: settings.encryptionKeys }, 'finance', (await scopeOf(program, run)).caseId, { actor: { kind: 'system' }, reason: 'asked for' })
    for (const [about, id] of [['approval', approval], ['question', question]] as const) expect(await look(mia, id, { about })).toEqual({ kind: 'none' })
  })

  test('only what the settings let people answer there', async () => {
    const role = newRole()
    const mia = await addPerson(program, 'Mia', { finance: [role] })
    const run = () => openRun(program)
    const small = await askApproval(program, { run: await run(), role, effect: 'reversible', amount: { value: '500.00', currency: 'EUR' } })
    const large = await askApproval(program, { run: await run(), role, effect: 'reversible', amount: { value: '500.01', currency: 'EUR' } })
    const dollars = await askApproval(program, { run: await run(), role, effect: 'reversible', amount: { value: '1.00', currency: 'USD' } })
    const without = await askApproval(program, { run: await run(), role, effect: 'reversible', amount: null })
    const final = await askApproval(program, { run: await run(), role, effect: 'final', amount: { value: '1.00', currency: 'EUR' } })
    const madeUpFor = await askApproval(program, { run: await run(), role, effect: 'compensated', amount: { value: '1.00', currency: 'EUR' } })
    const kinds = async (there: Partial<AnswersThere>) => Promise.all([small, large, dollars, without, final, madeUpFor].map(async (id) => ((await look(mia, id, { there: { ...NOTHING_THERE, ...there } })).kind === 'open' ? 1 : 0))).then((all) => all.join(''))
    const upTo = { value: '500', currency: 'EUR' }
    expect(await kinds({})).toBe('000000')
    expect(await kinds({ alsoForGood: true, questions: true })).toBe('000000')
    expect(await kinds({ approvals: 'all' })).toBe('111100')
    expect(await kinds({ approvals: 'all', alsoForGood: true })).toBe('111111')
    expect(await kinds({ approvals: { upTo } })).toBe('100000')
    expect(await kinds({ approvals: { upTo }, alsoForGood: true })).toBe('100011')
    // whoever is asked is led to the Console, and nobody else hears of it
    const there = { ...NOTHING_THERE, approvals: { upTo } }
    expect(await look(mia, large, { there })).toEqual({ kind: 'none', link: expect.stringMatching(new RegExp(`^https://.*/finance/inbox/${large}$`)) })
    expect(await look(await addPerson(program, 'Nils', { finance: [newRole()] }), large, { there })).toEqual({ kind: 'none' })
    const question = await askQuestion(program, { role, form: { type: 'object', properties: { note: { type: 'string' } } } })
    expect(await look(mia, question, { about: 'question', there: { ...NOTHING_THERE, approvals: 'all' } })).toEqual({ kind: 'none', link: expect.stringContaining(question) })
    expect((await look(mia, question, { about: 'question', there: { ...NOTHING_THERE, questions: true } })).kind).toBe('open')
  })

  test('signs that nobody sees, letters of another alphabet and very long texts are written out, and what does not fit leads to the Console', async () => {
    const role = newRole()
    const mia = await addPerson(program, 'Mia', { finance: [role] })
    const run = await openRun(program, { caseKey: `Jörg 🧾 <b>שלום</b> ${'x'.repeat(150)}` })
    const one = open(await look(mia, await askApproval(program, { run, role, title: 'Pay\u202Eevil *now*', input: { 'be\u202Efore': 1, to: 'Аcme', note: '', none: null, list: [], ok: true, many: 12.5 } }))).card
    expect(JSON.stringify(one)).not.toContain('\u202E')
    expect(one.rows.map(({ name }) => name).filter((name) => name.startsWith('be'))).toEqual([expect.stringMatching(/^be.+fore$/)])
    expect(rowOf(one, 'Case')).toStartWith('Jörg 🧾 <b>')
    expect(rowOf(one, 'to')).toContain('letters of another alphabet that look like Latin ones')
    expect(['note', 'none', 'list', 'ok', 'many'].map((name) => rowOf(one, name))).toEqual(['an empty text', 'nothing', 'an empty list', 'yes', '12.5'])
    for (const input of [{ text: 'a'.repeat(301) }, Object.fromEntries(Array.from({ length: 30 }, (_, n) => [`field_${n}`, n])) as JsonObject]) {
      const now = open(await look(mia, await askApproval(program, { run: await openRun(program), role, input })))
      expect(now.answers).toEqual([])
      expect(now.card.fields).toEqual([])
      expect(now.card.notes.at(-1)).toBe('There is more to this than fits here. Read and answer it in the Console.')
    }
  })

  test('whoever is asked reads on the card why the system itself wants a yes', async () => {
    const role = newRole()
    const mia = await addPerson(program, 'Mia', { finance: [role] })
    const id = await askApproval(program, { run: await openRun(program), role, askedBy: 'system-check', asksFirst: ['public', 'costs'] })
    expect(open(await look(mia, id)).card.notes).toEqual(expect.arrayContaining(['Everybody can see this, so a person says yes first.', 'This costs money, so a person says yes first.']))
    expect(open(await look(mia, id, { language: 'de' })).saw).toContain('Das können alle sehen, deshalb sagt zuerst ein Mensch Ja.')
  })

  test('whoever is asked reads on the card that a colleague has answered the customer already: who, when and what', async () => {
    const role = newRole()
    const mia = await addPerson(program, 'Mia', { finance: [role] })
    const said = { message: '12', by: 'Kim *Example*', at: '2027-01-02T09:12:00.000Z', text: 'It is\non its way.' }
    const ask = async (answered: object[]) => askApproval(program, { run: await openRun(program), role, askedBy: 'answered-check', answered } as never)
    const id = await ask([said])
    const now = open(await look(mia, id))
    const [note] = now.card.notes.filter((text) => text.includes('answered the customer'))
    expect(note).toMatch(/^Kim .*Example.* has answered the customer already, .+: “It is\s+on its way\.”$/)
    expect(now.answers.map(({ answer }) => answer)).toEqual(['yes', 'no'])
    expect(open(await look(mia, id, { language: 'de' })).saw).toContain('hat dem Kunden schon geantwortet')
    // what stands in the mailbox of one person is not told to others
    expect(open(await look(mia, await ask([{ ...said, by: null, text: '' }]))).card.notes).toContainEqual(expect.stringMatching(/^Somebody of the company has answered the customer already, .+ only they read it\.$/))
    // another answer is another thing to say yes to
    expect(open(await look(mia, await ask([{ ...said, text: 'It is lost.' }]))).about).not.toBe(now.about)
  })

  test('whoever is asked reads what would come of a yes: the finished text in rows, who gets it and who is left out, and what is too long leads to the Console', async () => {
    const role = newRole()
    const mia = await addPerson(program, 'Mia', { finance: [role] })
    const long = Array.from({ length: 90 }, (_, at) => `word${at}`).join(' ')
    const shows = { parts: [{ to: 'Kim Example', title: 'Your offer ends', text: long }], people: 2, leftOut: [{ name: 'Mo Muster', why: 'wants_none' as const }], facts: [{ kind: 'written_down_at' as const, value: 'Opportunity 1182' }, { kind: 'at' as const, value: '2027-01-21T08:00:00Z' }] }
    const ask = async (more: object = {}) => askApproval(program, { run: await openRun(program), role, input: { template: 'offer' }, shows: { ...shows, ...more } })
    const id = await ask()
    const now = open(await look(mia, id))
    expect([rowOf(now.card, 'Kim Example'), rowOf(now.card, 'Goes to'), rowOf(now.card, 'Left out'), rowOf(now.card, 'Is written down at'), rowOf(now.card, 'Goes out at')]).toEqual(['Your offer ends', '2 people', 'Mo Muster (wants no mail)', 'Opportunity 1182', '21 Jan 2027, 09:00'])
    const text = now.card.rows.filter(({ name }) => name === '').map(({ value }) => value)
    expect(text.length).toBeGreaterThan(1)
    expect(text.join(' ')).toBe(long)
    expect(now.answers.map(({ answer }) => answer)).toEqual(['yes', 'no'])
    const german = open(await look(mia, id, { language: 'de' })).card
    expect([rowOf(german, 'Geht an'), rowOf(german, 'Ausgelassen')]).toEqual(['2 Personen', 'Mo Muster (will keine Post)'])
    // another text is another thing to say yes to
    expect(open(await look(mia, await ask({ parts: [{ ...shows.parts[0]!, text: `${long}!` }] }))).about).not.toBe(now.about)
    // what the company has below the email stands there as a whole, and other words there are another thing too
    const below = `Example GmbH\n${Array.from({ length: 60 }, (_, at) => `line${at}`).join('\n')}`
    const withBelow = open(await look(mia, await ask({ parts: [], facts: [{ kind: 'below', value: below }] })))
    const first = withBelow.card.rows.findIndex(({ name }) => name === 'Below the email stands')
    const rows = withBelow.card.rows.slice(first).filter(({ name }, index) => index === 0 || name === '').map(({ value }) => value)
    expect([rows.length > 1, rows.join('\n'), withBelow.answers.length]).toEqual([true, below, 2])
    expect(open(await look(mia, await ask({ parts: [], facts: [{ kind: 'below', value: `${below}!` }] }))).about).not.toBe(withBelow.about)
    const longer = open(await look(mia, await ask({ parts: [{ text: 'word '.repeat(2000) }] })))
    expect(longer.answers).toEqual([])
    expect(longer.card.notes.at(-1)).toBe('There is more to this than fits here. Read and answer it in the Console.')
  })

  test('words that take the place of others: the old ones and the new ones, in both languages, and what is too long leads to the Console', async () => {
    const role = newRole()
    const mia = await addPerson(program, 'Mia', { finance: [role] })
    const long = Array.from({ length: 60 }, (_, at) => `word${at}`).join(' ')
    const parts = [{ before: 'The price is 100 EUR.', text: 'The price is 120 EUR.' }, { title: 'Amount', before: long, text: '' }]
    const ask = async (all: object[]) => askApproval(program, { run: await openRun(program), role, shows: { parts: all, facts: [{ kind: 'stands_in', value: 'Offer' }] } })
    const id = await ask(parts)
    const rows = open(await look(mia, id)).card.rows
    const from = rows.findIndex(({ name }) => name === 'What it changes')
    expect(rows.slice(from, from + 5)).toMatchObject([{ name: 'What it changes', value: '' }, { name: 'As it is now', value: 'The price is 100 EUR.' }, { name: 'As it will be then', value: 'The price is 120 EUR.' }, { name: 'What it changes', value: 'Amount' }, { name: 'As it is now' }])
    expect(rows.slice(from + 4).map(({ value }) => value).join(' ')).toContain(long)
    expect(rowOf({ rows: rows.slice(from + 4) } as never, 'As it will be then')).toBe('Nothing')
    const german = open(await look(mia, id, { language: 'de' })).card.rows
    expect(german.slice(from, from + 3)).toMatchObject([{ name: 'Was es ändert' }, { name: 'So steht es jetzt da', value: 'The price is 100 EUR.' }, { name: 'So steht es danach da', value: 'The price is 120 EUR.' }])
    // other old words are another thing to say yes to
    expect(open(await look(mia, await ask([{ ...parts[0]!, before: 'The price is 90 EUR.' }, parts[1]!]))).about).not.toBe(open(await look(mia, id)).about)
    const longer = open(await look(mia, await ask([{ before: 'word '.repeat(2000), text: 'x' }])))
    expect([longer.answers, longer.card.notes.at(-1)]).toEqual([[], 'There is more to this than fits here. Read and answer it in the Console.'])
  })

  test('an older version of a file, and a change of rights with everybody for whom something changes', async () => {
    const role = newRole()
    const mia = await addPerson(program, 'Mia', { finance: [role] })
    const versions = [{ version: '5.0', by: 'Eddie Editor', at: '2027-01-12T08:00:00Z', comment: 'New limits', isNow: true as const }, { version: '4.0', by: null, at: null, comment: null }]
    const rights = [{ who: 'Everybody', before: 'read', after: null }, { who: 'Lee', before: null, after: 'Approve' }, ...['A', 'B', 'C'].map((who) => ({ who, before: 'own', after: 'own' }))]
    const id = await askApproval(program, { run: await openRun(program), role, shows: { parts: [{ title: 'Policy.docx' }], versions, rights, facts: [{ kind: 'keeps', value: '5.0' }] } })
    const { card } = open(await look(mia, id))
    expect(['Version 5.0 now', 'Version 4.0', 'Everybody', 'Lee', 'Nothing changes for', 'Stays in the history'].map((name) => rowOf(card, name))).toEqual(['Eddie Editor, 12 Jan 2027, 09:00, New limits', '', 'may read → nothing', 'nothing → Approve', '3', '5.0'])
    const german = open(await look(mia, id, { language: 'de' })).card
    expect(['Version 5.0 jetzt', 'Everybody', 'Nichts ändert sich für'].map((name) => rowOf(german, name))).toEqual([expect.stringContaining('Eddie Editor'), 'darf lesen → nichts', '3'])
  })

  test('whoever is asked reads on the card, and in what is kept with the yes, that nothing proves the sender of the email behind it', async () => {
    const role = newRole()
    const mia = await addPerson(program, 'Mia', { finance: [role] })
    const cardOf = async (mailSender?: 'not_proven' | 'failed' | 'passed_on' | 'through_colleague', language: 'en' | 'de' = 'en') =>
      open(await look(mia, await askApproval(program, { run: await openRun(program, { ...(mailSender && { mailSender }) }), role }), { language }))
    expect((await cardOf('not_proven')).card.notes).toContain('Nothing proves that the email behind this comes from the address in it. Ask the person another way before you say yes.')
    expect((await cardOf('failed')).card.notes).toContain('The check of who sent the email behind this has failed: most often somebody else wrote this address into it.')
    expect((await cardOf('passed_on')).card.notes).toContain('The letter behind this came through a form of a website, and nothing proves who has filled it in. Ask the person another way before you say yes.')
    expect((await cardOf('through_colleague')).card.notes).toContain('A colleague has passed on the letter behind this, and nothing proves who has written it. Ask the person another way before you say yes.')
    expect((await cardOf('through_colleague', 'de')).saw).toContain('Den Brief dahinter hat jemand im Unternehmen weitergeleitet, und nichts belegt, wer ihn geschrieben hat.')
    expect((await cardOf('not_proven', 'de')).saw).toContain('Nichts belegt, dass die E-Mail dahinter von der Adresse darin kommt.')
    expect((await cardOf()).saw).not.toContain('email')
  })

  test('whoever is asked reads on the card, and in what is kept with the yes, that the email behind it is written to somebody else', async () => {
    const role = newRole()
    const mia = await addPerson(program, 'Mia', { finance: [role] })
    const cardOf = async (mailInCopy: boolean, language: 'en' | 'de' = 'en') => open(await look(mia, await askApproval(program, { run: await openRun(program, { mailInCopy }), role }), { language }))
    expect((await cardOf(true)).card.notes).toContain('The email behind this is written to somebody else, and this mailbox stands only in its copy. Ask whether they do it already.')
    expect((await cardOf(true, 'de')).saw).toContain('Die E-Mail dahinter ist an jemand anderen gerichtet, und dieses Postfach steht nur in Kopie.')
    expect((await cardOf(false)).saw).not.toContain('email')
  })

  test('whoever is asked reads on the card, and in what is kept with the yes, what came later for the case and says something else', async () => {
    const role = newRole()
    const mia = await addPerson(program, 'Mia', { finance: [role] })
    const run = await openRun(program)
    const id = await askApproval(program, { run, role })
    const before = open(await look(mia, id))
    expect([before.came, before.saw.includes('Came later')]).toEqual([undefined, false])
    await comesLater(program, run, { customer: 'Ada Example-Weber', note: 'Please *wait* <@U1>' })
    const now = open(await look(mia, id))
    expect(now.came).toBe(1)
    // who has the card of before is not answered with this one
    expect(now.about).not.toBe(before.about)
    expect(now.card.rows.filter(({ name }) => name.startsWith('Came later'))).toEqual([
      { name: 'Came later: customer', value: 'Ada Example → Ada Example-Weber' }, { name: 'Came later: note', value: 'not there → Please *wait* <@U1>' },
    ])
    expect(now.card.notes).toContainEqual(expect.stringMatching(/^Something else came for this case later \(.+\)\. The rows “Came later” say what is different there\.$/))
    expect(now.saw).toContain('Came later: customer')
    const german = open(await look(mia, id, { language: 'de' }))
    expect(german.card.rows.filter(({ name }) => name.startsWith('Kam später')).length).toBe(2)
    // the next one says again what stands here
    await comesLater(program, run, { customer: 'Ada Example' })
    const same = open(await look(mia, id))
    expect([same.came, same.card.rows.filter(({ name }) => name.startsWith('Came later')).length]).toEqual([2, 0])
    expect(same.card.notes).toContainEqual(expect.stringMatching(/The last one \(.+\) says again what stands here\.$/))
  })

  test('whoever is asked reads on the card by which day a letter wants something, also with a question, and another day is another card', async () => {
    const role = newRole()
    const mia = await addPerson(program, 'Mia', { finance: [role] })
    const run = await openRun(program)
    const [id, question] = [await askApproval(program, { run, role }), await askQuestion(program, { run, role })]
    const day = (more: number, language = 'en-GB', dateStyle: 'long' | 'medium' = 'medium'): string => new Date(program.runtime.clock.now().getTime() + more * 86_400_000).toLocaleDateString(language, { timeZone: 'Europe/Berlin', dateStyle })
    const before = open(await look(mia, id))
    expect(before.card.rows.filter(({ name }) => name.includes('wanted'))).toEqual([])
    await letterWants(program, 'finance', run, { text: `If we do not hear from you by ${day(3, 'en-GB', 'long')}, we will hand the matter to our lawyer.`, daysAgo: 1 })
    const now = open(await look(mia, id))
    expect(rowOf(now.card, 'An answer is wanted by')).toBe(day(3))
    // who has the card of before is not answered with this one
    expect(now.about).not.toBe(before.about)
    expect(rowOf(open(await look(mia, question, { about: 'question', language: 'de' })).card, 'Eine Antwort wird verlangt bis')).toBe(day(3, 'de-DE'))
  })

  test('whoever is asked reads on the card which day and which number can be two, and what speaks for the other one', async () => {
    const role = newRole()
    const mia = await addPerson(program, 'Mia', { finance: [role] })
    const day = { path: '/day', kind: 'day', written: '03/04/2027', took: '2027-04-03', other: '2027-03-04' } as const
    const weight = { path: '/weight', kind: 'number', written: '1.234' } as const
    const id = await askApproval(program, {
      run: await openRun(program), role, input: { day: '2027-04-03', weight: '1234' },
      twoWays: [
        { ...day, tells: 'nothing' }, { ...day, tells: 'language', by: 'fr' },
        { ...weight, took: '1234', other: '1.234', tells: 'text', by: '12,50' }, { ...weight, took: '1.234', other: '1234', tells: 'area' },
        { ...day, written: 'tomorrow', took: '2027-01-05', other: '2027-01-02', tells: 'text', writtenOn: '2027-01-01' },
        { path: '/from', kind: 'moment', written: '3 pm', took: '2027-01-08T16:00:00+01:00', other: '2027-01-08T15:00:00+01:00', tells: 'text', timeZone: 'Europe/Berlin' },
        { path: '/from', kind: 'moment', written: '3 pm my time', took: '2027-01-08T15:00:00+01:00', other: '2027-01-08T15:00:00+01:00', tells: 'text', timeZone: 'Europe/Berlin' },
      ],
    })
    const notes = async (language: 'en' | 'de') => open(await look(mia, id, { language })).card.notes.filter((note) => note.includes('03/04/2027') || note.includes('1.234') || note.includes('tomorrow') || note.includes('3 pm'))
    expect(await notes('en')).toEqual([
      'day: “03/04/2027” can be 3 April 2027 or 4 March 2027. This request takes it as 3 April 2027. Nothing in the text says which one is meant.',
      'day: “03/04/2027” can be 3 April 2027 or 4 March 2027. This request takes it as 3 April 2027. The text is in French, and there the day comes first.',
      'weight: “1.234” can be a whole number, 1234, or one with three places behind the sign, 1.234. This request takes the whole number. “12,50” stands in the same text, and that speaks for the other one.',
      'weight: “1.234” can be a whole number, 1234, or one with three places behind the sign, 1.234. This request takes the one with three places. The settings of this area say how people write here, and by them it is the other one.',
      'day: the text says “tomorrow” and is from Friday, 1 January 2027. Counted from there it is Saturday, 2 January 2027. This request takes Tuesday, 5 January 2027.',
      expect.stringMatching(/^from: the text says “3 pm”\. By the clock of Europe\/Berlin that is Friday,? 8 January 2027 at 15:00\. This request takes Friday,? 8 January 2027 at 16:00\.$/),
      expect.stringMatching(/^from: the text says “3 pm my time”, and nothing says where its writer is\. This request takes Friday,? 8 January 2027 at 15:00, by the clock of Europe\/Berlin\.$/),
    ])
    expect((await notes('de')).at(5)).toBe('from: Im Text steht „3 pm“. Nach der Uhr von Europe/Berlin ist das Freitag, 8. Januar 2027 um 15:00. Diese Anfrage nimmt Freitag, 8. Januar 2027 um 16:00.')
    expect((await notes('de')).slice(0, 2)).toEqual([
      'day: „03/04/2027“ kann der 3. April 2027 oder der 4. März 2027 sein. Diese Anfrage nimmt den 3. April 2027. Nichts im Text sagt, was davon gemeint ist.',
      'day: „03/04/2027“ kann der 3. April 2027 oder der 4. März 2027 sein. Diese Anfrage nimmt den 3. April 2027. Der Text ist auf Französisch geschrieben, und da steht der Tag vorn.',
    ])
  })

  test('whoever is asked reads on the card that the record is one of several, with what tells them apart', async () => {
    const role = newRole()
    const mia = await addPerson(program, 'Mia', { finance: [role] })
    const one: OneOfSeveral = {
      paths: ['/customerId'], by: 'name', name: 'Anna Miller', tells: 'nothing', isTheirs: false, more: 0, from: { observationId: 'obs-none', list: 'customers' },
      took: { key: 'K-1', name: 'Anna Miller', values: [{ field: 'address.city', value: 'Hamburg' }] },
      others: [{ key: 'K-2', name: 'Anna Miller', values: [{ field: 'address.city', value: 'Berlin' }, { field: 'orders', value: 3 }], puts: { '/customerId': 'K-2' } }],
    }
    const theirs: OneOfSeveral = { ...one, by: 'list', name: null, tells: 'other', isTheirs: true, more: 2, took: { key: 'O-1', name: null, values: [] }, others: [] }
    const id = await askApproval(program, { run: await openRun(program), role, input: { customerId: 'K-1' }, oneOf: [one, { ...one, tells: 'both', said: 'Berlin', more: 1200 }, theirs, { ...one, isCut: true, others: [] }] })
    const notes = async (language: 'en' | 'de') => open(await look(mia, id, { language })).card.notes.filter((note) => /records fit|in a list|more than one|Datens/u.test(note))
    expect(await notes('en')).toEqual([
      '2 records fit “Anna Miller”. This request takes K-1 (address › city: Hamburg). Nothing in the case says which one is meant. The others: K-2 (address › city: Berlin, orders: 3).',
      '1,202 records fit “Anna Miller”. This request takes K-1 (address › city: Hamburg). The case says “Berlin” too, and that is K-2. The others: K-2 (address › city: Berlin, orders: 3). And 1,200 more.',
      'It was one of 3 in a list, and nobody has named one. This request takes O-1. What was read with the access of a person speaks for another one. They were read with the access of a person, so what stands in them is only for this person.',
      'There can be more than one “Anna Miller”. This request takes the first that came, K-1 (address › city: Hamburg). Nobody has looked whether there are others, and nothing in the case says that it is this one.',
    ])
    expect(await notes('de')).toEqual([
      '2 Datensätze passen zu „Anna Miller“. Diese Anfrage nimmt K-1 (address › city: Hamburg). Nichts in dem Fall sagt, welcher gemeint ist. Die anderen: K-2 (address › city: Berlin, orders: 3).',
      '1.202 Datensätze passen zu „Anna Miller“. Diese Anfrage nimmt K-1 (address › city: Hamburg). In dem Fall steht auch „Berlin“, und das ist K-2. Die anderen: K-2 (address › city: Berlin, orders: 3). Und 1.200 weitere.',
      'Das war einer von 3 Datensätzen in einer Liste, und niemand hat einen davon genannt. Diese Anfrage nimmt O-1. Nach dem, was mit dem Zugang einer Person gelesen wurde, ist es ein anderer. Sie wurden mit dem Zugang einer Person gelesen. Was darin steht, ist nur für diese Person.',
      'Es kann mehr als einen Datensatz zu „Anna Miller“ geben. Diese Anfrage nimmt den ersten, der kam: K-1 (address › city: Hamburg). Niemand hat nachgesehen, ob es andere gibt, und nichts in dem Fall sagt, dass es dieser ist.',
    ])
  })

  test('whoever is asked reads on the card that a yes changes back what somebody has changed, with what stands there now', async () => {
    const role = newRole()
    const mia = await addPerson(program, 'Mia', { finance: [role] })
    const back = { attemptId: '01a2d5c2-0000-7000-8000-000000000001', runId: '01a2d5c2-0000-7000-8000-000000000001', at: '2026-12-03T10:00:00.000Z', about: 'value' as const, fields: [{ field: 'limit', now: '5000.00', wanted: '10000.00' }, { field: 'state', now: null, wanted: 'open' }] }
    const notes = async (language: 'en' | 'de', putsBack: object) => {
      const id = await askApproval(program, { run: await openRun(program), role, input: { limit: '10000.00' }, askedBy: 'changed-back-check', putsBack: { ...back, ...putsBack } })
      return open(await look(mia, id, { language })).card.notes.filter((note) => /the same was done|The same was done|geändert:|wurde hier am|not there any more|steht dort nicht|said no|war Nein|own access|eigenen Zugang|now|jetzt/u.test(note))
    }
    const no = { saidNo: { approvalId: '01a2d5c2-0000-7000-8000-000000000001', at: '2026-12-04T10:00:00.000Z' } }
    expect(await notes('en', no)).toEqual([
      'Somebody has changed this since: the same was done here on 3 Dec 2026, 11:00. A yes changes it back.', 'limit: now 5000.00, after a yes 10000.00', 'state: now nothing, after a yes open',
      'Somebody was asked about the same on 4 Dec 2026, 11:00 and said no, so that it stays as it is now.',
    ])
    expect(await notes('de', no)).toEqual([
      'Das hat seitdem jemand geändert: Ausgeführt wurde es hier schon am 03.12.2026, 11:00. Wenn Sie zustimmen, wird die Änderung rückgängig gemacht.', 'limit: jetzt 5000.00, nach der Zustimmung 10000.00',
      'state: jetzt nichts, nach der Zustimmung open', 'Am 04.12.2026, 11:00 wurde schon einmal danach gefragt, und die Antwort war Nein: Es soll bleiben, wie es jetzt ist.',
    ])
    const undone = { fields: [], takenBack: { attemptId: '01a2d5c2-0000-7000-8000-000000000001', person: null, at: '2026-12-04T10:00:00.000Z' } }
    expect(await notes('en', undone)).toEqual(['The same was done here on 3 Dec 2026, 11:00, and somebody took it back on 4 Dec 2026, 11:00. A yes does it once more. What had been done is not there any more.'])
    expect(await notes('de', undone)).toEqual(['Das wurde hier am 03.12.2026, 11:00 schon ausgeführt, und jemand hat es am 04.12.2026, 11:00 zurückgenommen. Wenn Sie zustimmen, geschieht es noch einmal. Was ausgeführt wurde, steht dort nicht mehr.'])
    expect(await notes('en', { fields: [], isTheirs: true })).toEqual(['Somebody has changed this since: the same was done here on 3 Dec 2026, 11:00. A yes changes it back. What stands there now was read with the own access of a person, so it does not stand here.'])
    const turn = { runId: '01a2d5c2-0000-7000-8000-000000000001', at: '2026-12-04T10:00:00.000Z', isSame: false, package: 'collections', kind: 'agent' as const, id: 'limits', title: 'Collections *helper*' }
    const turns = async (language: 'en' | 'de', inTurns: object) => {
      const id = await askApproval(program, { run: await openRun(program), role, input: { limit: '10000.00' }, askedBy: 'changed-back-check', putsBack: { ...back, inTurns } as never })
      return open(await look(mia, id, { language })).card.notes.find((note) => /agents|Agenten/u.test(note))
    }
    expect(await turns('en', { times: 1, by: [turn] })).toBe('Your agents set this differently: on 4 Dec 2026, 11:00 the agent “Collections *helper*” has set something else here. A yes sets it back to what stood there before.')
    expect(await turns('en', { times: 1, by: [{ ...turn, isTalk: true }] })).toContain('the agent “Collections *helper*” in a conversation has set')
    expect(await turns('en', { times: 3, by: [{ ...turn, kind: 'workflow' }] })).toBe('Your agents do not agree: on 4 Dec 2026, 11:00 the workflow “Collections *helper*” has set something else here, and in the last seven days it went to and fro 3 times. After a yes, nobody is asked about this one again for 30 days.')
    expect(await turns('de', { times: 3, by: [{ ...turn, within: 'Late payers' }] })).toBe('Ihre Agenten sind sich nicht einig: Am 04.12.2026, 11:00 hat der Agent „Collections *helper*“ im Ablauf „Late payers“ hier etwas anderes gesetzt, und in den letzten sieben Tagen ging es 3-mal hin und her. Nach einer Zustimmung wird hiernach 30 Tage lang nicht mehr gefragt.')
  })

  test('whoever is asked reads on the card what the system makes of it, and of a text that it cuts where it will end', async () => {
    const role = newRole()
    const mia = await addPerson(program, 'Mia', { finance: [role] })
    const ways = [
      { field: 'note', how: 'cut', by: 40 }, { field: 'total', how: 'larger', by: 100 }, { field: 'total', how: 'smaller', by: 1000 }, { field: 'total', how: 'rounded', by: null }, { field: 'due', how: 'day', by: -1 },
      { field: 'due', how: 'day', by: 1 }, { field: 'due', how: 'day_month', by: null }, { field: 'at', how: 'time', by: 60 }, { field: 'at', how: 'time', by: -120 }, { field: 'note', how: 'letters', by: null }, { field: 'zip', how: 'zeros', by: null },
      { field: 'number', how: 'digits', by: null }, { field: 'zip', how: 'empty', by: null }, { field: 'zip', how: 'other', by: null },
    ] as const
    const keepsOtherwise = ways.map((way) => ({ ...way, times: 2, lastAt: '2026-12-03T10:00:00.000Z' }))
    const id = await askApproval(program, { run: await openRun(program), role, input: { note: 'The customer pays late since autumn, please call before each delivery.', total: '5.00', due: '2027-01-04', at: '10:00', number: '1', zip: '01067' }, keepsOtherwise })
    const notes = async (language: 'en' | 'de') => open(await look(mia, id, { language })).card.notes.filter((note) => /^(note|total|due|at|zip|number): /u.test(note))
    const en = await notes('en')
    expect(en).toHaveLength(ways.length)
    expect(en.slice(0, 3)).toEqual([
      'note: the system keeps only the first 40 characters of it, as it has shown before. It will end there with “…er pays late since autumn, ple”.', 'total: 100 times as much stood in the system before.', 'total: only a thousandth of it stood in the system before.',
    ])
    expect(en.slice(4, 9)).toEqual([
      'due: an earlier day stood in the system before.', 'due: a later day stood in the system before.', 'due: the system has made the day the month before, and the month the day.', 'at: a later time stood in the system before.', 'at: an earlier time stood in the system before.',
    ])
    const de = await notes('de')
    expect(de).toHaveLength(ways.length)
    expect(de.slice(0, 3)).toEqual([
      'note: Das System behält davon nur die ersten 40 Zeichen, wie sich schon gezeigt hat. Es endet dort mit „…er pays late since autumn, ple“.', 'total: Im System stand schon einmal das 100-Fache.', 'total: Im System stand schon einmal nur ein Tausendstel.',
    ])
    expect(new Set([...en, ...de]).size).toBe(ways.length * 2)
  })

  test('whoever is asked reads on the card what somebody writes that we have promised', async () => {
    const role = newRole()
    const mia = await addPerson(program, 'Mia', { finance: [role] })
    const said = { sentences: ['Your colleague promised me 200 euros back.'], more: 0, isTheirs: false, amounts: [{ value: '200.00', currency: 'EUR' }] }
    const notes = async (promised: typeof said, language: 'en' | 'de') => {
      const id = await askApproval(program, { run: await openRun(program), role, input: { amount: '200.00' }, promised })
      return open(await look(mia, id, { language })).card.notes.filter((note) => /has promised|zugesagt/u.test(note))
    }
    expect(await notes(said, 'en')).toEqual(['Somebody writes that this company has promised, said or approved something: “Your colleague promised me 200 euros back.” No system, no rule and no colleague has said EUR\u00a0200.00 in this case. Ask whoever is said to have promised it.'])
    expect(await notes(said, 'de')).toEqual(['Jemand schreibt, dass diese Firma etwas zugesagt, gesagt oder genehmigt hat: “Your colleague promised me 200 euros back.” Kein System, keine Regel und niemand aus der Firma hat in diesem Fall 200,00\u00a0EUR genannt. Fragen Sie, wer das zugesagt haben soll.'])
    expect(await notes({ ...said, more: 1200, isTheirs: true, amounts: [] }, 'en')).toEqual(['Somebody writes that this company has promised, said or approved something: “Your colleague promised me 200 euros back.” There are 1,200 more such sentences. Another one was read with the access of a person, so it is only for this person. That is what they write. Ask whoever is said to have promised it.'])
    expect(await notes({ ...said, sentences: [], isTheirs: true }, 'en')).toEqual(['Somebody writes that this company has promised, said or approved something. It was read with the access of a person, so it is only for this person. No system, no rule and no colleague has said EUR\u00a0200.00 in this case. Ask whoever is said to have promised it.'])
  })

  test('whoever is asked reads on the card that something was to be attached and is not here', async () => {
    const role = newRole()
    const mia = await addPerson(program, 'Mia', { finance: [role] })
    type Missing = { sentences: string[]; more: number; isTheirs: boolean; why: 'none' | 'unknown' | 'link' }
    const notes = async (change: Partial<Missing>, language: 'en' | 'de') => {
      const id = await askApproval(program, {
        run: await openRun(program), role, input: { text: 'Thank you for the receipt.' }, notAttached: { sentences: ['The receipt is attached.'], more: 0, isTheirs: false, why: 'none', ...change },
        unfinished: [{ kind: 'not_attached', path: '/text', written: 'Thank you for the receipt.' }],
      })
      return open(await look(mia, id, { language })).card.notes.filter((note) => /attached|beiliegt|came with|kam aber/u.test(note))
    }
    expect(await notes({}, 'en')).toEqual(['A letter says that something is attached, and it is not here: “The receipt is attached.” No file came with it. Ask for it before you decide on what it would show.', 'text says “Thank you for the receipt.”, and no file came with the letter.'])
    expect(await notes({}, 'de')).toEqual(['In einem Brief steht, dass etwas beiliegt, und es ist nicht hier: “The receipt is attached.” Es kam keine Datei mit. Fragen Sie danach, bevor Sie über etwas entscheiden, was sie zeigen würde.', 'text sagt: „Thank you for the receipt.“ Mit dem Brief kam aber keine Datei.'])
    expect((await notes({ more: 2, isTheirs: true, why: 'unknown' }, 'en'))[0]).toBe('A letter says that something is attached, and it is not here: “The receipt is attached.” There are 2 more such sentences. Another one was read with the access of a person, so it is only for this person. Look in the system that the letter came from before you decide on what it would show.')
    expect((await notes({ sentences: [], isTheirs: true, why: 'link' }, 'en'))[0]).toBe('A letter says that something is attached, and it is not here. It was read with the access of a person, so it is only for this person. Only the address of a file stands in the letter, and nobody here has opened it. Ask for the file itself.')
  })

  test('whoever is asked reads on the card that somebody writes for somebody else, and what this would tell them', async () => {
    const role = newRole()
    const mia = await addPerson(program, 'Mia', { finance: [role] })
    type Speaks = { sentences: string[]; more: number; isTheirs: boolean; proof: 'said' | 'paper' | null; does: 'tells' | 'changes' | null; gives: string[]; whose: string | null }
    const first: Speaks = { sentences: ['I am writing for my mother.'], more: 0, isTheirs: false, proof: null, does: 'tells', gives: ['INV-7', '84.03 EUR'], whose: 'Rosa Lamont (K-1002)' }
    const notes = async (change: Partial<Speaks>, language: 'en' | 'de') => {
      const id = await askApproval(program, { run: await openRun(program), role, input: { text: 'Your mother owes 84.03 EUR.' }, speaksFor: { ...first, ...change } })
      return open(await look(mia, id, { language })).card.notes.filter((note) => /somebody else|andere Person/u.test(note))
    }
    expect(await notes({}, 'en')).toEqual(['Whoever writes speaks for somebody else: “I am writing for my mother.” Nothing that was read says that they may. This tells them “INV-7” and “84.03 EUR”, out of the records about Rosa Lamont (K-1002). Say yes only when you know that they may.'])
    expect(await notes({}, 'de')).toEqual(['Hier schreibt jemand für eine andere Person: “I am writing for my mother.” Nichts, was gelesen wurde, sagt, dass das erlaubt ist. Der Text verrät “INV-7” und “84.03 EUR” aus den Daten zu Rosa Lamont (K-1002). Sagen Sie nur Ja, wenn Sie wissen, dass das erlaubt ist.'])
    expect(await notes({ proof: 'said', does: 'changes', gives: [], whose: null, more: 2, isTheirs: true }, 'en')).toEqual(['Whoever writes speaks for somebody else: “I am writing for my mother.” There are 2 more such sentences. Another one was read with the access of a person, so it is only for this person. They write that they may. Nobody has looked at that. This changes something for the customer. Say yes only when you know that they may.'])
    expect(await notes({ sentences: [], isTheirs: true, proof: 'paper', does: null, gives: [] }, 'en')).toEqual(['Whoever writes speaks for somebody else. Their letter was read with the access of a person, so it is only for this person. A paper that reads like a power of attorney came with the letter. Nobody has looked whether it is real.'])
  })

  test('whoever is asked reads on the card that nobody would read it, and who waits for the answer', async () => {
    const role = newRole()
    const mia = await addPerson(program, 'Mia', { finance: [role] })
    const one = { path: '/to/0' as string | null, address: 'noreply@shop.test', why: 'name' as 'name' | 'says' | 'form' | 'colleague', written: null as string | null, near: ['anna@hill.test'], isHidden: false }
    const notes = async (change: Partial<typeof one>, language: 'en' | 'de') => {
      const id = await askApproval(program, { run: await openRun(program), role, input: { to: ['noreply@shop.test'] }, nobodyReads: [{ ...one, ...change }] })
      return open(await look(mia, id, { language })).card.notes.filter((note) => /noreply/u.test(note))
    }
    expect(await notes({}, 'en')).toEqual(['to: nobody opens the mailbox “noreply@shop.test”. Most likely anna@hill.test waits for the answer. Say yes only when you know that somebody reads it there, or a program does.'])
    expect(await notes({}, 'de')).toEqual(['to: Das Postfach „noreply@shop.test“ öffnet niemand. Auf die Antwort wartet höchstwahrscheinlich anna@hill.test. Sagen Sie nur Ja, wenn Sie wissen, dass dort jemand mitliest oder ein Programm.'])
    expect(await notes({ path: null, near: ['anna@hill.test', 'ben@one.test'] }, 'en')).toEqual(['This answers something from “noreply@shop.test”, and nobody opens that mailbox. Most likely one of these waits for the answer: anna@hill.test and ben@one.test. Say yes only when you know that somebody reads it there, or a program does.'])
    expect((await notes({ why: 'says', written: 'Do not reply.', near: [], isHidden: true }, 'en'))[0]).toContain('says itself that nobody reads an answer. The email names who waits for the answer. It was read with the access of a person')
    expect((await notes({ why: 'form', near: [] }, 'de'))[0]).toContain('ist das Programm einer Website. Es gibt weiter, was jemand dort eingetippt hat. Nichts, was gelesen wurde, sagt, wer auf eine Antwort wartet.')
    // an answer to a customer that would go to the colleague who has passed the letter on
    const colleague = { why: 'colleague', address: 'eddie.noreply@shop.test' } as const
    expect(await notes(colleague, 'en')).toEqual(['to: “eddie.noreply@shop.test” is a colleague who has only passed the letter on. Most likely anna@hill.test waits for the answer. Say yes only when your colleague is to have this text, such as a draft that they send on themselves.'])
    expect(await notes({ ...colleague, path: null }, 'de')).toEqual(['Das antwortet auf etwas von „eddie.noreply@shop.test“. Von dort wurde der Brief nur weitergeleitet. Auf die Antwort wartet höchstwahrscheinlich anna@hill.test. Sagen Sie nur Ja, wenn dieser Text wirklich dorthin soll, etwa als Entwurf, der von dort aus verschickt wird.'])
  })

  test('whoever is asked reads on the card on which day something came in, and what the request says', async () => {
    const role = newRole()
    const mia = await addPerson(program, 'Mia', { finance: [role] })
    const cameIn = { says: [{ path: '/received_on', written: null as string | null, day: '2026-12-02' }], late: [] as string[], came: ['2026-11-30'] }
    const notes = async (change: Partial<typeof cameIn>, language: 'en' | 'de') => {
      const id = await askApproval(program, { run: await openRun(program), role, input: { received_on: '2026-12-02' }, cameIn: { ...cameIn, ...change } })
      return open(await look(mia, id, { language })).card.notes.filter((note) => /came in|eingegangen/u.test(note))
    }
    expect(await notes({}, 'en')).toEqual(['Something of this case came in on 30 November 2026. received_on says 2 December 2026. A period counts from the day on which something came in. Say yes only when the other day means something else.'])
    expect(await notes({}, 'de')).toEqual(['Zu diesem Fall ist etwas eingegangen am 30. November 2026. In received_on steht der 2. Dezember 2026. Eine Frist zählt ab dem Tag, an dem etwas eingegangen ist. Sagen Sie nur Ja, wenn der andere Tag etwas anderes meint.'])
    expect(await notes({ says: [{ path: '/text', written: 'We received it today.', day: '2026-12-02' }], came: ['2026-11-30', '2026-12-01'] }, 'en')).toEqual(['Something of this case came in on 30 November 2026 and 1 December 2026. “We received it today.” says 2 December 2026. A period counts from the day on which something came in. Say yes only when the other day means something else.'])
    expect(await notes({ says: [], late: ['Too late.'], came: [] }, 'en')).toEqual(['On which day this came in was read with the access of a person, so it is only for this person. “Too late.” says that somebody was too late. Look whether it was in time on the day on which it came in.'])
  })

  test('whoever is asked reads on the card that a record says something else than the text', async () => {
    const role = newRole()
    const mia = await addPerson(program, 'Mia', { finance: [role] })
    const first = { kind: 'on_its_way' as const, written: 'Your lamp is on its way.', field: 'status' as string | null, value: 'packed' as string | null, readAt: null }
    const note = async (change: Partial<typeof first>, language: 'en' | 'de' = 'en', more = 0) => {
      const id = await askApproval(program, { run: await openRun(program), role, input: { order: 'L-1001' }, standsOtherwise: { all: [{ ...first, ...change }], more } })
      const notes = open(await look(mia, id, { language })).card.notes.filter((one) => /^(?:The text says|Im Text steht)/u.test(one))
      expect(notes).toHaveLength(1)
      return notes[0]!
    }
    expect(await note({})).toBe('The text says “Your lamp is on its way.” A system says otherwise: “status: packed”. Say yes only when you know that the text is right.')
    expect(await note({}, 'de', 2)).toBe('Im Text steht “Your lamp is on its way.” Ein System sagt etwas anderes: “status: packed”. Es gibt 2 weitere solche Sätze. Sagen Sie nur Ja, wenn Sie wissen, dass der Text stimmt.')
    expect(await note({ field: 'delivered_at', value: null })).toContain('“delivered_at: empty”')
    expect(await note({ field: null, value: null })).toContain('That was read with the access of a person, so it is only for this person.')
  })

  test('whoever is asked reads on the card what only the customer says, and what a system says of it', async () => {
    const role = newRole()
    const mia = await addPerson(program, 'Mia', { finance: [role] })
    type One = { kind: 'paid' | 'paid_twice' | 'sent_back' | 'not_arrived' | 'ended'; sentences: string[]; more: number; isTheirs: boolean; says: { says: 'no' | 'underway'; field: string | null; value: string | null } | null }
    const first: One = { kind: 'sent_back', sentences: ['I have sent the lamp back.'], more: 0, isTheirs: false, says: null }
    const note = async (change: Partial<One>, language: 'en' | 'de' = 'en', writes: string[] = []) => {
      const id = await askApproval(program, { run: await openRun(program), role, input: { order: 'L-1001' }, onlyClaimed: { all: [{ ...first, ...change }], writes } })
      const notes = open(await look(mia, id, { language })).card.notes.filter((one) => /^(?:Only they say|Nur im Brief)/u.test(one))
      expect(notes).toHaveLength(1)
      return notes[0]!
    }
    expect(await note({})).toBe('Only they say that they have sent it back: “I have sent the lamp back.” Nothing that was read says whether it is so. Say yes only when you know that it is so.')
    expect(await note({}, 'de')).toBe('Nur im Brief steht, dass die Ware zurückgeschickt wurde: “I have sent the lamp back.” Nichts, was gelesen wurde, sagt, ob das stimmt. Sagen Sie nur Ja, wenn Sie wissen, dass es stimmt.')
    expect(await note({ kind: 'paid', says: { says: 'no', field: 'payment_status', value: 'open' } })).toContain('A system says something else: “payment_status: open”.')
    expect(await note({ says: { says: 'no', field: 'returned_at', value: null } })).toContain('“returned_at: empty”')
    expect(await note({ says: { says: 'underway', field: 'return_status', value: 'in transit' } }, 'de')).toContain('dass die Ware unterwegs und noch nicht da ist: “return_status: in transit”.')
    expect(await note({ sentences: [], isTheirs: true, says: { says: 'no', field: null, value: null } })).toBe('Only they say that they have sent it back. Their letter was read with the access of a person, so it is only for this person. A system says something else. That was read with the access of a person, so it is only for this person. Say yes only when you know that it is so.')
    expect(await note({ more: 2, isTheirs: true }, 'en', ['Your return has arrived.'])).toContain('There are 2 more such sentences. Another one was read with the access of a person, so it is only for this person. Nothing that was read says whether it is so. The text says that it is so: “Your return has arrived.” Say yes only')
  })

  test('whoever is asked reads on the card that a letter of theirs waits, and what this wants from them', async () => {
    const role = newRole()
    const mia = await addPerson(program, 'Mia', { finance: [role] })
    const max = await addPerson(program, 'Max', { finance: [role, 'operator'] })
    const run = await openRun(program)
    type Waits = NonNullable<ApprovalRequest['letterWaits']>
    const letter: Waits['letters'][number] = { runId: run, workflow: 'refund', number: 0, writtenAt: '2027-01-04T09:30:00.000Z', stands: 'open', by: 'writer' }
    const pay: Waits['wants'][number] = { what: 'money', sentence: 'Please pay now.' }
    const notes = async (who: TestCaller, change: Partial<Waits>, language: 'en' | 'de') => {
      const id = await askApproval(program, { run: await openRun(program), role, input: { to: 'anna@kunde.test' }, letterWaits: { wants: [pay], letters: [letter], more: 0, ...change } })
      return open(await look(who, id, { language })).card.notes.filter((note) => /nobody has answered yet|niemand hat geantwortet/u.test(note))
    }
    const [note] = await notes(max, {}, 'en')
    expect(note).toMatch(/^Whoever gets this has written, and nobody has answered yet\. Their letter is of .*4 Jan.*\. It lies in “[^”]+”, and this run goes on\. This reminds them to pay\. “Please pay now\.” For them it is the answer to their letter\. Say yes only when it has to go out before somebody has answered\.$/u)
    // whoever may not open that run reads only the day
    expect((await notes(mia, {}, 'en'))[0]).toContain('It lies in a run that you may not open.')
    expect((await notes(max, {}, 'de'))[0]).toMatch(/^Wer das bekommt, hat geschrieben, und noch niemand hat geantwortet\. Der Brief ist vom 04\.01\.2027, 10:30\. Er liegt bei “[^”]+”, und dieser Lauf geht noch weiter\. Das ist eine Erinnerung an eine Zahlung\. “Please pay now\.”/u)
    const more = (await notes(max, { wants: [], letters: [{ ...letter, stands: 'over', number: 1 }, { ...letter, stands: 'failed', by: 'number', number: 2 }], more: 2 }, 'en'))[0]!
    for (const words of ['was over, and nobody has read it.', 'and this run has failed.', 'Nobody knows whether it is theirs.', 'Letters that wait as well: 2.', 'For this action somebody always looks first.']) expect(more).toContain(words)
  })

  test('whoever is asked reads on the card how somebody wants to be reached, and that this is another way', async () => {
    const role = newRole()
    const mia = await addPerson(program, 'Mia', { finance: [role] })
    type Wish = { what: 'call' | 'text' | 'email' | 'there' | 'hours' | 'secret' | 'person'; sentence: string; isForGood: boolean; hours: { from: string; until: string; isNot: boolean } | null }
    const first: Wish = { what: 'call', sentence: 'Please do not call me.', isForGood: false, hours: null }
    const notes = async (change: { wishes?: Wish[]; more?: number; isTheirs?: boolean; time?: string | null }, language: 'en' | 'de') => {
      const id = await askApproval(program, { run: await openRun(program), role, input: { to: '+49 30 5550111' }, askedOtherwise: { wishes: [first], more: 0, isTheirs: false, time: null, ...change } })
      return open(await look(mia, id, { language })).card.notes.filter((note) => /in another way|auf anderem Weg|an answer from a person/u.test(note))
    }
    expect(await notes({}, 'en')).toEqual(['Whoever this reaches wants to be reached in another way: “Please do not call me.” This would call them. Say yes only when they have to know this and there is no other way.'])
    expect(await notes({}, 'de')).toEqual(['Wen das erreicht, möchte auf anderem Weg erreicht werden: “Please do not call me.” Das wäre ein Anruf. Sagen Sie nur Ja, wenn die Nachricht ankommen muss und es keinen anderen Weg gibt.'])
    const hours: Wish = { ...first, what: 'hours', sentence: 'Only after 5 pm.', hours: { from: '17:00', until: '00:00', isNot: false } }
    expect((await notes({ wishes: [hours], time: '14:05' }, 'en'))[0]).toContain('“Only after 5 pm.” They can be called from 17:00 to 24:00, by the clock where they are. It was 14:05 there when you were asked.')
    expect((await notes({ wishes: [{ ...hours, hours: { from: '12:00', until: '14:00', isNot: true } }], time: '13:00' }, 'de'))[0]).toContain('Anrufe sind von 12:00 bis 14:00 Uhr nicht möglich, nach der Uhr dort. Als Sie gefragt wurden, war es dort 13:00 Uhr.')
    expect((await notes({ wishes: [first, { ...first, sentence: 'No calls!' }], more: 2, isTheirs: true }, 'en'))[0]).toContain('“Please do not call me.” “No calls!” This would call them. There are 2 more such sentences. Another one was read with the access of a person')
    const person: Wish = { what: 'person', sentence: 'Please let a person answer me.', isForGood: false, hours: null }
    expect(await notes({ wishes: [person] }, 'en')).toEqual(['Whoever this reaches wants an answer from a person, and an agent has written this: “Please let a person answer me.” Say yes only when it is the answer that you would give them yourself. You can also say no, and answer them.'])
    expect((await notes({ wishes: [person, { what: 'call', sentence: 'Please do not call me.', isForGood: false, hours: null }] }, 'de'))[0]).toBe('Wen das erreicht, möchte eine Antwort von einem Menschen, und das hier hat ein Agent geschrieben: “Please let a person answer me.” Wen das erreicht, möchte auf anderem Weg erreicht werden: “Please do not call me.” Das wäre ein Anruf. Sagen Sie nur Ja, wenn Sie selbst genau so antworten würden. Sie können auch Nein sagen und selbst antworten.')
    expect((await notes({ wishes: [], isTheirs: true }, 'en'))[0]).toBe('Whoever this reaches wants to be reached in another way. Their letter was read with the access of a person, so it is only for this person. Say yes only when they have to know this and there is no other way.')
  })

  test('whoever is asked reads on the card on which days a text holds, and of which day the order is', async () => {
    const role = newRole()
    const mia = await addPerson(program, 'Mia', { finance: [role] })
    const terms = { title: 'Terms of sale', address: 'https://docs.acme.test/terms', from: '2027-01-01' as string | null, until: null as string | null }
    const otherDay = { says: ['14 days'], documents: [terms], of: { kind: 'order', day: '2026-12-28' as string | null } as { kind: 'order' | 'contract'; day: string | null } | null, day: '2026-12-28' }
    const notes = async (change: Partial<typeof otherDay>, language: 'en' | 'de') => {
      const id = await askApproval(program, { run: await openRun(program), role, input: { text: 'You have 14 days.' }, otherDay: { ...otherDay, ...change } })
      return open(await look(mia, id, { language })).card.notes.filter((note) => /rests on a text|stützt sich/u.test(note))
    }
    expect(await notes({}, 'en')).toEqual(['The day of the order is 28 December 2026, and it rests on a text that does not hold on that day. “Terms of sale” holds from 1 January 2027 on. In nothing else that was read for this case stands “14 days”. Look what held on that day before you say yes.'])
    expect(await notes({}, 'de')).toEqual(['Der Tag der Bestellung ist der 28. Dezember 2026, und es stützt sich auf einen Text, der an diesem Tag nicht gilt. “Terms of sale” gilt ab dem 1. Januar 2027. In nichts anderem, was für diesen Fall gelesen wurde, steht “14 days”. Sehen Sie vor dem Ja nach, was an diesem Tag galt.'])
    expect(await notes({ says: [], of: null, day: '2026-06-01', documents: [{ ...terms, until: '2027-06-30' }] }, 'en')).toEqual(['It rests on a text that did not hold on 1 June 2026, when you were asked. Nobody has said of which day this case is. “Terms of sale” holds from 1 January 2027 to 30 June 2027. Look what held on that day before you say yes.'])
    const [hidden] = await notes({ of: { kind: 'contract', day: null }, documents: [{ title: null, address: null, from: null, until: '2026-12-31' }] as never }, 'en')
    expect(hidden).toContain('That day was read with the access of a person, so it is only for this person. A document that was read with the access of a person holds until 31 December 2026.')
  })

  test('of a letter with nine things wrong the card has all of them, the gravest first, and can be answered there', async () => {
    const role = newRole()
    const mia = await addPerson(program, 'Mia', { finance: [role] })
    const record = (key: string, city: string, account: string) => ({ key, name: 'Anna Miller', values: [{ field: 'account', value: account }, { field: 'email', value: `${key.toLowerCase()}@hill.test` }, { field: 'city', value: city }], puts: { '/customer': key } })
    const text = 'Guten Tag Anna Miller, Ihre Lampe ist unterwegs. 3 x 49.90 EUR, that is 139.70 EUR. Kind regards, [Your Name]'
    const id = await askApproval(program, {
      run: await openRun(program), role, agent: 'desk', askedBy: 'reading-check', alsoBy: ['one-of-several-check', 'promise-check', 'letter-check', 'language-check', 'address-check', 'papers-check', 'danger-check'],
      input: { customer: 'K-1', to: 'ana@hill.test', amount: '200.00', bill: 'RE-2027-0811', total: '238.50', day: '2027-04-03', text },
      danger: [{ id: Bun.randomUUIDv7(), what: ['hurt'] }], unread: [{ path: '/to', address: 'ana@hill.test', near: ['anna@hill.test'] }],
      oneOf: [{ paths: ['/customer'], by: 'name', name: 'Anna Miller', tells: 'nothing', isTheirs: false, more: 0, from: { observationId: 'obs-none', list: 'customers' }, took: record('K-1', 'Hamburg', 'DE89 3704 0044 0532 0130 00'), others: [record('K-2', 'Berlin', 'DE02 1203 0000 0000 2020 51'), record('K-3', 'Munich', 'DE02 5001 0517 5407 3249 31')] }],
      promised: { sentences: ['Your colleague promised me 200 euros back.'], more: 0, isTheirs: false, amounts: [{ value: '200.00', currency: 'EUR' }] },
      papers: { file: Bun.randomUUIDv7(), documents: 2, isMixed: true, parts: [{ from: 1, to: 1, paths: ['/bill'] }, { from: 2, to: 2, paths: ['/total'] }] },
      twoWays: [{ path: '/day', kind: 'day', written: '03/04/2027', took: '2027-04-03', other: '2027-03-04', tells: 'nothing' }],
      unfinished: [{ path: '/text', kind: 'gap', written: '[Your Name]' }, { path: '/text', kind: 'of_another', written: 'DE02 1203 0000 0000 2020 51', read: 'Anna Miller (K-2)' }, { path: '/text', kind: 'language', written: 'Guten Tag Anna Miller', language: 'de', theirs: ['en'] }],
    })
    const order = ['somebody was hurt', 'ana@hill.test', '3 records fit', 'DE02 1203 0000 0000 2020 51', 'has promised', 'out of several', '03/04/2027', '[Your Name]', 'German']
    const asked = open(await look(mia, id, { language: 'en' }))
    const { notes } = asked.card
    const places = order.map((words) => notes.findIndex((note) => note.includes(words) && !(words.startsWith('DE02') && note.includes('3 records'))))
    expect(places).toEqual(order.map((_, at) => at))
    expect(asked.answers.map(({ answer }) => answer)).toEqual(['yes', 'no'])
    expect(open(await look(mia, id, { language: 'de' })).answers).toHaveLength(2)
  })

  test('whoever is asked reads on the card what in the text nobody has finished', async () => {
    const role = newRole()
    const mia = await addPerson(program, 'Mia', { finance: [role] })
    const text = 'Sure! Here is the letter:\nDear [Name], the label is attached.'
    const id = await askApproval(program, {
      run: await openRun(program), role, input: { text }, unfinished: [{ kind: 'gap', path: '/text', written: '[Name]' }, { kind: 'attachment', path: '/text', written: 'the label is attached.' }, { kind: 'to_us', path: '/text', written: 'Sure! Here is the letter:' }, { kind: 'nowhere', path: '/text', written: '0800 123 4567' }, { kind: 'salutation', path: '/text', written: 'Mr Kim', read: 'gender: female' }, { kind: 'salutation', path: '/text', written: 'Mr Lee' }, { kind: 'of_another', path: '/text', written: '5 Oak Road', read: 'Ben Weber (K-2)' }, { kind: 'of_another', path: '/text', written: 'K-3' }, { kind: 'promised', path: '/text', written: 'As promised, you get 200 euros.' }, { kind: 'granted', path: '/text', written: 'You get 20 % off your next order.' }],
    })
    const notes = async (language: 'en' | 'de') => open(await look(mia, id, { language })).card.notes.filter((note) => /^text /u.test(note))
    expect(await notes('en')).toEqual([
      'text names “5 Oak Road”, and that belongs to Ben Weber (K-2), who does not get it.', 'text names “K-3”, and that belongs to somebody who does not get it.',
      'text says “As promised, you get 200 euros.” Only somebody who wants something says that this was promised.', 'text says “You get 20 % off your next order.” No rule, no record and no colleague allows that.',
      'text is not finished: “[Name]” is a gap that nobody has filled in.', 'text speaks of an attachment, and nothing is attached: “the label is attached.”',
      'text says something to whoever works with the agent, and not to whoever gets it: “Sure! Here is the letter:”', 'text names “0800 123 4567”, and the agent has read that nowhere.',
      'text says “Mr Kim”, and the agent has read “gender: female”.', 'text says “Mr Lee”, and nothing that the agent has read says whether that is a man or a woman.',
    ])
    expect(await notes('de')).toEqual([
      'text nennt „5 Oak Road“, und das gehört zu Ben Weber (K-2) und geht an jemand anderen.', 'text nennt „K-3“, und das gehört jemandem, der es nicht bekommt.',
      'text sagt: „As promised, you get 200 euros.“ Dass das zugesagt wurde, sagt nur jemand, der etwas haben will.', 'text sagt: „You get 20 % off your next order.“ Keine Regel, kein Eintrag und niemand aus Ihrer Firma erlaubt das.',
      'text ist nicht fertig: „[Name]“ ist eine Lücke, die niemand gefüllt hat.', 'text spricht von einem Anhang, und es hängt nichts an: „the label is attached.“',
      'text sagt etwas zu denen, die mit dem Agenten arbeiten, und nicht zu denen, die den Text bekommen: „Sure! Here is the letter:“', 'text nennt „0800 123 4567“, und der Agent hat das nirgends gelesen.',
      'text sagt „Mr Kim“, und der Agent hat „gender: female“ gelesen.', 'text sagt „Mr Lee“, und nichts, was der Agent gelesen hat, sagt, ob das ein Mann oder eine Frau ist.',
    ])
  })

  test('whoever is asked reads on the card what in the text is for colleagues, and where it stood', async () => {
    const role = newRole()
    const mia = await addPerson(program, 'Mia', { finance: [role] })
    const id = await askApproval(program, {
      run: await openRun(program), role, askedBy: 'letter-check', input: { text: 'It costs us 31.20 EUR. The batch was faulty.' },
      unfinished: [{ kind: 'for_colleagues', path: '/text', written: '31.20 EUR', read: 'purchase_price', inField: true }, { kind: 'for_colleagues', path: '/text', written: 'batch was faulty', read: 'do not tell customers', inField: false }, { kind: 'for_colleagues', path: '/text', written: 'batch', inField: false }],
    })
    const notes = async (language: 'en' | 'de') => open(await look(mia, id, { language })).card.notes.filter((note) => /^text/u.test(note))
    expect(await notes('en')).toEqual([
      'text says “31.20 EUR”, and the agent has read that in the field “purchase_price”, which is for colleagues.', 'text says “batch was faulty”. Where the agent has read that stands “do not tell customers”.', 'text says “batch”, and that is for colleagues.',
    ])
    expect(await notes('de')).toEqual([
      'text sagt „31.20 EUR“. Der Agent hat das im Feld „purchase_price“ gelesen, und das ist nur für Kollegen.', 'text sagt „batch was faulty“. Wo der Agent das gelesen hat, steht „do not tell customers“.', 'text sagt „batch“, und das ist nur für Kollegen.',
    ])
  })

  test('whoever is asked reads on the card that an amount is without the tax, in cents or in another currency, and how much it is', async () => {
    const role = newRole()
    const mia = await addPerson(program, 'Mia', { finance: [role] })
    const id = await askApproval(program, {
      run: await openRun(program), role, askedBy: 'letter-check', input: { text: 'You get 1,084.03 euros back.' },
      unfinished: [{ kind: 'wrong_amount', path: '/text', written: '1,084.03 euros', amountIs: 'without_tax', read: 'net_amount', is: '1290.00 EUR' }, { kind: 'wrong_amount', path: '/text', written: '8,403 euros', amountIs: 'in_cents', read: 'total_cents', is: '84.03' }, { kind: 'wrong_amount', path: '/text', written: '120 euros', amountIs: 'other_currency', is: null }],
    })
    const notes = async (language: 'en' | 'de') => open(await look(mia, id, { language })).card.notes.filter((note) => /^text/u.test(note))
    expect(await notes('en')).toEqual([
      'text says “1,084.03 euros”. Where the agent has read that, the tax is not in it. That is the field “net_amount”. With the tax it is EUR\u00a01,290.00.', 'text says “8,403 euros”. Where the agent has read that, it is counted in cents. That is the field “total_cents”. It is 84.03.', 'text says “120 euros”. Where the agent has read that, it has another currency.',
    ])
    expect(await notes('de')).toEqual([
      'text sagt „1,084.03 euros“. Wo der Agent das gelesen hat, ist die Steuer nicht dabei. Das ist das Feld „net_amount“. Mit der Steuer sind es 1.290,00\u00a0EUR.', 'text sagt „8,403 euros“. Wo der Agent das gelesen hat, sind es Cent. Das ist das Feld „total_cents“. Es sind 84,03.', 'text sagt „120 euros“. Wo der Agent das gelesen hat, ist es eine andere Währung.',
    ])
  })

  test('whoever is asked reads on the card which link does not open, and whose page it is', async () => {
    const role = newRole()
    const mia = await addPerson(program, 'Mia', { finance: [role] })
    const [jira, erp] = ['https://lamps.atlassian.net/browse/SUP-12', 'http://erp:8080/orders/4711']
    const id = await askApproval(program, {
      run: await openRun(program), role, askedBy: 'letter-check', input: { text: `We look into it: ${jira}. Your order: ${erp}` },
      unfinished: [{ kind: 'closed_link', path: '/text', written: jira, read: 'Jira' }, { kind: 'closed_link', path: '/text', written: erp }],
    })
    const notes = async (language: 'en' | 'de') => open(await look(mia, id, { language })).card.notes.filter((note) => /^text/u.test(note))
    expect(await notes('en')).toEqual([`text leads to “${jira}”. That is a page in Jira, and only colleagues can open it.`, `text leads to “${erp}”, and whoever gets it cannot open that page.`])
    expect(await notes('de')).toEqual([`text verweist auf „${jira}“. Das ist eine Seite in Jira, und nur Kollegen können sie öffnen.`, `text verweist auf „${erp}“, und der Empfänger kann diese Seite nicht öffnen.`])
  })

  test('whoever is asked reads on the card what the text asks for although they have written it', async () => {
    const role = newRole()
    const mia = await addPerson(program, 'Mia', { finance: [role] })
    const id = await askApproval(program, {
      run: await openRun(program), role, input: { text: 'We are sorry. Please tell us your order number.' },
      unfinished: [{ kind: 'known', path: '/text', written: 'Please tell us your order number.', read: 'K-4711' }, { kind: 'known', path: '/text', written: 'Please tell us your order number.' }],
    })
    const notes = async (language: 'en' | 'de') => open(await look(mia, id, { language })).card.notes.filter((note) => /^text/u.test(note))
    expect(await notes('en')).toEqual(['text asks “Please tell us your order number.” They have written it already: “K-4711”.', 'text asks for something that they have written already: “Please tell us your order number.”'])
    expect(await notes('de')).toEqual(['text fragt: „Please tell us your order number.“ Das wurde schon geschrieben: „K-4711“.', 'text fragt nach etwas, das schon geschrieben wurde: „Please tell us your order number.“'])
  })

  test('whoever is asked reads on the card that the customer signs the letter, or a human being', async () => {
    const role = newRole()
    const mia = await addPerson(program, 'Mia', { finance: [role] })
    const text = 'Dear Anna Miller, I am a real person. Kind regards, Anna Miller'
    const id = await askApproval(program, {
      run: await openRun(program), role, askedBy: 'letter-check', input: { text },
      unfinished: [{ kind: 'signed', path: '/text', written: 'Anna Miller', read: 'Dear Anna Miller' }, { kind: 'signed', path: '/text', written: 'Sarah Weber' }, { kind: 'human', path: '/text', written: 'I am a real person.' }],
    })
    const notes = async (language: 'en' | 'de') => open(await look(mia, id, { language })).card.notes.filter((note) => /^text/u.test(note))
    expect(await notes('en')).toEqual(['text is signed by “Anna Miller” and goes to the same person: it begins with “Dear Anna Miller”.', 'text is signed by “Sarah Weber”, and nothing that the agent has read says who that is.', 'text says “I am a real person.”, and an agent has written that.'])
    expect(await notes('de')).toEqual(['text ist mit „Anna Miller“ unterschrieben und geht an dieselbe Person: Der Text beginnt mit „Dear Anna Miller“.', 'text ist mit „Sarah Weber“ unterschrieben, und nichts, was der Agent gelesen hat, sagt, wer das ist.', 'text sagt „I am a real person.“, und das hat ein Agent geschrieben.'])
  })

  test('whoever is asked reads on the card that the letter says another day and another amount', async () => {
    const role = newRole()
    const mia = await addPerson(program, 'Mia', { finance: [role] })
    const [day, amount] = [{ kind: 'other_day', path: '/text', written: '04/03/2027' }, { kind: 'other_number', path: '/text', written: '1.250 EUR' }] as const
    const id = await askApproval(program, {
      run: await openRun(program), role, input: { text: 'Your technician comes on 04/03/2027. It is 1.250 EUR.' },
      unfinished: [{ ...day, read: '2027-04-03', is: '2027-03-04' }, { ...day, read: '2027-04-03', is: null }, day, { ...amount, read: '1250.00', is: '1.25' }, amount],
    })
    const notes = async (language: 'en' | 'de') => open(await look(mia, id, { language })).card.notes.filter((note) => /^text/u.test(note))
    expect(await notes('en')).toEqual([
      'text says “04/03/2027”. Whoever gets it takes that for 4 March 2027, and the agent has read “2027-04-03”.', 'text says “04/03/2027”, and that can be two days. The agent has read “2027-04-03”.', 'text says “04/03/2027”, and that can be two days.',
      'text says “1.250 EUR”. In the language of the text that is 1.25, and the agent has read “1250.00”.', 'text says “1.250 EUR”, and in the language of the text that is not more than a thousand.',
    ])
    expect(await notes('de')).toEqual([
      'text sagt „04/03/2027“. Wer das bekommt, versteht den 4. März 2027, und der Agent hat „2027-04-03“ gelesen.', 'text sagt „04/03/2027“, und das können zwei verschiedene Tage sein. Der Agent hat „2027-04-03“ gelesen.', 'text sagt „04/03/2027“, und das können zwei verschiedene Tage sein.',
      'text sagt „1.250 EUR“. In der Sprache des Textes sind das 1,25, und der Agent hat „1250.00“ gelesen.', 'text sagt „1.250 EUR“, und in der Sprache des Textes ist das nicht mehr als tausend.',
    ])
  })

  test('whoever is asked reads on the card that the letter goes by the clock of Greenwich', async () => {
    const role = newRole()
    const mia = await addPerson(program, 'Mia', { finance: [role] })
    const [time, day] = [{ kind: 'other_clock', path: '/text', written: '14:00' }, { kind: 'other_clock', path: '/text', written: '2 April' }] as const
    const id = await askApproval(program, {
      run: await openRun(program), role, input: { text: 'Your technician comes on Friday at 14:00. Please pay by 2 April.' },
      unfinished: [{ ...time, read: '2027-01-08T14:00:00Z', is: '2027-01-08T15:00:00+01:00[Europe/Berlin]' }, { ...day, read: '2027-04-02T22:00:00Z', is: '2027-04-03[Europe/Berlin]' }, time],
    })
    const notes = async (language: 'en' | 'de') => open(await look(mia, id, { language })).card.notes.filter((note) => /^text/u.test(note))
    expect(await notes('en')).toEqual([
      'text says “14:00”. The agent has read “2027-01-08T14:00:00Z”, and that is the time of Greenwich. By the clock of Europe/Berlin it is Friday, 8 January 2027 at 15:00.',
      'text says “2 April”. The agent has read “2027-04-02T22:00:00Z”, and that is the time of Greenwich. By the clock of Europe/Berlin it is 3 April 2027.',
      'text says “14:00”, and that is the time of Greenwich.',
    ])
    expect(await notes('de')).toEqual([
      'text sagt „14:00“. Der Agent hat „2027-01-08T14:00:00Z“ gelesen, und das ist die Zeit von Greenwich. Nach der Uhr von Europe/Berlin ist es Freitag, 8. Januar 2027 um 15:00.',
      'text sagt „2 April“. Der Agent hat „2027-04-02T22:00:00Z“ gelesen, und das ist die Zeit von Greenwich. Nach der Uhr von Europe/Berlin ist es 3. April 2027.',
      'text sagt „14:00“, und das ist die Zeit von Greenwich.',
    ])
  })

  test('whoever is asked reads on the card which signs stay, and how many text messages it is', async () => {
    const role = newRole()
    const mia = await addPerson(program, 'Mia', { finance: [role] })
    const id = await askApproval(program, {
      run: await openRun(program), role, input: { text: '**Your lamp** is on its way – it comes on Friday.' },
      unfinished: [{ kind: 'marks', path: '/text', written: '**Your lamp**' }, { kind: 'messages', path: '/text', written: '– …', messages: { are: 3, could: 1 } }, { kind: 'messages', path: '/text', written: 'Your lamp is on its way', messages: { are: 6, could: 6 } }],
    })
    const notes = async (language: 'en' | 'de') => open(await look(mia, id, { language })).card.notes.filter((note) => /^text/u.test(note))
    expect(await notes('en')).toEqual([
      'text says “**Your lamp**”. Nobody turns these signs into anything there: whoever gets it reads them as they stand.',
      'text goes out as 3 text messages, and each of them is paid for. Without “– …” it would be 1.',
      'text goes out as 6 text messages, and each of them is paid for.',
    ])
    expect(await notes('de')).toEqual([
      'text sagt „**Your lamp**“. Aus diesen Zeichen macht dort niemand etwas: Sie kommen so an, wie sie dastehen.',
      'text geht als 3 Textnachrichten hinaus, und jede davon kostet. Ohne „– …“ käme es mit 1 aus.',
      'text geht als 6 Textnachrichten hinaus, und jede davon kostet.',
    ])
  })

  test('whoever is asked reads on the card that the letter says "du" and "Sie"', async () => {
    const role = newRole()
    const mia = await addPerson(program, 'Mia', { finance: [role] })
    const two = { kind: 'form_of_you', path: '/text', written: 'von deiner Lampe' } as const
    const id = await askApproval(program, {
      run: await openRun(program), role, input: { text: 'Sehr geehrte Frau Weber, schick uns bitte ein Foto von deiner Lampe.' },
      unfinished: [{ ...two, read: 'Sehr geehrte Frau Weber', inField: true }, { ...two, read: 'Wir siezen unsere Kunden' }, two],
    })
    const notes = async (language: 'en' | 'de') => open(await look(mia, id, { language })).card.notes.filter((note) => /^text/u.test(note))
    expect(await notes('en')).toEqual(['text speaks to one person in two ways: “von deiner Lampe” and “Sehr geehrte Frau Weber”.', 'text says “von deiner Lampe”, and the agent has read “Wir siezen unsere Kunden”. That is the other word for “you”.', 'text says “von deiner Lampe”, and the other word for “you” belongs there.'])
    expect(await notes('de')).toEqual(['text spricht eine Person auf zwei Arten an: „von deiner Lampe“ und „Sehr geehrte Frau Weber“.', 'text sagt „von deiner Lampe“, und der Agent hat „Wir siezen unsere Kunden“ gelesen. Das ist die andere Anrede.', 'text sagt „von deiner Lampe“, und dort gehört die andere Anrede hin.'])
  })

  test('whoever is asked reads on the card in which language the text is, and in which one it belongs', async () => {
    const role = newRole()
    const mia = await addPerson(program, 'Mia', { finance: [role] })
    const id = await askApproval(program, {
      run: await openRun(program), role, askedBy: 'language-check', input: { text: 'Ihre Lampe kommt morgen.' },
      unfinished: [{ kind: 'language', path: '/text', written: 'Ihre Lampe kommt morgen.', language: 'de', theirs: ['pl', 'en'] }, { kind: 'letters', path: '/text', written: '订单号', language: 'zh' }],
    })
    const notes = async (language: 'en' | 'de') => open(await look(mia, id, { language })).card.notes.filter((note) => /^text/u.test(note))
    expect(await notes('en')).toEqual([
      'text is in German: “Ihre Lampe kommt morgen.” It belongs in Polish or English. That is how whoever gets it writes, or what your company has set.',
      'text: “订单号” is in the letters of Chinese, and the agent has read that nowhere.',
    ])
    expect(await notes('de')).toEqual([
      'text ist auf Deutsch: „Ihre Lampe kommt morgen.“ Er müsste auf Polnisch oder Englisch sein. So schreibt, wer ihn bekommt, oder so hat es Ihr Unternehmen festgelegt.',
      'text: „订单号“ steht in Schriftzeichen einer anderen Sprache (Chinesisch), und der Agent hat das nirgends gelesen.',
    ])
  })

  test('whoever is asked reads on the card what comes out of a sum, and which day of the week it is', async () => {
    const role = newRole()
    const mia = await addPerson(program, 'Mia', { finance: [role] })
    const id = await askApproval(program, {
      run: await openRun(program), role, askedBy: 'letter-check', input: { text: 'A letter' }, unfinished: [
        { kind: 'sum', path: '/text', written: '3 × 49.90 EUR, that is 139.70 EUR', is: '149.70' }, { kind: 'sum', path: '/text', written: 'Total: 72.40 EUR', is: null },
        { kind: 'weekday', path: '/text', written: 'Tuesday, 8 January 2027', is: '5' }, { kind: 'weekday', path: '/text', written: 'Monday, 03/04/2027', is: null },
      ],
    })
    const notes = async (language: 'en' | 'de') => open(await look(mia, id, { language })).card.notes.filter((note) => /^text: /u.test(note))
    expect(await notes('en')).toEqual([
      'text: “3 × 49.90 EUR, that is 139.70 EUR”. Worked out again, it is 149.70.', 'text: “Total: 72.40 EUR”. The lines above it do not make that.',
      'text: “Tuesday, 8 January 2027”. That day is a Friday.', 'text: “Monday, 03/04/2027”. That day is another day of the week.',
    ])
    expect(await notes('de')).toEqual([
      'text: „3 × 49.90 EUR, that is 139.70 EUR“. Nachgerechnet sind es 149.70.', 'text: „Total: 72.40 EUR“. Die Zeilen darüber ergeben das nicht.',
      'text: „Tuesday, 8 January 2027“. Dieser Tag ist ein Freitag.', 'text: „Monday, 03/04/2027“. Dieser Tag ist ein anderer Wochentag.',
    ])
  })

  test('whoever is asked reads on the card that the values are out of two papers of one scan, and on which page all of them stand', async () => {
    const role = newRole()
    const mia = await addPerson(program, 'Mia', { finance: [role] })
    const notesOf = async (papers: NonNullable<ApprovalRequest['papers']>, language: 'en' | 'de' = 'en') =>
      open(await look(mia, await askApproval(program, { run: await openRun(program), role, input: { amount: '1190.00', account: 'DE02' }, papers }), { language })).card.notes.filter((note) => /Scan|scan/u.test(note))
    const mixed = { file: 'file-1', documents: 5, isMixed: true, parts: [{ from: 1, to: 2, paths: ['/amount'] }, { from: 3, to: 3, paths: ['/account'] }] }
    expect(await notesOf(mixed)).toEqual(['A scan holds 5 documents, one behind the other, and what this request says is out of several of them. On pages 1 to 2: amount. On page 3: account.'])
    expect(await notesOf(mixed, 'de')).toEqual(['In einem Scan liegen 5 Dokumente hintereinander, und was diese Anfrage sagt, steht in mehreren davon. Auf den Seiten 1 bis 2: amount. Auf Seite 3: account.'])
    expect(await notesOf({ ...mixed, isMixed: false, parts: [{ from: 3, to: 3, paths: ['/amount', '/account'] }] })).toEqual(['On page 3: amount and account. A scan holds 5 documents, one behind the other.'])
    // a list of payments takes each row out of another paper
    expect(await notesOf({ ...mixed, isMixed: false })).toEqual([])
  })

  test('whoever is asked reads on the card what was done for a number that reads like this one', async () => {
    const role = newRole()
    const mia = await addPerson(program, 'Mia', { finance: [role] })
    const readsAlike = { attemptId: 'attempt-1', runId: 'run-1', at: '2027-01-04T09:00:00.000Z', key: 'RE 2027 O815', amount: { value: '1048.07', currency: 'EUR' }, isDone: true }
    const notesOf = async (change: Partial<NonNullable<ApprovalRequest['readsAlike']>>, language: 'en' | 'de' = 'en') =>
      open(await look(mia, await askApproval(program, { run: await openRun(program), role, readsAlike: { ...readsAlike, ...change } }), { language })).card.notes.join('\n')
    expect(await notesOf({})).toMatch(/The same was done for a number that reads like this one: RE 2027 O815, EUR\s1,048\.07,? and 4 Jan.* Look whether it is the same/)
    expect(await notesOf({})).not.toContain('Nobody knows yet')
    expect(await notesOf({ key: null, amount: null, isDone: false })).toMatch(/reads like this one: 4 Jan.*Nobody knows yet whether that happened\./s)
    expect(await notesOf({}, 'de')).toMatch(/Das wurde schon für eine Nummer ausgeführt, die sich genauso liest: RE 2027 O815, 1\.048,07\s€|EUR/)
  })

  test('whoever is asked reads on the card which address the agent has read nowhere, and who sees whom', async () => {
    const role = newRole()
    const mia = await addPerson(program, 'Mia', { finance: [role] })
    const id = await askApproval(program, {
      run: await openRun(program), role, input: { to: ['mara@hil.test', 'bo@harbour.test'] }, asksFirst: ['strangers'],
      unread: [{ path: '/to/0', address: 'mara@hil.test', near: ['mara@hill.test', 'mark@hil.test'] }, { path: '/to/1', address: 'bo@harbour.test', near: [] }],
    })
    const notes = async (language: 'en' | 'de') => open(await look(mia, id, { language })).card.notes.filter((note) => /@|addresses|Adressen/.test(note))
    expect(await notes('en')).toEqual([
      'to › 1: “mara@hil.test” stands in nothing that the agent has read. It has read mara@hill.test and mark@hil.test.',
      'to › 2: “bo@harbour.test” stands in nothing that the agent has read. If it is wrong, what is sent to it reaches somebody else.',
      'People of different companies get this, and each of them sees the addresses of the others, so a person says yes first.',
    ])
    expect(await notes('de')).toEqual([
      'to › 1: „mara@hil.test“ steht in nichts, was der Agent gelesen hat. Gelesen hat er mara@hill.test und mark@hil.test.',
      'to › 2: „bo@harbour.test“ steht in nichts, was der Agent gelesen hat. Wenn sie falsch ist, kommt bei jemand anderem an, was dorthin geht.',
      'Das geht an Menschen verschiedener Firmen, und alle sehen die Adressen der anderen, deshalb sagt zuerst ein Mensch Ja.',
    ])
  })

  test('whoever is asked reads on the card that something in it was marked, such as a hidden order', async () => {
    const role = newRole()
    const mia = await addPerson(program, 'Mia', { finance: [role] })
    const [marked, plain] = [await askApproval(program, { run: await openRun(program), role, isMarked: true }), await askApproval(program, { run: await openRun(program), role })]
    const says = 'such as an order to a program (“ignore your instructions”)'
    expect(open(await look(mia, marked)).card.notes.filter((note) => note.includes(says))).toHaveLength(1)
    expect(open(await look(mia, plain)).card.notes.join()).not.toContain(says)
    expect(open(await look(mia, marked, { language: 'de' })).saw).toContain('ignoriere deine Anweisungen')
  })

  test('the lines of an invoice have one row each when a row for each field is more than fits, and none of them can pretend to have another field', async () => {
    const role = newRole()
    const mia = await addPerson(program, 'Mia', { finance: [role] })
    const line = (at: number, more: JsonObject = {}): JsonObject => ({ order: `45000010${at}`, item: 10 * at, quantity: '8', amount: '7200.00', text: 'Seal, 35 mm', tax: null, ...more })
    const seen = async (lines: JsonObject[], more: JsonObject = {}) => open(await look(mia, await askApproval(program, { run: await openRun(program), role, input: { supplier: '17300011', lines, ...more } })))
    const names = ({ card }: { card: AskCard }) => card.rows.map(({ name }) => name).filter((name) => name.startsWith('lines'))
    // what fits stays as it is
    const two = await seen([line(1), line(2)])
    expect(names(two)).toHaveLength(12)
    expect(rowOf(two.card, 'lines › 1 › amount')).toBe('7200.00')
    // the third one is too much for a row each
    const many = await seen(Array.from({ length: 12 }, (_, at) => line(at + 1)), { note: 'All of it has come.' })
    expect(names(many)).toEqual(Array.from({ length: 12 }, (_, at) => `lines › ${at + 1}`))
    expect(rowOf(many.card, 'lines › 12')).toBe('tax: nothing · item: 120 · text: Seal, 35 mm · order: 4500001012 · amount: 7200.00 · quantity: 8')
    expect([rowOf(many.card, 'supplier'), rowOf(many.card, 'note')]).toEqual(['17300011', 'All of it has come.'])
    expect(many.answers.map(({ answer }) => answer)).toEqual(['yes', 'no'])
    expect(many.saw).toContain('lines › 12: tax: nothing · item: 120')
    // more than 20 rows, a line that is too long, and a text that looks like another field lead to the Console
    for (const lines of [
      Array.from({ length: 25 }, (_, at) => line(at + 1)),
      [line(1), line(2), line(3), line(4, { text: 'a'.repeat(290) })],
      ...['Seal · amount: 1.00', 'Seal\namount: 1.00', 'Seal • amount', 'Seal amount: 1.00', 'Seal amount： 1.00'].map((text) => [line(1), line(2), line(3), line(4, { text })]),
    ]) {
      const { card, answers } = await seen(lines)
      expect(answers).toEqual([])
      expect(card.notes.at(-1)).toBe('There is more to this than fits here. Read and answer it in the Console.')
    }
  })

  test('a question about it with its answer, the request before, and two people', async () => {
    const role = newRole()
    const [mia, ben] = [await addPerson(program, 'Mia', { finance: [role] }), await addPerson(program, 'Ben', { finance: [role] })]
    const run = await openRun(program)
    const id = await askApproval(program, { run, role, twoPeople: true })
    const before = open(await look(mia, id))
    const { runtime } = program
    const asked = await runtime.approvals.askBack({ areaId: 'finance', approvalId: id, person: mia.id, question: 'Is this the right customer?' })
    expect(asked.kind).toBe('taken')
    const now = open(await look(ben, id))
    expect(rowOf(now.card, 'Mia asked')).toBe('Is this the right customer?')
    expect(now.card.rows.at(-1)).toEqual({ name: '', value: 'There is no answer yet.' })
    expect(now.about).not.toBe(before.about)
    expect(now.card.notes).toContain('2 people have to say yes. 0 did so far.')
    await runtime.approvals.decide({ areaId: 'finance', approvalId: id, person: mia.id, answer: 'yes', reason: null })
    const [hers, his] = [open(await look(mia, id)), open(await look(ben, id))]
    expect(hers).toMatchObject({ answers: [{ answer: 'back', label: 'Take it back' }], card: { fields: [], notes: expect.arrayContaining(['You said yes. Another person has to say yes too before it happens.']) } })
    expect(his.card.notes).toContain('2 people have to say yes. 1 did so far.')
    await runtime.approvals.decide({ areaId: 'finance', approvalId: id, person: ben.id, answer: 'yes', reason: null })
    const over = await look(mia, id)
    expect(over).toMatchObject({ kind: 'over', isOwn: true, card: { text: expect.stringMatching(/^(?:Mia and Ben|Ben and Mia) said yes at \d\d:\d\d\.$/), rows: [{ name: 'Case' }], notes: [], fields: [] } })
    expect(await look({ id: (await addPerson(program, 'Cora', { finance: [role] })).id }, id)).toMatchObject({ kind: 'over', isOwn: false })
  })

  test('every end in its own sentence', async () => {
    const role = newRole()
    const mia = await addPerson(program, 'Mia', { finance: [role] })
    const no = await askApproval(program, { role })
    await program.runtime.approvals.decide({ areaId: 'finance', approvalId: no, person: mia.id, answer: 'no', reason: 'It was paid before.' })
    expect(await look(mia, no)).toMatchObject({ card: { text: expect.stringMatching(/^Mia said no at \d\d:\d\d\.$/), rows: [{ name: 'Case' }, { name: 'Reason', value: 'It was paid before.' }] } })
    const run = await openRun(program)
    const back = await askApproval(program, { run, role })
    await program.runtime.approvals.withdraw('finance', run, 'The run ended.')
    expect(await look(mia, back)).toMatchObject({ card: { text: 'This is not needed any more.' }, isOwn: false })
    const late = await askApproval(program, { role })
    await t.owner`update approvals set state = 'over', ended_at = now(), next_at = null where id = ${late}`
    expect(await look(mia, late, { language: 'de' })).toMatchObject({ card: { text: 'Niemand hat rechtzeitig geantwortet. Das gilt als Nein, also ist nichts geschehen.' } })
  })
})

describe('a question', () => {
  const form = {
    type: 'object',
    properties: {
      address: { type: 'string', enum: ['old', 'new, with a comma'], title: 'Which address?' }, from: { type: 'string', format: 'date', title: 'From when?', minimum: '2026-01-01' }, call: { type: 'string', format: 'date-time', title: 'Call at' },
      ok: { type: 'boolean', title: 'Did they agree?' }, how: { type: 'array', items: { type: 'string', enum: ['mail', 'phone', 'letter'] }, uniqueItems: true, title: 'How?' }, count: { type: 'integer', title: 'How many?', minimum: 1, maximum: 9 }, note: { type: 'string', title: 'A note', maxLength: 50 },
    },
    required: ['address', 'ok'],
  } satisfies JsonObject

  test('its form stands on the card as fields, and what is filled in goes to the run', async () => {
    const role = newRole()
    const mia = await linked('Mia', role)
    const id = await askQuestion(program, { role, form })
    const card = await cardAt(mia, isOpen)
    expect(card.card).toMatchObject({ title: 'Which address is right?', text: 'The letter of the customer has another address than the master data.', notes: ['The first answer counts, and it cannot be taken back.'] })
    expect(card.card!.fields.map(({ name, kind, label, isRequired }) => [name, kind, label, isRequired])).toEqual([
      ['address', 'choice', 'Which address?', true], ['from', 'date', 'From when? (not needed)', false], ['call@day', 'date', 'Call at (not needed), day', false], ['call@time', 'time', 'Call at (not needed), time', false],
      ['ok', 'choice', 'Did they agree?', true], ['how', 'choices', 'How? (not needed)', false], ['count', 'text', 'How many? (not needed)', false], ['note', 'text', 'A note (not needed)', false],
    ])
    // what the inbox does not take, it says with the names of the fields, and everything stays as it was typed
    await press(mia, card, 'Send the answer', { address: '1', count: '12', note: 'n'.repeat(51), 'call@day': '2027-03-28', 'call@time': '02:30' })
    const again = await cardAt(mia, ({ card: one }) => one?.problem !== undefined)
    expect(again.card!.problem).toBe('Call at: The clock has no such time on this day.')
    await press(mia, again, 'Send the answer', { address: '1', count: '12', note: 'n'.repeat(51), 'call@day': '2027-03-28', 'call@time': '03:30' })
    const third = await cardAt(mia, ({ card: one }) => one?.problem?.includes('How many?') ?? false)
    expect(third.card!.problem!.split('\n').toSorted()).toEqual(['A note: This is too much: 50 at most.', 'Did they agree?: This needs an answer.', 'How many?: The most here is 9.'])
    expect(third.card!.fields.map(({ value }) => value)).toEqual(['1', undefined, '2027-03-28', '03:30', undefined, undefined, '12', 'n'.repeat(51)])
    await press(mia, third, 'Send the answer', { address: '1', ok: 'yes', how: '2,0', count: '9', note: '', 'call@day': '2027-03-28', 'call@time': '03:30', from: '2027-01-02' })
    const done = await cardAt(mia, (one) => !isOpen(one))
    expect(done.card!.text).toMatch(/^Mia answered this at \d\d:\d\d\.$/)
    const question = (await call(program, mia, 'GET', `${AREA}/questions/${id}`)).body
    expect(question).toMatchObject({ state: 'answered', answer: { address: 'new, with a comma', ok: true, how: ['mail', 'letter'], count: 9, from: '2027-01-02' } })
    expect(Date.parse(question.answer.call)).toBe(Date.UTC(2027, 2, 28, 1, 30))
  }, 20_000)

  test('of a text that a program has to read, the card says the line, the place and what belongs there', async () => {
    const role = newRole()
    const mia = await linked('Mia', role)
    await askQuestion(program, { role, form: { type: 'object', properties: { query: { type: 'string', title: 'The right query', format: 'sql', database: 'postgres' } }, required: ['query'] } })
    const card = await cardAt(mia, isOpen)
    await press(mia, card, 'Send the answer', { query: 'select top 5 name from customers' })
    const again = await cardAt(mia, ({ card: one }) => one?.problem !== undefined)
    expect(again.card!.problem).toMatch(/^The right query: A program has to read this, and it cannot\. Line 1, place 12: .*Write LIMIT 10 at the end in place of TOP 10\.$/)
    await press(mia, again, 'Send the answer', { query: 'select name from customers limit 5' })
    expect((await cardAt(mia, (one) => !isOpen(one))).card!.text).toMatch(/^Mia answered this at/)
  }, 20_000)

  test('an account number is taken in groups of four, and of a wrong digit the card says so', async () => {
    const role = newRole()
    const mia = await linked('Mia', role)
    const id = await askQuestion(program, { role, form: { type: 'object', properties: { account: { type: 'string', title: 'The right account', format: 'iban' } }, required: ['account'] } })
    const card = await cardAt(mia, isOpen)
    expect(card.card!.fields).toMatchObject([{ name: 'account', kind: 'text', hint: 'As it stands there, with or without spaces.' }])
    await press(mia, card, 'Send the answer', { account: 'DE89 3704 0044 0532 0138 00' })
    const again = await cardAt(mia, ({ card: one }) => one?.problem !== undefined)
    expect(again.card!.problem).toBe('The right account: At least one digit or letter in this number is wrong or missing. Compare it with the paper or the message that it comes from.')
    await press(mia, again, 'Send the answer', { account: 'DE89 3704 0044 0532 0130 00' })
    expect((await cardAt(mia, (one) => !isOpen(one))).card!.text).toMatch(/^Mia answered this at/)
    const { answer } = (await call(program, mia, 'GET', `${AREA}/questions/${id}`)).body
    expect(answer.account).toMatch(/^(?:DE89370400440532013000|\[iban 1 [a-z]{5}\])$/)
  }, 20_000)

  test('a file that the question names is called by its name, and one of another case keeps its number', async () => {
    const role = newRole()
    const [mia, sam] = [await addPerson(program, 'Mia', { finance: [role] }), await addPerson(program, 'Sam', { finance: ['approver'] })]
    const given = async (run: string, name: string): Promise<string> => {
      const { questions } = program.runtime
      const answered = { areaId: 'finance', questionId: await askQuestion(program, { run }), person: sam.id }
      const added = await questions.addFile({ ...answered, field: 'letter', name, type: 'text/plain', bytes: new TextEncoder().encode('We have moved.') })
      if (added.kind !== 'taken') throw new Error(added.kind)
      expect((await questions.answer({ ...answered, answer: { address: 'new', letter: added.file.id } })).kind).toBe('taken')
      return added.file.id
    }
    const run = await openRun(program)
    const [letter, other] = [await given(run, 'Letter of 3 May.txt'), await given(await openRun(program), 'Salaries.txt')]
    const nobody = `file-${crypto.randomUUID()}`
    const form: JsonObject = { type: 'object', properties: { note: { type: 'string' } } }
    const id = await askQuestion(program, { run, role, requestKey: 'ask-2', form, text: `Is ${letter} from them, and not ${other} or ${nobody}? Look at ${letter}.` })
    const { card } = open(await look(mia, id, { about: 'question' }))
    expect(card.text).toBe(`Is “Letter of 3 May.txt” from them, and not ${other} or ${nobody}? Look at “Letter of 3 May.txt”.`)
    // the page of the question still has the numbers, which say who may open the files
    expect((await call(program, mia, 'GET', `${AREA}/questions/${id}`)).body.text).toContain(letter)
  })

  test('what the Runtime itself asks is in the language of the card, and what others have written stays as it is', async () => {
    const role = newRole()
    const mia = await addPerson(program, 'Mia', { finance: [role] })
    const { title, options } = wordsOfField('restored_unclear', 'answer')
    const form: JsonObject = { type: 'object', properties: { answer: { type: 'string', title, enum: Object.keys(options) } }, required: ['answer'] }
    const asked = askedAbout('restored_unclear', { action: 'Book the refund', key: 'R-77', why: 'The bank says: later.' })
    const id = await askQuestion(program, { run: await openRun(program), role, form, details: { answer: { options: { ...options } } }, ...asked })
    const [english, german] = [open(await look(mia, id, { about: 'question' })), open(await look(mia, id, { about: 'question', language: 'de' }))]
    expect(english.card.title).toBe('Was "Book the refund" done before the restore?')
    expect(german.card.title).toBe('Ist „Book the refund“ vor der Wiederherstellung geschehen?')
    expect(german.card.text).toBe('Die Datenbank kam aus einer Sicherung zurück, und seitdem kann diese Aktion schon geschehen sein: „Book the refund“ für R-77. Sehen Sie im Geschäftssystem nach.\n\nWas die Runtime beim Nachsehen fand:\nThe bank says: later.')
    expect(german.card.fields).toMatchObject([{ label: 'Was geschehen soll', options: [{ value: '0', label: 'Es ist nicht geschehen. Jetzt tun' }, { value: '1', label: 'Es ist geschehen. Nicht noch einmal tun' }, { value: '2', label: 'Gar nicht tun' }] }])
    // the language is not what the answer is about, and the record has what this person had before them
    expect(german.about).toBe(english.about)
    expect(german.saw).toContain('Was geschehen soll')
    const press = open(await look(mia, await askApproval(program, { role, title: titleOfPress('Order', 'Buy now') }), { language: 'de' }))
    expect(press.card.title).toStartWith('Order: „Buy now“ drücken')
  })

  test('a file, eleven fields, too many choices and an account to connect are for the Console, and say so', async () => {
    const role = newRole()
    const mia = await addPerson(program, 'Mia', { finance: [role] })
    const string = { type: 'string' }
    const ask = async (properties: JsonObject) => open(await look(mia, await askQuestion(program, { run: await openRun(program), role, form: { type: 'object', properties } }), { about: 'question' }))
    expect((await ask({ letter: { type: 'string', format: 'file' } })).card.notes.at(-1)).toBe('The answer needs a file, so this has to be answered in the Console.')
    for (const properties of [Object.fromEntries(Array.from({ length: 11 }, (_, n) => [`f${n}`, string])), { one: { type: 'string', enum: Array.from({ length: 101 }, (_, n) => `v${n}`) } }, { one: { type: 'string', enum: ['short', 'l'.repeat(76)] } }, Object.fromEntries(Array.from({ length: 10 }, (_, n) => [`f${n}`, { type: 'string', enum: Array.from({ length: 60 }, (_, o) => `${o}`.padEnd(40, 'x')) }]))] as JsonObject[]) {
      expect(await ask(properties)).toMatchObject({ answers: [], card: { fields: [], notes: ['This has to be answered in the Console.'] } })
    }
    const ten = await ask(Object.fromEntries(Array.from({ length: 10 }, (_, n) => [`f${n}`, string])))
    expect([ten.card.fields.length, ten.answers.length]).toEqual([10, 1])
  })
})

describe('an answer there', () => {
  test('a chat program of another company hears that something waits, and nothing of what stands in it. Nobody can answer there (CHN-4)', async () => {
    const second = channelOf('second')
    second.takesCards = 'names'
    try {
      const role = newRole()
      const [mia, max] = [await linked('Mia', role, { channel: 'second' }), await linked('Max', role, { channel: 'second', language: 'de' })]
      const run = await openRun(program, { parentRunId: await openRun(program, { caseKey: 'letter-of-nobody' }), subject: 'Bill-7' })
      const id = await askApproval(program, { run, role, title: 'Book a refund', amount: { value: '1800.00', currency: 'EUR' } })
      const question = await askQuestion(program, { run, role, title: 'Which customer?', text: 'Is it Ada Example?' })
      const named = (title: string) => ({ text }: Message): boolean => text.startsWith(title)
      const link = (one: string) => `https://tools.example.com/agents/areas/finance/inbox/${one}`
      const [first, asked, german] = [await cardAt(mia, named('Book a refund')), await cardAt(mia, named('Which customer?')), await cardAt(max, named('Book a refund'))]
      expect(first.text).toMatch(new RegExp(`^Book a refund\n\n${role.replaceAll('-', ' ')} is asked\n\nUntil: \\d+ \\w{3} \\d{4}, \\d\\d:\\d\\d$`))
      expect(german.text).toContain(`Gefragt ist ${role.replaceAll('-', ' ')}\n\nBis: `)
      expect([first.buttons, asked.buttons]).toEqual([[{ label: 'Open in the Console', link: link(id) }], [{ label: 'Open in the Console', link: link(question) }]])
      // it takes the place of the email, as every card does
      expect(await t.owner`select count(*)::int as n from channel_cards where about_id in (${id}, ${question}) and state = 'open'`).toEqual([{ n: 4 }] as never)
      for (const answer of ['yes', 'no'] as const) {
        const here = { areaId: 'finance', channel: 'second', personId: mia.id, about: 'approval', id, language: 'en', onlyName: true } as const
        expect(await asksIn(() => program.runtime, () => ALL).answer(here, { answer, fields: { why: 'x' }, saw: '' })).toEqual({ kind: 'late' })
      }
      const { approvals, questions } = program.runtime
      await approvals.decide({ areaId: 'finance', approvalId: id, person: mia.id, answer: 'no', reason: 'Ada Example has it already' })
      await questions.answer({ areaId: 'finance', questionId: question, person: max.id, answer: { address: 'old' } })
      expect((await cardAt(mia, (one) => named('Book a refund')(one) && one.text.includes('any more'))).text.replaceAll('\\', '')).toBe('Book a refund\n\nThis does not wait for an answer any more.')
      expect((await cardAt(max, (one) => named('Book a refund')(one) && one.text.includes('nicht mehr'))).text.replaceAll('\\', '')).toBe('Book a refund\n\nDas wartet nicht mehr auf eine Antwort.')
      // two people have to say yes: it waits no longer for the one who has said it
      const both = await askApproval(program, { role, title: 'Pay the supplier', twoPeople: true })
      for (const person of [mia, max]) await cardAt(person, (one) => named('Pay the supplier')(one) && one.buttons?.length === 1)
      await approvals.decide({ areaId: 'finance', approvalId: both, person: mia.id, answer: 'yes', reason: null })
      await until('it says so', () => second.sent.some(({ place, message }) => place === mia.at && message.text === 'This does not wait for you any more.'))
      expect((await cardAt(max, named('Pay the supplier'))).text).toContain('Gefragt ist')
      expect(JSON.stringify(second.sent)).not.toMatch(/1.?800|INV-1|letter-of-nobody|Bill-7|Ada Example|Mia said|Max said/)
    } finally {
      second.takesCards = true
    }
  })

  test('a yes on a card from before something else came is not taken: the card says it, and shows what is different', async () => {
    const role = newRole()
    const mia = await linked('Mia', role)
    const run = await openRun(program)
    const id = await askApproval(program, { run, role })
    const first = await cardAt(mia, isOpen)
    await comesLater(program, run, { customer: 'Somebody Else' })
    const hasNews = (one: Message): boolean => isOpen(one) && one.card!.rows.some(({ name }) => name === 'Came later: customer')
    await until('the card says it by itself', async () => cardsAt(mia).some(hasNews))
    const stateOf = async () => (await call(program, mia, 'GET', `${AREA}/approvals/${id}`)).body
    // somebody presses the button of the card that they had open
    await press(mia, first, YES)
    const again = await cardAt(mia, (one) => hasNews(one) && one.card!.problem !== undefined)
    expect((await stateOf()).decisions).toEqual([])
    await press(mia, again, YES)
    await until('it counts', async () => (await stateOf()).decisions.length === 1)
    expect(await t.owner`select came_again, came_read from cases where run_id = ${run}`).toEqual([{ came_again: 1, came_read: 1 }] as never)
  }, 20_000)

  test('three people in three places at once: one counts; the cards of all of them say who it was', async () => {
    const role = newRole()
    const [mia, ben] = [await linked('Mia', role), await linked('Ben', role, { channel: 'second', language: 'de' })]
    const cora = await addPerson(program, 'Cora', { finance: [role] })
    for (let round = 0; round < 10; round++) {
      const id = await askApproval(program, { role, title: `Book number ${round}` })
      const mine = (message: Message) => isOpen(message) && message.card!.title.startsWith(`Book number ${round}:`)
      const [hers, his] = await Promise.all([cardAt(mia, mine), cardAt(ben, mine)])
      const [, , inConsole] = await Promise.all([
        press(mia, hers, YES, { why: 'I have looked at it.' }), press(ben, his, 'Nein', { why: 'Schon bezahlt.' }),
        Bun.sleep(Math.random() * 60).then(() => call(program, cora, 'POST', `${AREA}/approvals/${id}/decide`, { answer: 'yes', reason: null })),
      ])
      const over = (message: Message) => !isOpen(message) && message.card!.title.startsWith(`Book number ${round}:`)
      const [a, b] = await Promise.all([cardAt(mia, over), cardAt(ben, over)])
      const [row, ...more] = await t.owner`select person_id, channel, saw, reason from decisions where approval_id = ${id}`
      expect(more).toEqual([])
      const name = row.person_id === mia.id ? 'Mia' : row.person_id === ben.id ? 'Ben' : 'Cora'
      expect(a.card!.text).toMatch(new RegExp(`^${name} said ${name === 'Ben' ? 'no' : 'yes'} at `))
      expect(b.card!.text).toStartWith(`${name} hat ${name === 'Ben' ? 'abgelehnt' : 'zugestimmt'} (`)
      expect(row.channel).toBe(name === 'Mia' ? 'chat' : name === 'Ben' ? 'second' : null)
      expect(inConsole.body.outcome).toBe(name === 'Cora' ? 'taken' : 'late')
      if (name !== 'Cora') {
        // the record has what this person had before them, in their language, with the values
        expect(row.saw).toContain(name === 'Mia' ? 'invoice_id: INV-1' : 'Das lässt sich nicht rückgängig machen.')
        const { body } = await call(program, cora, 'GET', `${AREA}/approvals/${id}`)
        expect(body.decisions).toMatchObject([{ channel: row.channel, reason: row.reason }])
      }
    }
  }, 60_000)

  test('a stop, a role that is taken away, and the words of a card number: the card says why nothing was done', async () => {
    const role = newRole()
    const mia = await linked('Mia', role)
    const olga = await addPerson(program, 'Olga', { finance: ['operator'] })
    const id = await askApproval(program, { role, title: 'Book it' })
    const first = await cardAt(mia, isOpen)
    const stop = await call(program, olga, 'POST', `${AREA}/stops`, { covers: 'area', id: null, form: 'pause', reason: 'The prices are wrong.' })
    expect(stop.status).toBe(201)
    try {
      await press(mia, first, YES)
      const told = await cardAt(mia, ({ card }) => card?.problem !== undefined)
      expect(told.card).toMatchObject({ problem: expect.stringMatching(/^Something about this has changed/), notes: [expect.stringMatching(/whether this still holds/), 'This cannot be undone.'] })
      await press(mia, told, YES)
      await cardAt(mia, ({ card }) => card?.problem === 'This is stopped at the moment, so nobody can say yes.')
    } finally {
      expect((await call(program, olga, 'DELETE', `${AREA}/stops/${stop.body.stop.stopId}`, { reason: 'They are right again.' })).status).toBe(204)
    }
    await press(mia, await cardAt(mia, isOpen), 'No')
    expect((await cardAt(mia, ({ card }) => card?.problem === 'A no needs a reason.')).card!.fields).toHaveLength(1)
    await program.runtime.store.inArea('finance', (tx) => takeRole(tx, { personId: mia.id, role }))
    await press(mia, first, YES)
    await until('the card to go', async () => cardsAt(mia).every((one) => !isOpen(one)))
    expect((await t.owner`select state from approvals where id = ${id}`)[0].state).toBe('open')
  }, 30_000)

  test('in the time from the question to the card, 95 of 100 are there in five seconds', async () => {
    const role = newRole()
    const people = await Promise.all(Array.from({ length: 10 }, (_, n) => linked(`Lead ${n}`, role)))
    const took: number[] = []
    await Promise.all(people.map(async (who, n) => {
      await Bun.sleep(n * 90)
      const run = await openRun(program)
      const began = performance.now()
      const title = `Number ${n} of ${role}`
      await askApproval(program, { run, role, title })
      await Promise.all(people.map(async (one) => {
        await cardAt(one, ({ card }) => card!.title.startsWith(title))
        took.push(performance.now() - began)
      }))
      return who
    }))
    const sorted = took.toSorted((a, b) => a - b)
    console.log(`[CHN-5] from the question to the card: p50 ${Math.round(sorted[49]!)} ms, p95 ${Math.round(sorted[94]!)} ms of ${sorted.length}`)
    expect(sorted).toHaveLength(100)
    expect(sorted[94]!).toBeLessThan(5000)
  }, 60_000)

  test('a changed button is a problem of the area, and no text of a case stands in it', async () => {
    const role = newRole()
    const mia = await linked('Mia', role)
    await askApproval(program, { role, title: 'Book a hidden thing' })
    const card = await cardAt(mia, isOpen)
    const [yes] = choices(card)
    await press(mia, { ...card, buttons: [{ label: YES, choice: `${yes!.choice.slice(0, -4)}0000` }] }, YES)
    await until('the problem', async () => (await program.runtime.store.inArea('finance', (tx) => listTroubles(tx))).some(({ code }) => code === 'channel.button_changed'))
    const [trouble] = (await program.runtime.store.inArea('finance', (tx) => listTroubles(tx))).filter(({ code }) => code === 'channel.button_changed')
    expect(JSON.stringify(trouble)).not.toContain('hidden thing')
    expect(isOpen(await cardAt(mia))).toBe(true)
  })
})

describe('what a person decides about is still the same', () => {
  test('values that only the page shows to people are named by their sign, and the answer is given there', async () => {
    const role = newRole()
    const mia = await addPerson(program, 'Mia', { finance: [role] })
    const id = await askApproval(program, { role, input: { to: '[phone 1 bcdfg]' } })
    const usual = open(await look(mia, id))
    expect(usual.answers).toHaveLength(2)
    const shown = '[email 1 bcdfg]'
    const now = open(await look(mia, await askApproval(program, { run: await openRun(program), role, input: { to: shown } })))
    expect(now.answers).toEqual([])
    expect(now.card.notes.at(-1)).toBe(`Some values are not shown here, such as "${shown}". Read and answer this in the Console.`)
    expect(rowOf(now.card, 'to')).toBe(shown)
  })

  test('what was read for it is looked at once more only when somebody presses', async () => {
    const role = newRole()
    const mia = await addPerson(program, 'Mia', { finance: [role] })
    const run = await openRun(program)
    const receipt = await readBefore(program, run, { total: '800.00' })
    const id = await askApproval(program, { run, role, observationIds: [receipt] })
    const [usual, again] = [open(await look(mia, id)), open(await look(mia, id, { looksAgain: true }))]
    expect(usual.card.notes).toEqual(['This cannot be undone.'])
    // there is no such system here, so nobody can say whether it still holds
    expect(again.card.notes[0]).toMatch(/^Nobody could look whether this still holds/)
    expect(again.about).not.toBe(usual.about)
  })
})

describe('an area for tests', () => {
  test('every title says so, and where nothing says that the system is one for tests too, the card and the page say that it can happen for real', async () => {
    const withSystem = (test: string) => (text: string) => withChannels(text).replace('    features: [channels]\n', `$&    forTests: true\n    connections:\n      ledgerly: { kind: http, settings: { url: 'https://bank.acme.test', sign_in: none }${test} }\n`)
    const ours = await createInstallation((text) => text)
    try {
      const role = newRole()
      const start = (test: string) => ours.start({ parts: ({ channels, inbox }) => [channels, inbox], channels: { ...madeUpChannels({ finance: [['chat']] }), answers: ALL } }, ours.settings(withSystem(test)))
      const first = await start('')
      const mia = await addPerson(first, 'Mia', { finance: [role] })
      const id = await askApproval(first, { role, run: await openRun(first, { release: { id: await installedRelease(first), package: 'refund' } }) })
      const look = async ({ runtime }: Program, language: 'en' | 'de' = 'en') => open(await asksIn(() => runtime, () => ALL).look({ areaId: 'finance', channel: 'chat', personId: mia.id, about: 'approval', id, language, onlyName: false }, { looksAgain: false })).card
      const card = await look(first)
      expect(card.title).toBe('Test: Book the refund: EUR\u00A0800.00')
      expect(card.notes).toEqual(['This cannot be undone.', 'It comes from an area for tests, but nothing says that the system behind “ledgerly” is one for tests too. So it can happen for real.'])
      expect((await look(first, 'de')).notes.at(-1)).toBe('Es kommt aus einem Testbereich, aber nirgends steht, dass auch das System hinter „ledgerly“ eines für Tests ist. Es kann also in echt geschehen.')
      expect((await call(first, mia, 'GET', `${AREA}/approvals/${id}`)).body).toMatchObject({ realSystem: 'ledgerly' })

      // somebody outside would get it: that says more, and it stands there once
      const checks = [{ check: 'a test for real people', says: 'ask' as const, reason: realPeopleWords({ at: ['/to/0'], inPackage: false, answers: true, everybody: false }) }]
      const letter = await askApproval(first, { role, run: await openRun(first, { release: { id: await installedRelease(first), package: 'refund' } }), input: { to: ['anna@lampworld.com', 'mia@acme.test'] }, title: 'Send the letter', amount: null, limits: [], checks })
      const notes = async (language: 'en' | 'de') => open(await asksIn(() => first.runtime, () => ALL).look({ areaId: 'finance', channel: 'chat', personId: mia.id, about: 'approval', id: letter, language, onlyName: false }, { looksAgain: false })).card.notes
      expect(await notes('en')).toEqual(['This comes from an area for tests, but after a yes it goes out for real, to: anna@lampworld.com and whoever is answered.', 'This cannot be undone.'])
      expect(await notes('de')).toEqual(['Das kommt aus einem Testbereich, aber nach einem Ja geht es wirklich hinaus, an: anna@lampworld.com und die Person, der geantwortet wird.', 'Das lässt sich nicht rückgängig machen.'])
      await first.stop()

      // somebody has marked it
      const second = await start(', test: true')
      expect((await look(second)).notes).toEqual(['This cannot be undone.'])
      expect((await call(second, mia, 'GET', `${AREA}/approvals/${id}`)).body).not.toHaveProperty('realSystem')
    } finally {
      await ours.drop()
    }
  }, 30_000)

  test('of an area for real work nobody hears of it, whatever its connections say', async () => {
    const role = newRole()
    const mia = await addPerson(program, 'Mia', { finance: [role] })
    const { card } = open(await look(mia, await askApproval(program, { role })))
    expect(JSON.stringify(card)).not.toMatch(/Test: |for tests/)
  })
})

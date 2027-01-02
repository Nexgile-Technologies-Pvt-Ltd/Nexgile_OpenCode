/**
 * What an agent does and asks in the middle of a conversation (#1985), over HTTP: the example "helpdesk" in the whole program. Whether an
 * action may happen is tested in packages/agent-runtime/src/gateway, there also for the run of a conversation. Here stands what the person
 * sees of it, that the inbox and the conversation tell the same, and that a yes counts once, wherever it was given.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { systemClock } from '@nexgile/agent-runtime/clock'
import type { Clock, JsonObject } from '@nexgile/agent-runtime/contracts'
import type { Program } from '../program.ts'
import { addPerson } from './callers.ts'
import { asksFor, decide, helpdeskIn, HelpdeskWorld, Talker, type Took, withDamage, wordsOf } from './helpdesk.ts'
import { TalkWindow } from './talk-window.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

const world = new HelpdeskWorld()
let t: TestInstallation
let program: Program
let ahead = 0
/** Runs as that of the machine, and `ahead` of it. */
const clock: Clock = {
  now: () => new Date(Date.now() + ahead),
  async waitUntil(time, signal) {
    while (clock.now() < time) await systemClock.waitUntil(new Date(Math.min(time.getTime() - ahead, Date.now() + 100)), signal)
  },
}
let mia: Talker
let tom: Talker
let lena: Talker
let olga: Talker
/** Asks as an employee, and approves larger refunds as the finance lead. */
let nora: Talker
const windows = new Set<TalkWindow>()
let invoices = 100
let invoice: string
const DAY_MS = 86_400_000

beforeAll(async () => {
  t = await createInstallation(world.settings)
  program = await t.start({ fetch: world.fetch, clock })
  await helpdeskIn(program, withDamage())
  const talker = async (name: string, ...roles: string[]) => new Talker(() => program, await addPerson(program, name, { finance: roles }, { endsAt: new Date(Date.now() + 20 * DAY_MS) }))
  ;[mia, tom, lena, olga, nora] = await Promise.all([talker('Mia', 'employee'), talker('Tom', 'employee'), talker('Lena', 'finance-lead'), talker('Olga', 'operator'), talker('Nora', 'employee', 'finance-lead')])
})
afterAll(async () => {
  await t?.drop()
  await world.stop()
})
beforeEach(() => {
  world.script = () => 'Good morning.'
  world.refunds.length = 0
  world.isSilent = false
  // a refund for one invoice is booked once and never again, so each test has its own
  invoice = `INV-${++invoices}`
  world.invoices.set(invoice, { invoiceId: invoice, customerId: 'C-1', amount: '120.00', status: 'paid' })
})
afterEach(() => {
  for (const one of windows) one.close()
  windows.clear()
})

const read = (invoiceId: string) => ({ tool: 'get-invoice', input: { invoiceId } })
const book = (invoiceId: string, amount: string, tool = 'book-refund') => ({ tool, input: { invoiceId, amount } })
const large = (invoiceId: string, amount: string) => book(invoiceId, amount, 'book-large-refund')
const partsOf = ({ parts }: { parts: any[] }, kind: string): any[] => parts.filter((part) => part.kind === kind)
const booked = () => world.refunds.map(({ invoiceId, amount }) => [invoiceId, amount])

async function windowOn({ conversation }: Pick<Took, 'conversation'>, who = mia): Promise<TalkWindow> {
  const one = new TalkWindow(() => program, who.who, `/api/v1/areas/finance/conversations/${conversation}/events`)
  windows.add(one)
  expect(await one.open()).toBe(200)
  return one
}
/** What the answer waits for, as the window heard it last. */
const waitsFor = (page: TalkWindow, turn = 1) => page.events.findLast((event) => event.type === 'state' && event.turn === turn)?.asks ?? []
/** What a window shows of an answer: at each word that something has changed, it reads the message again. */
const now = async (who: Talker, { conversation, turn }: Took) => (await who.ask('GET', `/conversations/${conversation}/messages?after=${turn - 1}&limit=1`)).body.messages[1]

describe('an action', () => {
  test('of the person who talks: the card has what is booked, their yes counts once from two windows, and the answer goes on', async () => {
    world.script = ({ answers }) => [read(invoice), book(invoice, '120.00')][answers.length] ?? 'The refund is booked.'
    const took = await mia.begin(`Please pay ${invoice} back.`)
    const id = await asksFor(mia, took)
    const page = await windowOn(took)
    await until('the window knows whom it waits for', async () => waitsFor(page).length === 1)
    expect(waitsFor(page)).toEqual([{ kind: 'approval', id, role: 'employee', said: 0, isStandInAsked: false, isUnreached: false }])
    const waiting = await now(mia, took)
    expect(partsOf(waiting, 'tool')).toMatchObject([{ tool: { kind: 'read', id: 'get-invoice' }, state: 'read', ms: expect.any(Number) }, { tool: { kind: 'action', id: 'book-refund' }, title: 'Book a refund', state: 'works', id: null }])
    const [card] = partsOf(waiting, 'approval')
    expect(card).toMatchObject({ id, title: 'Book a refund', role: 'employee', effect: 'final', state: 'open', peopleNeeded: 1, decisions: [], you: { may: true, why: null, sees: 'shown' } })
    expect(card.call).toBe(partsOf(waiting, 'tool')[1].call)
    const { body: shown } = await mia.ask('GET', `/approvals/${id}`)
    // the agent works for her, and reads with the account of the application all the same
    expect(shown).toMatchObject({ values: 'shown', input: { invoiceId: invoice, amount: '120.00' }, seen: [{ source: { kind: 'read', id: 'get-invoice' }, values: 'shown', forPerson: null }] })

    const answers = await Promise.all([decide(mia, id, { answer: 'yes' }), decide(mia, id, { answer: 'yes' }), decide(mia, id, { answer: 'yes' })])
    expect(answers.map(({ body }) => body.outcome).sort()).toEqual(['late', 'late', 'taken'])
    const answer = await mia.answer(took)
    expect(wordsOf(answer)).toBe('The refund is booked.')
    // to the cent what stood on the card
    expect(booked()).toEqual([[shown.input.invoiceId, shown.input.amount]])
    expect(partsOf(answer, 'tool')).toMatchObject([{ state: 'read' }, { id: expect.any(String), state: 'done', ms: expect.any(Number), call: card.call }])
    expect(partsOf(answer, 'approval')).toMatchObject([{ id, state: 'used', decisions: [{ isMine: true, answer: 'yes' }], you: { may: false, why: 'closed' } }])
    expect(answer.later).toEqual([])
    // a yes much later, from a window that was left open
    expect((await decide(mia, id, { answer: 'yes' })).body.outcome).toBe('late')
    expect(world.refunds).toHaveLength(1)
  })

  test('that was done in another conversation is not done again, and the line of it says so', async () => {
    world.script = ({ answers }) => (answers.length === 0 ? book(invoice, '120.00') : 'It is booked.')
    const first = await mia.begin(`Please pay 120 back for ${invoice}.`)
    await decide(mia, await asksFor(mia, first), { answer: 'yes' })
    expect(partsOf(await mia.answer(first), 'tool')).toMatchObject([{ state: 'done', id: expect.any(String) }])
    const second = await tom.answer(await tom.begin(`Please pay 120 back for ${invoice}.`))
    expect(partsOf(second, 'approval')).toEqual([])
    expect(partsOf(second, 'tool')).toMatchObject([{ state: 'before', id: null, title: 'Book a refund' }])
    expect(booked()).toEqual([[invoice, '120.00']])
  })

  test('of somebody else: the conversation says who is asked and nothing that is not for its person, and hears of the answer within two seconds', async () => {
    world.script = ({ answers }) => (answers.length === 0 ? large(invoice, '600.00') : 'It is booked.')
    const took = await mia.begin(`Please pay 600 back for ${invoice}.`)
    const id = await asksFor(mia, took)
    const page = await windowOn(took)
    await until('the window knows whom it waits for', async () => waitsFor(page).length === 1)
    const waiting = await now(mia, took)
    expect(partsOf(waiting, 'approval')).toMatchObject([{ id, role: 'finance-lead', to: [], amount: null, you: { may: false, why: 'not_asked', sees: 'no_right' } }])
    // a time and an id can hold these three digits too
    expect(JSON.stringify(waiting).replace(/T[\d:.]+Z|[0-9a-f-]{32,}/g, '')).not.toContain('600')
    // her inbox has it too, and says the same
    expect((await decide(mia, id, { answer: 'yes' })).body).toMatchObject({ outcome: 'refused', problem: { code: 'not_asked' } })
    const at = performance.now()
    expect((await decide(lena, id, { answer: 'yes' })).body.outcome).toBe('taken')
    await until('the window knows that it goes on', async () => waitsFor(page).length === 0, 2_000)
    expect(performance.now() - at).toBeLessThan(2_000)
    expect(partsOf(await mia.answer(took), 'approval')).toMatchObject([{ state: 'used', decisions: [{ person: 'Lena', isMine: false, answer: 'yes' }] }])
    expect(booked()).toEqual([[invoice, '600.00']])
  })

  test('that wants a second person: whoever asked for it is not the one, whatever roles they have', async () => {
    world.script = ({ answers }) => (answers.length === 0 ? large(invoice, '700.00') : 'It is booked.')
    const took = await nora.begin(`Please pay 700 back for ${invoice}.`)
    const id = await asksFor(nora, took)
    expect(partsOf(await now(nora, took), 'approval')).toMatchObject([{ id, you: { may: false, why: 'own', sees: 'shown' } }])
    expect((await decide(nora, id, { answer: 'yes' })).body).toMatchObject({ outcome: 'refused', problem: { code: 'own' } })
    expect(world.refunds).toEqual([])
    expect((await decide(lena, id, { answer: 'yes' })).body.outcome).toBe('taken')
    await nora.answer(took)
    expect(booked()).toEqual([[invoice, '700.00']])
  })

  test('waits while the person goes on talking: what comes after it stands behind the later message, and the card keeps its values', async () => {
    world.script = ({ asked, answers }) => (asked.length > 1 ? 'We are open until six.' : answers.length === 0 ? { pieces: ['I ask you first.'], tool: book(invoice, '99.95') } : 'It is booked now.')
    const took = await mia.begin(`Please pay 99.95 back for ${invoice}.`)
    const id = await asksFor(mia, took)
    const before = (await mia.ask('GET', `/approvals/${id}`)).body
    const next = await mia.send(took, 'Take 5 euros, and how long are you open?')
    expect(wordsOf(await mia.answer(next))).toBe('We are open until six.')
    expect((await mia.ask('GET', `/approvals/${id}`)).body).toEqual(before)
    expect((await decide(mia, id, { answer: 'yes' })).body.outcome).toBe('taken')
    const answer = await mia.answer(took)
    const words = wordsOf(answer)!
    expect(words).toStartWith('I ask you first.')
    expect(words).toEndWith('It is booked now.')
    // the card stands between what was said before it was asked and what came after
    expect(partsOf(answer, 'approval')).toMatchObject([{ id, from: 'I ask you first.'.length }])
    expect(answer.later).toEqual([{ from: 'I ask you first.'.length, after: next.turn }])
    expect(booked()).toEqual([[invoice, '99.95']])
    // in the file, too, it stands where the person reads it
    const { body: file } = await mia.ask('GET', `/conversations/${took.conversation}/export?format=markdown`)
    const places = ['I ask you first.', 'how long are you open', 'We are open until six.', 'It is booked now.'].map((text) => (file as string).indexOf(text))
    expect(places).toEqual([...places].sort((a, b) => a - b))
    expect(places).not.toContain(-1)
  })

  test('goes on waiting when the person stops what is being written, and is withdrawn when they stop its own answer', async () => {
    const shown = Promise.withResolvers<void>()
    world.script = ({ asked, answers }) => (asked.length > 1 ? { pieces: ['We are open', () => (shown.resolve(), Bun.sleep(3000)), ' until six.'] } : answers.length === 0 ? book(invoice, '700.00', 'book-large-refund') : 'It is booked.')
    const took = await mia.begin(`Please pay 700 back for ${invoice}.`)
    const id = await asksFor(mia, took)
    const next = await mia.send(took, 'How long are you open?')
    await shown.promise
    expect((await mia.ask('POST', `/conversations/${took.conversation}/stop`, {})).body).toEqual({ turns: [next.turn] })
    expect((await mia.answer(next)).state).toBe('stopped')
    expect((await mia.ask('POST', `/conversations/${took.conversation}/stop`, {})).body).toEqual({ turns: [] })
    expect((await lena.ask('GET', `/approvals/${id}`)).body.state).toBe('open')

    expect((await mia.ask('POST', `/conversations/${took.conversation}/stop`, { turn: took.turn })).body).toEqual({ turns: [took.turn] })
    await until('nobody is asked any more', async () => (await lena.ask('GET', `/approvals/${id}`)).body.state === 'withdrawn')
    expect((await decide(lena, id, { answer: 'yes' })).body.outcome).not.toBe('taken')
    expect(partsOf(await mia.answer(took), 'approval')).toMatchObject([{ id, state: 'withdrawn' }])
    expect(booked()).toEqual([])
  })

  test('that nobody has approved in time, while the window was closed, is over, and the answer says it', async () => {
    world.script = ({ answers }) => (answers.length === 0 ? book(invoice, '10.00') : `Nothing is booked. ${answers[0]!.includes('said no') ? '' : 'Nobody has answered.'}`)
    const took = await mia.begin(`Please pay 10 back for ${invoice}.`)
    const id = await asksFor(mia, took)
    // the stand-in is asked after a day, and a day later it is over
    ahead += 1.1 * DAY_MS
    await until('the stand-in is asked', async () => partsOf(await now(mia, took), 'approval')[0].standIn === 'finance-lead', 30_000)
    ahead += 1.1 * DAY_MS
    const answer = await mia.answer(took, ['answered'], 30_000)
    expect(wordsOf(answer)).toBe('Nothing is booked. Nobody has answered.')
    expect(partsOf(answer, 'approval')).toMatchObject([{ id, state: 'over', endedAt: expect.any(String), you: { may: false, why: 'closed' } }])
    expect(world.refunds).toEqual([])
  })

  test('of which nobody knows what became of it says so, and nobody can let it happen a second time', async () => {
    world.isSilent = true
    world.script = ({ answers }) => (answers.length === 0 ? book(invoice, '20.00') : 'It is booked.')
    const took = await mia.begin(`Please pay 20 back for ${invoice}.`)
    expect((await decide(mia, await asksFor(mia, took), { answer: 'yes' })).body.outcome).toBe('taken')
    const stateNow = async () => partsOf(await now(mia, took), 'tool')[0].state
    await until('the conversation says that it is on its way', async () => (await stateNow()) === 'sent')
    // the program looks for some minutes whether it was booked
    await until('the conversation says that nobody knows', async () => {
      ahead += 30_000
      await Bun.sleep(200)
      return (await stateNow()) === 'unknown'
    }, 40_000)
    const answer = await mia.answer(took, ['failed', 'waits'])
    expect(answer).toMatchObject({ state: 'failed', problem: { code: 'result_unknown' }, canTryAgain: false })
    expect((await decide(mia, partsOf(answer, 'approval')[0].id, { answer: 'yes' })).body.outcome).toBe('late')
    expect(world.refunds).toHaveLength(1)
  })
})

describe('a question', () => {
  const damage = (invoiceId: string) => ({ tool: 'damage', input: { invoiceId } })
  const answerTo = (who: Talker, id: string, answer: JsonObject) => who.ask('POST', `/questions/${id}/answer`, { answer })

  test('two at once with their forms: the second is answered first, one in the conversation and one in the inbox of somebody else, and each is heard at once', async () => {
    world.script = ({ answers }) => (answers.length === 0 ? { tools: [damage(invoice), damage('INV-1')] } : `I have read: ${answers.map((one) => /dented|broken/.exec(one)?.[0]).sort().join(', ')}.`)
    const took = await mia.begin('Both parcels came damaged.')
    const page = await windowOn(took)
    await until('both are asked', async () => waitsFor(page).length === 2)
    const asked = partsOf(await now(mia, took), 'question')
    expect(asked).toMatchObject([1, 2].map(() => ({ title: 'Is the parcel damaged?', role: 'employee', state: 'open', about: null, answeredBy: null, you: { may: true, why: null, sees: 'shown' } })))
    const { body: form } = await mia.ask('GET', `/questions/${asked[1].id}`)
    expect(form).toMatchObject({ values: 'shown', title: 'Is the parcel damaged?', form: { properties: { seen: { enum: ['whole', 'dented', 'broken'] }, lost: { format: 'decimal' }, words: { type: 'string' } }, required: ['seen'] } })
    // what the form does not have is no answer
    expect((await answerTo(mia, asked[1].id, { seen: 'eaten' })).body).toMatchObject({ outcome: 'refused' })
    expect((await answerTo(mia, asked[1].id, { seen: 'broken', lost: '12.50' })).body.outcome).toBe('taken')
    await until('one is left', async () => waitsFor(page).length === 1, 2_000)
    expect(partsOf(await now(mia, took), 'question').map(({ state, answeredBy }) => [state, answeredBy])).toEqual([['open', null], ['answered', 'Mia']])
    // it is in the inbox of everybody who has the role
    expect(JSON.stringify((await tom.ask('GET', '/inbox')).body)).toContain(asked[0].id)
    expect((await answerTo(tom, asked[0].id, { seen: 'dented' })).body.outcome).toBe('taken')
    await until('none is left', async () => waitsFor(page).length === 0, 2_000)
    const answer = await mia.answer(took)
    expect(wordsOf(answer)).toBe('I have read: broken, dented.')
    expect(partsOf(answer, 'question').map(({ state, answeredBy }) => [state, answeredBy])).toEqual([['answered', 'Tom'], ['answered', 'Mia']])
    expect((await answerTo(mia, asked[0].id, { seen: 'whole' })).body.outcome).toBe('late')
  })
})

describe('what a tool has read', () => {
  const toolOf = (who: Talker, { conversation }: Took, tool: string) => who.ask('GET', `/conversations/${conversation}/tools/${tool}`)

  test('is told to the person: what it asked, and the data only to whom may see it in a run; and to nobody else', async () => {
    world.script = ({ answers }) => [read(invoice), { tool: 'find-rules', input: { question: 'How long may something be sent back?' } }, book(invoice, '15.00')][answers.length] ?? 'It is booked.'
    const took = await mia.begin('May I send it back?')
    await decide(mia, await asksFor(mia, took), { answer: 'yes' })
    const [looked, rules, refund] = partsOf(await mia.answer(took), 'tool')
    const { body: asked } = await toolOf(mia, took, looked.id)
    expect(asked).toMatchObject({ id: looked.id, title: looked.title, tool: { kind: 'read', id: 'get-invoice' }, values: 'no_right', question: { invoiceId: invoice }, data: null, documents: [] })
    const { body: found } = await toolOf(mia, took, rules.id)
    expect(found.question).toEqual({ question: 'How long may something be sent back?' })
    expect(found.documents.length).toBeGreaterThan(0)
    expect(found.documents[0]).toMatchObject({ title: expect.any(String), version: expect.any(String), isUsed: true })
    expect((await toolOf(mia, took, refund.id)).body).toMatchObject({ tool: { kind: 'action', id: 'book-refund' }, values: 'no_right', question: null, data: null })
    // the conversation of somebody else is not there, whoever asks: an operator looks into the run
    for (const who of [tom, olga]) expect((await toolOf(who, took, looked.id)).status).toBe(404)
    // neither is a tool of another conversation, or one that never was
    const other = await mia.begin('Good morning')
    await mia.answer(other)
    for (const tool of [looked.id, refund.id, 'nothing', took.run]) expect((await toolOf(mia, other, tool)).status).toBe(404)
  })

  test('is shown whole to a person who looks after the area and talks with the agent', async () => {
    const ada = new Talker(() => program, await addPerson(program, 'Ada', { finance: ['employee', 'auditor'] }, { endsAt: new Date(Date.now() + 20 * DAY_MS) }))
    world.script = ({ answers }) => (answers.length === 0 ? read(invoice) : 'It is paid.')
    const took = await ada.begin(`Is ${invoice} paid?`)
    const [looked] = partsOf(await ada.answer(took), 'tool')
    const { body } = await toolOf(ada, took, looked.id)
    expect(body).toMatchObject({ values: 'shown', data: { invoiceId: invoice, amount: '120.00', status: 'paid' } })
    expect(body.fields.forms).toMatchObject({ amount: { format: 'decimal', currency: 'EUR' } })
  })
})

test('whoever talks gets the email that something waits only when they do not answer for ten minutes, and so do the others while that answer is enough; whoever has to answer instead gets it at once', async () => {
  world.script = ({ answers }) => (answers.length === 0 ? book(invoice, '30.00') : 'It is booked.')
  const took = await mia.begin(`Please pay 30 back for ${invoice}.`)
  const id = await asksFor(mia, took)
  const mailsOf = async (about: string) => new Map(((await t.owner`select person_id as person, next_at > ${new Date(clock.now().getTime() + 5 * 60_000)} as "isLater" from notices where about_id = ${about}`) as Array<{ person: string; isLater: boolean }>).map(({ person, isLater }) => [person, isLater]))
  const mails = await mailsOf(id)
  expect([mia, tom].map(({ who }) => mails.get(who.id))).toEqual([true, true])
  await decide(mia, id, { answer: 'yes' })
  await mia.answer(took)

  world.script = ({ answers }) => (answers.length === 0 ? large(invoice, '600.00') : 'It is not booked.')
  const other = await mia.begin(`Please pay 600 back for ${invoice}.`)
  const theirs = await asksFor(mia, other)
  expect((await mailsOf(theirs)).get(lena.who.id)).toBe(false)
  await decide(lena, theirs, { answer: 'no', reason: 'Too much' })
  await mia.answer(other)
})

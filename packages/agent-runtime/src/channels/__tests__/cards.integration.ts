/** Approvals and questions as cards in a chat program (CHN-5): one answer counts wherever it is given, and no card says what does not hold any more. */
import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import type { ApprovalRequest, QuestionRequest } from '../../contracts/index.ts'
import { InboxClockwork, type Mail } from '../../people/index.ts'
import { HOUR, MINUTE, reasonQuestion, refundRequest } from '../../people/__tests__/world.ts'
import { dayAfter } from '../../ledger/index.ts'
import { deleteOldChannelRows, endAbsence, sayAway, setAskingChannels, setChannels, todayOf } from '../../store/index.ts'
import type { AskCard, ChannelEvent, Message } from '../../chat/index.ts'
import { CARDS_MS, MOST_CARDS } from '../cards.ts'
import type { ChannelDesk } from '../desk.ts'
import type { MadeUpChannel, Sent } from '../testing/index.ts'
import { AsksOfWorld } from './asks.ts'
import { channelWorld, type ChannelWorld } from './world.ts'

let w: ChannelWorld
let asks: AsksOfWorld
let desk: ChannelDesk
let clockwork: InboxClockwork
const mails: Mail[] = []
beforeAll(async () => {
  w = await channelWorld()
  clockwork = new InboxClockwork({ ...w.deps, clock: { now: w.clock.now, waitUntil: () => Bun.sleep(5) } }, { mail: { address: 'https://agents.acme.test', mailer: { send: (mail) => Promise.resolve(void mails.push(mail)), check: () => Promise.resolve(), close: () => Promise.resolve() } } })
})
afterAll(() => w?.drop())
beforeEach(async () => {
  for (const table of ['absences', 'channel_cards', 'channel_messages', 'channel_events', 'channel_people', 'decisions', 'notices', 'questions', 'approvals', 'troubles']) await w.sql.unsafe(`delete from ${table}`)
  for (const chat of [w.chat, w.other]) Object.assign(chat, { sent: [], delayMs: 0, takesCards: true }), chat.faults.splice(0), chat.without.clear()
  mails.splice(0)
  asks = new AsksOfWorld(w.t.store, w.approvals, w.questions)
  desk = w.newDesk({ asks })
  await setAsking(['chat', 'other'])
  w.clock.forward(HOUR)
})

/** Everything that is due, also the changes of messages: each message takes one a second. */
async function rounds(by: ChannelDesk = desk): Promise<void> {
  await by.round()
  w.clock.forward(1500)
  await by.round()
}
function setAsking(kinds: string[]): Promise<void> {
  asks.allows = ({ channel }) => kinds.includes(channel)
  return w.t.store.inArea('finance', (tx) => setAskingChannels(tx, kinds, w.clock.now()))
}
/** This person has shown who they are, a while ago. */
async function linked(person: string, on: MadeUpChannel = w.chat, language: 'en' | 'de' | null = null): Promise<void> {
  await w.sql`insert into channel_people (area_id, id, kind, outside_id, name, private_place, person_id, linked_at, first_at, last_at, language)
    values ('finance', ${`${on.kind}-${person}`}, ${on.kind}, ${`T1/${person}`}, ${person}, ${`dm:T1/${person}`}, ${person}, now(), now(), now(), ${language})`
}
let count = 0
async function asked(change: Partial<ApprovalRequest> = {}): Promise<string> {
  const request = refundRequest(w, await w.newRun(), { requestKey: `refund/${(count += 1)}`, ...change })
  return (await w.approvals.ask(request)).approvalId
}
const asksWhy = async (change: Partial<QuestionRequest> = {}): Promise<string> =>
  (await w.questions.ask(reasonQuestion(w, await w.newRun(), { requestKey: `why/${(count += 1)}`, form: { type: 'object', properties: { reason: { type: 'string', minLength: 3 } }, required: ['reason'] }, ...change }))).questionId
const at = (person: string, on: MadeUpChannel = w.chat): Sent[] => on.sent.filter(({ place }) => place === `dm:T1/${person}`)
const last = (person: string, on: MadeUpChannel = w.chat): Message => at(person, on).at(-1)!.message
const choices = ({ buttons = [] }: Message): string[] => buttons.flatMap((button) => ('choice' in button ? [button.choice] : []))
const cardOf = (message: Message): AskCard => message.card!
const button = (message: Message, label = 'Yes, once'): string => (message.buttons!.find((one) => one.label === label) as { choice: string }).choice
/** Somebody presses what they have before them. */
async function press(person: string, choice: string, { on = w.chat, fields = {}, by = desk, more = {} }: { on?: MadeUpChannel; fields?: Record<string, string>; by?: ChannelDesk; more?: Partial<ChannelEvent> } = {}): Promise<void> {
  const taken = await by.take('finance', on.kind, on.event({ key: `p${(count += 1)}`, person: { id: `T1/${person}`, name: person }, choice, fields, ...more }))
  expect(taken.kind).toBe('kept')
}
const state = async (id: string): Promise<string> => (await w.approvals.get('finance', id))!.state
const cards = async (id: string): Promise<Array<{ who: string; state: string; result: string | null }>> => [...(await w.sql`select channel_person_id as who, state, result from channel_cards where about_id = ${id} order by who`)]
const troubles = async (): Promise<Array<{ code: string; about: object }>> => [...(await w.sql`select code, about from troubles where code like 'channel.%' order by code`)]

describe('who gets a card', () => {
  test('everybody who is asked and linked, in each of their chat programs, in the chat with them alone; nobody else', async () => {
    for (const person of ['ada', 'sam', 'nils', 'cora']) await linked(person)
    await linked('ada', w.other, 'de')
    const id = await asked()
    await rounds()
    expect((await cards(id)).map(({ who }) => who)).toEqual(['chat-ada', 'other-ada'])
    const { message, place } = at('ada')[0]!
    expect(place).toBe('dm:T1/ada')
    expect(message.card).toEqual({ title: 'Book a refund of 800.00 EUR for invoice INV-4711', asked: 'finance-lead is asked', rows: [{ name: 'Amount', value: 'EUR 800.00' }], notes: [], fields: [{ name: 'why', kind: 'text', label: 'Why?', longest: 2000 }] })
    const signed = expect.stringMatching(/^card:[\w-]{36}:1:(?:yes|no):[0-9a-f]{64}$/)
    expect(message.buttons).toEqual([{ label: 'Yes, once', choice: signed, isMain: true }, { label: 'No', choice: signed }, { label: 'Open in the Console', link: `https://agents.acme.test/areas/finance/inbox/${id}` }])
    // for the notice of the chat program, and for one that shows no card
    expect(message.text).toContain('Amount: EUR 800\\.00')
    expect(cardOf(last('ada', w.other)).notes).toEqual(['Auf Deutsch.'])
    // sam has started the run, nils has no role, and cora is only the stand-in
    for (const person of ['sam', 'nils', 'cora']) expect(at(person)).toEqual([])
    // nothing of it lies in the database once it is sent
    expect(await w.sql`select 1 from channel_messages where content is not null`).toHaveLength(0)
  })

  test('nobody where the settings let nobody answer, where the chat program takes no cards, and without asks', async () => {
    await linked('ada')
    await setAsking(['other'])
    const id = await asked()
    await rounds()
    expect(await cards(id)).toEqual([])
    await setAsking(['chat'])
    // it waits already, so it comes now
    w.chat.takesCards = false
    await rounds()
    expect(await cards(id)).toEqual([{ who: 'chat-ada', state: 'closed', result: 'not_asked' }])
    expect(at('ada')).toEqual([])
    await w.newDesk().round()
    expect(at('ada')).toEqual([])
  })

  test('what waits already comes once somebody has shown who they are, and once the settings let them answer; never twice', async () => {
    const [open, over] = [await asked(), await asked()]
    await w.approvals.decide({ areaId: 'finance', approvalId: over, person: 'ben', answer: 'no', reason: 'no' })
    w.desk = desk
    await w.link('ada', { person: { id: 'T1/ada', name: 'Ada' } })
    await rounds()
    expect(at('ada').filter(({ message }) => message.card).map(({ message }) => message.buttons!.at(-1))).toEqual([{ label: 'Open in the Console', link: expect.stringContaining(open) }])
    await setAsking([])
    await rounds()
    expect(last('ada')).toEqual({ text: 'This cannot be answered here any more. It still waits for you in the Console.', buttons: [{ label: 'Open in the Console', link: `https://agents.acme.test/areas/finance/inbox/${open}` }], isOnlyThere: true })
    await setAsking(['chat'])
    await rounds()
    await setAsking(['chat'])
    await rounds()
    const now = at('ada').filter(({ message }) => message.card)
    expect(now).toHaveLength(1)
    expect(choices(now[0]!.message)).toHaveLength(2)
  })

  test('whoever has it before them gets no email about it, and everybody else does', async () => {
    await linked('ada')
    const id = await asked()
    // a card is on its way: the email waits for it
    await clockwork.round()
    expect(mails.map(({ to }) => to)).toEqual(['ben@acme.test'])
    await rounds()
    w.clock.forward(3 * MINUTE)
    await clockwork.round()
    expect(mails).toHaveLength(1)
    expect([...(await w.sql`select person_id, result from notices where about_id = ${id} order by person_id`)]).toEqual([{ person_id: 'ada', result: 'in_chat' }, { person_id: 'ben', result: 'sent' }])
    // the reminder is a card of its own, and the first one says where it stands
    w.clock.forward(25 * HOUR)
    await clockwork.round()
    await rounds()
    expect(at('ada').map(({ message }) => choices(message).length)).toEqual([0, 2])
    expect(at('ada')[0]!.message.text).toBe('This stands further down now.')
  })

  test('a card that does not come is an email after two minutes: the chat program is away, or lets the bot begin no chat', async () => {
    await linked('ada')
    await linked('ben')
    w.chat.without.add('dm:T1/ben')
    const id = await asked()
    w.chat.faults.push('away', 'away', 'away', 'away', 'away', 'away')
    await rounds()
    await clockwork.round()
    // nothing can come to ben, and that of ada may still come
    expect(mails.map(({ to }) => to)).toEqual(['ben@acme.test'])
    w.clock.forward(2 * MINUTE + 1)
    await clockwork.round()
    expect(mails.map(({ to }) => to)).toEqual(['ben@acme.test', 'ada@acme.test'])
    expect(mails.every(({ text }) => text.includes(id))).toBe(true)
  })

  test(`${MOST_CARDS} in ten minutes, and then one sentence that leads to the Console; the others are emails`, async () => {
    await linked('ada')
    for (let n = 0; n < MOST_CARDS + 10; n++) await asked()
    await rounds()
    const all = at('ada')
    // eight are made at the same moment
    const { length } = all.filter(({ message }) => message.card)
    expect(length).toBeGreaterThanOrEqual(MOST_CARDS)
    expect(length).toBeLessThan(MOST_CARDS + 8)
    expect(all.filter(({ message }) => !message.card)).toHaveLength(1)
    await clockwork.round()
    expect(mails.filter(({ to }) => to === 'ada@acme.test')).toHaveLength(1)
    w.clock.forward(CARDS_MS + 1)
    await asked()
    await rounds()
    expect(at('ada').filter(({ message }) => message.card)).toHaveLength(length + 1)
  })
})

describe('somebody is away', () => {
  const says = (firstDay: string | null, lastDay: string) => w.t.store.inArea('finance', (tx) => sayAway(tx, { personId: 'ada', firstDay, lastDay, by: 'ada', at: w.clock.now() }))
  const today = (): Promise<string> => w.t.store.inArea('finance', (tx) => todayOf(tx, w.clock.now()))

  test('no card comes while they are away; on their return one for what still waits, and no email beside it', async () => {
    await linked('ada')
    await says(null, dayAfter(await today(), 2))
    const [done, waits] = [await asked(), await asked()]
    for (let hour = 0; hour < 3; hour++) {
      await rounds()
      await clockwork.round()
      w.clock.forward(HOUR)
    }
    expect([at('ada'), mails.filter(({ to }) => to.startsWith('ada'))]).toEqual([[], []])
    await w.approvals.decide({ areaId: 'finance', approvalId: done, person: 'ben', answer: 'yes', reason: null })
    await w.t.store.inArea('finance', (tx) => endAbsence(tx, 'ada', w.clock.now()))
    await clockwork.round()
    await rounds()
    await clockwork.round()
    expect(at('ada').map(({ message }) => message.buttons?.at(-1))).toEqual([{ label: 'Open in the Console', link: `https://agents.acme.test/areas/finance/inbox/${waits}` }])
    expect(mails.filter(({ to }) => to.startsWith('ada'))).toEqual([])
    expect((await cards(done)).map(({ state }) => state)).toEqual(['closed'])
    await press('ada', button(last('ada')))
    await rounds()
    expect(await state(waits)).toBe('given')
  })

  test('the last day ends by itself: the emails wait for the card, in whatever order the programs look', async () => {
    await linked('ada')
    await says(null, await today())
    await asked()
    await rounds()
    expect(at('ada')).toEqual([])
    w.clock.forward(24 * HOUR)
    // nobody has looked yet who is here again: the chat program and the emails wait for that
    await rounds()
    expect(at('ada')).toEqual([])
    await clockwork.round()
    await rounds()
    await clockwork.round()
    expect([at('ada').length, mails.filter(({ to }) => to.startsWith('ada')).length]).toEqual([1, 0])
  })

  test('a card that is there already still says what has become of it, and its button works', async () => {
    await linked('ada')
    const [first, second] = [await asked(), await asked()]
    await rounds()
    expect(at('ada')).toHaveLength(2)
    await says(null, dayAfter(await today(), 2))
    await w.approvals.decide({ areaId: 'finance', approvalId: first, person: 'ben', answer: 'yes', reason: null })
    await rounds()
    expect(at('ada').map(({ message }) => cardOf(message).text).toSorted()).toEqual(['Ben said yes', undefined])
    await press('ada', button(at('ada').find(({ message }) => choices(message).length > 0)!.message))
    await rounds()
    expect(await state(second)).toBe('given')
  })
})

describe('an answer', () => {
  test('a yes with a reason: it is given, the run is told, and the record says who, where, when and what they saw', async () => {
    for (const person of ['ada', 'ben']) await linked(person)
    const id = await asked()
    await rounds()
    const [saw, now] = [JSON.stringify(cardOf(last('ada'))), w.clock.now().toISOString()]
    await press('ada', button(last('ada')), { fields: { why: ' It is right. ' } })
    await rounds()
    expect(await state(id)).toBe('given')
    expect(w.engine.told.filter(({ name }) => name === `approval:${id}`)).toHaveLength(1)
    const [{ run_id: runId }] = await w.sql`select run_id from approvals where id = ${id}`
    const events = await w.events(runId)
    expect(events.find(({ type }) => type === 'approval.said')).toMatchObject({ actor: { kind: 'person', id: 'ada' }, details: { answer: 'yes', reason: 'It is right.', channel: 'chat', saw } })
    expect(events.find(({ type }) => type === 'approval.decided')!.details).toMatchObject({ result: 'given', people: ['ada'], saw, decisions: [{ person: 'ada', at: now }] })
    expect([...(await w.sql`select channel, saw, reason from decisions where approval_id = ${id}`)]).toEqual([{ channel: 'chat', saw, reason: 'It is right.' }])
    // both cards say it, and nobody can press there any more
    for (const person of ['ada', 'ben']) {
      expect(at(person)).toHaveLength(1)
      expect(last(person)).toMatchObject({ card: { text: 'Ada said yes', fields: [] }, buttons: [{ label: 'Open in the Console' }] })
    }
    expect((await cards(id)).map(({ state: now, result }) => [now, result])).toEqual([['closed', 'over'], ['closed', 'over']])
  })

  test('in the Console: the cards change too, also for one that takes the approval back, and a deadline', async () => {
    await linked('ada')
    const [given, back, late] = [await asked(), await asked(), await asked()]
    await rounds()
    const old = at('ada').map(({ message }) => button(message))
    await w.approvals.decide({ areaId: 'finance', approvalId: given, person: 'ben', answer: 'no', reason: 'It was paid before.' })
    await w.approvals.withdraw('finance', (await w.approvals.get('finance', back))!.request.scope.runId, 'The case is closed.')
    await rounds()
    const now = at('ada').map(({ message }) => cardOf(message).text)
    expect(now.toSorted()).toEqual(['Ben said no', 'It is withdrawn', undefined])
    // its end comes while the card is there, and no round has been there yet
    w.clock.forward(49 * HOUR)
    await clockwork.round()
    w.clock.forward(48 * HOUR)
    await press('ada', old[now.indexOf(undefined)]!)
    await rounds()
    expect(await state(late)).not.toBe('given')
    await clockwork.round()
    await rounds()
    expect(await state(late)).toBe('over')
    expect(at('ada').every(({ message }) => choices(message).length === 0)).toBe(true)
  })

  test('whoever is second is told who was first, with an old button too', async () => {
    for (const person of ['ada', 'ben']) await linked(person)
    const id = await asked()
    await rounds()
    const [adas, bens] = [button(last('ada')), button(last('ben'), 'No')]
    // the card cannot be changed: the chat program takes the event and nothing else
    w.chat.faults.push(...Array.from({ length: 30 }, () => 'away' as const))
    await press('ada', adas)
    await rounds()
    expect(await state(id)).toBe('given')
    expect(choices(last('ben'))).toHaveLength(2)
    w.chat.faults.splice(0)
    await press('ben', bens)
    w.clock.forward(HOUR)
    await rounds()
    expect(at('ben').map(({ message }) => message.text)).toContainEqual(expect.stringContaining('Ada said yes'))
    expect(at('ben').at(-1)!.message.text).toMatch(/Ada said yes/)
    expect(await w.sql`select 1 from decisions where approval_id = ${id}`).toHaveLength(1)
    // pressed again by the one who was first: it is done, and nobody needs a sentence about it
    const before = at('ada').length
    await press('ada', adas)
    await rounds()
    expect(at('ada')).toHaveLength(before)
  })

  test('two people are needed: the first one sees that they have said yes, and the second one makes it hold', async () => {
    for (const person of ['ada', 'ben']) await linked(person)
    const id = await asked({ twoPeople: true })
    await rounds()
    const adas = button(last('ada'))
    await press('ada', adas)
    await press('ada', adas)
    await rounds()
    expect(await state(id)).toBe('open')
    expect(cardOf(last('ada'))).toMatchObject({ notes: ['You have said yes.'], fields: [] })
    expect(choices(last('ada'))).toEqual([])
    expect(await w.sql`select 1 from decisions where approval_id = ${id}`).toHaveLength(1)
    await press('ben', button(last('ben')))
    await rounds()
    expect(await state(id)).toBe('given')
    expect(cardOf(last('ada')).text).toBe('Ben said yes')
  })

  test('the data behind it is another one: nothing is decided, the card says what is different, and the next yes is about that', async () => {
    await linked('ada')
    const id = await asked()
    await rounds()
    const old = button(last('ada'))
    asks.dataNow.set(id, 'The invoice is 700.00 now')
    await press('ada', old, { fields: { why: 'What I have typed' } })
    await rounds()
    expect(await state(id)).toBe('open')
    const card = cardOf(last('ada'))
    expect(card.rows.at(-1)).toEqual({ name: 'Different now', value: 'The invoice is 700.00 now' })
    expect(card.problem).toBe('Something about this has changed since you saw it, so nothing was done. Look at it, and answer once more.')
    expect(card.fields[0]).toMatchObject({ value: 'What I have typed' })
    expect(at('ada')).toHaveLength(1)
    // the button of before does nothing any more
    await press('ada', old)
    await rounds()
    expect(await state(id)).toBe('open')
    await press('ada', button(last('ada')))
    await rounds()
    expect(await state(id)).toBe('given')
    const [{ saw }] = await w.sql`select saw from decisions where approval_id = ${id}`
    expect(saw).toContain('700.00')
    // a no needs no look at the business system
    const no = await asked()
    await rounds()
    asks.looks.splice(0)
    await press('ada', button(last('ada'), 'No'))
    await rounds()
    // without a reason, the others cannot go on
    expect(cardOf(last('ada')).problem).toBe('Not taken: reason_missing')
    await press('ada', button(last('ada'), 'No'), { fields: { why: 'It was paid before.' } })
    await rounds()
    expect(asks.looks.filter((one) => one.id === no && one.looksAgain)).toEqual([])
    expect(await state(no)).toBe('refused')
  })

  test('a question with a field: what is not taken says why with the words still there, and the answer goes to the run', async () => {
    for (const person of ['sam', 'ada']) await linked(person)
    const id = await asksWhy()
    await rounds()
    expect(at('ada')).toEqual([])
    await press('sam', button(last('sam'), 'Send'), { fields: { reason: 'x' } })
    await rounds()
    expect(cardOf(last('sam'))).toMatchObject({ problem: 'Not taken: answer_refused', fields: [{ name: 'reason', value: 'x' }] })
    await press('sam', button(last('sam'), 'Send'), { fields: { reason: 'It was broken' } })
    await rounds()
    expect(cardOf(last('sam')).text).toBe('Sam has answered')
    const [row] = await w.sql`select q.state, d.channel, d.saw from questions q join decisions d on d.question_id = q.id where q.id = ${id}`
    expect(row).toMatchObject({ state: 'answered', channel: 'chat', saw: expect.stringContaining('What do you know?') })
    const [{ run_id: runId }] = await w.sql`select run_id from questions where id = ${id}`
    expect((await w.events(runId)).find(({ type }) => type === 'question.answered')).toMatchObject({ details: { channel: 'chat' } })
  })
})

describe('who may', () => {
  test('a role that is taken away and given, and a stand-in who is asked while the card is there', async () => {
    for (const person of ['ada', 'ben', 'cora']) await linked(person)
    const id = await asked()
    await clockwork.round()
    await rounds()
    const adas = button(last('ada'))
    await w.take('ada', 'finance-lead')
    await w.give('ada', 'support')
    try {
      await clockwork.round()
      await rounds()
      expect(last('ada').text).toBe('This does not wait for you any more.')
      await press('ada', adas)
      await rounds()
      expect(await state(id)).toBe('open')
      await w.give('ada', 'finance-lead')
      w.clock.forward(MINUTE)
      await clockwork.round()
      await rounds()
      expect(choices(at('ada').find(({ message }) => message.card)!.message)).toHaveLength(2)
    } finally {
      await w.give('ada', 'finance-lead')
      await w.take('ada', 'support')
    }
    expect(at('cora')).toEqual([])
    w.clock.forward(49 * HOUR)
    await clockwork.round()
    await rounds()
    await press('cora', button(last('cora')))
    await rounds()
    expect(await state(id)).toBe('given')
    for (const person of ['ada', 'ben']) expect(at(person).filter(({ message }) => choices(message).length > 0)).toEqual([])
  })

  test('somebody without any role left, and somebody who has ended the link: their old button does nothing', async () => {
    await linked('ada')
    const id = await asked()
    await rounds()
    const adas = button(last('ada'))
    await w.take('ada', 'finance-lead')
    try {
      await press('ada', adas)
      await rounds()
      expect(await state(id)).toBe('open')
    } finally {
      await w.give('ada', 'finance-lead')
    }
    await desk.links.undo('finance', 'chat-ada', 'ada')
    await rounds()
    expect(choices(at('ada')[0]!.message)).toEqual([])
    await press('ada', adas)
    await rounds()
    expect(await state(id)).toBe('open')
  })

  test('another person has the same account later: the card of before is not theirs', async () => {
    await linked('ada')
    const id = await asked()
    await rounds()
    const adas = button(last('ada'))
    await w.sql`update channel_people set person_id = 'ben' where id = 'chat-ada'`
    await press('ada', adas)
    await rounds()
    expect(await state(id)).toBe('open')
    expect(await troubles()).toEqual([{ code: 'channel.button_changed', about: { channel: 'chat', reason: 'person', link: 'chat-ada' } }])
  })

  test('the settings let nobody answer there any more: the card goes, and its button does nothing', async () => {
    await linked('ada')
    const id = await asked()
    await rounds()
    const adas = button(last('ada'))
    asks.allows = () => false
    await press('ada', adas)
    await rounds()
    expect(await state(id)).toBe('open')
    expect(last('ada').text).toBe('This cannot be answered here any more. It still waits for you in the Console.')
  })

  test('a card that goes while somebody is still asked is an email after all: other settings, no link any more, no chat program any more; and nobody gets one for nothing', async () => {
    const results = async (id: string): Promise<string[]> => [...(await w.sql`select result from notices where about_id = ${id} and person_id = 'ada' order by created_at`)].map(({ result }) => result)
    const hadCard = async (): Promise<string> => {
      const id = await asked()
      await rounds()
      await clockwork.round()
      expect(await results(id)).toEqual(['in_chat'])
      mails.splice(0)
      w.clock.forward(20 * MINUTE)
      return id
    }
    const toAda = (): string[] => mails.filter(({ to }) => to === 'ada@acme.test').map(({ text }) => text)
    await linked('ada')
    const ways: Array<[how: string, goes: (id: string) => Promise<unknown>]> = [
      ['the settings', async () => {
        await setAsking([])
        await rounds()
      }],
      ['the settings, and no program looks after the cards', () => setAsking([])],
      ['the link', async () => {
        await desk.links.undo('finance', 'chat-ada', 'ada')
        await rounds()
      }],
    ]
    for (const [how, goes] of ways) {
      await setAsking(['chat'])
      await w.sql`delete from channel_people`
      await linked('ada')
      const id = await hadCard()
      await goes(id)
      await clockwork.round()
      expect([how, toAda().length, toAda()[0]?.includes(id), await results(id)]).toEqual([how, 1, true, ['sent']])
      // and once is enough
      w.clock.forward(20 * MINUTE)
      await setAsking([])
      await rounds()
      await clockwork.round()
      expect([how, toAda().length]).toEqual([how, 1])
      await w.approvals.decide({ areaId: 'finance', approvalId: id, person: 'ben', answer: 'yes', reason: null })
    }
    // whoever has the other card still, or is not asked any more, needs none
    await setAsking(['chat', 'other'])
    await w.sql`delete from channel_people`
    await linked('ada')
    await linked('ada', w.other)
    const both = await hadCard()
    await setAsking(['other'])
    await rounds()
    await clockwork.round()
    expect([toAda(), await results(both)]).toEqual([[], ['in_chat']])
    await w.take('ada', 'finance-lead')
    try {
      await clockwork.round()
      await rounds()
      await clockwork.round()
      expect([toAda(), await results(both)]).toEqual([[], ['not_needed']])
    } finally {
      await w.give('ada', 'finance-lead')
    }
  })

  test('a card that has gone is written once, however often it is looked at again', async () => {
    await linked('ada')
    await asked()
    await rounds()
    await setAsking([])
    await rounds()
    const change = spyOn(w.chat, 'change')
    try {
      for (let n = 0; n < 3; n++) {
        await setAsking([])
        await rounds()
      }
      expect(change).not.toHaveBeenCalled()
      await setAsking(['chat'])
      await rounds()
      expect(change).toHaveBeenCalledTimes(1)
    } finally {
      change.mockRestore()
    }
  })
})

describe('a button that somebody has changed by hand', () => {
  test('another case, another answer, another version, another person, another field: nothing happens, and the operators hear of it', async () => {
    for (const person of ['ada', 'ben']) await linked(person)
    const [one, two] = [await asked(), await asked()]
    await rounds()
    // two of the same moment come in any order
    const [first, second] = [one, two].map((id) => button(at('ada').find(({ message }) => JSON.stringify(message.buttons).includes(`/${id}`))!.message)) as [string, string]
    const [card, id, version, , sign] = first.split(':') as [string, string, string, string, string]
    const changed = [
      `${card}:${id}:${version}:no:${sign}`, `${card}:${id}:${Number(version) + 1}:yes:${sign}`, `${card}:${second.split(':')[1]}:${version}:yes:${sign}`, `${card}:${id}:${version}:yes:${'0'.repeat(64)}`, `${card}:${id}:${version}:yes`, 'card:', `${first} `,
    ]
    for (const choice of changed) await press('ada', choice)
    // the right button, in the hands of somebody else
    await press('ben', first)
    await press('ada', first, { fields: { amount: '5000.00' } })
    await rounds()
    expect([await state(one), await state(two)]).toEqual(['open', 'open'])
    const told = await troubles()
    expect(new Set(told.map(({ code }) => code))).toEqual(new Set(['channel.button_changed']))
    expect(told.map(({ about }) => (about as { reason: string }).reason).sort()).toEqual(['fields', 'person', 'sign'])
    // nothing of what they have sent stands in the problem
    expect(JSON.stringify([...(await w.sql`select * from troubles`)])).not.toContain('5000')
    expect(at('ada').at(-1)!.message.text).toBe('I cannot take this answer. Nothing was done.')
    // and the card that is there still works
    await press('ada', first)
    await rounds()
    expect(await state(one)).toBe('given')
  })

  test('a signature of a key that is not there any more is wrong, and one of the key before holds', async () => {
    await linked('ada')
    const id = await asked()
    await rounds()
    const old = button(last('ada'))
    const [before, now] = [new Uint8Array(32).fill(7), new Uint8Array(32).fill(9)]
    const other = w.newDesk({ asks, keys: { current: 'new', keys: new Map([['new', now]]) } })
    const both = w.newDesk({ asks, keys: { current: 'new', keys: new Map([['new', now], ['test', before]]) } })
    const event = { on: w.chat }
    await press('ada', old, { ...event, by: other })
    await rounds(other)
    expect(await state(id)).toBe('open')
    await press('ada', old, { ...event, by: both })
    await rounds(both)
    expect(await state(id)).toBe('given')
  })
})

describe('at the same moment', () => {
  test('100 times one in the first chat program, one in the second and one in the Console: one counts, and the others are told who was first', async () => {
    await w.give('cora', 'finance-lead')
    try {
      await linked('ada')
      await linked('ben', w.other)
      let [chats, others, consoles] = [0, 0, 0]
      for (let round = 0; round < 100; round++) {
        w.clock.forward(CARDS_MS)
        const id = await asked()
        await rounds()
        const [here, there] = [last('ada'), last('ben', w.other)]
        await Promise.all([press('ada', button(here)), press('ben', button(there, 'No'), { on: w.other, fields: { why: 'It was paid before.' } })])
        const second = w.newDesk({ asks })
        // a press goes a longer way than the page of the Console
        const wait = [12, 12, 60].map((most) => Math.random() * most)
        const [, , inConsole] = await Promise.all([
          Bun.sleep(wait[0]!).then(() => desk.round()), Bun.sleep(wait[1]!).then(() => second.round()),
          Bun.sleep(wait[2]!).then(() => w.approvals.decide({ areaId: 'finance', approvalId: id, person: 'cora', answer: 'yes', reason: null })),
        ])
        await rounds()
        const [row, ...more] = await w.sql`select person_id, channel, answer from decisions where approval_id = ${id}`
        expect(more).toEqual([])
        const name = { ada: 'Ada said yes', ben: 'Ben said no', cora: 'Cora said yes' }[row.person_id as 'ada' | 'ben' | 'cora']
        // every card says who it was, without a button; whoever came second also reads it below
        for (const message of [at('ada').findLast(({ message: { card } }) => card)!.message, at('ben', w.other).findLast(({ message: { card } }) => card)!.message]) {
          expect(cardOf(message).text).toBe(name)
          expect(choices(message)).toEqual([])
        }
        if (row.person_id !== 'ada') expect(last('ada').text).toContain(name)
        if (row.person_id !== 'ben') expect(last('ben', w.other).text).toContain(name)
        expect(inConsole.kind).toBe(row.person_id === 'cora' ? 'taken' : 'late')
        if (row.person_id === 'ada') chats += 1
        else if (row.person_id === 'ben') others += 1
        else consoles += 1
      }
      // each of them was first at some time, so this has tested something
      console.log(`[CHN-5] first of 100: ${chats}, ${others}, and the Console ${consoles}`)
      expect(Math.min(chats, others, consoles)).toBeGreaterThan(0)
      expect(await w.sql`select 1 from decisions`).toHaveLength(100)
    } finally {
      await w.take('cora', 'finance-lead')
    }
  }, 120_000)

  test('200 cards in a slow chat program: after the answers, none has a button left', async () => {
    const people = Array.from({ length: 10 }, (_, n) => `lead-${n}`)
    for (const person of people) {
      await w.sql`insert into people (id, issuer, subject, email, name, created_at, last_seen_at) values (${person}, 'https://id.example.com', ${person}, ${`${person}@acme.test`}, ${person}, now(), now()) on conflict do nothing`
      await w.give(person, 'finance-lead')
      await linked(person)
    }
    try {
      const all = []
      for (let n = 0; n < 20; n++) all.push(await asked())
      w.chat.delayMs = 40
      const second = w.newDesk({ asks })
      // answers come while the cards are still on their way
      const answers = all.map(async (id, n) => {
        await Bun.sleep(n * 25)
        await w.approvals.decide({ areaId: 'finance', approvalId: id, person: people[n % 10]!, answer: n % 3 === 0 ? 'no' : 'yes', reason: 'ok' })
      })
      await Promise.all([desk.round(), second.round(), ...answers])
      w.clock.forward(1500)
      await Promise.all([desk.round(), second.round()])
      const sent = w.chat.sent.filter(({ message }) => message.card)
      const { n } = (await w.sql`select count(*)::int as n from channel_cards`)[0]!
      expect(n).toBe(200)
      expect(sent.filter(({ message }) => choices(message).length > 0)).toEqual([])
      expect((await w.sql`select 1 from channel_cards where state = 'open'`)).toHaveLength(0)
    } finally {
      for (const person of people) await w.take(person, 'finance-lead')
    }
  }, 60_000)

  test('two answers of one person to one card: one decision', async () => {
    await linked('ada')
    const id = await asked()
    await rounds()
    const [yes, no] = [button(last('ada')), button(last('ada'), 'No')]
    await Promise.all([press('ada', yes), press('ada', no), press('ada', yes)])
    await Promise.all([desk.round(), w.newDesk({ asks }).round()])
    expect(await w.sql`select 1 from decisions where approval_id = ${id}`).toHaveLength(1)
  })

  test('the card is made anew while somebody presses: what they pressed is looked at once more', async () => {
    await linked('ada')
    const id = await asked()
    await rounds()
    const old = button(last('ada'))
    asks.dataNow.set(id, 'another amount')
    await w.sql`update channel_cards set has_looked = true, touches = touches + 1, look_at = '-infinity'`
    await press('ada', old)
    await Promise.all([desk.round(), w.newDesk({ asks }).round()])
    await rounds()
    expect(await state(id)).toBe('open')
    expect(cardOf(last('ada')).rows.at(-1)!.value).toBe('another amount')
    await press('ada', button(last('ada')))
    await rounds()
    expect(await state(id)).toBe('given')
  })
})

describe('order', () => {
  test('somebody has deleted the message of a card: the answer that comes later makes no new one', async () => {
    await linked('ada')
    const id = await asked()
    await rounds()
    w.chat.sent.splice(0)
    await w.approvals.decide({ areaId: 'finance', approvalId: id, person: 'ben', answer: 'yes', reason: null })
    await rounds()
    expect(w.chat.sent).toEqual([])
    expect((await cards(id))[0]).toMatchObject({ state: 'closed' })
  })

  test('old cards go, with what was sent for them; one that waits stays', async () => {
    await linked('ada')
    const [open, done] = [await asked({ people: { role: 'role:finance-lead', standInRole: null, deadline: new Date(w.clock.at + 2000 * HOUR).toISOString(), end: new Date(w.clock.at + 2000 * HOUR).toISOString() } }), await asked()]
    await rounds()
    await press('ada', button(at('ada').find(({ message }) => JSON.stringify(message.buttons).includes(done))!.message))
    await rounds()
    w.clock.forward(31 * 24 * HOUR)
    const before = new Date(w.clock.at - 30 * 24 * HOUR)
    await w.t.store.inArea('finance', (tx) => deleteOldChannelRows(tx, before))
    expect([await cards(open), await cards(done)].map((all) => all.length)).toEqual([1, 0])
    expect([...(await w.sql`select key from channel_messages`)]).toHaveLength(1)
    await w.approvals.decide({ areaId: 'finance', approvalId: open, person: 'ben', answer: 'yes', reason: null })
    await rounds()
    expect(at('ada').map(({ message }) => cardOf(message).text).toSorted()).toEqual(['Ada said yes', 'Ben said yes'])
  })

  test('the chat program is taken away and set up again', async () => {
    await linked('ada')
    await asked()
    await rounds()
    const at_ = w.clock.now()
    await w.t.store.inArea('finance', async (tx) => {
      await setChannels(tx, ['other'], at_)
      await setAskingChannels(tx, ['other'], at_)
    })
    const without = w.newDesk({ asks, channels: new Map([['finance', [{ channel: w.other, agents: ['help.desk'] }]]]) })
    await rounds(without)
    await w.t.store.inArea('finance', async (tx) => {
      await setChannels(tx, ['chat', 'other'], at_)
      await setAskingChannels(tx, ['chat', 'other'], at_)
    })
    await rounds()
    const open = at('ada').filter(({ message }) => choices(message).length > 0)
    expect(open).toHaveLength(1)
    await press('ada', button(open[0]!.message))
    await rounds()
    expect(at('ada').filter(({ message }) => choices(message).length > 0)).toEqual([])
  })
})

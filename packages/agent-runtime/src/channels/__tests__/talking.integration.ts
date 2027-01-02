/** Between a question and its answer (CHN-2): an answer that grows, Stop, a question that is changed or deleted, files, and whoever is known without a link. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { holdArea, listWhoIsWho, setChannel } from '../../store/index.ts'
import { OFFER_MS } from '../links.ts'
import type { TalkAnswer, Turn } from '../talks.ts'
import { saying } from '../testing/index.ts'
import { channelWorld, type ChannelWorld } from './world.ts'

const SECOND = 1000
const MINUTE = 60 * SECOND
const MIA = 'dm:T1/mia'
const GROUP = { id: 'group:service', isPrivate: false }
const TEAM = { id: 'team:finance', isPrivate: false, isChannel: true }

let w: ChannelWorld
beforeAll(async () => {
  w = await channelWorld()
})
afterAll(() => w.drop())
beforeEach(async () => {
  await w.sql`delete from channel_people`
  await w.sql`delete from channel_events`
  await w.sql`delete from channel_messages`
  await w.sql`delete from troubles`
  await w.sql`update people set directory_id = null`
  w.chat.sent.length = w.chat.works_.length = w.chat.faults.length = 0
  w.chat.without.clear()
  w.chat.there.clear()
  w.chat.files = 'everywhere'
  delete w.chat.chatLink
  w.talks.said.length = 0
  w.talks.turns.clear()
  w.talks.files.clear()
  w.talks.refuses = null
  w.talks.answer = null
  w.clock.forward(20 * MINUTE)
  await w.give('ada', 'finance-lead')
  await w.give('ben', 'finance-lead')
})

/** After so long, everything that is due is done. */
const later = async (ms = SECOND): Promise<void> => {
  w.clock.forward(ms)
  await w.desk.round()
}
const last = () => w.chat.sent.at(-1)!
/** So many seconds from now. */
const at = (seconds: number) => new Date(w.clock.now().getTime() + seconds * SECOND).toISOString()
const here = (place = MIA) => w.chat.in(place).slice(2)
type Asked = { conversation: string; turn: Turn }
const HALF = 'The invoice inv-1001 was paid on 3 December'

describe('an answer grows', () => {
  test('from the first words on, in one message, and in the end it is the answer', async () => {
    await w.link('ada')
    await w.write({ text: 'Was it paid?' })
    w.talks.now('The')
    await later()
    expect(here()).toEqual([])
    w.talks.now(HALF)
    await later()
    expect(here()).toEqual([`${HALF} …`])
    expect(last().message).toMatchObject({ agent: 'Help desk', grows: true, buttons: [{ label: 'Stop', choice: expect.stringMatching(/^stop:/) }] })
    w.talks.now(`${HALF}, and the`)
    await later()
    expect(here()).toEqual([`${HALF}, and the …`])
    // nothing new: nothing is changed
    const { changed } = last()
    await later()
    expect(last().changed).toBe(changed)
    w.talks.now(`${HALF}, and the amount is right.`, { kind: 'done' })
    await later()
    expect(here()).toEqual([`${HALF}, and the amount is right.`])
    expect(last().message.grows).toBeUndefined()
    expect(last().message.buttons).toBeUndefined()
    // no text stays anywhere
    expect(await w.sql`select 1 from channel_messages where content is not null union all select 1 from channel_events where content is not null`).toHaveLength(0)
  })

  test('at most once a second, and what comes in between is left out', async () => {
    await w.link('ada')
    await w.write({ text: 'Was it paid?' })
    w.talks.now(HALF)
    await later()
    for (let i = 1; i <= 10; i++) {
      w.talks.now(`${HALF}, part ${i}`)
      await later(300)
    }
    expect(last().changed).toBeWithin(2, 5)
    w.talks.now('It was paid.', { kind: 'done' })
    await later(300)
    await later()
    expect(here()).toEqual(['It was paid.'])
  })

  test('the chat program says 429 or 412 to a change: the last text still gets there', async () => {
    await w.link('ada')
    await w.write({ text: 'Was it paid?' })
    w.talks.now(HALF)
    await later()
    for (let i = 1; i <= 3; i++) {
      w.chat.faults.push('busy')
      w.talks.now(`${HALF}, part ${i}`)
      await later()
    }
    w.chat.faults.push('busy', 'away')
    w.talks.now('It was paid.', { kind: 'done' })
    for (let i = 0; i < 6; i++) await later(2 * SECOND)
    expect(here()).toEqual(['It was paid.'])
  })

  test('what is taken back is gone there too', async () => {
    await w.link('ada')
    await w.write({ text: 'Was it paid?' })
    w.talks.now(`${HALF} by Ms. Example`)
    await later()
    w.talks.now('I may not say this.', { kind: 'done' })
    await later()
    expect(here()).toEqual(['I may not say this.'])
  })

  test('somebody deletes the message that grows: the whole answer comes as a new one', async () => {
    await w.link('ada')
    await w.write({ text: 'Was it paid?' })
    w.talks.now(HALF)
    await later()
    w.chat.sent.pop()
    w.talks.now(`${HALF}, and more`)
    await later()
    expect(here()).toEqual([])
    w.talks.now('It was paid.', { kind: 'done' })
    await later()
    expect(here()).toEqual(['It was paid.'])
  })

  test('the line goes away after the first words arrived: they are looked for, and not said a second time', async () => {
    await w.link('ada')
    await w.write({ text: 'Was it paid?' })
    w.talks.now(HALF)
    w.chat.faults.push('lost_answer')
    await later()
    w.talks.now('It was paid.', { kind: 'done' })
    for (let i = 0; i < 3; i++) await later(2 * SECOND)
    expect(here()).toEqual(['It was paid.'])
  })

  test('in a group it grows only when everybody may read it', async () => {
    await w.link('ada')
    await w.write({ text: 'Was it paid?', place: GROUP })
    w.talks.now(HALF)
    await later()
    expect(w.chat.in(GROUP.id)).toEqual([`${HALF} …`])
    const turn = [...w.talks.turns.values()].at(-1)!
    turn.turn = { kind: 'done', answer: saying('It was paid.', { seenBy: 'everyone' }) }
    await later()
    await w.write({ text: 'And mine?', place: GROUP })
    const mine = [...w.talks.turns.values()].at(-1)!
    mine.turn = { kind: 'works', answer: saying(`${HALF} from your own account`, { seenBy: 'asker' }) }
    await later()
    mine.turn = { kind: 'done', answer: saying('Yours was paid too.', { seenBy: 'asker' }) }
    await later()
    expect(w.chat.in(GROUP.id)).toEqual(['It was paid.', 'Mia M\\., the answer is for you alone, so I have sent it to you in our own chat.'])
    expect(here()).toEqual(['Yours was paid too.'])
  })

  test('a long answer comes in its parts: the first where it grew, the others after it', async () => {
    await w.link('ada')
    await w.write({ text: 'Tell me all' })
    w.talks.now(HALF)
    await later()
    w.talks.now('x'.repeat(4100))
    await later()
    expect(here()).toEqual([`${HALF} …`])
    w.talks.now(`${'x'.repeat(4000)}yy`, { kind: 'done' })
    await later()
    expect(here()).toEqual(['x'.repeat(4000), 'yy'])
  })

  test('it takes long: the answer is a new message, so that somebody hears of it', async () => {
    await w.link('ada')
    await w.write({ text: 'Was it paid?' })
    w.talks.now(HALF)
    await later()
    await later(3 * MINUTE)
    w.talks.now('It was paid.', { kind: 'done' })
    await later(3 * SECOND)
    expect(here()).toEqual(['The answer stands further down.', 'It was paid.'])
  })

  test('a person has to decide first: that is said once, and the place does not say that the agent writes', async () => {
    await w.link('ada')
    await w.write({ text: 'Book it' })
    w.chat.works_.length = 0
    const link = 'https://agents.acme.test/work/finance/chat/1'
    ;[...w.talks.turns.values()][0]!.turn = { kind: 'works', waits: 'for_person', answer: saying('', { link }) }
    for (let i = 0; i < 5; i++) await later()
    expect(here()).toEqual(['A person has to decide something before I can go on. The answer comes here as soon as they have.'])
    // it can be the person themselves, who may do that in the Console
    expect(last().message.buttons).toEqual([{ label: 'Open in the Console', link }])
    expect(w.chat.works_).toEqual([])
    w.talks.now('It is booked.', { kind: 'done' })
    await later()
    expect(here().at(-1)).toBe('It is booked.')
  })

  test('while a person has to decide about one question, the next ones have their answers, in their order', async () => {
    await w.link('ada')
    await w.write({ text: 'Book it' })
    w.talks.now('', { kind: 'works', waits: 'for_person' })
    await later()
    const waits = 'A person has to decide something before I can go on. The answer comes here as soon as they have.'
    await w.write({ text: 'And the other one?' })
    await w.write({ text: 'And the third one?' })
    const [first, second, third] = [...w.talks.turns.values()] as unknown as [Asked, Asked, Asked]
    expect(new Set([first, second, third].map(({ conversation }) => conversation)).size).toBe(1)
    third.turn = { kind: 'done', answer: saying('The third was paid.') }
    await later()
    expect(here()).toEqual([waits])
    second.turn = { kind: 'done', answer: saying('The second was paid.') }
    await later()
    expect(here()).toEqual([waits, 'The second was paid.', 'The third was paid.'])
    first.turn = { kind: 'done', answer: saying('It is booked.') }
    await later(30 * SECOND)
    expect(here()).toEqual([waits, 'The second was paid.', 'The third was paid.', 'It is booked.'])
  })

  test('the role goes while it grows: nothing more is said', async () => {
    await w.link('ada')
    await w.write({ text: 'Was it paid?' })
    w.talks.now(HALF)
    await later()
    await w.sql`delete from area_roles where person_id = 'ada'`
    w.talks.now('It was paid.', { kind: 'done' })
    await later()
    expect(here()).toEqual([`${HALF} …`])
  })
})

describe('Stop', () => {
  test.each(['stop', ' Stop. ', 'STOPP', 'abbrechen', '/stop'])('"%s" ends the answer that is on its way, and what is there stays', async (word) => {
    await w.link('ada')
    await w.write({ text: 'Was it paid?' })
    w.talks.now(HALF)
    await later()
    await w.write({ text: word })
    await later()
    expect(here()).toEqual([`${HALF}\n\n*This answer was stopped.*`])
    expect(w.talks.said.map(({ text }) => text)).toEqual(['Was it paid?'])
  })

  test('with its button, and once it is stopped the button says so', async () => {
    await w.link('ada')
    await w.write({ text: 'Was it paid?' })
    w.talks.now(HALF)
    await later()
    const { choice } = last().message.buttons![0] as { choice: string }
    await w.write({ choice })
    await later()
    expect(here()).toEqual([`${HALF}\n\n*This answer was stopped.*`])
    await w.write({ choice })
    expect(here().at(-1)).toBe('I am not writing an answer at the moment.')
  })

  test('before a word is there, one sentence says that it was stopped', async () => {
    await w.link('ada')
    await w.write({ text: 'Was it paid?' })
    await w.write({ text: 'stop' })
    await later()
    expect(here()).toEqual(['This answer was stopped.'])
  })

  test('when no answer is on its way, the word is for the agent', async () => {
    await w.link('ada')
    await w.write({ text: 'stop' })
    expect(w.talks.said.map(({ text }) => text)).toEqual(['stop'])
  })

  test('nobody stops the answer to somebody else, by the button or by the word', async () => {
    await w.link('ada')
    await w.link('ben', { person: { id: 'T1/bo', name: 'Bo' } })
    await w.write({ text: 'Was it paid?', place: GROUP })
    w.talks.now(HALF)
    await later()
    const { choice } = last().message.buttons![0] as { choice: string }
    await w.write({ choice, place: GROUP, person: { id: 'T1/bo', name: 'Bo' } })
    expect(w.chat.in(GROUP.id).at(-1)).toBe('Only the person who asked can stop this answer.')
    await w.write({ text: 'stop', place: GROUP, person: { id: 'T1/bo', name: 'Bo' } })
    expect([...w.talks.turns.values()][0]!.turn.kind).toBe('works')
  })
})

describe('a new conversation', () => {
  const asked = () => w.talks.said.map(({ text, conversation }) => [text, conversation])

  test.each(['new conversation', ' New  chat. ', '/new', 'Neues Gespräch', 'neue Unterhaltung!'])('"%s" begins one with the next question, and is not handed to the agent', async (words) => {
    await w.link('ada')
    await w.write({ text: 'Was it paid?' })
    await w.write({ text: 'And the other one?' })
    await w.write({ text: words })
    expect(here()).toEqual(['A new conversation begins with the next thing that you write here. The one before stays in the Console.'])
    await w.write({ text: 'My laptop is lost' })
    await w.write({ text: 'What now?' })
    expect(asked()).toEqual([['Was it paid?', null], ['And the other one?', 'talk-1'], ['My laptop is lost', null], ['What now?', 'talk-3']])
  })

  test('"new" alone, or with more words, can be an answer and goes to the agent', async () => {
    await w.link('ada')
    await w.write({ text: 'I need a laptop' })
    for (const text of ['new', 'neu', 'A new conversation with my boss is due', 'new conversation about laptops']) await w.write({ text })
    expect(asked().slice(1)).toEqual([['new', 'talk-1'], ['neu', 'talk-1'], ['A new conversation with my boss is due', 'talk-1'], ['new conversation about laptops', 'talk-1']])
  })

  test('the answer that is on its way still comes, and the words of one person change nothing for another one in the same place', async () => {
    await w.link('ada')
    await w.link('ben', { person: { id: 'T1/bo', name: 'Bo' } })
    await w.write({ text: 'Is it late?', place: GROUP, person: { id: 'T1/bo', name: 'Bo' } })
    await w.write({ text: 'Was it paid?', place: GROUP })
    await w.write({ text: 'new conversation', place: GROUP })
    w.talks.now('It was paid.', { kind: 'done' })
    await later()
    expect(w.chat.in(GROUP.id).filter((text) => text.includes('It was paid.'))).toHaveLength(1)
    await w.write({ text: 'Really?', place: GROUP })
    await w.write({ text: 'How late?', place: GROUP, person: { id: 'T1/bo', name: 'Bo' } })
    expect(asked().slice(2)).toEqual([['Really?', null], ['How late?', 'talk-1']])
  })

  test('before there was any, and with a file beside the words', async () => {
    await w.link('ada')
    await w.write({ text: 'new conversation' })
    expect(here()).toEqual(['A new conversation begins with the next thing that you write here. The one before stays in the Console.'])
    w.chat.there.set('a', new Uint8Array(3))
    await w.write({ text: 'new conversation', files: [{ name: 'a.txt', type: 'text/plain', size: 3, ref: 'a' }] })
    expect(asked()).toEqual([['new conversation', null]])
  })
})

describe('a question is changed or deleted', () => {
  test('while the agent works: it is asked anew, and the answer grows where the old one stood', async () => {
    await w.link('ada')
    await w.write({ key: 'q', text: 'Was inv-1 paid?' })
    w.talks.now(HALF)
    await later()
    await w.write({ key: 'q:1', kind: 'changed', about: 'q', text: 'Was inv-2 paid?' })
    expect(w.talks.said.map(({ text }) => text)).toEqual(['Was inv-1 paid?', 'Was inv-2 paid?'])
    expect(w.talks.said[1]!.conversation).toBe([...w.talks.turns.values()][0]!.conversation)
    expect([...w.talks.turns.values()][0]!.turn.kind).toBe('stopped')
    w.talks.now('inv-2 was paid on 4 December', { kind: 'done' })
    await later()
    expect(here()).toEqual(['inv-2 was paid on 4 December'])
  })

  test('twice, before the first change was answered', async () => {
    await w.link('ada')
    await w.write({ key: 'q', text: 'One?' })
    await w.write({ key: 'q:1', kind: 'changed', about: 'q', text: 'Two?' })
    await w.write({ key: 'q:2', kind: 'changed', about: 'q', text: 'Three?' })
    w.talks.now('Three.', { kind: 'done' })
    await later()
    expect(w.talks.said.map(({ text }) => text)).toEqual(['One?', 'Two?', 'Three?'])
    expect(here()).toEqual(['Three.'])
  })

  test('to the same text, or after the answer: nothing happens', async () => {
    await w.link('ada')
    await w.write({ key: 'q', text: 'One?' })
    await w.write({ key: 'q:1', kind: 'changed', about: 'q', text: 'One? ' })
    w.talks.now('One.', { kind: 'done' })
    await later()
    await w.write({ key: 'q:2', kind: 'changed', about: 'q', text: 'Two?' })
    await w.write({ key: 'q:3', kind: 'deleted', about: 'q', text: '' })
    expect(w.talks.said.map(({ text }) => text)).toEqual(['One?'])
    expect(here()).toEqual(['One.'])
  })

  test('deleted while the agent works: no answer comes, and what stood there goes', async () => {
    await w.link('ada')
    await w.write({ key: 'q', text: 'Was it paid?' })
    w.talks.now(HALF)
    await later()
    await w.write({ key: 'q:1', kind: 'deleted', about: 'q', text: '' })
    await later()
    expect(here()).toEqual(['The question was deleted, so I have stopped.'])
    expect([...w.talks.turns.values()][0]!.turn.kind).toBe('stopped')
  })

  test('before the message itself arrives, which the chat program brings once more: what was written last is the question, and it is asked once', async () => {
    await w.link('ada')
    const saidAt = w.clock.now().toISOString()
    const change = { key: 'q:1', kind: 'changed', about: 'q', text: 'Was inv-2 paid?', saidAt } as const
    await w.write(change)
    expect(await w.write({ key: 'q', text: 'Was inv-1 paid?' })).toEqual({ kind: 'repeated' })
    await w.write(change)
    await later()
    expect(w.talks.said.map(({ text }) => text)).toEqual(['Was inv-2 paid?'])
    // and it is a question like every other: it is changed once more, and not by what is older
    await w.write({ key: 'q:3', kind: 'changed', about: 'q', text: 'Was inv-3 paid?', saidAt, writtenAt: at(3) })
    await w.write({ key: 'q:2', kind: 'changed', about: 'q', text: 'Was inv-0 paid?', saidAt, writtenAt: at(2) })
    w.talks.now('inv-3 was paid.', { kind: 'done' })
    await later()
    expect(w.talks.said.map(({ text }) => text)).toEqual(['Was inv-2 paid?', 'Was inv-3 paid?'])
    expect(here()).toEqual(['inv-3 was paid.'])
    // after the answer nothing happens
    await w.write({ key: 'q:4', kind: 'changed', about: 'q', text: 'Was inv-4 paid?', saidAt })
    await w.write({ key: 'q', text: 'Was inv-1 paid?' })
    expect(w.talks.said).toHaveLength(2)
  })

  test('deleted before the message itself arrives: nobody is asked, and a change of it that comes later asks nobody either', async () => {
    await w.link('ada')
    const saidAt = w.clock.now().toISOString()
    await w.write({ key: 'q:deleted', kind: 'deleted', about: 'q', text: '', saidAt })
    await w.write({ key: 'q:1', kind: 'changed', about: 'q', text: 'Was inv-2 paid?', saidAt })
    await w.write({ key: 'q', text: 'Was inv-1 paid?' })
    await later()
    expect(w.talks.said).toEqual([])
    expect(here()).toEqual([])
  })

  test('before the message itself, which waits behind it: both came at the same moment', async () => {
    await w.link('ada')
    const saidAt = w.clock.now().toISOString()
    await w.desk.take('finance', 'chat', w.chat.event({ key: 'q:1', kind: 'changed', about: 'q', text: 'Was inv-2 paid?', saidAt }))
    await w.desk.take('finance', 'chat', w.chat.event({ key: 'q', text: 'Was inv-1 paid?' }))
    await w.desk.round()
    expect(w.talks.said.map(({ text }) => text)).toEqual(['Was inv-2 paid?'])
  })

  test('a message that nobody has brought for more than an hour, in a place where not every message is for the bot, or of which nobody knows when it was written: its change asks nobody', async () => {
    await w.link('ada')
    const [now, long] = [w.clock.now().toISOString(), new Date(w.clock.now().getTime() - 61 * MINUTE).toISOString()]
    await w.write({ key: 'a:1', kind: 'changed', about: 'a', text: 'Two?', saidAt: long })
    await w.write({ key: 'b:1', kind: 'changed', about: 'b', text: 'Two?', saidAt: now, place: GROUP })
    await w.write({ key: 'c:1', kind: 'changed', about: 'c', text: 'Two?' })
    expect(w.talks.said).toEqual([])
    // the message itself is a question when it comes after all
    await w.write({ key: 'c', text: 'One?' })
    expect(w.talks.said.map(({ text }) => text)).toEqual(['One?'])
  })

  test('an older change after a newer one changes nothing', async () => {
    await w.link('ada')
    await w.write({ key: 'q', text: 'One?', writtenAt: at(0) })
    await w.write({ key: 'q:2', kind: 'changed', about: 'q', text: 'Three?', writtenAt: at(2) })
    await w.write({ key: 'q:1', kind: 'changed', about: 'q', text: 'Two?', writtenAt: at(1) })
    w.talks.now('Three.', { kind: 'done' })
    await later()
    expect(w.talks.said.map(({ text }) => text)).toEqual(['One?', 'Three?'])
    expect(here()).toEqual(['Three.'])
  })

  test('a change that comes very late to a question whose answer is still on its way is asked, and not dropped together with the question', async () => {
    await w.link('ada')
    await w.write({ key: 'q', text: 'One?' })
    const writtenAt = at(1)
    w.clock.forward(90 * MINUTE)
    await w.write({ key: 'q:1', kind: 'changed', about: 'q', text: 'Two?', writtenAt })
    expect(w.talks.said.map(({ text }) => text)).toEqual(['One?', 'Two?'])
  })

  test('nobody changes the question of somebody else', async () => {
    await w.link('ada')
    await w.link('ben', { person: { id: 'T1/bo', name: 'Bo' } })
    await w.write({ key: 'q', text: 'One?', place: GROUP })
    await w.write({ key: 'q:1', kind: 'changed', about: 'q', text: 'Two?', place: GROUP, person: { id: 'T1/bo', name: 'Bo' } })
    await w.write({ key: 'q:2', kind: 'deleted', about: 'q', text: '', place: GROUP, person: { id: 'T1/bo', name: 'Bo' } })
    expect(w.talks.said.map(({ text }) => text)).toEqual(['One?'])
    expect([...w.talks.turns.values()][0]!.turn.kind).toBe('works')
  })
})

describe('whoever is not known yet', () => {
  const answers = () => void (w.talks.answer = ({ text, seenBy }) => ({ kind: 'done', answer: saying(`About "${text}"`, { seenBy }) }))
  const claim = async (place = MIA) => ((await w.desk.links.claim('finance', w.tokenIn(place), 'ada')) as { code: string }).code

  test('need not ask again: the question waits for the link, and the last one is answered', async () => {
    answers()
    await w.write({ text: 'Hello' })
    await w.write({ key: 'q', text: 'What is opne?' })
    await w.write({ key: 'q:1', kind: 'changed', about: 'q', text: 'What is open?' })
    expect(w.chat.in(MIA)).toHaveLength(1)
    await w.write({ text: await claim() })
    expect(w.chat.in(MIA).slice(1)).toEqual(['You are linked with the account of Ada. I am looking at your question now.', 'About "What is open?"'])
  })

  test('a question that was changed waits as long as every other, and what was written last counts, also when it came first', async () => {
    answers()
    const saidAt = at(0)
    await w.write({ key: 'q:2', kind: 'changed', about: 'q', text: 'What is open today?', saidAt, writtenAt: at(2) })
    await w.write({ key: 'q:1', kind: 'changed', about: 'q', text: 'What is open?', saidAt, writtenAt: at(1) })
    await w.write({ key: 'q', text: 'What is opne?' })
    await w.write({ key: 'q:3', kind: 'changed', about: 'q', text: 'What is open now?', saidAt, writtenAt: at(3) })
    await later(OFFER_MS - MINUTE)
    await w.write({ text: await claim() })
    expect(w.talks.said.map(({ text }) => text)).toEqual(['What is open now?'])
    expect(w.chat.in(MIA).at(-1)).toBe('About "What is open now?"')
  })

  test('a question in a group is answered there, and one that was deleted is not', async () => {
    answers()
    await w.write({ text: 'What is open?', place: GROUP })
    await w.write({ key: 'q', text: 'And mine?' })
    await w.write({ key: 'q:1', kind: 'deleted', about: 'q', text: '' })
    await w.write({ text: await claim() })
    expect(w.chat.in(GROUP.id).at(-1)).toBe('About "What is open?"')
    expect(w.talks.said.map(({ text }) => text)).toEqual(['What is open?'])
  })

  test('after ten minutes the question is gone, and so is its text', async () => {
    await w.write({ text: 'What is open?' })
    await later(OFFER_MS)
    expect(await w.sql`select result, content from channel_events`).toEqual([{ result: 'not_linked', content: null }] as never)
  })

  test('the company’s own sign-in service says who it is: no link, no number, once for all programs of the person', async () => {
    answers()
    await w.sql`update people set directory_id = 'tenant/ada' where id = 'ada'`
    await w.write({ text: 'What is open?' })
    const shows = (signsIn: string | null, on = 'e') => w.desk.take('finance', 'chat', w.chat.event({ key: on, signsIn } as never))
    expect(await shows(null)).toEqual({ kind: 'answer', body: 'unknown', type: 'text/plain', status: 412 })
    expect(await shows('tenant/eve')).toMatchObject({ body: 'unknown' })
    expect(await Promise.all([shows('tenant/ada'), shows('tenant/ada', 'phone')])).toMatchObject([{ body: 'known' }, { body: 'known' }])
    await w.desk.round()
    expect(w.chat.in(MIA).slice(1)).toEqual(['You are linked with the account of Ada. I am looking at your question now.', 'About "What is open?"'])
    // the link of before does nothing any more
    expect(await w.desk.links.look('finance', w.tokenIn(MIA))).toBeNull()
    expect((await w.t.store.inArea('finance', (tx) => listWhoIsWho(tx, { kinds: ['chat'], linked: true })))).toMatchObject([{ person: { id: 'ada' } }])
  })

  test('the sign-in service says who it is while somebody changes the settings of the channel: each waits for the other in one order', async () => {
    await w.sql`update people set directory_id = 'tenant/ada' where id = 'ada'`
    const held = Promise.withResolvers<void>()
    const goOn = Promise.withResolvers<void>()
    const changed = w.t.store.inArea('finance', async (tx) => {
      await holdArea(tx)
      held.resolve()
      await goOn.promise
      await setChannel(tx, 'chat', true, w.clock.now())
    })
    await held.promise
    const shown = w.desk.take('finance', 'chat', w.chat.event({ key: 'e', signsIn: 'tenant/ada' } as never))
    while (((await w.sql`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`) as Array<{ n: number }>)[0]!.n === 0) await Bun.sleep(5)
    goOn.resolve()
    expect(await Promise.all([changed, shown])).toMatchObject([undefined, { body: 'known' }])
  })

  test('somebody without a role, with a closed account, or with a number that two accounts have is not known by it', async () => {
    const put = (id: string, directoryId: string) => w.sql`update people set directory_id = ${directoryId} where id = ${id}`
    await put('nils', 'tenant/nils')
    await put('ada', 'tenant/two')
    await put('ben', 'tenant/two')
    const shows = async (signsIn: string) => ((await w.desk.take('finance', 'chat', w.chat.event({ key: signsIn, signsIn } as never))) as { body: string }).body
    expect(await shows('tenant/nils')).toBe('unknown')
    expect(await shows('tenant/two')).toBe('unknown')
    await put('ada', 'tenant/ada')
    await w.sql`update people set deactivated_at = now() where id = 'ada'`
    expect(await shows('tenant/ada')).toBe('unknown')
    await w.sql`update people set deactivated_at = null where id = 'ada'`
    expect(await shows('tenant/ada')).toBe('known')
  })
})

describe('files', () => {
  const file = { ref: 'talk/1/f', name: 'Letter to Ms. Example.docx', type: 'application/msword', size: 7, link: 'https://agents.acme.test/areas/finance/chat/talk' }
  const withFile = async (event = {}) => {
    w.talks.files.set(file.ref, { owner: 'ada', file, bytes: new TextEncoder().encode('Dear M') })
    w.talks.answer = ({ seenBy }) => ({ kind: 'done', answer: saying('Here is the letter.', { files: [file], link: file.link, seenBy }) })
    await w.write({ text: 'Write to her', ...event })
  }

  test('a file of an answer comes after its words', async () => {
    await w.link('ada')
    await withFile()
    expect(here()).toEqual(['Here is the letter.', 'Letter to Ms. Example.docx: Dear M'])
  })

  test('in a group of a chat program that takes files in private chats alone, a sentence leads to the Console', async () => {
    await w.link('ada')
    w.chat.files = 'privately'
    await withFile({ place: GROUP })
    expect(w.chat.in(GROUP.id).at(-1)).toBe('There is a file with this answer: Letter to Ms\\. Example\\.docx. You find it in the Console.')
    expect(last().message.buttons).toEqual([{ label: 'Open in the Console', link: file.link }])
    await withFile()
    expect(here().at(-1)).toBe('Letter to Ms. Example.docx: Dear M')
  })

  test('what stands beside an answer is behind a button to the Console: one with its name, and several in one message', async () => {
    await w.link('ada')
    const at = (sheet: number) => `${file.link}?sheet=${sheet}&version=1`
    const answers = (...titles: Array<string | null>) => { w.talks.answer = () => ({ kind: 'done', answer: saying('Here it is.', { beside: titles.map((title, index) => ({ title, link: at(index + 1) })) }) }) }
    answers('Turnover *by* month')
    await w.write({ text: 'Make me a chart' })
    expect(here().slice(-2)).toEqual(['Here it is.', '“Turnover \\*by\\* month” stands beside this answer. You see it in the Console.'])
    expect(last().message.buttons).toEqual([{ label: 'Open in the Console', link: at(1) }])
    answers(null)
    await w.write({ text: 'Another one', language: 'de' })
    expect(here().at(-1)).toBe('Neben dieser Antwort steht noch etwas. Sie sehen es in der Console.')
    // Teams takes six buttons in one message
    answers('One', null, 'T'.repeat(60), 'Four', 'Five', 'Six', 'Seven')
    await w.write({ text: 'Many' })
    expect(here().at(-1)).toBe(`Beside this answer stand: One, without a name, ${'T'.repeat(60)}, Four, Five, Six, Seven. You see them in the Console.`)
    expect(last().message.buttons).toEqual([['One', 1], ['without a name', 2], ['T'.repeat(40), 3], ['Four', 4], ['Five', 5], ['Six', 6]].map(([label, sheet]) => ({ label, link: at(sheet as number) })) as never)
    // an answer without one is one message, as before
    answers()
    await w.write({ text: 'Nothing' })
    expect(here().at(-1)).toBe('Here it is.')
  })

  test('a person who is asked first gets it where they say, once, and nobody else gets it', async () => {
    await w.link('ada')
    await w.link('ben', { person: { id: 'T1/bo', name: 'Bo' } })
    await withFile()
    await w.write({ key: 'yes', kind: 'file', file: { ref: file.ref, to: 'their folder' } })
    await w.write({ key: 'yes', kind: 'file', file: { ref: file.ref, to: 'their folder' } })
    expect(new TextDecoder().decode(w.chat.there.get('their folder'))).toBe('Dear M')
    expect(w.chat.sent.filter(({ message }) => message.file).map(({ message }) => message.file!.stands)).toEqual(['at their folder'])
    await w.write({ kind: 'file', file: { ref: file.ref, to: null } })
    await w.write({ kind: 'file', file: { ref: file.ref, to: 'his folder' }, person: { id: 'T1/bo', name: 'Bo' } })
    expect(w.chat.there.has('his folder')).toBe(false)
    expect(w.chat.in('dm:T1/bo').at(-1)).toBe('I could not bring you this file. You find it in the Console.')
  })

  test('the chat program does not give what somebody has sent: they hear it, and nothing is asked without it', async () => {
    await w.link('ada')
    await w.write({ text: 'What is this?', files: [{ name: 'photo.png', type: 'image/png', size: 5, ref: 'not there' }] })
    expect(here()).toEqual(['I could not open what you have sent. Send it once more, or write in words what is in it.'])
    expect(w.talks.said).toEqual([])
    w.chat.there.set('there', new Uint8Array(5))
    w.chat.faults.push('away')
    await w.write({ text: 'What is this?', files: [{ name: 'photo.png', type: 'image/png', size: 5, ref: 'there' }] })
    expect(w.talks.said).toEqual([])
    await later(3 * SECOND)
    expect(w.talks.said).toHaveLength(1)
  })
})

describe('in a channel of a team', () => {
  test('agents answer in chats only, unless the area has switched it on', async () => {
    await w.link('ada')
    w.chat.chatLink = 'https://chat.example.test/bot'
    w.talks.answer = ({ seenBy }) => ({ kind: 'done', answer: saying('Yes.', { seenBy }) })
    await w.write({ text: 'Was it paid?', place: TEAM })
    expect(w.chat.in(TEAM.id)).toEqual(['I answer in chats only, not in channels.'])
    expect(last().message.buttons).toEqual([{ label: 'Open our chat', link: 'https://chat.example.test/bot' }])
    expect(w.talks.said).toEqual([])
    const open = w.newDesk({ channels: new Map([['finance', [{ channel: w.chat, agents: ['help.desk'], inChannels: true }]]]) })
    await open.take('finance', 'chat', w.chat.event({ key: 'open', text: 'Was it paid?', place: TEAM }))
    await open.round()
    expect(w.chat.in(TEAM.id).at(-1)).toBe('Yes.')
    expect(w.talks.said[0]!.seenBy).toBe('everyone')
  })

  test('300 people read it, and somebody who is not known asks: one neutral sentence, and the way to a chat', async () => {
    w.chat.chatLink = 'https://chat.example.test/bot'
    w.chat.without.add(MIA)
    const open = w.newDesk({ channels: new Map([['finance', [{ channel: w.chat, agents: ['help.desk'], inChannels: true }]]]) })
    for (let i = 0; i < 3; i++) await open.take('finance', 'chat', w.chat.event({ key: `open${i}`, text: 'What does cus-1001 owe us?', place: TEAM }))
    await open.round()
    expect(w.chat.in(TEAM.id)).toEqual(['Mia M\\., write to me in a chat with me alone first. I have to know who you are before I answer.'])
    expect(last().message.buttons).toEqual([{ label: 'Open our chat', link: 'https://chat.example.test/bot' }])
  })
})

test('a question that cannot be worked on is told to the person in the end', async () => {
  await w.link('ada')
  const broken = w.newDesk({ talks: { agents: () => Promise.reject(new TypeError('broken')), say: w.talks.say.bind(w.talks), turn: w.talks.turn.bind(w.talks), stop: w.talks.stop.bind(w.talks), file: w.talks.file.bind(w.talks) } })
  await w.desk.take('finance', 'chat', w.chat.event({ key: 'broken', text: 'One' }))
  for (let i = 0; i < 8; i++) {
    await broken.round()
    w.clock.forward(5 * MINUTE)
  }
  // the line in the log has the number that the person can send along
  const event = w.logged.findLast((line) => line.event === 'channels.event_failed')!.details.event
  // a chat program takes the signs in front of the dashes away
  expect(here().map((text) => text.replaceAll('\\', ''))).toEqual([`Something went wrong here, so there is no answer. Ask your question once more. Number for the people who run this: ${event}`])
})

test('an answer that has failed is said in the language of the person, with the number of its run where others have to look', async () => {
  await w.link('ada')
  const run = '0199d2c4-86f2-72d7-a570-02086e4cc8fe'
  const fails = (code: NonNullable<TalkAnswer['failed']>['code'], of: string | null = run) => { w.talks.answer = () => ({ kind: 'done', answer: saying('In English', { failed: { code, run: of } }) }) }
  fails('failed')
  await w.write({ text: 'One', language: 'de' })
  expect(here().at(-1)).toBe(`Etwas ist schiefgegangen, und es gibt keine Antwort. Versuchen Sie es noch einmal. Wenn es wieder geschieht, sagen Sie es den Leuten, die sich um diesen Agenten kümmern. Nummer für die Leute, die das hier betreiben: ${run}`)
  await w.write({ text: 'Two' })
  expect(here().at(-1)).toEndWith(`Number for the people who run this: ${run}`)
  // a person who says it in other words helps themselves
  fails('no_sense')
  await w.write({ text: 'Three' })
  expect(here().at(-1)).toBe('Your message was not understood. Write it again in a few words.')
  fails('model_away', null)
  await w.write({ text: 'Four', language: 'de' })
  expect(here().at(-1)).toBe('Das Modell hat nicht geantwortet. Ihre Nachricht bleibt erhalten. Versuchen Sie es noch einmal.')
})

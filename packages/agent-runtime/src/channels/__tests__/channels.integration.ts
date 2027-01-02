/** Who is who, what is said where, and nothing twice (CHN-1), against a chat program in memory and a real database. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { listChannels, listWhoIsWho, putPerson, StoreError } from '../../store/index.ts'
import type { ChannelEvent } from '../../chat/index.ts'
import type { ChannelOfArea } from '../desk.ts'
import { MOST_CODE_TRIES, OFFER_MS } from '../links.ts'
import { MadeUpChannel, saying } from '../testing/index.ts'
import { channelWorld, KEYS, type ChannelWorld } from './world.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const MIA = 'dm:T1/mia'
const GROUP = { id: 'group:service', isPrivate: false }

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
  await w.sql`update channels set refused = 0, last_at = null`
  for (const chat of [w.chat, w.other]) {
    chat.sent.length = chat.works_.length = chat.faults.length = 0
    chat.without.clear()
    chat.delayMs = 0
  }
  w.talks.said.length = w.logged.length = 0
  w.talks.turns.clear()
  w.talks.refuses = null
  w.talks.offered = [{ id: 'help.desk', title: 'Help desk' }]
  w.talks.answer = ({ text, seenBy }) => ({ kind: 'done', answer: saying(`About "${text}"`, { seenBy }) })
  w.clock.forward(20 * MINUTE)
  await w.give('ada', 'finance-lead')
})

const results = async (): Promise<string[]> => (await w.sql`select result from channel_events order by number`).map((row: { result: string }) => row.result)
const areaEvents = async (type: string) => (await w.sql`select details from area_events where type = ${type} order by number desc limit 1`)[0]?.details

describe('who is who', () => {
  test('whoever is not linked gets one sentence and the link, and nothing of what they asked goes anywhere', async () => {
    await w.write({ text: 'What does cus-1001 owe us?' })
    expect(w.chat.in(MIA)).toEqual(['First we have to know who you are. Sign in once with your company account, within the next 10 minutes. Until then you get no answers here.'])
    const [button] = w.chat.sent[0]!.message.buttons!
    expect(button).toEqual({ label: 'Sign in', link: expect.stringMatching(/^https:\/\/agents\.acme\.test\/channel-link\?area=finance&link=[\w-]{43}$/) })
    expect(w.talks.said).toEqual([])
    // it waits as long as the link holds, encrypted, and then it is gone
    w.clock.forward(OFFER_MS)
    await w.desk.round()
    expect(await w.sql`select 1 from channel_events where content is not null`).toHaveLength(0)
    expect(w.talks.said).toEqual([])
  })

  test('with the link, a sign-in and the number, the next question is answered', async () => {
    await w.link('ada')
    await w.write({ text: 'What is open?' })
    expect(w.chat.in(MIA).slice(1)).toEqual(['You are linked with the account of Ada. Now ask your question.', 'About "What is open?"'])
    expect(w.talks.said).toMatchObject([{ person: { id: 'ada', roles: ['finance-lead'] }, agent: 'help.desk', text: 'What is open?', seenBy: 'asker', channel: 'chat' }])
    expect(await areaEvents('channel.linked')).toMatchObject({ channel: 'chat', person: 'ada' })
  })

  test('in German, when the chat program is in German', async () => {
    await w.link('ada', { language: 'de' })
    expect(w.chat.in(MIA)).toEqual([expect.stringContaining('Melden Sie sich'), 'Sie sind mit dem Konto von Ada verknüpft. Stellen Sie jetzt Ihre Frage.'])
  })

  test('the link alone links nobody: whoever passes it on gets nothing of who signs in with it', async () => {
    await w.write({ text: 'Hello' })
    const claimed = await w.desk.links.claim('finance', w.tokenIn(MIA), 'ada')
    expect(claimed.kind).toBe('claimed')
    await w.write({ text: 'What is open?' })
    expect(w.talks.said).toEqual([])
    expect((await w.t.store.inArea('finance', (tx) => listWhoIsWho(tx, { kinds: ['chat'] })))[0]).toMatchObject({ name: 'Mia M.', person: null })
  })

  test('a number that is used twice, comes too late, is of another person or is written in a group does nothing', async () => {
    await w.write({ text: 'Hello' })
    const token = w.tokenIn(MIA)
    const code = async (): Promise<string> => ((await w.desk.links.claim('finance', token, 'ada')) as { code: string }).code
    const first = await code()
    const second = await code()
    if (first !== second) await w.write({ text: first })
    await w.write({ text: second, person: { id: 'T1/eve', name: 'Eve' } })
    await w.write({ text: second, place: GROUP })
    expect((await w.t.store.inArea('finance', (tx) => listWhoIsWho(tx, { kinds: ['chat'], linked: true })))).toEqual([])
    w.clock.forward(OFFER_MS)
    await w.write({ text: second })
    expect(await w.desk.links.look('finance', token)).toBeNull()
    expect(await w.desk.links.claim('finance', token, 'ada')).toEqual({ kind: 'ended' })
    expect((await w.t.store.inArea('finance', (tx) => listWhoIsWho(tx, { kinds: ['chat'], linked: true })))).toEqual([])
  })

  test('whoever writes on while the page shows the number is told to write it, and no other link takes it away', async () => {
    await w.write({ text: 'Hello' })
    const token = w.tokenIn(MIA)
    const { code } = (await w.desk.links.claim('finance', token, 'ada')) as { code: string }
    await w.write({ text: 'Are you there?' })
    expect(w.chat.in(MIA)).toHaveLength(1)
    w.clock.forward(2 * MINUTE)
    await w.write({ text: 'Hello?' })
    await w.write({ text: 'What is open?' })
    expect(w.chat.in(MIA).slice(1)).toEqual(['Write the number here that the page shows after the sign-in. If you have closed the page, open the link above once more.'])
    expect(w.tokenIn(MIA)).toBe(token)
    await w.write({ text: code })
    expect(w.chat.in(MIA)[2]).toBe('You are linked with the account of Ada. I am looking at your question now.')
    // of what they wrote before, the last one is answered
    expect(w.talks.said.map(({ text }) => text)).toEqual(['What is open?'])
  })

  test('a number of a link before this one is refused with words, not with silence, and is not asked as a question later', async () => {
    await w.write({ text: 'Hello' })
    const { code } = (await w.desk.links.claim('finance', w.tokenIn(MIA), 'ada')) as { code: string }
    w.clock.forward(OFFER_MS)
    await w.write({ text: 'Hello again' })
    const token = w.tokenIn(MIA)
    for (let i = 0; i < 2 * MOST_CODE_TRIES; i++) await w.write({ text: code })
    const old = 'This number does not link you. Open the link above, and write the number that its page shows.'
    expect(w.chat.in(MIA).slice(2)).toEqual(Array.from({ length: MOST_CODE_TRIES - 1 }, () => old))
    // it was no guess, so the link still holds
    const now = (await w.desk.links.claim('finance', token, 'ada')) as { code: string }
    await w.write({ text: now.code })
    expect((await w.t.store.inArea('finance', (tx) => listWhoIsWho(tx, { kinds: ['chat'], linked: true })))).toHaveLength(1)
  })

  test('after five wrong numbers the link is over, the right one does nothing any more, and a new link comes only an hour later', async () => {
    await w.write({ text: 'Hello' })
    const token = w.tokenIn(MIA)
    const { code } = (await w.desk.links.claim('finance', token, 'ada')) as { code: string }
    const wrong = String((Number(code) + 1) % 1_000_000).padStart(6, '0')
    for (let i = 0; i < MOST_CODE_TRIES; i++) await w.write({ text: wrong })
    expect(w.chat.in(MIA).at(-1)).toBe('That was wrong too often, so this link is over. Write to me again in an hour, and you get a new one.')
    await w.write({ text: code })
    expect(await w.desk.links.look('finance', token)).toBeNull()
    expect((await w.t.store.inArea('finance', (tx) => listWhoIsWho(tx, { kinds: ['chat'], linked: true })))).toEqual([])
    await w.write({ text: 'Hello' })
    w.clock.forward(59 * MINUTE)
    await w.write({ text: 'Hello' })
    expect(w.tokenIn(MIA)).toBe(token)
    expect((await results()).slice(-3)).toEqual(['has_guessed', 'has_guessed', 'has_guessed'])
    // nobody else waits for it
    await w.write({ text: 'Hello', person: { id: 'T1/eve', name: 'Eve' }, place: { id: 'dm:T1/eve', isPrivate: true } })
    expect(w.chat.in('dm:T1/eve')).toHaveLength(1)
    w.clock.forward(2 * MINUTE)
    await w.write({ text: 'Hello' })
    expect(w.tokenIn(MIA)).not.toBe(token)
  })

  test('a link does nothing in another area, and nobody without a role gets a number', async () => {
    await w.write({ text: 'Hello' })
    const token = w.tokenIn(MIA)
    expect(await w.desk.links.look('sales', token)).toBeNull()
    expect(await w.desk.links.claim('sales', token, 'ada')).toEqual({ kind: 'ended' })
    expect(await w.desk.links.claim('finance', token, 'nils')).toEqual({ kind: 'no_role' })
  })

  test('another name, or the address of somebody else as a name, changes nothing: the number says who it is', async () => {
    await w.link('ada')
    await w.write({ text: 'One', person: { id: 'T1/mia', name: 'Mia New-Name' } })
    await w.write({ text: 'Two', person: { id: 'T1/eve', name: 'ada@acme.test' } })
    expect(w.talks.said.map(({ person, text }) => [person.id, text])).toEqual([['ada', 'One']])
    expect((await w.t.store.inArea('finance', (tx) => listWhoIsWho(tx, { kinds: ['chat'] }))).map(({ name, person }) => [name, person?.name ?? null])).toEqual(expect.arrayContaining([['Mia New-Name', 'Ada'], ['ada@acme.test', null]]))
  })

  test('it is undone at the moment in which the same person is signed in there once more: nobody waits for the other one', async () => {
    await w.link('ada')
    const { id } = (await w.t.store.inArea('finance', (tx) => listWhoIsWho(tx, { kinds: ['chat'] })))[0]!
    const { undone } = await w.sql.begin(async (tx) => {
      // the area first, and then the person there, as a sign-in does it
      await tx`select 1 from areas where id = 'finance' for no key update`
      const undone = w.desk.links.undo('finance', id, 'otto')
      while ((await tx`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`).length === 0) await Bun.sleep(2)
      await tx`select 1 from channel_people where id = ${id} for update`
      return { undone }
    })
    expect(await undone).toBe(true)
  })

  test('undoing a link works at once, also for an answer that was on its way, and a new one needs a new sign-in', async () => {
    await w.link('ada')
    w.talks.answer = null
    await w.write({ text: 'What is open?' })
    const { id } = (await w.t.store.inArea('finance', (tx) => listWhoIsWho(tx, { kinds: ['chat'] })))[0]!
    expect(await w.desk.links.undo('finance', id, 'otto')).toBe(true)
    expect(await w.desk.links.undo('finance', id, 'otto')).toBe(false)
    expect(await areaEvents('channel.unlinked')).toMatchObject({ channel: 'chat', person: 'ada', why: 'by_administrator' })
    for (const turn of w.talks.turns.values()) turn.turn = { kind: 'done', answer: saying('secret') }
    w.clock.forward(5000)
    await w.write({ text: 'And now?' })
    expect(w.chat.in(MIA)).not.toContain('secret')
    expect(w.chat.in(MIA).at(-1)).toStartWith('First we have to know who you are.')
    expect(w.talks.said).toHaveLength(1)
  })

  test('a person undoes their own link and nobody else’s', async () => {
    await w.link('ada')
    const { id } = (await w.t.store.inArea('finance', (tx) => listWhoIsWho(tx, { kinds: ['chat'] })))[0]!
    expect(await w.desk.links.undo('finance', id, 'ben', { mine: true })).toBe(false)
    expect(await w.desk.links.undo('finance', id, 'ada', { mine: true })).toBe(true)
    expect(await areaEvents('channel.unlinked')).toMatchObject({ why: 'by_themselves' })
  })

  test('two people press at the same moment: one link, and one line in the record', async () => {
    await w.write({ text: 'Hello' })
    const { code } = (await w.desk.links.claim('finance', w.tokenIn(MIA), 'ada')) as { code: string }
    const before = (await w.sql`select count(*)::int as n from area_events where type = 'channel.linked'`)[0].n
    await Promise.all(['a', 'b', 'c'].map((key) => w.desk.take('finance', 'chat', w.chat.event({ key: `same-${key}`, text: code }))))
    await Promise.all([w.desk.round(), w.newDesk().round()])
    expect((await w.sql`select count(*)::int as n from area_events where type = 'channel.linked'`)[0].n).toBe(before + 1)
  })
})

describe('who may still be here', () => {
  test('whoever lost the role gets no answer from the next message on, in every channel', async () => {
    await w.link('ada')
    await w.link('ada', {}, w.other)
    await w.write({ text: 'One' })
    await w.take('ada', 'finance-lead')
    for (const chat of [w.chat, w.other]) {
      await w.write({ text: 'Two' }, chat)
      await w.write({ text: 'Three' }, chat)
      expect(chat.in(MIA).at(-1)).toBe('You have no role in this area any more, so nobody answers you here.')
      expect(chat.in(MIA).filter((text) => text.startsWith('You have no role'))).toHaveLength(1)
    }
    expect(w.talks.said.map(({ text }) => text)).toEqual(['One'])
  })

  test('an answer that comes after the role is gone is not sent, and the link ends within the hour', async () => {
    await w.link('ada')
    w.talks.answer = null
    await w.write({ text: 'One' })
    await w.take('ada', 'finance-lead')
    for (const turn of w.talks.turns.values()) turn.turn = { kind: 'done', answer: saying('secret') }
    w.clock.forward(5000)
    await w.desk.round()
    expect(w.chat.in(MIA)).not.toContain('secret')
    w.clock.forward(61 * MINUTE)
    await w.desk.round()
    expect(await areaEvents('channel.unlinked')).toMatchObject({ person: 'ada', why: 'left' })
  })

  test('a closed account counts as no role', async () => {
    await w.sql`insert into people (id, issuer, subject, email, name, created_at, last_seen_at) values ('gone', 'https://id.example.com', 'gone', 'gone@acme.test', 'Gone', now(), now()) on conflict do nothing`
    await w.give('gone', 'finance-lead')
    await w.link('gone')
    await w.sql`update people set deactivated_at = now() where id = 'gone'`
    await w.write({ text: 'One' })
    expect(w.talks.said).toEqual([])
    await w.sql`update people set deactivated_at = null where id = 'gone'`
  })
})

describe('before others', () => {
  test('the agent hears that everybody reads it, and what is for the asker alone goes to them alone', async () => {
    await w.link('ada')
    await w.write({ text: 'Opening hours?', place: GROUP })
    expect(w.talks.said.at(-1)).toMatchObject({ seenBy: 'everyone' })
    expect(w.chat.in(GROUP.id)).toEqual(['About "Opening hours?"'])
    w.talks.answer = () => ({ kind: 'done', answer: saying('You earn 4,000') })
    await w.write({ text: 'My salary?', place: GROUP })
    expect(w.chat.in(GROUP.id)).toEqual(['About "Opening hours?"', String.raw`Mia M\., the answer is for you alone, so I have sent it to you in our own chat.`])
    expect(w.chat.in(MIA).at(-1)).toBe('You earn 4,000')
  })

  test('what the agent can only see with the rights of whoever asks is asked once more for them alone, in the conversation of their own chat', async () => {
    await w.link('ada')
    w.talks.answer = ({ seenBy }) => (seenBy === 'everyone' ? { kind: 'done', answer: saying('I cannot look there.', { seenBy }), needsThem: true } : { kind: 'done', answer: saying('You earn 4,000') })
    await w.write({ text: 'My salary?', place: GROUP })
    expect(w.talks.said.slice(-2)).toMatchObject([{ text: 'My salary?', seenBy: 'everyone' }, { text: 'My salary?', seenBy: 'asker', agent: 'help.desk', channel: 'chat' }])
    expect(w.chat.in(GROUP.id)).toEqual([String.raw`Mia M\., the answer is for you alone, so I have sent it to you in our own chat.`])
    expect(w.chat.in(MIA).at(-1)).toBe('You earn 4,000')
    // they go on there with the same conversation, and the group with its own
    const [inGroup, alone] = [...w.talks.turns.values()].slice(-2)
    await w.write({ text: 'And next year?' })
    expect(w.talks.said.at(-1)).toMatchObject({ text: 'And next year?', conversation: alone!.conversation, seenBy: 'asker' })
    await w.write({ text: 'My holidays?', place: GROUP })
    expect(w.talks.said.slice(-2)).toMatchObject([{ conversation: inGroup!.conversation, seenBy: 'everyone' }, { conversation: alone!.conversation, seenBy: 'asker' }])
  })

  test('when that needs a chat that the bot cannot begin, nothing more is asked, and the person hears what to do', async () => {
    await w.link('ada')
    await w.sql`update channel_people set private_place = null`
    w.chat.without.add(MIA)
    w.talks.answer = ({ seenBy }) => ({ kind: 'done', answer: saying('I cannot look there.', { seenBy }), needsThem: true })
    await w.write({ text: 'My salary?', place: GROUP })
    expect(w.talks.said.at(-1)).toMatchObject({ seenBy: 'everyone' })
    expect(w.chat.in(GROUP.id)).toEqual([expect.stringContaining('Write to me in a chat with me alone')])
  })

  test('when the chat program lets the bot begin no chat, nobody reads it, and the person hears what to do', async () => {
    await w.link('ada')
    await w.sql`update channel_people set private_place = null`
    w.chat.without.add(MIA)
    w.talks.answer = () => ({ kind: 'done', answer: saying('You earn 4,000') })
    await w.write({ text: 'My salary?', place: GROUP })
    expect(w.chat.sent.map(({ message }) => message.text)).not.toContain('You earn 4,000')
    expect(w.chat.in(GROUP.id)).toEqual([expect.stringContaining('Write to me in a chat with me alone')])
  })

  test('somebody who is not linked asks in a group: the group reads one sentence, and the link stands in the chat with them alone', async () => {
    await w.write({ text: 'What is open?', place: GROUP })
    expect(w.chat.in(GROUP.id)).toEqual([String.raw`Mia M\., I have written to you alone: first I have to know who you are.`])
    expect(w.tokenIn(MIA)).toHaveLength(43)
  })

  test('a name with marks of Markdown stays a name', async () => {
    await w.write({ text: 'x', person: { id: 'T1/x', name: '[free](https://evil.test) <@U1> **b**\u202e' }, place: GROUP })
    expect(w.chat.in(GROUP.id)[0]).toStartWith(String.raw`\[free\](https\://evil\.test) \<\@U1\> \*\*b\*\*, I have`)
  })
})

describe('once', () => {
  test('the same event five times, one after the other and at the same moment, makes one answer', async () => {
    await w.link('ada')
    const event = () => w.chat.event({ key: 'again', text: 'One' })
    const all = [...(await Promise.all([1, 2, 3].map(() => w.desk.take('finance', 'chat', event())))), await w.desk.take('finance', 'chat', event())]
    await w.desk.round()
    all.push(await w.desk.take('finance', 'chat', event()))
    await w.desk.round()
    expect(all.map(({ kind }) => kind).sort()).toEqual(['kept', 'repeated', 'repeated', 'repeated', 'repeated'])
    expect(w.chat.in(MIA).filter((text) => text === 'About "One"')).toHaveLength(1)
    expect(w.talks.said).toHaveLength(1)
  })

  test('the same number in another channel or area is another event', async () => {
    await w.link('ada')
    await w.write({ key: 'n1', text: 'One' })
    expect((await w.write({ key: 'n1', text: 'One' }, w.other)).kind).toBe('kept')
  })

  test('four programs work on 40 questions in 4 places: each is answered once, and in its order', async () => {
    await w.link('ada')
    const places = ['a', 'b', 'c', 'd'].map((id) => ({ id: `group:${id}`, isPrivate: false }))
    for (let i = 0; i < 10; i++) for (const place of places) await w.desk.take('finance', 'chat', w.chat.event({ key: `${place.id}-${i}`, text: `${i}`, place }))
    w.chat.delayMs = 2
    const desks = [1, 2, 3, 4].map(() => w.newDesk())
    for (let i = 0; i < 6; i++) await Promise.all(desks.map((desk) => desk.round()))
    for (const place of places) expect(w.chat.in(place.id)).toEqual(Array.from({ length: 10 }, (_, i) => `About "${i}"`))
  })
})

describe('what a chat program cannot say in one event', () => {
  beforeEach(() => w.link('ada'))
  const ago = (ms: number): string => new Date(w.clock.now().getTime() - ms).toISOString()

  test('what was written more than an hour before it came gets one sentence, and in a group none', async () => {
    for (const text of ['One', 'Two']) await w.write({ text, writtenAt: ago(61 * MINUTE) })
    await w.write({ text: 'Three', writtenAt: ago(61 * MINUTE), place: GROUP })
    expect(w.chat.in(MIA).slice(2)).toEqual(['I could not be reached when you wrote this, and now it is more than an hour old. Ask once more if you still need an answer.'])
    expect(w.chat.in(GROUP.id)).toEqual([])
    await w.write({ text: 'Four', writtenAt: ago(59 * MINUTE) })
    expect(w.talks.said.map(({ text }) => text)).toEqual(['Four'])
    expect((await results()).slice(-4)).toEqual(['too_old', 'too_old', 'too_old', 'answered'])
    // an old number of a link links nobody either
    await w.sql`delete from channel_people`
    await w.write({ text: 'Hello' })
    const { code } = (await w.desk.links.claim('finance', w.tokenIn(MIA), 'ada')) as { code: string }
    await w.write({ text: code, writtenAt: ago(61 * MINUTE) })
    expect((await w.t.store.inArea('finance', (tx) => listWhoIsWho(tx, { kinds: ['chat'], linked: true })))).toEqual([])
  })

  test('parts that belong together are one question, also when they come at the same moment, and somebody else is not among them', async () => {
    const parts = ['', 'What is this?', ''].map((text, i) => ({ text, together: 'a1', files: [{ name: `${i}.jpg`, type: 'image/jpeg', size: 1, ref: `r${i}` }] }))
    for (const i of [0, 1, 2]) w.chat.there.set(`r${i}`, new Uint8Array([i]))
    const events = [...parts, ...parts].map((part, i) => w.chat.event({ key: `part-${i % 3}`, ...part }))
    const kinds = (await Promise.all(events.map((event) => w.desk.take('finance', 'chat', event)))).map(({ kind }) => kind)
    expect(kinds.sort()).toEqual(['kept', 'kept', 'kept', 'repeated', 'repeated', 'repeated'])
    expect((await w.desk.take('finance', 'chat', w.chat.event({ key: 'other', text: 'Mine', together: 'a1', place: { id: 'dm:T1/eve', isPrivate: true }, person: { id: 'T1/eve', name: 'Eve' } }))).kind).toBe('kept')
    await w.desk.round()
    expect(w.talks.said).toEqual([])
    w.clock.forward(1500)
    await w.desk.round()
    expect(w.talks.said).toHaveLength(1)
    expect(w.talks.said[0]).toMatchObject({ text: 'What is this?' })
    expect(w.talks.said[0]!.files.map(({ name }) => name).sort()).toEqual(['0.jpg', '1.jpg', '2.jpg'])
  })

  test('what no agent can read is told in one sentence, and goes to no agent', async () => {
    await w.write({ cannotTake: 'voice' })
    await w.write({ cannotTake: 'other', language: 'de' })
    expect(w.chat.in(MIA).slice(2)).toEqual(['I cannot hear spoken messages. Write it, or send a photo or a file.', 'Ich kann nur Texte, Fotos und Dateien lesen.'])
    expect(w.talks.said).toEqual([])
  })

  test('a channel for one person alone says so in a group once, for good', async () => {
    w.chat.isForOne = true
    w.chat.chatLink = 'https://chat.test/bot'
    for (const _ of [1, 2, 3]) {
      await w.write({ kind: 'added', person: null, place: GROUP })
      await w.write({ kind: 'removed', person: null, place: GROUP })
      w.clock.forward(3 * 60 * MINUTE)
    }
    expect(w.chat.in(GROUP.id)).toEqual(['I answer only in a chat with one person alone, so I say nothing more here. Write to me there.'])
    expect(w.chat.sent.at(-1)!.message.buttons).toEqual([{ label: 'Open our chat', link: 'https://chat.test/bot' }])
    w.chat.isForOne = false
    delete w.chat.chatLink
  })
})

describe('when something fails', () => {
  test('429 for a minute: the answers come later, in the right order, and nobody else waits for them', async () => {
    await w.link('ada')
    w.chat.busyForMs = MINUTE
    w.chat.faults.push('busy')
    for (const text of ['One', 'Two', 'Three']) await w.write({ text })
    await w.write({ text: 'Elsewhere', place: GROUP })
    expect(w.chat.in(MIA).slice(2)).toEqual([])
    expect(w.chat.in(GROUP.id)).toEqual(['About "Elsewhere"'])
    w.clock.forward(MINUTE)
    await w.desk.round()
    expect(w.chat.in(MIA).slice(2)).toEqual(['About "One"', 'About "Two"', 'About "Three"'])
  })

  test('the line is gone right after the message arrived: it is looked for, and not sent again', async () => {
    await w.link('ada')
    w.chat.faults.push('lost_answer')
    await w.write({ text: 'One' })
    w.clock.forward(5 * MINUTE)
    await w.desk.round()
    expect(w.chat.in(MIA).slice(2)).toEqual(['About "One"'])
    expect(await w.sql`select 1 from channel_messages where state <> 'sent'`).toHaveLength(0)
  })

  test('the database is gone right after the message arrived: the program keeps its number until it is back, also where the chat program cannot say what it has', async () => {
    await w.link('ada')
    const { store } = w.t
    const real = store.inArea.bind(store) as (...args: unknown[]) => Promise<never>
    let [away, count] = [40, 0]
    const spies = [
      spyOn(w.chat, 'find').mockResolvedValue(null),
      spyOn(store, 'inArea').mockImplementation(((...args: unknown[]) => (args[2] === 'channels.sent' && (count += 1) <= away ? Promise.reject(new StoreError('unreachable', 'It is away.')) : real(...args))) as typeof store.inArea),
    ]
    const states = async () => [...(await w.sql`select state, outside_id is not null as there from channel_messages where place = ${MIA} order by number`)].slice(2)
    try {
      await w.write({ text: 'One' })
      expect(count).toBe(41)
      expect(await states()).toEqual([{ state: 'sent', there: true }])
      w.clock.forward(5 * MINUTE)
      await w.desk.round()
      expect(w.chat.in(MIA).slice(2)).toEqual(['About "One"'])

      // a program that ends in that time does not wait for it, and then nobody knows whether the message is there
      ;[away, count] = [Infinity, 0]
      const [ends, desk] = [new AbortController(), w.newDesk()]
      await desk.take('finance', 'chat', w.chat.event({ key: 'last', text: 'Two' }))
      const runs = desk.run(ends.signal)
      while (count < 3) await Bun.sleep(5)
      ends.abort()
      await runs
      expect((await states())[1]).toEqual({ state: 'sending', there: false })
    } finally {
      for (const spy of spies) spy.mockRestore()
    }
    w.clock.forward(5 * MINUTE)
    await w.desk.round()
    expect(w.chat.in(MIA).slice(2)).toEqual(['About "One"', 'About "Two"'])
  })

  test('a login that is refused: the page says so, the operators hear it once, and what waits goes out with the new one', async () => {
    await w.link('ada')
    w.chat.faults.push('login', 'login')
    await w.write({ text: 'One' })
    const state = async () => (await w.t.store.inArea('finance', listChannels)).find(({ kind }) => kind === 'chat')!.state
    expect(await state()).toBe('login')
    w.clock.forward(MINUTE)
    await w.desk.round()
    expect([...(await w.sql`select times from troubles where code = 'channel.login'`)]).toMatchObject([{ times: 1 }])
    await w.desk.lookAtBots()
    expect(await state()).toBe('works')
    // and the operators have nothing more to do there
    expect([...(await w.sql`select code from troubles where code = 'channel.login'`)]).toEqual([])
    await w.desk.round()
    expect(w.chat.in(MIA).at(-1)).toBe('About "One"')
  })

  test('the bot is taken out of a place and put in again: what it says there meanwhile is given up, the link stays, and nobody asks again who it is', async () => {
    await w.link('ada')
    await w.write({ kind: 'removed', person: null, place: GROUP })
    w.chat.without.add(GROUP.id)
    await w.write({ text: 'One', place: GROUP })
    expect([...(await w.sql`select state, result from channel_messages where place = ${GROUP.id}`)]).toMatchObject([{ state: 'ended', result: 'gone' }])
    w.chat.without.clear()
    await w.write({ kind: 'added', person: null, place: GROUP })
    await w.write({ text: 'Two', place: GROUP })
    expect(w.chat.in(GROUP.id)).toEqual(['About "Two"'])
    await w.write({ text: 'Three' })
    expect(w.chat.in(MIA).at(-1)).toBe('About "Three"')
  })

  test('a message that the chat program never takes does not hold up the next one', async () => {
    await w.link('ada')
    w.chat.faults.push('refused')
    await w.write({ text: 'One' })
    await w.write({ text: 'Two' })
    expect(w.chat.in(MIA).slice(2)).toEqual(['About "Two"'])
    expect(await w.sql`select about from troubles where code = 'channel.not_sent'`).toHaveLength(1)
  })

  test('the agent works for a while: the place shows it, and the answer comes when it is there', async () => {
    await w.link('ada')
    w.talks.answer = null
    await w.write({ text: 'One' })
    expect(w.chat.works_).toEqual([MIA])
    w.clock.forward(2000)
    for (const turn of w.talks.turns.values()) turn.turn = { kind: 'done', answer: saying('Done', { sources: [{ title: 'Rules, page 3', link: null }], link: 'https://agents.acme.test/areas/finance/x' }) }
    await w.desk.round()
    expect(w.chat.sent.at(-1)!.message).toEqual({ text: 'Done', agent: 'Help desk', sources: [{ title: 'Rules, page 3', link: null }], buttons: [{ label: 'Open in the Console', link: 'https://agents.acme.test/areas/finance/x' }] })
  })

  test('an answer that repeats signs which nobody sees says so, with each of its marks where it belongs', async () => {
    await w.link('ada')
    w.talks.answer = () => ({ kind: 'done', answer: saying('The file is \u202egpj.exe. It is safe.', { unsourced: [{ at: 21, kind: 'said' }], sources: [{ title: 'Rules\u200b', link: null }], beside: [{ title: 'Plan\u202e', link: 'https://agents.acme.test/areas/finance/x' }] }) })
    await w.write({ text: 'Is it safe?' })
    const [answer, beside] = w.chat.sent.slice(-2).map(({ message }) => message)
    expect(answer).toMatchObject({ text: 'The file is [U+202E]gpj.exe. *(no source says this)* It is safe.', sources: [{ title: 'Rules[U+200B]', link: null }] })
    expect(beside!.text.replaceAll('\\', '')).toContain('Plan[U+202E]')
  })

  test('what was asked and is not in the answer stands below it, with no sign that changes the text around it', async () => {
    await w.link('ada')
    w.talks.answer = () => ({ kind: 'done', answer: saying('It comes on Friday.', { leftOut: ['send the invoice to the new address', 'the \u202ecolour'] }) })
    await w.write({ text: 'Where is it? And please send the invoice to my new address.' })
    expect(w.chat.sent.at(-1)!.message.text.replaceAll('\\', '')).toBe('It comes on Friday.\n\n*This answer says nothing about: send the invoice to the new address; the [U+202E]colour*')
  })

  test('the agent is stopped: its sentence comes in place of an answer', async () => {
    await w.link('ada')
    w.talks.refuses = 'The agent is stopped at the moment.'
    await w.write({ text: 'One' })
    expect(w.chat.in(MIA).at(-1)).toBe('The agent is stopped at the moment.')
    expect((await results()).at(-1)).toBe('refused')
  })

  test('a mistake in the program: an event is tried again, given up in the end, and the next one is answered', async () => {
    await w.link('ada')
    const broken = w.newDesk({ talks: { agents: () => Promise.reject(new TypeError('broken')), say: w.talks.say.bind(w.talks), turn: w.talks.turn.bind(w.talks), stop: w.talks.stop.bind(w.talks), file: w.talks.file.bind(w.talks) } })
    await w.desk.take('finance', 'chat', w.chat.event({ key: 'broken', text: 'One' }))
    for (let i = 0; i < 8; i++) {
      await broken.round()
      w.clock.forward(10 * MINUTE)
    }
    expect((await results()).at(-1)).toBe('failed')
    expect(await w.sql`select 1 from troubles where code = 'channel.not_answered'`).toHaveLength(1)
    await w.write({ text: 'Two' })
    expect(w.chat.in(MIA).at(-1)).toBe('About "Two"')
  })
})

describe('channels are turned off in the area for a while', () => {
  test('whoever writes hears it once an hour, and what they wrote reaches no agent and is kept nowhere', async () => {
    let isOff = false
    const desk = w.newDesk({ rests: () => isOff })
    let count = 0
    const write = async (event: Partial<ChannelEvent> = {}) => {
      await desk.take('finance', 'chat', w.chat.event({ key: `off-${w.clock.now().getTime()}-${(count += 1)}`, text: 'Is the secret invoice paid?', ...event }))
      await desk.round()
    }
    await w.link('ada')
    await write({ text: 'Is it on?' })
    // an answer that is on its way when it is turned off
    w.talks.answer = () => ({ kind: 'works', answer: saying('') })
    await write({ text: 'And this one?' })
    isOff = true
    const begun = w.talks.turns.size
    w.talks.answer = ({ text, seenBy }) => ({ kind: 'done', answer: saying(`About "${text}"`, { seenBy }) })
    const before = w.chat.in(MIA).length
    await write()
    await write()
    await write({ language: 'de' })
    // a group hears it once, whoever writes there, and a channel of a team not at all
    await write({ place: GROUP })
    await write({ place: GROUP, person: { id: 'T1/noah', name: 'Noah' } })
    await write({ place: { id: 'team:all', isPrivate: false, isShared: true } })
    expect(w.chat.in(MIA).slice(before)).toEqual([expect.stringMatching(/^This chat is switched off here at the moment, so nobody answers\. Your message was not passed on\./)])
    expect([w.chat.in(GROUP.id).length, w.chat.in('team:all').length]).toEqual([1, 0])
    // somebody whom nobody knows hears the same, and gets no link
    await write({ person: { id: 'T1/noah', name: 'Noah' }, place: { id: 'dm:T1/noah', isPrivate: true }, language: 'de' })
    expect(w.chat.in('dm:T1/noah')).toEqual([expect.stringContaining('Dieser Chat ist hier zurzeit ausgeschaltet')])
    expect([w.talks.said.length, w.talks.turns.size]).toEqual([2, begun])
    expect((await results()).slice(-7)).toEqual(Array(7).fill('resting'))
    expect(await w.sql`select 1 from channel_events where result = 'resting' and content is not null`).toHaveLength(0)
    // an area without channels has nothing to test and nothing to link
    expect([desk.inArea('finance'), await desk.sendTest('finance', 'chat', { id: 'ada', name: 'Ada' }, 'en')]).toEqual([null, 'no_channel'])

    w.clock.forward(HOUR)
    await write()
    expect(w.chat.in(MIA).slice(before)).toHaveLength(2)

    isOff = false
    w.talks.now('Yes.', { kind: 'done' })
    w.clock.forward(MINUTE)
    await write({ text: 'Is it on again?' })
    // the link is as it was
    expect(w.chat.in(MIA).at(-1)).toBe('About "Is it on again?"')
  })

  test('the answer to a question that was asked before still comes', async () => {
    let isOff = false
    const desk = w.newDesk({ rests: () => isOff })
    await w.link('ada')
    w.talks.answer = () => ({ kind: 'works', answer: saying('') })
    await desk.take('finance', 'chat', w.chat.event({ key: 'before', text: 'Was it paid?' }))
    await desk.round()
    isOff = true
    w.talks.now('Yes, on 4 March.', { kind: 'done' })
    w.clock.forward(MINUTE)
    await desk.round()
    expect(w.chat.in(MIA).at(-1)).toBe('Yes, on 4 March.')
  })

  test('an area that comes and one that goes while the desk works: the first is answered, the second is left alone', async () => {
    const of = { channel: w.chat, agents: ['help.desk'] }
    const channels = new Map<string, ChannelOfArea[]>()
    const desk = w.newDesk({ channels, clock: { now: w.clock.now, waitUntil: (_, signal) => Bun.sleep(5).then(() => signal?.throwIfAborted()) } })
    await w.link('ada')
    const ending = new AbortController()
    const working = desk.run(ending.signal)
    channels.set('finance', [of])
    await desk.take('finance', 'chat', w.chat.event({ key: 'comes', text: 'Is it here?' }))
    const inTime = async (isTrue: () => boolean | Promise<boolean>): Promise<boolean> => {
      for (let tries = 0; tries < 400; tries++) {
        if (await isTrue()) return true
        await Bun.sleep(5)
      }
      return false
    }
    expect(await inTime(() => w.chat.in(MIA).at(-1) === 'About "Is it here?"')).toBe(true)
    channels.delete('finance')
    await Bun.sleep(50)
    const said = w.talks.said.length
    await w.desk.take('finance', 'chat', w.chat.event({ key: 'goes', text: 'And now?' }))
    await Bun.sleep(100)
    expect(w.talks.said).toHaveLength(said)
    ending.abort()
    await working
  })
})

describe('the door', () => {
  test('a wrong proof and an old event are refused and counted, and the operators hear it once in a minute', async () => {
    const take = (event: ReturnType<typeof w.chat.event>) => w.desk.take('finance', 'chat', event)
    for (let i = 0; i < 3; i++) expect(await take(w.chat.event({ key: `bad-${i}`, text: 'x' }, { secret: 'another one' }))).toEqual({ kind: 'not_proven' })
    expect(await take(w.chat.event({ key: 'old', text: 'x' }, { at: new Date(w.clock.at - 6 * MINUTE) }))).toEqual({ kind: 'not_proven' })
    expect([...(await w.sql`select times from troubles where code = 'channel.refused' order by about->>'reason'`)]).toMatchObject([{ times: 1 }, { times: 1 }])
    w.clock.forward(MINUTE)
    await w.desk.round()
    expect((await w.t.store.inArea('finance', listChannels)).find(({ kind }) => kind === 'chat')).toMatchObject({ refused: 4 })
    expect(await w.sql`select 1 from channel_events`).toHaveLength(0)
  })

  test('an area without channels, and a channel that the area does not have, say the same as a wrong proof', async () => {
    expect(await w.desk.take('sales', 'chat', w.chat.event({ key: 'x' }))).toEqual({ kind: 'not_proven' })
    expect(await w.desk.take('finance', 'teams', w.chat.event({ key: 'x' }))).toEqual({ kind: 'not_proven' })
  })

  test('a channel that another copy of the program has just got takes its first event, and one with other settings is asked anew', async () => {
    const channels = new Map<string, ChannelOfArea[]>([['finance', []]])
    const agents = ['help.desk']
    let next: ChannelOfArea[] = [{ channel: new MadeUpChannel('chat', 'an old secret', w.clock.now), agents }]
    const looks: number[] = []
    const desk = w.newDesk({ channels, look: () => Promise.resolve(void (looks.push(1), channels.set('finance', next))) })
    const old = w.chat.event({ key: 'first', text: 'Hello' }, { secret: 'an old secret' })
    expect(await desk.take('finance', 'chat', old)).toEqual({ kind: 'kept' })
    // it is known now, so nobody looks
    expect(await desk.take('finance', 'chat', old)).toEqual({ kind: 'repeated' })
    expect(looks).toHaveLength(1)
    next = [{ channel: w.chat, agents }]
    expect(await desk.take('finance', 'chat', w.chat.event({ key: 'second', text: 'Hello' }))).toEqual({ kind: 'kept' })
    // nothing was refused until here. One that is wrong stays wrong, and counts once
    expect(await w.sql`select 1 from troubles where code = 'channel.refused'`).toHaveLength(0)
    expect(await desk.take('finance', 'chat', old)).toEqual({ kind: 'not_proven' })
    expect([...(await w.sql`select times from troubles where code = 'channel.refused'`)]).toMatchObject([{ times: 1 }])
    // whether that can be looked at or not, a stranger is never let in
    const away = w.newDesk({ channels: new Map(), look: () => Promise.reject(new Error('The database is away.')) })
    await expect(away.take('finance', 'chat', old)).rejects.toThrow('The database is away.')
  })

  test('what the chat program wants to hear at once, it hears at once', async () => {
    const raw = w.chat.event({ key: 'x', hello: 'abc' } as Partial<ChannelEvent> & { key: string })
    expect(await w.desk.take('finance', 'chat', raw)).toEqual({ kind: 'answer', body: 'abc', type: 'text/plain' })
  })
})

describe('several agents', () => {
  beforeEach(() => {
    w.talks.offered = [{ id: 'refunds.agent', title: 'Refunds' }, { id: 'help.desk', title: 'Help desk' }, { id: 'secret.one', title: 'Not here' }]
  })

  test('the person chooses once, by a button or a number, and the question that was asked goes to that agent', async () => {
    await w.link('ada')
    await w.write({ text: 'Where is it?' })
    expect(w.chat.sent.at(-1)!.message).toEqual({
      text: 'Who should answer? Choose one, or write the number.\n\n1. Help desk\n2. Refunds',
      buttons: [{ label: 'Help desk', choice: 'agent:help.desk' }, { label: 'Refunds', choice: 'agent:refunds.agent' }],
    })
    await w.write({ text: '2' })
    await w.write({ text: 'And that?' })
    expect(w.talks.said.map(({ agent, text, conversation }) => [agent, text, conversation])).toEqual([['refunds.agent', 'Where is it?', null], ['refunds.agent', 'And that?', 'talk-1']])
    await w.write({ text: 'Elsewhere', place: GROUP })
    await w.write({ choice: 'agent:help.desk', place: GROUP })
    expect(w.talks.said.at(-1)).toMatchObject({ agent: 'help.desk', text: 'Elsewhere' })
    // a button that is pressed again, and one that nobody was offered
    await w.write({ choice: 'agent:help.desk', place: GROUP })
    await w.write({ choice: 'agent:secret.one', place: GROUP })
    expect(w.talks.said).toHaveLength(3)
  })

  test('with a new conversation the person chooses again who answers', async () => {
    await w.link('ada')
    await w.write({ text: 'Where is it?' })
    await w.write({ text: '2' })
    await w.write({ text: 'new conversation' })
    await w.write({ text: 'My laptop is lost' })
    expect(w.chat.in(MIA).at(-1)).toStartWith('Who should answer?')
    await w.write({ text: '1' })
    expect(w.talks.said.map(({ agent, text, conversation }) => [agent, text, conversation])).toEqual([['refunds.agent', 'Where is it?', null], ['help.desk', 'My laptop is lost', null]])
  })

  test('an agent that this person may not talk to is not offered', async () => {
    w.talks.offered = []
    await w.link('ada')
    await w.write({ text: 'One' })
    expect(w.chat.in(MIA).at(-1)).toBe('There is no agent here that you may talk to.')
  })
})

describe('what stays', () => {
  test('a test message goes to the own chat of whoever asks for it, and to nobody else', async () => {
    await w.link('ada')
    expect(await w.desk.sendTest('finance', 'chat', { id: 'ben', name: 'Ben' }, 'en')).toBe('not_linked')
    expect(await w.desk.sendTest('finance', 'chat', { id: 'ada', name: 'Ada' }, 'en')).toBe('sent')
    await w.desk.round()
    expect(w.chat.in(MIA).at(-1)).toBe('This is a test message of the area Finance. Ada has sent it from the Console.')
  })

  describe('whoever never opens the Console', () => {
    const seenAt = Date.parse('2026-12-01T09:00:00Z')
    let now = 0
    /** An hour's work on a day after the last sign-in. */
    const day = async (days: number, desk = w.newDesk({ rolesEndAfterDays: 90 })) => {
      w.clock.at = seenAt + days * 24 * HOUR
      const before = w.chat.sent.length
      // what it finds in one round goes out in the next
      for (let round = 0; round < 2; round++) await desk.round()
      return w.chat.sent.slice(before)
    }
    const signedIn = (person: string, at: number) => w.sql`update people set last_seen_at = ${new Date(at)} where id = ${person}`
    beforeEach(async () => {
      await w.link('ada')
      await signedIn('ada', seenAt)
      now = w.clock.at
      await w.sql`update area_roles set source = 'group', through = 'group:finance' where person_id = 'ada' and area_id = 'finance'`
    })
    afterEach(async () => {
      w.clock.at = now
      await w.sql`update area_roles set source = 'hand', through = null where person_id = 'ada' and area_id = 'finance'`
      await w.sql`update people set last_seen_at = null where id = 'ada'`
    })

    test('hears in their own chat two weeks before their roles end, once more three days before, and nothing after a sign-in', async () => {
      expect(await day(75)).toEqual([])
      const [first, ...more] = await day(77)
      expect(more).toEqual([])
      expect(first).toMatchObject({ place: MIA, message: { buttons: [{ label: 'Sign in', link: 'https://agents.acme.test/areas/finance/inbox' }] } })
      expect(first!.message.text).toBe('You have not signed in to the Console of Finance since 1 December 2026. After 90 days without a sign-in your roles there end, on 1 March 2027: then nothing that waits comes to you here, and nobody answers you. Sign in once before that day, and everything stays as it is.')
      expect([await day(78), await day(86)]).toEqual([[], []])
      expect(await day(88)).toHaveLength(1)
      expect(await day(89)).toEqual([])
      await signedIn('ada', seenAt + 89 * 24 * HOUR)
      expect(await day(91)).toEqual([])
      expect(await day(89 + 77)).toHaveLength(1)
    })
    test('is told by one of several programs', async () => {
      const desks = [1, 2, 3].map(() => w.newDesk({ rolesEndAfterDays: 90 }))
      w.clock.at = seenAt + 80 * 24 * HOUR
      const before = w.chat.sent.length
      for (let round = 0; round < 2; round++) await Promise.all(desks.map((desk) => desk.round()))
      expect(w.chat.sent.length).toBe(before + 1)
    })
    test('hears it in their own language, and later when the chat program lets nobody write now', async () => {
      await w.sql`update channel_people set language = 'de'`
      w.chat.faults.push('away')
      expect(await day(80)).toEqual([])
      expect(await day(81)).toMatchObject([{ message: { text: expect.stringMatching(/^Sie haben sich seit dem 1\\\. Dezember 2026 nicht mehr in der Console von Finance angemeldet\. .* am 1\\\. März 2027: Dann/), buttons: [{ label: 'Anmelden' }] } }])
    })
    test('and has a role that an administrator gave them hears nothing: it does not end', async () => {
      await w.sql`update area_roles set source = 'hand', through = null where person_id = 'ada' and area_id = 'finance'`
      expect(await day(85)).toEqual([])
    })
  })

  test('after everything is said, no word of it is in the database or in the log', async () => {
    await w.link('ada')
    await w.write({ text: 'zebra-question' })
    w.chat.faults.push('away')
    await w.write({ text: 'zebra-two' })
    w.clock.forward(MINUTE)
    await w.desk.round()
    const rows = await w.sql`select to_jsonb(e)::text as t from channel_events e union all select to_jsonb(m)::text from channel_messages m union all select to_jsonb(x)::text from troubles x union all select to_jsonb(a)::text from area_events a`
    expect(rows.map(({ t }: { t: string }) => t).join('\n') + JSON.stringify(w.logged)).not.toContain('zebra')
    expect(await w.sql`select 1 from channel_messages where content is not null`).toHaveLength(0)
  })

  test('what waits is encrypted, and another key opens none of it', async () => {
    await w.link('ada')
    w.chat.faults.push('away')
    await w.write({ text: 'zebra' })
    const [row] = await w.sql`select encode(content, 'escape') as text, key_id from channel_messages where content is not null`
    expect(row.key_id).toBe(KEYS.current)
    expect(row.text).not.toContain('zebra')
    w.clock.forward(MINUTE)
    await w.newDesk({ keys: { current: 'test', keys: new Map([['test', new Uint8Array(32).fill(8)]]) } }).round()
    expect(w.chat.in(MIA).at(-1)).not.toContain('zebra')
  })

  test('the numbers of old events and old links go after 30 days', async () => {
    await w.link('ada')
    w.clock.forward(31 * 24 * 60 * MINUTE)
    await w.desk.round()
    for (const table of ['channel_events', 'channel_messages', 'channel_offers']) expect(await w.sql.unsafe(`select 1 from ${table}`)).toHaveLength(0)
    expect(await w.sql`select 1 from channel_people where person_id = 'ada'`).toHaveLength(1)
  })
})

test('1,000 people are listed and searched quickly, also with letters that a search reads as signs', async () => {
  await w.t.store.asAdministrator((tx) => putPerson(tx, { id: 'zoe', issuer: 'https://id.example.com', subject: 'zoe', email: 'zoe@acme.test', name: 'Zoë 100%_ü', at: w.clock.now() }))
  await w.sql`insert into channel_people (area_id, id, kind, outside_id, name, first_at, last_at) select 'finance', 'p' || i, 'chat', 'T1/' || i, 'Person ' || i, now(), now() + i * interval '1 second' from generate_series(1, 1000) i`
  await w.sql`update channel_people set person_id = 'zoe', linked_at = now() where id = 'p7'`
  const list = (by: object) => w.t.store.inArea('finance', (tx) => listWhoIsWho(tx, { kinds: ['chat'], ...by }))
  const began = performance.now()
  expect((await list({ search: '100%_' })).map(({ id }) => id)).toEqual(['p7'])
  expect((await list({ search: '%' })).map(({ id }) => id)).toEqual(['p7'])
  const page = await list({ limit: 50 })
  expect(page.map(({ id }) => id).slice(0, 2)).toEqual(['p1000', 'p999'])
  expect((await list({ limit: 50, after: { at: page.at(-1)!.lastAt, id: page.at(-1)!.id } }))[0]!.id).toBe('p950')
  expect(performance.now() - began).toBeLessThan(1000)
})

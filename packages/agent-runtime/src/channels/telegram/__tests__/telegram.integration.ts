/** The bot for Telegram (CHN-4) on a real PostgreSQL, against the made-up Telegram of `infra/dev`: whatever people do there, and whatever Telegram refuses. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { DEV_TELEGRAM_BOT } from '../../../../../../infra/dev/fake-apps.ts'
import { listChannels } from '../../../store/index.ts'
import { saying } from '../../testing/index.ts'
import type { Turn } from '../../talks.ts'
import { wordFor } from '../index.ts'
import { LONGEST } from '../telegram.ts'
import { numberOf, type TelegramWorld, telegramWorld } from './world.ts'

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const HALF = 'The invoice inv-1001 was paid on 3 December'

let w: TelegramWorld
beforeAll(async () => {
  w = await telegramWorld()
})
afterAll(() => w.drop())
beforeEach(async () => {
  for (const table of ['channel_people', 'channel_events', 'channel_messages', 'troubles']) await w.sql.unsafe(`delete from ${table}`)
  w.telegram.reset()
  w.telegram.clearFaults()
  w.telegram.limits(false)
  w.instead = null
  w.talks.said.length = w.heard.length = w.asked.length = 0
  w.talks.turns.clear()
  w.talks.files.clear()
  w.talks.refuses = null
  w.talks.offered = [{ id: 'help.desk', title: 'Help desk', description: 'Answers questions about invoices' }]
  w.talks.answer = done('It was paid.')
  w.another()
  w.clock.forward(20 * MINUTE)
  await w.give('ada', 'finance-lead')
  await w.desk.lookAtBots()
})

const done = (text: string, more: Parameters<typeof saying>[1] = {}) => ({ seenBy }: { seenBy: 'asker' | 'everyone' }): Turn => ({ kind: 'done', answer: saying(text, { seenBy, ...more }) })
const later = async (ms = SECOND): Promise<void> => {
  w.clock.forward(ms)
  await w.round()
}
const say = (text: string, more: object = {}) => w.do('say', { person: 'mia', text, ...more })
const calls = (method: string) => w.asked.filter((one) => one.method === method).map(({ values }) => values)
const results = async (): Promise<string[]> => (await w.sql<Array<{ result: string }>>`select result from channel_events where result is not null order by number`).map(({ result }) => result)
const reasons = async (): Promise<Array<{ code: string; about: object }>> => [...(await w.sql<Array<{ code: string; about: object }>>`select code, about from troubles order by code`)]
const standing = async () => (await w.t.store.inArea('finance', listChannels)).find(({ kind }) => kind === 'telegram')!
/** What an entity stands on, by its kind. */
const looks = (): string[] => w.last('mia').entities.map(({ type, offset, length, url }) => `${type}: ${w.last('mia').text.slice(offset, offset + length)}${url ? ` -> ${url}` : ''}`)

describe('the address for events', () => {
  test('the bot gives it to Telegram itself, with a word that only the two know, and asks for no more than it reads', async () => {
    expect(w.telegram.state('telegram').webhook).toMatchObject({ url: w.url, has_secret: true, allowed_updates: ['message', 'edited_message', 'callback_query', 'my_chat_member'] })
    expect(await standing()).toMatchObject({ state: 'works', bot: 'Nexgile Agents', place: '@nexgile_agents_bot' })
    expect(w.channel.chatLink).toBe('https://t.me/nexgile_agents_bot')
    await w.desk.lookAtBots()
    expect(calls('setWebhook')).toHaveLength(1)
  })

  test('without the word, and with another one: 401, and nothing is kept', async () => {
    await w.sql`update channels set refused = 0`
    w.telegram.fault({ service: 'telegram', fault: 'wrong_signature', times: 1 })
    await w.telegram.do('telegram', 'say', { person: 'mia', text: 'Hello' })
    expect(w.heard.map(({ status }) => status)).toEqual([401])
    expect(await w.desk.take('finance', 'telegram', { headers: new Headers(), body: new TextEncoder().encode('{}') })).toEqual({ kind: 'not_proven' })
    expect((await w.sql`select 1 from channel_events`).length).toBe(0)
    await later(MINUTE)
    expect((await standing()).refused).toBe(2)
  })

  test('somebody has deleted it: it is there again. Another program has taken the bot: this one does not take it back, and says so', async () => {
    const api = (method: string, body: object) => fetch(`${w.telegram.url}/api.telegram.org/bot${DEV_TELEGRAM_BOT.token}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    await api('deleteWebhook', {})
    await w.desk.lookAtBots()
    expect(w.telegram.state('telegram').webhook.url).toBe(w.url)
    await api('setWebhook', { url: 'http://127.0.0.1:9/elsewhere' })
    await w.desk.lookAtBots()
    expect(w.telegram.state('telegram').webhook.url).toBe('http://127.0.0.1:9/elsewhere')
    expect((await standing()).state).toBe('login')
    // whoever starts a program anew wants the bot there
    w.another()
    await w.desk.lookAtBots()
    expect(w.telegram.state('telegram').webhook.url).toBe(w.url)
    expect((await standing()).state).toBe('works')
  })

  test('it can be taken away, with everything that still waits there', async () => {
    await w.channel.leave()
    expect(w.telegram.state('telegram').webhook).toMatchObject({ url: '', has_secret: false })
    expect(calls('deleteWebhook')).toEqual([{ drop_pending_updates: true }])
    // and it may be given again by the same program
    await w.desk.lookAtBots()
    expect(w.telegram.state('telegram').webhook.url).toBe(w.url)
  })

  test('without a token there is no call at all, and no event is taken', async () => {
    w.asked.length = 0
    w.another({ token: () => Promise.resolve(null) })
    await w.desk.lookAtBots()
    expect(w.asked).toEqual([])
    expect((await standing()).state).toBe('login')
    await w.telegram.do('telegram', 'say', { person: 'mia', text: 'Hello' })
    expect(w.heard.map(({ status }) => status)).toEqual([401])
  })

  test('the owner has made a new token: the page says so, and with the new one what waited is answered', async () => {
    await w.link('mia', 'ada')
    let token: string = DEV_TELEGRAM_BOT.token
    w.another({ token: () => Promise.resolve(token) })
    w.talks.answer = null
    await say('Was it paid?')
    token = '700000001:another-one-of-the-owner'
    w.talks.now('It was paid.', { kind: 'done' })
    await later()
    expect((await standing()).state).toBe('login')
    expect(await reasons()).toEqual([{ code: 'channel.login', about: { channel: 'telegram' } }])
    token = DEV_TELEGRAM_BOT.token
    await w.desk.lookAtBot('finance', 'telegram')
    for (let i = 0; i < 4; i++) await later(MINUTE)
    expect(w.said('mia').at(-1)).toBe('It was paid.\n\nHelp desk')
    expect((await standing()).state).toBe('works')
  })
})

describe('the first words', () => {
  test('whoever presses Start hears who has to come first, writes the number, and gets an answer in their own chat', async () => {
    await w.do('start', { person: 'mia', payload: 'from-the-poster' })
    expect(w.said('mia')).toEqual(['First we have to know who you are. Sign in once with your company account, within the next 10 minutes. Until then you get no answers here.'])
    expect(w.last('mia').keyboard).toEqual([[{ text: 'Sign in', url: expect.stringMatching(/^https:\/\/agents\.acme\.test\/channel-link\?area=finance&link=[\w-]{43}$/) }]])
    await w.link('mia', 'ada')
    expect(w.said('mia').at(-1)).toBe('You are linked with the account of Ada. Now ask your question.')
    await say('Was invoice inv-1001 paid?')
    expect(w.talks.said).toMatchObject([{ areaId: 'finance', person: { id: 'ada' }, agent: 'help.desk', text: 'Was invoice inv-1001 paid?', channel: 'telegram', seenBy: 'asker', files: [] }])
    expect(w.last('mia').text).toBe('It was paid.\n\nHelp desk')
    // the name of a person there says nothing about who it is here
    expect([...(await w.sql`select outside_id, name, private_place, person_id from channel_people`)]).toEqual([{ outside_id: numberOf('mia'), name: 'Mia Member', private_place: numberOf('mia'), person_id: 'ada' }])
  })

  test('Start and Help say who answers, and go to no agent', async () => {
    await w.link('mia', 'ada')
    for (const text of ['/start', '/help', '/start abc', '/start@nexgile_agents_bot']) await say(text)
    expect(w.said('mia').slice(-4)).toEqual(Array.from({ length: 4 }, () => 'Write your question to me here. You can ask: Help desk.'))
    expect(w.talks.said).toEqual([])
  })

  test('in German, for whoever has Telegram in German', async () => {
    await w.telegram.do('telegram', 'language', { person: 'mia', code: 'de-AT' })
    await say('Hallo')
    expect(w.said('mia')[0]).toStartWith('Zuerst müssen wir wissen, wer Sie sind.')
  })

  test('five wrong numbers: the chat has to wait an hour, and gets a new link after it', async () => {
    await say('Hello')
    const token = new URL(w.last('mia').keyboard![0]![0]!.url!).searchParams.get('link')!
    const claimed = await w.desk.links.claim('finance', token, 'ada')
    const code = claimed.kind === 'claimed' ? claimed.code : ''
    const wrong = String((Number(code) + 1) % 1_000_000).padStart(6, '0')
    for (let i = 0; i < 5; i++) await say(wrong)
    expect(w.said('mia').at(-1)).toBe('That was wrong too often, so this link is over. Write to me again in an hour, and you get a new one.')
    const count = w.said('mia').length
    for (const minutes of [0, 10, 40]) {
      w.clock.forward(minutes * MINUTE)
      // the right number is of no use any more either
      await say(code)
      await say('Hello')
    }
    expect(w.said('mia')).toHaveLength(count)
    expect(await results()).toContain('has_guessed')
    expect((await w.sql`select 1 from channel_people where person_id is not null`).length).toBe(0)
    // somebody else is not held up by it
    await w.do('start', { person: 'adam' })
    expect(w.said('adam')).toHaveLength(1)
    w.clock.forward(11 * MINUTE)
    await say('Hello')
    expect(w.said('mia')).toHaveLength(count + 1)
    expect(w.last('mia').keyboard![0]![0]!.text).toBe('Sign in')
  })
})

describe('what people send', () => {
  beforeEach(() => w.link('mia', 'ada'))

  test('a photo with words, a file, and an album of three photos as one question', async () => {
    const photo = { name: 'note.jpg', type: 'image/jpeg', text: 'made-up picture' }
    await say('What is on this delivery note?', { files: [photo] })
    await say('', { files: [{ name: 'Übersicht "März".csv', type: 'text/csv', text: 'a;b' }] })
    const [first, second] = w.talks.said
    expect(first).toMatchObject({ text: 'What is on this delivery note?', files: [{ name: expect.stringMatching(/^photo-\d+\.jpg$/), type: 'image/jpeg', size: 15 }] })
    expect(new TextDecoder().decode(await first!.files[0]!.bytes())).toBe('made-up picture')
    expect(second).toMatchObject({ text: '', files: [{ name: 'Übersicht "März".csv', type: 'text/csv', size: 3 }] })
    const count = w.said('mia').length
    await say('Three pages', { files: [1, 2, 3].map((n) => ({ name: `${n}.jpg`, type: 'image/jpeg', text: `page ${n}` })) })
    expect(w.talks.said).toHaveLength(2)
    await later(2 * SECOND)
    expect(w.talks.said).toHaveLength(3)
    const album = w.talks.said[2]!
    expect(album.text).toBe('Three pages')
    expect(await Promise.all(album.files.map(async ({ bytes }) => new TextDecoder().decode(await bytes())))).toEqual(['page 1', 'page 2', 'page 3'])
    await later()
    expect(w.said('mia')).toHaveLength(count + 1)
  })

  test('an event of an album that comes twice, and one that comes too late', async () => {
    const event = (id: number, album: string) => ({ headers: new Headers({ 'x-telegram-bot-api-secret-token': secret }), body: new TextEncoder().encode(JSON.stringify({ update_id: id, message: { message_id: id, media_group_id: album, date: Math.floor(w.clock.now().getTime() / 1000), chat: { id: Number(numberOf('mia')), type: 'private' }, from: { id: Number(numberOf('mia')), is_bot: false, first_name: 'Mia' }, photo: [{ file_id: `f${id}`, file_size: 1 }] } })) })
    w.instead = (method) => (method === 'getFile' ? Response.json({ ok: true, result: { file_path: 'photos/a.jpg' } }) : method === 'a.jpg' ? new Response('a page') : null)
    const secret = wordFor(DEV_TELEGRAM_BOT.token, w.url)
    const taken = []
    for (const [id, album] of [[1, 'x'], [2, 'x'], [2, 'x'], [1, 'x']] as const) taken.push((await w.desk.take('finance', 'telegram', event(id, album))).kind)
    // several at the same moment, in several programs
    taken.push(...(await Promise.all([3, 4, 5, 6].map((id) => w.desk.take('finance', 'telegram', event(id, 'y'))))).map(({ kind }) => kind))
    expect(taken).toEqual(['kept', 'kept', 'repeated', 'repeated', 'kept', 'kept', 'kept', 'kept'])
    await later(2 * SECOND)
    expect(w.talks.said.map(({ files }) => files.length)).toEqual([2, 4])
    await w.desk.take('finance', 'telegram', event(7, 'y'))
    await later(2 * SECOND)
    expect(w.talks.said.map(({ files }) => files.length)).toEqual([2, 4, 1])
  })

  test('a voice message cannot be heard, a sticker cannot be read, and a note of Telegram itself gets no answer', async () => {
    await say('', { voice: 4, files: [{ name: 'voice.ogg', text: 'made-up sound' }] })
    expect(w.said('mia').at(-1)).toBe('I cannot hear spoken messages. Write it, or send a photo or a file.')
    for (const other of ['sticker', 'location', 'contact', 'video', 'animation']) {
      const count = w.said('mia').length
      await say('', { other })
      expect(w.said('mia').slice(count)).toEqual(['I can only read texts, photos and files.'])
    }
    const count = w.said('mia').length
    await say('', { other: 'pinned' })
    expect(w.said('mia')).toHaveLength(count)
    expect(w.talks.said).toEqual([])
    expect(calls('getFile')).toEqual([])
  })

  test('a link that shows only words says where it leads', async () => {
    const text = 'Look at 🙂 this page and at https://b.test'
    await say(text, { entities: [{ type: 'text_link', offset: 11, length: 9, url: 'https://a.test/x' }, { type: 'text_link', offset: 28, length: 14, url: 'https://b.test' }] })
    expect(w.talks.said[0]!.text).toBe('Look at 🙂 this page (https://a.test/x) and at https://b.test')
  })

  test('a file that Telegram does not give any more, and one that is too large for it', async () => {
    w.instead = (method) => (method === 'getFile' ? Response.json({ ok: false, error_code: 400, description: 'Bad Request: file is too big' }, { status: 400 }) : null)
    await say('', { files: [{ name: 'a.pdf', text: 'x' }] })
    expect(w.said('mia').at(-1)).toBe('I could not open what you have sent. Send it once more, or write in words what is in it.')
    expect(await reasons()).toEqual([{ code: 'channel.file_not_read', about: { channel: 'telegram', code: 'http_400' } }])
  })

  test('a path that leads somewhere else than to a file is never asked for', async () => {
    for (const path of ['../getMe', 'documents/../../getMe', '/etc/passwd', 'https://acme.test/a.pdf', 'a?b', 'a#b', '']) {
      w.asked.length = 0
      w.instead = (method) => (method === 'getFile' ? Response.json({ ok: true, result: { file_id: 'x', file_path: path } }) : null)
      await expect(w.channel.file('x')).rejects.toMatchObject({ code: 'refused', word: 'file_elsewhere' })
      expect(w.asked.map(({ method }) => method)).toEqual(['getFile'])
    }
  })

  test('a changed question is asked anew while its answer is on its way, and nothing happens after it', async () => {
    w.talks.answer = null
    const { message_id } = await say('Was inv-1001 paid?')
    w.talks.answer = done('Yes, inv-1002 was paid.')
    await w.do('edit', { person: 'mia', message_id, text: 'Was inv-1002 paid?' })
    await later()
    expect(w.talks.said.map(({ text }) => text)).toEqual(['Was inv-1001 paid?', 'Was inv-1002 paid?'])
    expect(w.said('mia').filter((text) => text.startsWith('Yes'))).toEqual(['Yes, inv-1002 was paid.\n\nHelp desk'])
    await w.do('edit', { person: 'mia', message_id, text: 'Was inv-1003 paid?' })
    expect(w.talks.said).toHaveLength(2)
  })

  test('the same event five times makes one answer', async () => {
    const count = w.said('mia').length
    w.telegram.fault({ service: 'telegram', fault: 'sent_twice', times: 4 })
    await say('Once?')
    await later(10 * SECOND)
    expect(w.talks.said).toHaveLength(1)
    expect(w.said('mia')).toHaveLength(count + 1)
  })
})

describe('nobody was reached for a day', () => {
  test('only what was written in the last hour is answered, and whoever wrote before hears so once', async () => {
    await w.link('mia', 'ada')
    const count = w.said('mia').length
    const real = w.desk
    w.desk = { ...real, take: () => Promise.reject(new Error('away')), round: () => Promise.resolve(0) } as unknown as typeof real
    for (const [text, wait] of [['Yesterday', 20 * HOUR], ['Two hours ago', 90 * MINUTE], ['Half an hour ago', 30 * MINUTE]] as const) {
      await w.telegram.do('telegram', 'say', { person: 'mia', text })
      w.clock.forward(wait)
    }
    w.desk = real
    await w.telegram.settle(1000)
    for (let i = 0; i < 12; i++) await later(HOUR / 60)
    expect(w.talks.said.map(({ text }) => text)).not.toContain('Yesterday')
    expect(w.said('mia').slice(count).filter((text) => text.startsWith('I could not be reached'))).toHaveLength(1)
  })
})

describe('a group', () => {
  test('that adds the bot gets one sentence and then nothing, also when it adds it again', async () => {
    await w.do('group', { person: 'mia', add: true })
    expect(w.said('group')).toEqual(['I answer only in a chat with one person alone, so I say nothing more here. Write to me there.'])
    expect(w.last('group').keyboard).toEqual([[{ text: 'Open our chat', url: 'https://t.me/nexgile_agents_bot' }]])
    await w.telegram.do('telegram', 'privacy', { on: false })
    for (const text of ['Hello', '/start', '@nexgile_agents_bot was it paid?']) await say(text, { in_group: true })
    await say('', { in_group: true, files: [{ name: 'a.jpg', type: 'image/jpeg', text: 'x' }] })
    await w.do('group', { person: 'mia', add: false })
    await w.do('group', { person: 'mia', add: true })
    await later(HOUR)
    expect(w.said('group')).toHaveLength(1)
    expect(w.said('mia')).toEqual([])
    expect(w.talks.said).toEqual([])
    // nothing of what was written there is kept
    expect([...(await w.sql`select distinct result from channel_events order by 1`)]).toEqual([{ result: 'added' }, { result: 'removed' }])
    expect((await w.sql`select 1 from channel_people`).length).toBe(0)
  })
})

describe('what the bot says', () => {
  beforeEach(() => w.link('mia', 'ada'))

  test('the looks of a text, and no sign that means anything of itself', async () => {
    w.talks.answer = done('# Invoice\n\nIt is **paid** & *late*, see [the page](https://a.test/x?a=1&b=2) <b>x</b> `a_b`.\n\n1. one\n2. two **three**\n\n```js\nlet a = 1\n\nlet b\n```\n\n| a | b |\n|---|---|\n| 1 | ~~2~~ |\n\nSee [1] and [2].', {
      sources: [{ title: 'Rules 🙂', link: 'https://rules.test/1' }, { title: 'A note', link: null }],
    })
    await say('?')
    const { text } = w.last('mia')
    expect(text).toBe('Invoice\n\nIt is paid & late, see the page <b>x</b> a_b.\n\n1. one\n2. two three\n\nlet a = 1\n\nlet b\n\na | b\n1 | 2\n\nSee [1] and [2].\n\n1 Rules 🙂\n2 A note\n\nHelp desk')
    expect(looks()).toEqual([
      'bold: Invoice', 'bold: paid', 'italic: late', 'text_link: the page -> https://a.test/x?a=1&b=2', 'code: a_b', 'bold: three', 'pre: let a = 1\n\nlet b', 'strikethrough: 2', 'text_link: [1] -> https://rules.test/1', 'text_link: Rules 🙂 -> https://rules.test/1',
      'italic: Help desk',
    ])
    expect(calls('sendMessage').at(-1)).toMatchObject({ link_preview_options: { is_disabled: true } })
  })

  test('a long answer comes in parts of at most 4,096 characters, and nothing of it is lost', async () => {
    const lines = Array.from({ length: 900 }, (_, i) => `Line ${i} with **some** words 🙂.`)
    w.talks.answer = done(lines.join('\n\n'), { sources: Array.from({ length: 60 }, (_, i) => ({ title: `Source ${i} `.repeat(40), link: `https://a.test/${i}` })), link: 'https://agents.acme.test/x' })
    const count = w.said('mia').length
    await say('?')
    const parts = w.said('mia').slice(count)
    expect(parts.length).toBeGreaterThan(5)
    for (const part of parts) expect(part.length).toBeLessThanOrEqual(LONGEST)
    for (const [i, line] of lines.entries()) expect(parts.filter((part) => part.split('\n').includes(line.replaceAll('**', '')))).toHaveLength(i < 0 ? 0 : 1)
    expect(parts[0]).toEndWith(`Help desk (1/${parts.length})`)
    expect(w.in('mia').filter(({ bot, keyboard }) => bot && keyboard?.length).at(-1)!.text).toBe(parts.at(-1)!)
  })

  test('it says that it writes, and the answer grows with a button that stops it', async () => {
    w.talks.answer = null
    await say('A long one?')
    expect(w.telegram.state('telegram').actions).toEqual([`typing in ${numberOf('mia')}`])
    w.talks.now(HALF)
    await later()
    const growing = w.last('mia')
    expect(growing.text).toBe(`${HALF} …\n\nHelp desk`)
    expect(growing.keyboard).toEqual([[{ text: 'Stop', callback_data: expect.stringMatching(/^stop:[\w-]{36}$/) }]])
    w.talks.now(`${HALF}, and inv-1002 a day after it`)
    await later()
    expect(w.last('mia')).toMatchObject({ id: growing.id, text: `${HALF}, and inv-1002 a day after it …\n\nHelp desk` })
    w.heard.length = 0
    await w.do('press', { person: 'mia', message_id: growing.id, data: growing.keyboard![0]![0]!.callback_data })
    // the button is not at work any more, and it needed no call for that
    expect(JSON.parse(w.heard[0]!.body)).toEqual({ method: 'answerCallbackQuery', callback_query_id: expect.any(String) })
    expect(w.telegram.state('telegram').answered).toBe(1)
    expect([...w.talks.turns.values()].at(-1)!.turn.kind).toBe('stopped')
  })

  test('several agents: a button for each, also with a long name, and a number does the same', async () => {
    const long = `${'a'.repeat(60)}.${'b'.repeat(60)}`
    w.talks.offered = [{ id: 'help.desk', title: 'Help desk' }, { id: long, title: 'Refunds' }]
    w.another({}, { agents: ['help.desk', long] })
    await say('Was it paid?')
    const { keyboard, id } = w.last('mia')
    expect(keyboard!.flat().map(({ text }) => text)).toEqual(['Help desk', 'Refunds'])
    await w.do('press', { person: 'mia', message_id: id, data: keyboard![1]![0]!.callback_data })
    expect(w.talks.said).toMatchObject([{ agent: long, text: 'Was it paid?' }])
  })

  test('a file of an answer, with its name', async () => {
    const file = { ref: 'f1', name: 'März „neu“.csv', type: 'text/csv', size: 7, link: null }
    w.talks.files.set('f1', { owner: 'ada', file, bytes: new TextEncoder().encode('a;b\n1;2') })
    w.talks.answer = done('Here it is.', { files: [file] })
    await say('The list?')
    expect(w.said('mia').at(-1)).toBe('[März „neu“.csv]')
    expect(w.telegram.state('telegram').files.at(-1)).toMatchObject({ type: 'text/csv', text: 'a;b\n1;2' })
  })
})

describe('what Telegram refuses', () => {
  beforeEach(() => w.link('mia', 'ada'))

  test('somebody has blocked the bot, or deleted the account: the answer ends, and the others go on', async () => {
    w.talks.answer = null
    await say('Hello')
    await w.do('block', { person: 'mia' })
    w.talks.now('It was paid.', { kind: 'done' })
    await later()
    expect((await w.sql<Array<{ result: string }>>`select result from channel_messages order by number desc limit 1`)[0]).toEqual({ result: 'gone' })
    expect(await w.desk.sendTest('finance', 'telegram', { id: 'ada', name: 'Ada' }, 'en')).toBe('sent')
    await later()
    // whoever takes that back is as welcome as before
    await w.do('block', { person: 'mia', blocked: false })
    w.talks.answer = done('It was paid.')
    await say('And now?')
    expect(w.last('mia').text).toStartWith('It was paid.')
    w.talks.answer = null
    await say('And then?')
    await w.do('delete_account', { person: 'mia' })
    w.talks.now('It was paid.', { kind: 'done' })
    await later()
    expect((await w.sql<Array<{ result: string }>>`select result from channel_messages order by number desc limit 1`)[0]).toEqual({ result: 'gone' })
    expect((await standing()).state).toBe('works')
  })

  test('too many messages: it waits as long as Telegram asks for', async () => {
    const count = w.said('mia').length
    w.telegram.fault({ service: 'telegram', fault: 'limit_429', times: 1, retry_after: 7, path: 'sendMessage' })
    await say('Hello')
    expect(w.said('mia')).toHaveLength(count)
    await later(6 * SECOND)
    expect(w.said('mia')).toHaveLength(count)
    await later(2 * SECOND)
    expect(w.said('mia')).toHaveLength(count + 1)
  })

  test('its own mistakes: the answer is there once. A line that breaks after the message has arrived: it is there twice, because Telegram cannot be asked', async () => {
    const count = w.said('mia').length
    for (const [fault, times, there] of [['error_500', 2, 1], ['limit_429', 2, 2], ['lost_answer', 1, 4]] as const) {
      w.telegram.fault({ service: 'telegram', path: 'sendMessage', fault, times })
      await say('Was it paid?')
      for (let i = 0; i < 8; i++) await later(30 * SECOND)
      expect(w.said('mia')).toHaveLength(count + there)
    }
    expect(w.telegram.state('telegram').waiting_updates).toBe(0)
  })

  test('the limits of Telegram hold: ten questions in ten seconds and long answers are answered, each once and in its order', async () => {
    w.telegram.limits(true)
    const count = w.said('mia').length
    w.talks.answer = ({ text }) => ({ kind: 'done', answer: saying(`${text}: ${'word '.repeat(900)}`) })
    for (let i = 0; i < 10; i++) {
      await w.telegram.do('telegram', 'say', { person: 'mia', text: `Question ${i}` })
      await later()
    }
    for (let i = 0; i < 60; i++) await later()
    const said = w.said('mia').slice(count)
    expect(said.filter((text) => text.startsWith('Question')).map((text) => text.slice(0, 10))).toEqual(Array.from({ length: 10 }, (_, i) => `Question ${i}`))
    expect(said).toHaveLength(20)
  })

  test('the same text once more is no mistake, and a message that is gone comes anew', async () => {
    const id = await w.channel.answer(numberOf('mia'), { text: 'One' })
    await w.channel.change(numberOf('mia'), id, { text: 'One' })
    expect(w.channel.change(numberOf('mia'), '999999', { text: 'Two' })).rejects.toMatchObject({ code: 'refused', word: 'http_400' })
  })

  test('no error, no line of the log and no row in clear words holds the token or a text', async () => {
    for (const status of [400, 401, 403, 404, 500]) {
      w.instead = (method) => (method === 'sendMessage' ? Response.json({ ok: false, error_code: status, description: `Bad: secret words of ${DEV_TELEGRAM_BOT.token}` }, { status }) : null)
      await say(`Secret words ${status}`)
      await later(5 * SECOND)
    }
    w.instead = () => Promise.reject(new TypeError(`fetch failed for ${DEV_TELEGRAM_BOT.token}`))
    await say('Secret words too')
    const all = JSON.stringify([w.logged, await w.sql`select * from troubles`, await w.sql`select * from channels`, await w.sql`select id, key, place, result, conversation, turn from channel_events`, await w.sql`select key, place, result, outside_id from channel_messages`])
    expect(all).not.toContain(DEV_TELEGRAM_BOT.token)
    expect(all).not.toContain('made-up-telegram-token')
    expect(all).not.toMatch(/secret words/i)
  })
})

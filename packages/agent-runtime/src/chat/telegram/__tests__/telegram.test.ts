/** What the bot for Telegram reads out of an event, and how it writes a text, without a database. */
import { describe, expect, test } from 'bun:test'
import { TelegramChannel, wordFor } from '../index.ts'
import { writtenOf } from '../telegram.ts'

const TOKEN = '700000001:made-up'
const channel = new TelegramChannel({ token: () => Promise.resolve(TOKEN), address: 'https://a.test/x', mostOfAFile: 10 }, { fetch: () => Promise.reject(new Error('no call is made here')) })
const read = (update: unknown) => channel.read({ headers: new Headers(), body: new TextEncoder().encode(typeof update === 'string' ? update : JSON.stringify(update)) })
const chat = { id: 5, type: 'private' }
const from = { id: 5, is_bot: false, first_name: 'Mia' }
const message = (more: object) => ({ update_id: 1, message: { message_id: 7, date: 1_798_000_000, chat, from, ...more } })
const eventIn = (update: unknown) => {
  const said = read(update)
  if (said.kind !== 'event') throw new Error(said.kind)
  return said.event
}

describe('an event', () => {
  test('that is broken, or that nobody has asked for: nothing', () => {
    for (const body of ['', '[]', 'null', '"x"', '{', '{}', { update_id: 1 }, { update_id: 1, poll: {} }, { message: null }, { message: { text: 'x' } }, message({ from: undefined, text: 'x' }), message({ from: { ...from, is_bot: true }, text: 'x' }), message({ new_chat_title: 'x' }), message({ chat: { id: -5, type: 'group' }, text: 'x' }), { channel_post: { chat, text: 'x' } }]) {
      expect(read(body)).toEqual({ kind: 'nothing' })
    }
  })

  test('has a key of its own, also after a change', () => {
    expect(eventIn(message({ text: 'x' }))).toMatchObject({ kind: 'message', key: '5/7', person: { id: '5', name: 'Mia' }, place: { id: '5', isPrivate: true }, text: 'x', writtenAt: '2026-12-23T04:26:40.000Z' })
    expect(eventIn({ update_id: 9, edited_message: { message_id: 7, date: 1_798_000_000, edit_date: 1_798_000_060, chat, from, text: 'y' } })).toMatchObject({ kind: 'changed', key: '5/7:9', about: '5/7', text: 'y', writtenAt: '2026-12-23T04:27:40.000Z', saidAt: '2026-12-23T04:26:40.000Z' })
    // photos that were sent as one are kept under another key
    expect(eventIn({ update_id: 9, edited_message: { message_id: 7, date: 1_798_000_000, edit_date: 1_798_000_060, media_group_id: 'g', chat, from, photo: [{ file_id: 'p', file_size: 5 }], caption: 'y' } })).not.toHaveProperty('saidAt')
  })

  test('a button of a message that is no longer there does nothing, and does not stay at work', () => {
    const query = { id: '99', from, data: 'agent:help.desk' }
    expect(read({ update_id: 1, callback_query: query })).toEqual({ kind: 'answer', type: 'application/json', body: '{"method":"answerCallbackQuery","callback_query_id":"99"}' })
    expect(read({ update_id: 1, callback_query: { ...query, message: { message_id: 7, date: 0, chat } } })).toMatchObject({ kind: 'event', event: { choice: 'agent:help.desk' }, atOnce: {} })
  })

  test('a command is a command only at the beginning', () => {
    for (const [text, read] of [['/start', ''], ['/start\nabc', ''], ['/help@some_bot', ''], ['/starting', '/starting'], ['Write /start', 'Write /start'], ['/refund 5', '/refund 5']] as const) expect(eventIn(message({ text })).text).toBe(read)
  })

  test('entities that lie about where they are do no harm', () => {
    expect(eventIn(message({ text: 'abc', entities: [{ type: 'text_link', offset: 90, length: -4, url: 'https://a.test' }, { type: 'text_link' }, null, 5] })).text).toBeString()
  })
})

describe('the word with an event', () => {
  const check = (word: string | null) => channel.check({ headers: new Headers(word === null ? {} : { 'x-telegram-bot-api-secret-token': word }), body: new Uint8Array() })
  test('only the right one', async () => {
    const word = wordFor(TOKEN, 'https://a.test/x')
    // "1-256 characters. Only characters A-Z, a-z, 0-9, _ and - are allowed"
    expect(word).toMatch(/^[\w-]{43}$/)
    expect(await check(word)).toBe('right')
    for (const wrong of [null, '', word.slice(1), `${word}a`, word.toLowerCase(), wordFor(TOKEN, 'https://a.test/y'), wordFor('700000001:other', 'https://a.test/x'), TOKEN]) expect(await check(wrong)).toBe('wrong')
  })
})

describe('a text', () => {
  test('an entity counts in units of UTF-16, and stands on its own words', () => {
    const { text, entities } = writtenOf({ text: '🙂 **fat 🙂** and `x`' })
    expect(text).toBe('🙂 fat 🙂 and x')
    expect(entities).toEqual([{ type: 'bold', offset: 3, length: 6 }, { type: 'code', offset: 14, length: 1 }])
  })

  test('only an address of the web is a link', () => {
    for (const address of ['javascript:alert(1)', 'tg://user?id=5', 'file:///etc/passwd', 'data:text/html,x']) expect(writtenOf({ text: `[here](${address})` }).entities).toEqual([])
  })

  test('nothing is never sent', () => {
    for (const text of ['', ' ', '\n\n']) expect(writtenOf({ text }).text).toBe('…')
  })

  test('the foot stays small, however many and long the sources are', () => {
    const { text } = writtenOf({ text: 'x', agent: 'a'.repeat(1000), sources: Array.from({ length: 200 }, (_, i) => ({ title: `🙂${i}`.repeat(100), link: `https://a.test/${i}` })) })
    expect(text.length).toBeLessThan(1000)
    expect(text).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/)
  })
})

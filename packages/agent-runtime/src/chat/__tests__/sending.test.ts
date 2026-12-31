/** DOR-4: how a message goes out once, whoever sends it (`sending.ts`), and the number that links a person (`link-code.ts`). */
import { describe, expect, test } from 'bun:test'
import { codeIn, ChannelProblem, hashOfCode, isCode, newCode, newLinkToken, type Outgoing, problemOf, sendOnce, waitAfter, wordOf } from '../index.ts'
import { MadeUpChannel } from '../testing/index.ts'

const NOW = new Date('2026-12-31T09:00:00Z')
const chat = () => new MadeUpChannel('chat', 'secret', () => NOW)
const out = (more: Partial<Outgoing> = {}): Outgoing => ({ id: 'one', place: 'C1/1', createdAt: NOW, outsideId: null, version: 1, mayBeSent: false, ...more })
const noFiles = () => Promise.reject(new Error('asked for a file'))

describe('sendOnce', () => {
  test('a new message is written, and the next version changes it in its place', async () => {
    const c = chat()
    const id = await sendOnce(c, out(), { text: 'Working' }, noFiles)
    expect(await sendOnce(c, out({ outsideId: id, version: 2 }), { text: 'Finished' }, noFiles)).toBe(id)
    expect(c.sent.map(({ message, changed }) => [message.text, changed])).toEqual([['Finished', 1]])
  })

  test('nobody heard whether it arrived: it is looked for, and not written twice', async () => {
    const c = chat()
    c.faults.push('lost_answer')
    await expect(sendOnce(c, out(), { text: 'Working' }, noFiles)).rejects.toThrow('the line is gone')
    expect(await sendOnce(c, out({ mayBeSent: true }), { text: 'Working' }, noFiles)).toBe('m1')
    expect(c.in('C1/1')).toEqual(['Working'])
    // it never arrived: then it is written now
    expect(await sendOnce(c, out({ id: 'two', mayBeSent: true }), { text: 'Next' }, noFiles)).toBe('m2')
  })

  test('somebody deleted it: a whole message comes again, one that only changes what is there does not', async () => {
    const c = chat()
    expect(await sendOnce(c, out({ outsideId: 'm9', version: 2 }), { text: 'Finished' }, noFiles)).toBe('m1')
    expect(await sendOnce(c, out({ id: 'x', outsideId: 'm9', version: 2 }), { text: 'Over', isOnlyThere: true }, noFiles)).toBe('m9')
    expect(await sendOnce(c, out({ id: 'y', version: 2 }), { text: 'Over', isOnlyThere: true }, noFiles)).toBeNull()
    await expect(sendOnce(c, out({ id: 'z', outsideId: 'm9', version: 2 }), { text: 'Wor', grows: true }, noFiles)).rejects.toThrow('message_not_found')
    expect(c.sent).toHaveLength(1)
  })
})

test('how long a message waits: as long as it is told, a minute for a login, and longer each time while nobody answers', () => {
  expect(waitAfter(new ChannelProblem('busy', 'ratelimited', 30_000), 9)).toBe(30_000)
  expect(waitAfter(new ChannelProblem('busy', 'ratelimited'), 1)).toBe(5_000)
  expect(waitAfter(new ChannelProblem('login', 'token_revoked'), 1)).toBe(60_000)
  expect([1, 2, 3, 20].map((tries) => waitAfter(problemOf(new TypeError('fetch failed')), tries))).toEqual([2_000, 4_000, 8_000, 600_000])
})

test('a word of a chat program is a word, never a text', () => {
  expect(wordOf(new ChannelProblem('refused', 'channel_not_found'))).toBe('channel_not_found')
  expect(wordOf(new ChannelProblem('refused', 'Mia wrote: fix it'))).toBe('unknown')
})

test('the number of a link holds for this link alone, and nothing else in a message is one', () => {
  const [code, token] = [newCode(), newLinkToken()]
  expect(code).toMatch(/^\d{6}$/)
  expect(token).toMatch(/^[\w-]{43}$/)
  expect(isCode(hashOfCode('a', code), 'a', code)).toBe(true)
  expect(isCode(hashOfCode('a', code), 'b', code)).toBe(false)
  expect(isCode('', 'a', code)).toBe(false)
  expect([' 123 456 ', '123-456', '123456', 'fix 123456', '12345', '1234567'].map(codeIn)).toEqual(['123456', '123456', '123456', null, null, null])
})

import { describe, expect, test } from 'bun:test'
import type { Message } from '../../../shared/types'
import { SENDS_OVER_RELOAD_KEY, sendsOverReload, undelivered, type FailedSend } from '../failed-sends'

const user = (id: string, content: string): Message => ({ id, role: 'user', content, timestamp: 1 })
const answer = (id: string, content: string): Message => ({ id, role: 'assistant', content, timestamp: 1 })
const send = (messageId: string, content: string): FailedSend => ({ messageId, content, text: content })

// Found on 24 Dec 2026: two messages sent while the connection was down stood in the chat with an error below, and were
// gone after the reconnect, with everything that had been typed.
describe('messages whose sending failed with the connection', () => {
  const before = [user('s1', 'Is the timetable in good order?'), answer('s2', 'Yes.'), user('o1', 'And on Sunday?')]

  test('one that the server does not have comes back', () => {
    expect(undelivered([send('o1', 'And on Sunday?')], before, before.slice(0, 2)).map(s => s.messageId)).toEqual(['o1'])
  })

  test('one that arrived, under an id of the server or its own, does not', () => {
    expect(undelivered([send('o1', 'And on Sunday?')], before, [...before.slice(0, 2), user('s3', 'And on Sunday?')])).toEqual([])
    expect(undelivered([send('o1', 'And on Sunday?')], before, before)).toEqual([])
  })

  test('an older message with the same words is not the one that failed, and one that arrived stands for one send', () => {
    const twice = [user('s1', 'Go on'), answer('s2', 'Done.'), user('o1', 'Go on'), user('o2', 'Go on')]
    const failed = [send('o1', 'Go on'), send('o2', 'Go on')]
    expect(undelivered(failed, twice, twice.slice(0, 2)).map(s => s.messageId)).toEqual(['o1', 'o2'])
    expect(undelivered(failed, twice, [...twice.slice(0, 2), user('s3', 'Go on')]).map(s => s.messageId)).toEqual(['o2'])
  })

  test('an older message of this page with the same words, which the server has under its own id, is not it either', () => {
    const shown = [{ ...user('o0', 'Go on'), serverId: 's1', isPending: false }, answer('s2', 'Done.'), user('o1', 'Go on')]
    expect(undelivered([send('o1', 'Go on')], shown, [user('s1', 'Go on'), answer('s2', 'Done.')]).map(s => s.messageId)).toEqual(['o1'])
  })
})

// Found on 1 Jan 2027: a viewer became an editor in the moment in which their message went out. The connection ended, the page loaded again by
// itself, and the message was neither in the chat nor in the box.
describe('messages that were on their way when the page loads again', () => {
  function tab(limit = Number.POSITIVE_INFINITY) {
    const held = new Map<string, string>()
    const storage = {
      getItem: (key: string) => held.get(key) ?? null,
      setItem: (key: string, value: string) => { if (value.length > limit) throw new DOMException('full', 'QuotaExceededError'); held.set(key, value) },
      removeItem: (key: string) => { held.delete(key) },
    }
    return { held, page: (member?: string) => sendsOverReload(() => member, () => storage) }
  }
  const shown = [user('s1', 'Go on'), answer('s2', 'Done.'), user('o1', 'Go on')]
  const failed = new Map([['chat', [send('o1', 'Go on')]]])

  test('the next page reads them once and decides with the chat as the server has it', () => {
    const { page, held } = tab()
    page('mia').keep(failed, () => shown)
    const [[sessionId, sends]] = page('mia').take() as [[string, FailedSend[]]]
    expect(sessionId).toBe('chat')
    expect(held.size).toBe(0)
    expect(page('mia').take()).toEqual([])
    // The new page has nothing on the screen yet: the message from before with the same words is still not the one that failed
    expect(undelivered(sends, [], shown.slice(0, 2)).map(s => s.messageId)).toEqual(['o1'])
    expect(undelivered(sends, [], [...shown.slice(0, 2), user('s3', 'Go on')])).toEqual([])
    // The new page shows already what arrived: it did arrive
    const arrived = [...shown.slice(0, 2), user('s3', 'Go on')]
    expect(undelivered(sends, arrived, arrived)).toEqual([])
  })

  test('a second reload before the answer changes nothing', () => {
    const { page } = tab()
    page('mia').keep(failed, () => shown)
    const again = new Map(page('mia').take())
    page('mia').keep(again, () => [...shown.slice(0, 2), user('s3', 'Go on')])
    const [[, sends]] = page('mia').take() as [[string, FailedSend[]]]
    expect(undelivered(sends, [], [...shown.slice(0, 2), user('s3', 'Go on')])).toEqual([])
  })

  test('a message that was sent while the page was going already waits too, unless the server told of it', () => {
    const { page } = tab()
    const sent = (id: string, isPending: boolean) => ({ ...user(id, 'Look'), isPending, ...(!isPending && { serverId: `s-${id}` }) })
    page('mia').keep([['chat', [send('o1', 'Look')]], ['chat', [send('o2', 'Look')]], ['other', [send('o3', 'Look')]]], sessionId => sessionId === 'chat' ? [sent('o1', false), sent('o2', true)] : [sent('o3', false)])
    const kept = page('mia').take()
    expect(kept.map(([sessionId, sends]) => [sessionId, sends.map(s => s.messageId)])).toEqual([['chat', ['o2']]])
    expect(undelivered(kept[0]![1], [], [user('s-o1', 'Look')]).map(s => s.messageId)).toEqual(['o2'])
    // One that had not even left the page: it was still looking for its files
    page('mia').keep([['chat', [send('', 'Look')]]], () => [])
    expect(undelivered(page('mia').take()[0]![1], [], []).map(s => s.text)).toEqual(['Look'])
  })

  test('once it is decided nothing of it stays, and somebody else in the same tab reads nothing', () => {
    const { page, held } = tab()
    page('mia').keep(failed, () => shown)
    page('mia').keep(new Map(), () => shown)
    expect(held.size).toBe(0)
    page('mia').keep(failed, () => shown)
    expect(page('eddie').take()).toEqual([])
    expect(held.has(SENDS_OVER_RELOAD_KEY)).toBe(false)
  })

  test('files too large for the tab go without the words losing their place', () => {
    const { page } = tab(400)
    const file = { type: 'image' as const, path: 'a.png', name: 'a.png', mimeType: 'image/png', size: 600, base64: 'x'.repeat(600) }
    page('mia').keep(new Map([['chat', [{ ...send('o1', 'Look at this'), attachments: [file] }]]]), () => [])
    const [[, sends]] = page('mia').take() as [[string, FailedSend[]]]
    expect(sends).toHaveLength(1)
    expect(sends[0]!.text).toBe('Look at this')
    expect(sends[0]!.attachments).toBeUndefined()
  })
})

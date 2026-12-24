import { describe, expect, test } from 'bun:test'
import type { Message } from '../../../shared/types'
import { undelivered, type FailedSend } from '../failed-sends'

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
})

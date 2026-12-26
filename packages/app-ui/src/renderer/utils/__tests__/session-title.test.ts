import { describe, expect, it } from 'bun:test'
import type { Message, Session } from '../../../shared/types'
import { getSessionPreviewText, getSessionTitle } from '../session'

const user = (content: string, more: Partial<Message> = {}) => ({ id: content, role: 'user', content, timestamp: 1, ...more }) as Message
const session = (messages: Message[], name?: string) => ({ name, messages }) as Pick<Session, 'name' | 'preview'> & { messages: Message[] }

describe('title and preview of a chat', () => {
  it('come from what the person wrote, not from what the app, a coordinator or GitHub sent', () => {
    const messages = [user('internal brief', { hidden: true }), user('Your checklist still shows no line met', { sender: 'app' }), user('Merge pull request #3 now', { sender: 'coordinator' }), user('Add a test for the refund')]
    expect(getSessionTitle(session(messages))).toBe('Add a test for the refund')
    expect(getSessionPreviewText(session(messages, 'RAIL-16: Record arrival times'))).toBe('Add a test for the refund')
  })

  it('there is no preview when the person wrote nothing', () => {
    expect(getSessionPreviewText(session([user('Merge pull request #3 now', { sender: 'coordinator' })], 'RAIL-16'))).toBeNull()
  })
})

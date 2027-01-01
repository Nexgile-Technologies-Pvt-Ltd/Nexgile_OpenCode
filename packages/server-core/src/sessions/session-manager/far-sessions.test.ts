/** MCH-2: a chat that is on the machine of its thread, as whoever reads it in the workspace sees it. */
import { describe, expect, it } from 'bun:test'
import type { Message } from '@nexgile/core/types'
import { messagesWithWaiting } from './far-sessions'

const message = (id: string, more: Partial<Message> = {}): Message => ({ id, role: 'user', content: id, timestamp: 1, ...more })
const ids = (of: Parameters<typeof messagesWithWaiting>[0]) => messagesWithWaiting(of).map(m => m.id)

describe('messagesWithWaiting', () => {
  it('shows at the end what the machine did not take yet', () => {
    expect(ids({ messages: [message('a')] })).toEqual(['a'])
    expect(ids({ messages: [message('a')], farWaiting: [message('note-1', { sentAs: 'note-1', isQueued: true }), message('note-2', { sentAs: 'note-2', isQueued: true })] })).toEqual(['a', 'note-1', 'note-2'])
  })

  it('shows a message once when the chat of the machine is here before the word that the machine took it', () => {
    const messages = [message('a'), message('its-own-id', { sentAs: 'note-1' })]
    expect(ids({ messages, farWaiting: [message('note-1', { sentAs: 'note-1', isQueued: true }), message('typed', { sentAs: 'note-2', isQueued: true })] })).toEqual(['a', 'its-own-id', 'typed'])
    // The same words again are another message
    expect(ids({ messages, farWaiting: [message('its-own-id-2', { sentAs: 'note-3', content: 'its-own-id' })] })).toEqual(['a', 'its-own-id', 'its-own-id-2'])
    // Of before these names there were
    expect(ids({ messages, farWaiting: [message('nameless')] })).toEqual(['a', 'its-own-id', 'nameless'])
  })
})

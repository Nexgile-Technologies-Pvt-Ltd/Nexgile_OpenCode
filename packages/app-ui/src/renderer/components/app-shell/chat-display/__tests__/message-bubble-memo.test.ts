import { describe, expect, it } from 'bun:test'
import { messageBubblePropsEqual } from '../MessageBubble'
import type { Message } from '../../../../../shared/types'

const message = (extra: Partial<Message> = {}): Message =>
  ({ id: 'm1', role: 'user', content: 'How much time will it take?', timestamp: 1, ...extra }) as Message

// A message sent mid-run showed "Queued" for good: its accept and the turn's end changed only
// isQueued / isPending, which the bubble's memo ignored, so it never re-rendered.
describe('messageBubblePropsEqual', () => {
  it('re-renders when the queued or pending mark changes', () => {
    expect(messageBubblePropsEqual({ message: message({ isQueued: true }) }, { message: message({ isQueued: false }) })).toBe(false)
    expect(messageBubblePropsEqual({ message: message({ isPending: true }) }, { message: message({ isPending: false }) })).toBe(false)
  })

  it('still skips a re-render when nothing it shows changed', () => {
    expect(messageBubblePropsEqual({ message: message({ isQueued: false }) }, { message: message({ isQueued: false }) })).toBe(true)
  })

  // Restore sits beside Copy inside the bubble: it must appear once the checkpoint loads and
  // follow the session's running state, or it stays hidden / clickable mid-run.
  it('re-renders when the Restore action appears or its disabled state changes', () => {
    const restore = { sessionId: 's1', messageId: 'm1', disabled: false }
    expect(messageBubblePropsEqual({ message: message() }, { message: message(), restore })).toBe(false)
    expect(messageBubblePropsEqual({ message: message(), restore }, { message: message(), restore: { ...restore, disabled: true } })).toBe(false)
    expect(messageBubblePropsEqual({ message: message(), restore }, { message: message(), restore: { ...restore } })).toBe(true)
  })

  // An error's Retry re-sends the message before it: once the person writes after the error it
  // goes, and the memoized bubble must re-render for that.
  it('re-renders when the person writes after an error', () => {
    const error = message({ role: 'error', content: 'The provider failed' })
    expect(messageBubblePropsEqual({ message: error }, { message: error, followedUp: true })).toBe(false)
    expect(messageBubblePropsEqual({ message: error, followedUp: true }, { message: error, followedUp: true })).toBe(true)
  })
})

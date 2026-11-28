import { describe, expect, it } from 'bun:test'
import { handOffReply, projectReplyKey, takeOutgoingReply, withReplyDraft } from '../reply-drafts'

const ref = (messageId: string) => ({ messageId, role: 'assistant' as const, text: `words of ${messageId}` })

// Reply to a message: one reply per box, handed to the send that box starts
describe('reply drafts', () => {
  it('keeps one reply per box; a new Reply replaces the old one', () => {
    let drafts = withReplyDraft({}, 's1', ref('a'))
    drafts = withReplyDraft(drafts, 's1', ref('b'))
    drafts = withReplyDraft(drafts, projectReplyKey('p1'), ref('c'))
    expect(drafts).toEqual({ s1: ref('b'), 'project:p1': ref('c') })
  })

  it('cancelling takes only that box\'s reply away, and leaves the state as it was when there is none', () => {
    const drafts = { s1: ref('a'), s2: ref('b') }
    expect(withReplyDraft(drafts, 's1', null)).toEqual({ s2: ref('b') })
    expect(withReplyDraft(drafts, 's3', null)).toBe(drafts)
  })

  it('a handed-off reply is taken once, by the send of that box only', () => {
    handOffReply('s1', ref('a'))
    expect(takeOutgoingReply('s2')).toBeUndefined()
    expect(takeOutgoingReply('s1')).toEqual(ref('a'))
    // A Retry or a follow-up after it carries none
    expect(takeOutgoingReply('s1')).toBeUndefined()
  })
})

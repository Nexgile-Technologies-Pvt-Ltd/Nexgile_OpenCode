import { describe, expect, it } from 'bun:test'
import type { ArtifactConfig } from '@nexgile/core/types'
import {
  answerArtifactComments,
  artifactCommentStatus,
  artifactCommentsOf,
  commentDestinationOf,
  commentMessageText,
  commentReference,
  commentsGiven,
  commentsNamed,
  parseCommentInput,
} from '../comments'

// ART-40 (#273): comments on artifacts, the resolution rule and where they go.

const comment = (id: string, extra: Record<string, unknown> = {}) => ({
  id, version: 1, createdAt: '2026-11-19T00:00:00Z', text: 'Shorter', target: { kind: 'whole' }, ...extra,
})

function config(owner: ArtifactConfig['owner'], place: ArtifactConfig['provenance']['place'] = 'chat', extra: Partial<ArtifactConfig> = {}): ArtifactConfig {
  return {
    id: 'notes', type: 'doc', name: 'Notes', description: 'd', icon: 'doc', createdAt: '', updatedAt: '', currentVersion: 1,
    provenance: { sessionId: 'maker', turnId: 't', place, createdBy: 'agent', ...(place === 'thread' ? { projectId: 'p1', threadId: 't1' } : {}) },
    owner, origin: 'local', ...extra,
  }
}

describe('parseCommentInput', () => {
  it('keeps words, target, place and way; refuses empty words and unknown targets', () => {
    const parsed = parseCommentInput({ version: 2, text: ' Use percentages ', target: { kind: 'part', selection: { kind: 'slide', slideId: 's3' } }, send: 'now', at: { x: 1, y: 2, width: 3, height: 4, viewWidth: 900 } })
    expect(parsed).toEqual({ ok: true, input: { version: 2, text: 'Use percentages', target: { kind: 'part', selection: { kind: 'slide', slideId: 's3' } }, send: 'now', at: { x: 1, y: 2, width: 3, height: 4, viewWidth: 900 } } })
    expect(parseCommentInput({ version: 1, text: '  ', send: 'now' })).toMatchObject({ ok: false })
    expect(parseCommentInput({ version: 1, text: 'x', target: { kind: 'part', selection: { kind: 'html' } } })).toMatchObject({ ok: false })
    expect(parseCommentInput({ version: 1, text: 'x' })).toMatchObject({ ok: true, input: { send: 'hold', target: { kind: 'whole' } } })
    expect(parseCommentInput({ version: 0, text: 'x' })).toMatchObject({ ok: false })
  })
})

describe('references and the resolution rule', () => {
  it('finds a reference only as a whole word', () => {
    expect(commentReference('4d4dc4c9-aaaa')).toBe('comment 4d4dc4c9')
    expect(commentsGiven([{ id: 'c1' }, { id: 'c12' }], 'see comment c12 please')).toEqual(['c12'])
    expect(commentsNamed([{ id: '4d4dc4c9-aaaa' }, { id: 'ffffffff-bbbb' }], ['comment 4d4dc4c9'])).toEqual(['4d4dc4c9-aaaa'])
  })

  it('resolves sent comments given to the writing session, made on an earlier version; leaves named ones open', () => {
    const sentTo = { sessionId: 's1', place: 'chat' }
    const list = [
      comment('a', { sentAt: 'x', sentTo }),
      comment('b', { sentAt: 'x', sentTo }),
      comment('c'), // held
      comment('d', { sentAt: 'x', sentTo: { sessionId: 's2', place: 'chat' } }),
      comment('e', { sentAt: 'x', sentTo, version: 2 }), // on the new version itself
      comment('f', { sentAt: 'x', sentTo }), // not given yet
      'not a comment',
    ]
    const out = answerArtifactComments(list, 2, 's1', ['a', 'b', 'c', 'd', 'e'], ['b'])
    expect(out.resolved).toEqual(['a'])
    expect(out.leftOpen).toEqual(['b'])
    const byId = Object.fromEntries(artifactCommentsOf({ comments: out.comments }).map(c => [c.id, c]))
    expect(byId.a!.resolvedBy).toBe(2)
    expect(byId.b!.leftOpenBy).toBe(2)
    expect(byId.c!.resolvedBy).toBeUndefined()
    expect(byId.d!.resolvedBy).toBeUndefined()
    expect(byId.e!.resolvedBy).toBeUndefined()
    expect(byId.f!.resolvedBy).toBeUndefined()
    expect(out.comments.at(-1)).toBe('not a comment')
    // Left open stays open: a later version does not answer it
    expect(answerArtifactComments(out.comments, 3, 's1', ['b']).resolved).toEqual([])
  })

  it('reads status as of a version', () => {
    expect(artifactCommentStatus({})).toBe('held')
    expect(artifactCommentStatus({ sentAt: 'x' })).toBe('sent')
    expect(artifactCommentStatus({ sentAt: 'x', resolvedBy: 2 })).toBe('resolved')
    expect(artifactCommentStatus({ sentAt: 'x', resolvedBy: 2 }, 1)).toBe('sent')
    expect(artifactCommentStatus({ sentAt: 'x', leftOpenBy: 3 })).toBe('left-open')
  })
})

describe('where comments go', () => {
  it('per place: chat, thread, coordinator, a run (new chat, never the run), the person', () => {
    expect(commentDestinationOf(config({ kind: 'session', sessionId: 'maker' }))).toEqual({ kind: 'chat', sessionId: 'maker' })
    expect(commentDestinationOf(config({ kind: 'thread', projectId: 'p1', threadId: 't1', sessionId: 'th' }, 'thread'))).toEqual({ kind: 'thread', projectId: 'p1', threadId: 't1', sessionId: 'th' })
    expect(commentDestinationOf(config({ kind: 'coordinator', projectId: 'p1', sessionId: 'co' }, 'project-chat'))).toEqual({ kind: 'coordinator', projectId: 'p1', sessionId: 'co' })
    expect(commentDestinationOf(config({ kind: 'session', sessionId: 'run' }, 'scheduled'))).toEqual({ kind: 'new-chat', runSessionId: 'run' })
    expect(commentDestinationOf(config({ kind: 'session', sessionId: 'run' }, 'automation', { commentsChat: { sessionId: 'c9', createdAt: '' } }))).toEqual({ kind: 'chat', sessionId: 'c9' })
    expect(commentDestinationOf(config({ kind: 'user' }), 'beside')).toEqual({ kind: 'chat', sessionId: 'beside' })
    expect(commentDestinationOf(config({ kind: 'user' }))).toEqual({ kind: 'new-chat' })
  })
})

describe('commentMessageText', () => {
  it('names the artifact, each reference, version and target, quoting the artifact as data', () => {
    const text = commentMessageText({
      artifact: { id: 'notes', name: 'Notes "x"', type: 'slides', currentVersion: 3 },
      comments: [
        { id: 'aaaaaaaa-1', version: 3, text: 'Use percentages', target: { kind: 'part', selection: { kind: 'slide', slideId: 's3' } } },
        { id: 'bbbbbbbb-2', version: 3, text: 'Bigger', target: { kind: 'element', selector: 'svg > g:nth-child(2)', text: 'Revenue' } },
      ],
    })
    expect(text).toContain("slides artifact “Notes 'x'” (id notes), 2 comments sent together")
    expect(text).toContain('1. comment aaaaaaaa (version 3), on slide “s3”: Use percentages')
    expect(text).toContain('2. comment bbbbbbbb (version 3), on the element `svg > g:nth-child(2)` that reads “Revenue”: Bigger')
    expect(text).toContain('base 3')
    expect(text).toContain('unanswered')
  })
})

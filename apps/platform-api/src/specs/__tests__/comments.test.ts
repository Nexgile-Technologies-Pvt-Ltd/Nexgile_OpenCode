/**
 * SPC-05's comment service without a database: mentions as a body writes them, the checks of a body (credentials,
 * mention count), the list cursor, the answer of the routes against their schemas, the request bodies' limits and the
 * resolvers. The database side is in comments.integration.ts.
 */
import { describe, expect, test } from 'bun:test'
import {
  COMMENT_LIMITS,
  commentMention,
  commentMentions,
  CreateCommentThreadBody,
  EditCommentBody,
  ReplyCommentBody,
  SpecComment,
  SpecCommentThread,
} from '@nexgile/platform-client'
import { ResourceGrantRegistry } from '../../authz/authorize.ts'
import { ApiError } from '../../http/errors.ts'
import { markOfWords } from '../comment-kinds.ts'
import { checkBody, commentJson, decodeThreadCursor, encodeThreadCursor, registerCommentResolvers, threadJson, type CommentRow, type CommentsEnv, type ThreadRow } from '../comments.ts'

// Credential-shaped test values, built from parts so the repository holds none.
const GHP = ['ghp', 'aB3dE5gH7jK9mN1pQ3sT' + '5vW7yZ9bC1dE3fG5'].join('_')
const SK = ['sk', 'live', 'Ab3dE5gH7jK9mN1pQ3sT'].join('-')

const id = (n: number) => `0190f0e0-0000-7000-8000-${n.toString(16).padStart(12, '0')}`

/** An env with counted refusals and kept log lines. */
function fakeEnv() {
  const refused: Array<Record<string, string>> = []
  const lines: Array<Record<string, unknown>> = []
  const counter = { inc: () => {} }
  const env = {
    metrics: { created: counter, orphaned: counter, refused: { inc: (labels: Record<string, string>) => refused.push(labels) } },
    logger: { info: (_m: string, f: Record<string, unknown>) => lines.push(f), warn: () => {} },
  } as unknown as CommentsEnv
  return { env, refused, lines }
}

const errorOf = (fn: () => unknown): ApiError | null => {
  try {
    fn()
  } catch (err) {
    if (err instanceof ApiError) return err
    throw err
  }
  return null
}

describe('mentions', () => {
  test('a mention is written @[Name](user:<id>); the ids come out once each, lower-cased, in the order they appear', () => {
    const ben = id(1)
    const ana = id(2)
    expect(commentMention(ben, 'Ben Okafor')).toBe(`@[Ben Okafor](user:${ben})`)
    const body = `${commentMention(ben, 'Ben')} and ${commentMention(ana, 'Ana')}, then ${commentMention(ben, 'Ben again')} and @[Ben](user:${ben.toUpperCase()})`
    expect(commentMentions(body)).toEqual([ben, ana])
  })

  test('a name cannot end the mention early or break the line; an empty name is "someone"', () => {
    const ben = id(1)
    expect(commentMention(ben, 'Ben ]evil[ \n name')).toBe(`@[Ben evil[  name](user:${ben})`)
    expect(commentMentions(commentMention(ben, 'Ben ]evil[ \n name'))).toEqual([ben])
    expect(commentMention(ben, ' ] ')).toBe(`@[someone](user:${ben})`)
  })

  test('text that only looks like a mention is not one', () => {
    expect(commentMentions('@Ben, @[Ben](user:not-an-id), [Ben](user:' + id(1) + '), @[](user:' + id(1) + ')')).toEqual([])
    expect(commentMentions('@[Two\nlines](user:' + id(1) + ')')).toEqual([])
  })
})

describe('checkBody', () => {
  test('a body with a credential is refused naming the rule, never the value, and the refusal is counted (C18)', () => {
    for (const secret of [GHP, SK]) {
      const { env, refused, lines } = fakeEnv()
      const err = errorOf(() => checkBody(env, `Use this for the deploy: ${secret} thanks`, { document_id: id(9) }))
      expect(err?.code).toBe('secret_in_comment')
      expect(err?.status).toBe(422)
      expect(typeof (err?.details as { rule?: unknown }).rule).toBe('string')
      expect(JSON.stringify([err?.message, err?.details, lines])).not.toContain(secret)
      expect(refused).toEqual([{ reason: 'secret' }])
      expect(lines).toEqual([{ event: 'specs.comment.refused', reason: 'secret', document_id: id(9) }])
    }
  })

  test('ten mentions pass; an eleventh is 422 too_many_mentions with the count', () => {
    const ten = Array.from({ length: 10 }, (_, i) => commentMention(id(i + 1), `P${i}`)).join(' ')
    const { env, refused } = fakeEnv()
    expect(checkBody(env, ten, {})).toHaveLength(10)
    // the same person ten more times is still ten people
    expect(checkBody(env, `${ten} ${ten}`, {})).toHaveLength(10)
    const err = errorOf(() => checkBody(env, `${ten} ${commentMention(id(11), 'P10')}`, {}))
    expect(err?.code).toBe('too_many_mentions')
    expect(err?.status).toBe(422)
    expect(err?.details).toEqual({ max: COMMENT_LIMITS.mentionsPerComment, count: 11 })
    expect(refused).toEqual([{ reason: 'too_many_mentions' }])
  })

  test('an ordinary body passes and answers its mentions', () => {
    const { env, refused } = fakeEnv()
    expect(checkBody(env, `Looks good, ${commentMention(id(3), 'Ana')}. See \`sk-\` prefixes in the docs.`, {})).toEqual([id(3)])
    expect(refused).toEqual([])
  })
})

describe('request bodies', () => {
  const anchor = { type: 'document' as const }
  test('1 to 4,000 characters after trimming; 4,001 is refused', () => {
    expect(CreateCommentThreadBody.safeParse({ anchor, body: 'a'.repeat(COMMENT_LIMITS.bodyChars) }).success).toBe(true)
    expect(CreateCommentThreadBody.safeParse({ anchor, body: 'a'.repeat(COMMENT_LIMITS.bodyChars + 1) }).success).toBe(false)
    expect(CreateCommentThreadBody.safeParse({ anchor, body: '   \n ' }).success).toBe(false)
    expect(CreateCommentThreadBody.parse({ anchor, body: '  hi  ' }).body).toBe('hi')
    expect(ReplyCommentBody.safeParse({ body: '' }).success).toBe(false)
    expect(ReplyCommentBody.safeParse({ body: 'ok', reopen: true }).success).toBe(true)
    expect(EditCommentBody.safeParse({ body: 'a'.repeat(COMMENT_LIMITS.bodyChars + 1) }).success).toBe(false)
  })

  test('an anchor is a range, a quote or the whole document; nothing else, and no source from the body', () => {
    expect(CreateCommentThreadBody.safeParse({ anchor: { type: 'quote', quote: { exact: 'x' } }, body: 'b' }).success).toBe(true)
    expect(CreateCommentThreadBody.safeParse({ anchor: { type: 'quote' }, body: 'b' }).success).toBe(false)
    expect(CreateCommentThreadBody.safeParse({ anchor: { type: 'paragraph' }, body: 'b' }).success).toBe(false)
    expect(CreateCommentThreadBody.safeParse({ anchor, body: 'b', source: 'agent' }).success).toBe(false)
    expect(ReplyCommentBody.safeParse({ body: 'b', sourceRef: { runId: 'x' } }).success).toBe(false)
  })
})

describe('the thread cursor', () => {
  test('round trip; anything else is 400 validation_failed', () => {
    const t = { moment: '2026-12-02T10:00:00.123456Z', id: id(5) }
    expect(decodeThreadCursor(encodeThreadCursor(t))).toEqual({ at: t.moment, id: t.id })
    // as an earlier release wrote it
    expect(decodeThreadCursor(encodeThreadCursor({ ...t, moment: '2026-12-02T10:00:00.123Z' }))).toEqual({ at: '2026-12-02T10:00:00.123Z', id: t.id })
    expect(decodeThreadCursor(undefined)).toBeNull()
    for (const bad of ['nope', Buffer.from('t.2026-13-45T99:00:00.000Z.' + id(5)).toString('base64url'), Buffer.from('s.2026-12-02T10:00:00.123Z.' + id(5)).toString('base64url'), 'a+b/']) {
      expect(errorOf(() => decodeThreadCursor(bad))?.code).toBe('validation_failed')
    }
  })
})

describe('the answer', () => {
  const at = new Date('2026-12-02T10:00:00.000Z')
  const thread: ThreadRow = {
    id: id(1),
    projectId: id(2),
    documentId: id(3),
    anchor: { type: 'document' },
    status: 'open',
    membersOnly: false,
    orphanedAt: null,
    resolvedBy: null,
    resolvedByName: null,
    resolvedAt: null,
    createdBy: id(4),
    createdByName: 'Ana',
    createdAt: at,
    updatedAt: at,
    agentRating: null,
    ratedBy: null,
    ratedByName: null,
    ratedAt: null,
    kind: null,
    offer: null,
    other: null,
    flag: null,
    flagPlace: null,
    kept: false,
    notAProblem: null,
    settledBy: null,
  }
  const comment: CommentRow = {
    id: id(6),
    threadId: id(1),
    authorUserId: id(4),
    authorName: 'Ana',
    source: 'mcp',
    sourceRef: { clientName: 'Test client', clientVersion: '1.0' },
    body: `Hello ${commentMention(id(7), 'Ben')}`,
    mentions: [id(7)],
    editedAt: null,
    deletedAt: null,
    createdAt: at,
    isCheck: false,
  }

  test('a thread and its comments match the route schemas; a deleted author is null (shown as "Deleted user")', () => {
    const json = threadJson(thread, [comment, { ...comment, id: id(8), authorUserId: null, authorName: null, source: 'person', sourceRef: null, body: '', mentions: [], deletedAt: at }], { newFrom: id(8) })
    expect(SpecCommentThread.parse(json)).toEqual(json)
    expect(json.comments[1]).toMatchObject({ authorUserId: null, authorName: null, sourceRef: {}, body: '', deletedAt: at.toISOString() })
    expect(SpecComment.parse(commentJson(comment))).toEqual(commentJson(comment))
  })
})

test('RVW-2: the mark of a passage’s words changes with a word, not with the spaces between them', () => {
  expect(markOfWords(' The numbers  are\nadded. ')).toBe(markOfWords('The numbers are added.'))
  expect(markOfWords('The numbers are added!')).not.toBe(markOfWords('The numbers are added.'))
  expect(markOfWords('The numbers are added.')).toMatch(/^[0-9a-f]{64}$/)
})

describe('resolvers', () => {
  test('both are registered once', () => {
    const registry = new ResourceGrantRegistry()
    registerCommentResolvers(registry)
    const thread = registry.get('spec_comment_thread')
    const comment = registry.get('spec_comment')
    expect(thread).toBeDefined()
    expect(comment).toBeDefined()
    registerCommentResolvers(registry)
    expect(registry.get('spec_comment_thread')).toBe(thread)
    expect(registry.get('spec_comment')).toBe(comment)
  })
})

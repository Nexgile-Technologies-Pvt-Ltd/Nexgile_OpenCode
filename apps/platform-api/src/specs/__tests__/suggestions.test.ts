/**
 * SPC-04's suggestion service without a database: the checks of a create's body, the cut of the texts kept on the
 * record, the source key of the limits, the list cursor, the anchor of a new suggestion in a live document, the
 * answer of the routes and the rule for approved documents. The database side is in suggestions.integration.ts.
 */
import { describe, expect, test } from 'bun:test'
import { SUGGESTION_LIMITS, Suggestion } from '@nexgile/platform-client'
import { yjsAdapter } from '@nexgile/spec-editor'
import { ResourceGrantRegistry } from '../../authz/authorize.ts'
import {
  answeredNote,
  checkCreateInput,
  cutUtf8,
  decodeSuggestionCursor,
  encodeSuggestionCursor,
  registerLockedDecisionCheck,
  registerSuggestionResolver,
  resolveInputAnchor,
  sourceKeyOf,
  suggestionJson,
  type SuggestionRow,
} from '../suggestions.ts'

const fieldOf = (fn: () => unknown) => {
  try {
    fn()
  } catch (err) {
    const e = err as { code?: string; details?: Array<{ path: string }> }
    return { code: e.code, path: e.details?.[0]?.path }
  }
  return null
}

describe('checkCreateInput', () => {
  const anchor = { quote: { exact: 'x' } }
  test('text by kind: a deletion has none, an insertion and a replacement need some', () => {
    expect(fieldOf(() => checkCreateInput({ kind: 'delete', anchor }))).toBeNull()
    expect(fieldOf(() => checkCreateInput({ kind: 'insert', anchor, text: 'a' }))).toBeNull()
    expect(fieldOf(() => checkCreateInput({ kind: 'replace', anchor, text: 'a' }))).toBeNull()
    expect(fieldOf(() => checkCreateInput({ kind: 'delete', anchor, text: '' }))).toEqual({ code: 'validation_failed', path: 'body.text' })
    expect(fieldOf(() => checkCreateInput({ kind: 'insert', anchor }))).toEqual({ code: 'validation_failed', path: 'body.text' })
    expect(fieldOf(() => checkCreateInput({ kind: 'replace', anchor, text: '' }))).toEqual({ code: 'validation_failed', path: 'body.text' })
  })

  test('64 KB of UTF-8 at most, counted in bytes, not characters', () => {
    expect(fieldOf(() => checkCreateInput({ kind: 'insert', anchor, text: 'a'.repeat(SUGGESTION_LIMITS.textBytes) }))).toBeNull()
    expect(fieldOf(() => checkCreateInput({ kind: 'insert', anchor, text: 'a'.repeat(SUGGESTION_LIMITS.textBytes + 1) }))).toEqual({ code: 'validation_failed', path: 'body.text' })
    // 21,846 three-byte characters: under the schema's character limit, over the byte limit
    expect(fieldOf(() => checkCreateInput({ kind: 'insert', anchor, text: '語'.repeat(21_846) }))).toEqual({ code: 'validation_failed', path: 'body.text' })
  })
})

describe('cutUtf8', () => {
  test('a text that fits is kept whole', () => {
    expect(cutUtf8('hello', 5)).toEqual({ text: 'hello', cut: false })
    expect(cutUtf8('', 0)).toEqual({ text: '', cut: false })
  })

  test('a cut never splits a character, a surrogate pair or a byte sequence', () => {
    expect(cutUtf8('héllo', 2)).toEqual({ text: 'h', cut: true })
    expect(cutUtf8('héllo', 3)).toEqual({ text: 'hé', cut: true })
    expect(cutUtf8('a😀b', 4)).toEqual({ text: 'a', cut: true })
    expect(cutUtf8('a😀b', 5)).toEqual({ text: 'a😀', cut: true })
    const long = 'é'.repeat(9000)
    const out = cutUtf8(long, SUGGESTION_LIMITS.displayBytes)
    expect(out.cut).toBe(true)
    expect(Buffer.byteLength(out.text)).toBe(SUGGESTION_LIMITS.displayBytes)
    expect(long.startsWith(out.text)).toBe(true)
  })
})

describe('sourceKeyOf', () => {
  test('a person, a token, an MCP client of a person, an agent run, an automation', () => {
    expect(sourceKeyOf({ userId: 'u1', source: 'person' })).toBe('person:u1')
    expect(sourceKeyOf({ userId: 'u1', source: 'api', sourceDetails: { tokenId: 'tok_1', tokenName: 'CI' } })).toBe('api:tok_1')
    expect(sourceKeyOf({ userId: 'u1', source: 'mcp', sourceDetails: { clientName: 'Client' } })).toBe('mcp:u1:Client')
    expect(sourceKeyOf({ userId: 'u2', source: 'mcp', sourceDetails: { clientName: 'Client' } })).toBe('mcp:u2:Client')
    expect(sourceKeyOf({ userId: 'u1', source: 'agent', sourceDetails: { agentRunId: 'run_9' } })).toBe('agent:run_9')
    expect(sourceKeyOf({ userId: 'u1', source: 'automation', sourceDetails: { automationId: 'auto_3' } })).toBe('automation:auto_3')
  })

  test('without details the actor’s sourceRef, then the person, decides; at most 300 characters', () => {
    expect(sourceKeyOf({ userId: 'u1', source: 'api', sourceRef: 'tok_ref' })).toBe('api:tok_ref')
    expect(sourceKeyOf({ userId: 'u1', source: 'api' })).toBe('api:u1')
    expect(sourceKeyOf({ userId: 'u1', source: 'mcp' })).toBe('mcp:u1:client')
    expect(sourceKeyOf({ userId: 'u1', source: 'agent', sourceRef: 'r'.repeat(400) })).toHaveLength(300)
  })
})

describe('the list cursor', () => {
  const id = '01a234ee-6c93-7000-8e00-6928d50f1ab2'
  test('round trip', () => {
    const at = '2026-12-02T10:11:12.345678Z'
    const cursor = encodeSuggestionCursor({ moment: at, id })
    expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/)
    expect(decodeSuggestionCursor(cursor)).toEqual({ at, id })
    expect(decodeSuggestionCursor(undefined)).toBeNull()
    // as an earlier release wrote it
    expect(decodeSuggestionCursor(Buffer.from(`s.2026-12-02T10:11:12.345Z.${id}`).toString('base64url'))).toEqual({ at: '2026-12-02T10:11:12.345Z', id })
  })

  test('anything else is 400 validation_failed on query.cursor', () => {
    for (const bad of ['', 'not a cursor', Buffer.from(`s.yesterday.${id}`).toString('base64url'), Buffer.from(`s.2026-12-02T10:11:12.345Z.not-an-id`).toString('base64url'), 'x'.repeat(300)]) {
      expect({ bad, out: fieldOf(() => decodeSuggestionCursor(bad)) }).toEqual({ bad, out: { code: 'validation_failed', path: 'query.cursor' } })
    }
  })
})

describe('resolveInputAnchor', () => {
  const kind = 'design' as const
  const doc = () => yjsAdapter.fromMarkdown('# Design\n\nRetry the request. Then retry the request again: Retry the request.\n', kind)

  test('a unique quote gives its range; prefix and suffix make one of two unique', () => {
    const d = doc()
    const range = resolveInputAnchor(yjsAdapter, d, kind, { quote: { exact: 'Then' } })
    expect(yjsAdapter.read(d, kind).textBetween(range.from, range.to)).toBe('Then')
    const second = resolveInputAnchor(yjsAdapter, d, kind, { quote: { exact: 'Retry the request.', prefix: 'again: ' } })
    expect(yjsAdapter.read(d, kind).textBetween(second.from, second.to)).toBe('Retry the request.')
    expect(second.from).toBeGreaterThan(range.from)
  })

  test('a quote found twice is 409 anchor_ambiguous with its count; one not found is 409 anchor_not_found', () => {
    const d = doc()
    expect(() => resolveInputAnchor(yjsAdapter, d, kind, { quote: { exact: 'Retry the request.' } })).toThrow(expect.objectContaining({ code: 'anchor_ambiguous', details: { count: 2 } }))
    expect(() => resolveInputAnchor(yjsAdapter, d, kind, { quote: { exact: 'Missing text' } })).toThrow(expect.objectContaining({ code: 'anchor_not_found' }))
  })

  test('relative positions of the document resolve to their range; positions of another document fall back to the quote', () => {
    const d = doc()
    const want = resolveInputAnchor(yjsAdapter, d, kind, { quote: { exact: 'Then' } })
    const anchor = yjsAdapter.anchorAt(d, kind, want.from, want.to)
    expect(resolveInputAnchor(yjsAdapter, d, kind, { relative: { start: anchor.start as never, end: anchor.end as never } })).toEqual(want)
    const elsewhere = yjsAdapter.anchorAt(doc(), kind, want.from, want.to)
    expect(resolveInputAnchor(yjsAdapter, d, kind, { relative: { start: elsewhere.start as never, end: elsewhere.end as never }, quote: { exact: 'Then' } })).toEqual(want)
    expect(() => resolveInputAnchor(yjsAdapter, d, kind, { relative: { start: elsewhere.start as never, end: elsewhere.end as never }, quote: { exact: 'Not here' } })).toThrow(expect.objectContaining({ code: 'anchor_not_found' }))
  })
})

describe('suggestionJson', () => {
  const row: SuggestionRow = {
    id: '01a234ee-6c93-7000-8e00-6928d50f1ab2',
    projectId: '01a234ee-6c93-7000-8e00-6928d50f1ab3',
    documentId: '01a234ee-6c93-7000-8e00-6928d50f1ab4',
    authorUserId: null,
    authorName: null,
    source: 'api',
    sourceRef: null,
    sourceKey: 'api:tok',
    kind: 'insert',
    anchor: { quote: { exact: 'here' } },
    beforeText: '',
    afterText: 'more',
    afterSha256: null,
    acceptedText: null,
    truncated: false,
    note: null,
    decisionNote: null,
    status: 'pending',
    marksSeenAt: null,
    decidedBy: null,
    decidedByName: null,
    decidedAt: null,
    answersThreadId: null,
    settlesThreadIds: null,
    answersHere: false,
    canUndo: false,
    createdAt: new Date('2026-12-02T10:00:00.000Z'),
    updatedAt: new Date('2026-12-02T10:00:01.000Z'),
  }

  test('fits the response schema: no badge details is {}, a missing quote part is empty, dates are ISO; source_key stays inside', () => {
    const out = suggestionJson(row)
    expect(Suggestion.parse(out)).toEqual(out)
    expect(out.sourceRef).toEqual({})
    expect(out.quote).toEqual({ exact: 'here', prefix: '', suffix: '' })
    expect(out.createdAt).toBe('2026-12-02T10:00:00.000Z')
    expect(JSON.stringify(out)).not.toContain('api:tok')
    const decided = suggestionJson({ ...row, status: 'accepted', decidedBy: row.projectId, decidedByName: 'Ben', decidedAt: new Date('2026-12-02T11:00:00.000Z'), decisionNote: 'ok' })
    expect(Suggestion.parse(decided)).toMatchObject({ status: 'accepted', decidedByName: 'Ben', decidedAt: '2026-12-02T11:00:00.000Z', decisionNote: 'ok' })
    // SYNC-4: the thread it answers, or null
    expect(out.answersThreadId).toBeNull()
    expect(Suggestion.parse(suggestionJson({ ...row, answersThreadId: row.documentId, answersHere: true })).answersThreadId).toBe(row.documentId)
    // RVW-4: that of another document is not named: the reader may not be able to open it
    expect(suggestionJson({ ...row, answersThreadId: row.documentId, answersHere: false }).answersThreadId).toBeNull()
  })

  test("SYNC-4: an answered thread's note names the suggestion by what it changes, each text on one line and at most 120 characters", () => {
    expect(answeredNote({ kind: 'replace', beforeText: '60 requests a minute', afterText: '120 requests a minute' })).toBe(
      'Resolved: the suggestion that answers this comment was accepted (replace “60 requests a minute” with “120 requests a minute”).',
    )
    expect(answeredNote({ kind: 'delete', beforeText: 'Retry-After:\n  60', afterText: '' })).toBe('Resolved: the suggestion that answers this comment was accepted (delete “Retry-After: 60”).')
    expect(answeredNote({ kind: 'insert', beforeText: '', afterText: 'Logged as JSON 📝' })).toBe('Resolved: the suggestion that answers this comment was accepted (insert “Logged as JSON 📝”).')
    // what somebody made of it before they accepted it, not what was proposed
    expect(answeredNote({ kind: 'insert', beforeText: '', afterText: 'the newer number', acceptedText: 'the higher number' })).toContain('(insert “the higher number”)')
    expect(answeredNote({ kind: 'insert', beforeText: '', afterText: 'the newer number', acceptedText: null })).toContain('(insert “the newer number”)')
    const long = answeredNote({ kind: 'insert', beforeText: '', afterText: 'x'.repeat(5000) })
    expect(long).toContain(`“${'x'.repeat(119)}…”`)
    expect(long.length).toBeLessThan(200)
  })
})

describe('registration', () => {
  test('one rule for approved documents at a time; its remover frees the place', () => {
    const remove = registerLockedDecisionCheck(async () => 'refuse')
    try {
      expect(() => registerLockedDecisionCheck(async () => 'reopen_then_decide')).toThrow('already registered')
    } finally {
      remove()
    }
    const again = registerLockedDecisionCheck(async () => 'reopen_then_decide')
    again()
    // a remover of a rule that was replaced does nothing
    remove()
  })

  test('the spec_suggestion resolver is registered once', () => {
    const registry = new ResourceGrantRegistry()
    registerSuggestionResolver(registry)
    const first = registry.get('spec_suggestion')
    expect(first).toBeDefined()
    registerSuggestionResolver(registry)
    expect(registry.get('spec_suggestion')).toBe(first)
  })
})

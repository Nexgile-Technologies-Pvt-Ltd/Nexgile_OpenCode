/** The suggestion routes and bodies (SPC-04): what a body accepts and refuses before the server sees it. */
import { describe, expect, test } from 'bun:test'
import {
  BULK_SKIP_REASONS,
  CreateSuggestionBody,
  DecideSuggestionBody,
  DecideSuggestionsBody,
  DecideSuggestionsResult,
  ERROR_CODES,
  ListSuggestionsQuery,
  PendingDocumentsQuery,
  PendingSuggestionsDocuments,
  RegisterSuggestionBody,
  WriteSuggestionBody,
  ROUTES,
  SPECS_SUGGESTIONS_ROUTES,
  SUGGESTION_LIMITS,
  SuggestionAnchorInput,
} from '@nexgile/platform-client'

const ID = '01a2273d-97a2-7000-9e62-0000000000d1'

describe('suggestion routes', () => {
  test('eleven organisation routes of a session; create answers 201 and takes an Idempotency-Key', () => {
    expect(Object.keys(SPECS_SUGGESTIONS_ROUTES)).toEqual([
      'specs.suggestions.create',
      'specs.suggestions.register',
      'specs.suggestions.write',
      'specs.suggestions.list',
      'specs.suggestions.get',
      'specs.suggestions.accept',
      'specs.suggestions.reject',
      'specs.suggestions.decide',
      'specs.suggestions.undo',
      'specs.suggestions.withdraw',
      'specs.suggestions.pendingDocuments',
    ])
    for (const r of Object.values(SPECS_SUGGESTIONS_ROUTES)) {
      expect(ROUTES[r.id]).toBe(r as never)
      expect({ id: r.id, auth: r.auth, scope: r.scope, org: r.path.startsWith('/api/v1/orgs/:orgId/') }).toEqual({ id: r.id, auth: 'session', scope: 'org', org: true })
    }
    const create = SPECS_SUGGESTIONS_ROUTES['specs.suggestions.create']
    expect({ status: create.status, idempotency: create.idempotency, maxBodyBytes: create.maxBodyBytes }).toEqual({ status: 201, idempotency: 'supported', maxBodyBytes: 131_072 })
  })

  test('the error codes and their statuses', () => {
    expect({
      anchor_not_found: ERROR_CODES.anchor_not_found.status,
      anchor_ambiguous: ERROR_CODES.anchor_ambiguous.status,
      already_decided: ERROR_CODES.already_decided.status,
      suggestion_outdated: ERROR_CODES.suggestion_outdated.status,
      suggestion_id_taken: ERROR_CODES.suggestion_id_taken.status,
      document_locked: ERROR_CODES.document_locked.status,
      suggestions_paused: ERROR_CODES.suggestions_paused.status,
    }).toEqual({ anchor_not_found: 409, anchor_ambiguous: 409, already_decided: 409, suggestion_outdated: 409, suggestion_id_taken: 409, document_locked: 409, suggestions_paused: 429 })
  })
})

describe("EDT-2: the review bar's Next document", () => {
  test('GET …/spec-projects/:projectId/pending-suggestions', () => {
    const r = SPECS_SUGGESTIONS_ROUTES['specs.suggestions.pendingDocuments']
    expect({ method: r.method, path: r.path }).toEqual({ method: 'GET', path: '/api/v1/orgs/:orgId/spec-projects/:projectId/pending-suggestions' })
  })

  test('the filter: a source, an author, an agent chat or a drift check by id, the document open now; at most 50', () => {
    expect(PendingDocumentsQuery.parse({})).toEqual({ limit: 50 })
    expect(PendingDocumentsQuery.parse({ source: 'agent', author: ID, chat: ID, drift: ID, after: ID, limit: '3' })).toEqual({ source: 'agent', author: ID, chat: ID, drift: ID, after: ID, limit: 3 })
    for (const bad of [{ source: 'robot' }, { author: 'ann' }, { chat: 'not-an-id' }, { drift: '' }, { after: '../x' }, { limit: '0' }, { limit: '51' }, { status: 'decided' }]) {
      expect({ bad, ok: PendingDocumentsQuery.safeParse(bad).success }).toEqual({ bad, ok: false })
    }
  })

  test('OLD-1: what a recovery run wrote, by its id, in the list and in one decision', () => {
    expect(PendingDocumentsQuery.parse({ source: 'agent', recovery: ID })).toEqual({ source: 'agent', recovery: ID, limit: 50 })
    expect(PendingDocumentsQuery.safeParse({ recovery: 'last' }).success).toBe(false)
    expect(DecideSuggestionsBody.safeParse({ decision: 'accept', source: 'agent', recovery: ID }).success).toBe(true)
    expect(DecideSuggestionsBody.safeParse({ decision: 'accept', source: 'agent', recovery: 'last' }).success).toBe(false)
  })

  test('each document with its spec, kind, name, title, lock and count; at most 50 and the total', () => {
    const doc = { documentId: ID, specId: ID, specSlug: 'sign-in', specName: 'Sign-in', kind: 'design', name: null, title: 'Design', locked: false, pending: 3 }
    expect(PendingSuggestionsDocuments.safeParse({ documents: [doc], total: 1, place: null, waiting: { documents: 1, suggestions: 3 } }).success).toBe(true)
    expect(PendingSuggestionsDocuments.safeParse({ documents: [], total: 0, place: { position: 3, documents: 3 }, waiting: { documents: 0, suggestions: 0 } }).success).toBe(true)
    expect(PendingSuggestionsDocuments.safeParse({ documents: [], total: 0, place: { position: 0, documents: 3 }, waiting: { documents: 0, suggestions: 0 } }).success).toBe(false)
    expect(PendingSuggestionsDocuments.safeParse({ documents: [{ ...doc, pending: 0 }], total: 1, place: null, waiting: { documents: 1, suggestions: 3 } }).success).toBe(false)
    expect(PendingSuggestionsDocuments.safeParse({ documents: Array.from({ length: 51 }, () => doc), total: 51, place: null, waiting: { documents: 1, suggestions: 3 } }).success).toBe(false)
  })
})

describe('suggestion bodies', () => {
  test('a create names no source: source and sourceRef come from the caller (C18)', () => {
    const ok = { kind: 'replace', anchor: { quote: { exact: '15 minutes' } }, text: '30 minutes' }
    expect(CreateSuggestionBody.safeParse(ok).success).toBe(true)
    for (const extra of [{ source: 'agent' }, { sourceRef: { tokenName: 'forged' } }, { authorUserId: ID }, { status: 'accepted' }]) {
      expect({ extra, ok: CreateSuggestionBody.safeParse({ ...ok, ...extra }).success }).toEqual({ extra, ok: false })
    }
  })

  test('an anchor is a quote, or relative positions with an optional quote; quote parts have their limits', () => {
    expect(SuggestionAnchorInput.safeParse({ quote: { exact: 'a', prefix: 'b', suffix: 'c' } }).success).toBe(true)
    expect(SuggestionAnchorInput.safeParse({ relative: { start: { item: { client: 1, clock: 2 }, assoc: 0 }, end: { item: { client: 1, clock: 5 }, assoc: -1 } } }).success).toBe(true)
    expect(SuggestionAnchorInput.safeParse({ relative: { start: { type: null, tname: 'doc', item: null }, end: {} }, quote: { exact: 'a' } }).success).toBe(true)
    for (const bad of [
      {},
      { quote: { exact: '' } },
      { quote: { exact: 'x'.repeat(SUGGESTION_LIMITS.quoteExact + 1) } },
      { quote: { exact: 'a', prefix: 'p'.repeat(65) } },
      { quote: { exact: 'a', other: 1 } },
      { relative: { start: { item: { client: -1, clock: 0 } }, end: {} } },
      { relative: { start: { assoc: 1 }, end: {} } },
      { quote: { exact: 'a' }, relative: { start: {}, end: {} }, extra: true },
    ]) {
      expect({ bad, ok: SuggestionAnchorInput.safeParse(bad).success }).toEqual({ bad, ok: false })
    }
  })

  test('text, note and base revision limits', () => {
    const anchor = { quote: { exact: 'a' } }
    expect(CreateSuggestionBody.safeParse({ kind: 'insert', anchor, text: 'x'.repeat(SUGGESTION_LIMITS.textBytes) }).success).toBe(true)
    expect(CreateSuggestionBody.safeParse({ kind: 'insert', anchor, text: 'x'.repeat(SUGGESTION_LIMITS.textBytes + 1) }).success).toBe(false)
    expect(CreateSuggestionBody.safeParse({ kind: 'insert', anchor, text: 'x', note: 'n'.repeat(2001) }).success).toBe(false)
    expect(CreateSuggestionBody.safeParse({ kind: 'insert', anchor, text: 'x', baseRevision: 0 }).success).toBe(false)
    expect(CreateSuggestionBody.safeParse({ kind: 'move', anchor, text: 'x' }).success).toBe(false)
  })

  test('a suggestion that the app wrote as a whole: an id, the sign of its document, 1 to 500 steps', () => {
    const body = { id: ID, on: 'a.b', steps: [{ stepType: 'replace' }] }
    expect(WriteSuggestionBody.safeParse(body).success).toBe(true)
    for (const bad of [{ ...body, id: 'x' }, { ...body, on: '' }, { ...body, steps: [] }, { ...body, steps: ['x'] }, { ...body, steps: Array(501).fill({}) }, { ...body, note: 'x' }]) expect({ bad: Object.keys(bad), ok: WriteSuggestionBody.safeParse(bad).success }).toEqual({ bad: Object.keys(bad), ok: false })
    expect(SPECS_SUGGESTIONS_ROUTES['specs.suggestions.write'].maxBodyBytes).toBe(262_144)
  })

  test('register needs an id; a decision’s body is optional; the list defaults to pending, at most 500', () => {
    expect(RegisterSuggestionBody.safeParse({ id: ID, kind: 'insert', anchor: { quote: { exact: 'a' } } }).success).toBe(true)
    expect(RegisterSuggestionBody.safeParse({ kind: 'insert', anchor: { quote: { exact: 'a' } } }).success).toBe(false)
    expect(RegisterSuggestionBody.safeParse({ id: 'not-an-id', kind: 'insert', anchor: { quote: { exact: 'a' } } }).success).toBe(false)
    const accept = SPECS_SUGGESTIONS_ROUTES['specs.suggestions.accept'].body
    expect(accept.safeParse(undefined).success).toBe(true)
    expect(accept.safeParse({ note: 'ok' }).success).toBe(true)
    expect(accept.safeParse({ note: 'ok', decision: 'reject' }).success).toBe(false)
    expect(DecideSuggestionBody.safeParse({ note: 'n'.repeat(2001) }).success).toBe(false)
    expect(ListSuggestionsQuery.parse({})).toEqual({ status: 'pending', limit: 500 })
    expect(ListSuggestionsQuery.parse({ status: 'decided', limit: '20' })).toEqual({ status: 'decided', limit: 20 })
    expect(ListSuggestionsQuery.safeParse({ limit: '501' }).success).toBe(false)
    expect(ListSuggestionsQuery.safeParse({ status: 'accepted' }).success).toBe(false)
    expect(ListSuggestionsQuery.parse({ status: 'decided', limit: '20', order: 'desc' })).toEqual({ status: 'decided', limit: 20, order: 'desc' })
    expect(ListSuggestionsQuery.safeParse({ order: 'newest' }).success).toBe(false)
  })

  test('a bulk decision: accept or reject, with ids (1 to 500), an author or a source; nothing else', () => {
    const ids = (n: number) => Array.from({ length: n }, (_, i) => `01a2273d-97a2-7000-9e62-${String(i).padStart(12, '0')}`)
    for (const ok of [
      { decision: 'accept' },
      { decision: 'reject', ids: ids(1) },
      { decision: 'accept', ids: ids(SUGGESTION_LIMITS.bulkMax) },
      { decision: 'accept', authorUserId: ID, source: 'agent' },
      { decision: 'reject', source: 'person' },
    ]) {
      expect({ ok, parsed: DecideSuggestionsBody.safeParse(ok).success }).toEqual({ ok, parsed: true })
    }
    for (const bad of [
      {},
      { decision: 'withdraw' },
      { decision: 'accept', ids: [] },
      { decision: 'accept', ids: ids(SUGGESTION_LIMITS.bulkMax + 1) },
      { decision: 'accept', ids: ['not-an-id'] },
      { decision: 'accept', source: 'robot' },
      { decision: 'accept', note: 'x' },
    ]) {
      expect({ bad, parsed: DecideSuggestionsBody.safeParse(bad).success }).toEqual({ bad, parsed: false })
    }
    expect(BULK_SKIP_REASONS).toEqual(['changed_after_proposal', 'same_text', 'outdated', 'already_decided'])
    expect(DecideSuggestionsResult.safeParse({ decided: [], skipped: [{ id: ID, reason: 'changed_after_proposal' }] }).success).toBe(true)
    expect(DecideSuggestionsResult.safeParse({ decided: [], skipped: [{ id: ID, reason: 'other' }] }).success).toBe(false)
    expect({ programPerMinute: SUGGESTION_LIMITS.programPerMinute, bulkMax: SUGGESTION_LIMITS.bulkMax }).toEqual({ programPerMinute: 30, bulkMax: 500 })
  })
})

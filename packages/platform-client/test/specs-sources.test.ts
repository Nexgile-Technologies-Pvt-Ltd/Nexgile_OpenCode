/** TRC-1: the routes and bodies of the sources of a requirement: what a body accepts and refuses before the server sees it. */
import { describe, expect, test } from 'bun:test'
import { CreateRequirementSourceBody, ERROR_CODES, ListRequirementSourcesQuery, REQUIREMENT_SOURCE_LIMITS, REQUIREMENT_SOURCE_PROBLEMS, RequirementSource, ROUTES, SPECS_SOURCES_ROUTES } from '@nexgile/platform-client'

const ID = '01a2273d-97a2-7000-9e62-0000000000d1'

describe('the routes of requirement sources', () => {
  test('four organisation routes of a session; create answers 201 and takes an Idempotency-Key, remove answers 204', () => {
    expect(Object.keys(SPECS_SOURCES_ROUTES)).toEqual(['specs.sources.list', 'specs.sources.create', 'specs.sources.remove', 'specs.sources.version'])
    for (const r of Object.values(SPECS_SOURCES_ROUTES)) {
      expect(ROUTES[r.id]).toBe(r as never)
      expect({ id: r.id, auth: r.auth, scope: r.scope, org: r.path.startsWith('/api/v1/orgs/:orgId/') }).toEqual({ id: r.id, auth: 'session', scope: 'org', org: true })
    }
    const create = SPECS_SOURCES_ROUTES['specs.sources.create']
    expect({ status: create.status, idempotency: create.idempotency, remove: SPECS_SOURCES_ROUTES['specs.sources.remove'].status }).toEqual({ status: 201, idempotency: 'supported', remove: 204 })
    expect(ERROR_CODES.source_refused.status).toBe(422)
    expect(new Set(REQUIREMENT_SOURCE_PROBLEMS).size).toBe(REQUIREMENT_SOURCE_PROBLEMS.length)
  })
})

describe('a new source', () => {
  const ok = (target: unknown, more: object = {}) => CreateRequirementSourceBody.safeParse({ anchor: '1.2', target, ...more }).success
  test('each kind with what it needs', () => {
    expect(ok({ kind: 'knowledge', fileId: ID, quote: 'Within 14 days.' })).toBe(true)
    expect(ok({ kind: 'knowledge', fileId: ID, quote: 'Within 14 days.', version: 3, section: 'Refunds' }, { suggestionId: ID })).toBe(true)
    expect(ok({ kind: 'attachment', attachmentId: ID, quote: 'Within 14 days.' })).toBe(true)
    expect(ok({ kind: 'web', url: 'https://example.test/refunds?a=1#days' })).toBe(true)
    expect(ok({ kind: 'work_item', workItemId: ID })).toBe(true)
    expect(ok({ kind: 'comment', commentId: ID })).toBe(true)
    expect(ok({ kind: 'statement', statement: 'Decided by the buyer team on 3 March 2026' })).toBe(true)
  })
  test('refuses a file without words, an address that is not a web page, fields of another kind and anything unknown', () => {
    for (const target of [
      { kind: 'knowledge', fileId: ID },
      { kind: 'knowledge', fileId: 'Refund policy.md', quote: 'Within 14 days.' },
      { kind: 'knowledge', fileId: ID, quote: ' ' },
      { kind: 'web', url: 'javascript:alert(1)' },
      { kind: 'web', url: 'https://user:secret@example.test/' },
      { kind: 'web', url: 'https://example.test/a b' },
      { kind: 'web', url: `https://example.test/${'a'.repeat(REQUIREMENT_SOURCE_LIMITS.urlChars)}` },
      { kind: 'statement', statement: 'x'.repeat(REQUIREMENT_SOURCE_LIMITS.quoteChars + 1) },
      { kind: 'statement', statement: 'Yes, do it', fileId: ID },
      { kind: 'code', url: 'https://example.test' },
    ]) expect([target.kind, ok(target)]).toEqual([target.kind, false])
    expect(CreateRequirementSourceBody.safeParse({ anchor: ' ', target: { kind: 'comment', commentId: ID } }).success).toBe(false)
    expect(ok({ kind: 'comment', commentId: ID }, { createdBy: ID })).toBe(false)
  })
  test('the list: active ones, a full page, unless asked otherwise', () => {
    expect(ListRequirementSourcesQuery.parse({})).toEqual({ state: 'active', limit: REQUIREMENT_SOURCE_LIMITS.page })
    expect(ListRequirementSourcesQuery.safeParse({ limit: '501' }).success).toBe(false)
    expect(ListRequirementSourcesQuery.safeParse({ state: 'removed' }).success).toBe(false)
  })
  test('a source the reader may not open: its place, kind and date, everything else null', () => {
    const hidden = {
      id: ID, documentId: ID, anchor: '1.2', anchorText: 'Words of the document.', anchorGone: false, state: 'active', kind: 'knowledge', createdAt: '2026-12-22T10:00:00.000Z', readable: false,
      suggestionId: null, name: null, fileId: null, fileVersion: null, fileCurrentVersion: null, refId: null, url: null, headingPath: null, quote: null, origin: null, changedAfterNamed: null, fileState: null,
      createdBy: null, createdByName: null, source: null, sourceRef: null,
    }
    expect(RequirementSource.parse(hidden)).toEqual(hidden as never)
    expect(RequirementSource.safeParse({ ...hidden, fileName: 'Refund policy.md' }).success).toBe(false)
  })
})

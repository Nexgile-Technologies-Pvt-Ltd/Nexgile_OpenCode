/** TRC-1: the routes and bodies of the sources of a requirement: what a body accepts and refuses before the server sees it. */
import { describe, expect, test } from 'bun:test'
import { ConfirmRequirementSourceBody, CreateRequirementSourceBody, ERROR_CODES, ListRequirementSourcesQuery, REQUIREMENT_SOURCE_LIMITS, REQUIREMENT_SOURCE_PROBLEMS, RequirementSource, ROUTES, SPECS_SOURCES_ROUTES, ticketPlaceOf } from '@nexgile/platform-client'

const ID = '01a2273d-97a2-7000-9e62-0000000000d1'

describe('the routes of requirement sources', () => {
  test('nine organisation routes of a session; create answers 201 and takes an Idempotency-Key, remove answers 204', () => {
    expect(Object.keys(SPECS_SOURCES_ROUTES)).toEqual(['specs.sources.list', 'specs.sources.create', 'specs.sources.remove', 'specs.sources.validity.set', 'specs.sources.confirm', 'specs.sources.toCheck', 'specs.sources.without', 'specs.sources.codeFiles', 'specs.sources.version'])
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
  test('DBR-2: a cell by its table, the values of its key and its column; what it holds is read on the server', () => {
    const cell = { kind: 'config_row', tableId: ID, key: ['NEW', 'DE'], column: 'MAX_AMOUNT' }
    expect([ok(cell), ok({ ...cell, key: [''] })]).toEqual([true, true])
    for (const wrong of [{ key: [] }, { key: Array(6).fill('A') }, { column: '' }, { column: 'x'.repeat(201) }, { key: ['x'.repeat(1_001)] }, { value: '5000' }, { tableId: 'T_LIMITS' }]) expect([wrong, ok({ ...cell, ...wrong })]).toEqual([wrong, false])
  })
  test('DSI-5: a frame by its link alone; what the link names is read on the server', () => {
    const link = 'https://www.figma.com/design/AbC123/Shop?node-id=1-105'
    expect(ok({ kind: 'frame', link })).toBe(true)
    for (const wrong of [{}, { link: ' ' }, { link: 'x'.repeat(2_001) }, { link, quote: 'Pay now' }, { link, fileId: ID }]) expect([wrong, ok({ kind: 'frame', ...wrong })]).toEqual([wrong, false])
  })
  test('JSY-3: a ticket or a comment of it, always with the words', () => {
    const ticket = { kind: 'ticket', ticket: 'SHOP-14', quote: 'Refunds need an approval.' }
    for (const right of [{}, { ticket: ' shop-14 ' }, { ticket: 'ЗАКАЗ_2-7' }, { comment: 14 }, { commentId: '10203' }]) expect([right, ok({ ...ticket, ...right })]).toEqual([right, true])
    for (const wrong of [{ quote: undefined }, { quote: ' ' }, { ticket: 'SHOP' }, { ticket: '14' }, { ticket: 'SHOP-14 or key = X-1' }, { ticket: 'SHOP-14/../X-1' }, { comment: 0 }, { comment: 1.5 }, { comment: '14' }, { commentId: 'a' }, { commentId: '1'.repeat(19) }, { fileId: ID }]) expect([wrong, ok({ ...ticket, ...wrong })]).toEqual([wrong, false])
  })
  test('JSY-3: what a person types or pastes for a ticket: its key, a comment by its number, or an address of Jira', () => {
    const shop = { ticket: 'SHOP-14' }
    for (const [typed, place] of [
      [' SHOP-14 ', shop],
      ['shop-14', { ticket: 'shop-14' }],
      ['SHOP-14 #3', { ...shop, comment: 3 }],
      ['SHOP-14#3', { ...shop, comment: 3 }],
      ['https://acme.atlassian.net/browse/SHOP-14', shop],
      ['https://acme.atlassian.net/browse/SHOP-14/?atlOrigin=x', shop],
      ['https://acme.atlassian.net/browse/SHOP-14?focusedCommentId=10042#comment-10042', { ...shop, commentId: '10042' }],
      ['https://jira.acme.test/jira/browse/SHOP-14?focusedId=7&page=com.atlassian.jira.plugin.system.issuetabpanels', { ...shop, commentId: '7' }],
      ['https://acme.atlassian.net/jira/software/projects/SHOP/boards/1?selectedIssue=SHOP-14', shop],
      ['https://acme.atlassian.net/browse/SHOP-14?focusedCommentId=1%20or%201', shop],
      // Azure DevOps, GitHub and GitLab
      ['#14', { ticket: '#14' }],
      ['#14 #3', { ticket: '#14', comment: 3 }],
      ['shop#14', { ticket: 'shop#14' }],
      ['Shop.Web#14 #3', { ticket: 'Shop.Web#14', comment: 3 }],
      ['acme/shop#14', { ticket: 'acme/shop#14' }],
      ['acme&5', { ticket: 'acme&5' }],
      ['shop-2#14', { ticket: 'shop-2', comment: 14 }],
      ['shop-web#14', { ticket: 'shop-web#14' }],
      ['https://github.com/acme/shop/issues/14', { ticket: 'shop#14' }],
      ['https://github.com/acme/shop/issues/14#issuecomment-99', { ticket: 'shop#14', commentId: '99' }],
      ['https://github.com/acme/shop-2/issues/14?x=1#issue-1', { ticket: 'shop-2#14' }],
      ['https://gitlab.com/acme/web/shop/-/issues/14#note_99', { ticket: 'acme/web/shop#14', commentId: '99' }],
      ['https://gitlab.com/acme/shop/-/work_items/14', { ticket: 'acme/shop#14' }],
      ['https://gitlab.com/groups/acme/web/-/epics/5', { ticket: 'acme/web&5' }],
    ] as const) expect([typed, ticketPlaceOf(typed)]).toEqual([typed, place] as never)
    for (const other of ['', 'SHOP', '14', 'SHOP-14 #0', 'SHOP-14 and SHOP-15', 'https://', 'https://acme.atlassian.net/', 'https://acme.atlassian.net/jira/software/projects/SHOP/boards/1', 'https://acme.atlassian.net/browse/x?selectedIssue=y', 'javascript:alert(1)//SHOP-14', 'ftp://acme.test/SHOP-14', 'https://github.com/acme/shop/pull/14', 'https://github.com/acme/shop/issues', 'https://gitlab.com/acme/shop/-/merge_requests/14', '/shop#14', 'shop#x', 'https://github.com/%zz/shop/issues/x']) expect([other, ticketPlaceOf(other)]).toEqual([other, null])
  })
  test('RUL-1: lines of code by file and lines; the rest is optional, and the path and the commit are put in order', () => {
    const target = { kind: 'code', path: 'src/billing/refund.ts', lineFrom: 41, lineTo: 43 }
    const L = REQUIREMENT_SOURCE_LIMITS
    expect(ok(target)).toBe(true)
    expect(ok({ ...target, repository: 'octo-org/shop', commit: 'a'.repeat(40), quote: 'const LIMIT = 14', routine: 'mayRefund', part: 'the limit' })).toBe(true)
    const body = CreateRequirementSourceBody.parse({ anchor: 'REQ-BIL-001', target: { ...target, path: ' ./src/billing/refund.ts ', commit: 'A'.repeat(40) } })
    expect(body.target).toMatchObject({ path: 'src/billing/refund.ts', commit: 'a'.repeat(40) })
    for (const wrong of [
      { path: undefined },
      { path: '../secrets.env' },
      { path: 'src//refund.ts' },
      { path: 'src\\refund.ts' },
      { path: 'src/ref\nund.ts' },
      { path: '/' },
      { path: 'a'.repeat(L.codePathChars + 1) },
      { lineFrom: 0 },
      { lineFrom: 1.5 },
      { lineTo: undefined },
      { commit: 'main' },
      { commit: 'a'.repeat(7) },
      { quote: '' },
      { quote: 'x'.repeat(L.codeChars * 2 + 1) },
      { routine: 'a\nb' },
      { part: 'x'.repeat(L.codePartChars + 1) },
      { fileId: ID },
    ]) expect([wrong, ok({ ...target, ...wrong })]).toEqual([wrong, false])
  })
  test('the list: active ones, a full page, unless asked otherwise', () => {
    expect(ListRequirementSourcesQuery.parse({})).toEqual({ state: 'active', limit: REQUIREMENT_SOURCE_LIMITS.page })
    expect(ListRequirementSourcesQuery.safeParse({ limit: '501' }).success).toBe(false)
    expect(ListRequirementSourcesQuery.safeParse({ state: 'removed' }).success).toBe(false)
  })
  test('a source the reader may not open: its place, kind and date, everything else null', () => {
    const hidden = {
      id: ID, documentId: ID, anchor: '1.2', anchorText: 'Words of the document.', anchorGone: false, state: 'active', kind: 'knowledge', createdAt: '2026-12-22T10:00:00.000Z', readable: false,
      suggestionId: null, name: null, fileId: null, fileVersion: null, fileCurrentVersion: null, refId: null, url: null, headingPath: null, quote: null, origin: null, changedAfterNamed: null, fileState: null, documentState: null,
      createdBy: null, createdByName: null, source: null, sourceRef: null, code: null, frame: null, configRow: null, change: null, withdrawn: null, confirmed: null, passageRemovedAt: null,
    }
    expect(RequirementSource.parse(hidden)).toEqual(hidden as never)
    expect(RequirementSource.safeParse({ ...hidden, fileName: 'Refund policy.md' }).success).toBe(false)
    const code = { repository: 'octo-org/shop', repositoryId: null, path: 'src/refund.ts', lineFrom: 4, lineTo: 4, commit: null, routine: null, part: null, text: null, state: 'unchecked', checkedAt: null, url: null, changedAt: null, commitGone: false, now: null }
    expect(RequirementSource.parse({ ...hidden, kind: 'code', readable: true, code }).code).toEqual(code as never)
    expect(RequirementSource.safeParse({ ...hidden, kind: 'code', readable: true, code: { ...code, state: 'lost' } }).success).toBe(false)
    const frame = { frameId: ID, fileName: 'Shop', fileState: 'waiting', state: 'waiting', ready: null, seen: null, now: null, changedAt: null, differences: [], differenceCount: 0, waitUntil: '2026-12-23T10:00:00.000Z' }
    expect(RequirementSource.parse({ ...hidden, kind: 'frame', readable: true, frame }).frame).toEqual(frame as never)
    expect(RequirementSource.safeParse({ ...hidden, kind: 'frame', readable: true, frame: { ...frame, state: 'moved' } }).success).toBe(false)
    const seen = { value: '5000', takenOn: '2027-03-03', version: 1 }
    const configRow = { tableId: ID, table: 'T_LIMITS', system: null, removed: false, key: [{ column: 'CUSTOMER_TYPE', value: 'NEW' }], column: 'MAX_AMOUNT', seen, state: 'same', now: null, lastTakenOn: '2027-03-03', changedAt: null }
    expect(RequirementSource.parse({ ...hidden, kind: 'config_row', readable: true, configRow }).configRow).toEqual(configRow as never)
    expect(RequirementSource.safeParse({ ...hidden, kind: 'config_row', readable: true, configRow: { ...configRow, state: 'moved' } }).success).toBe(false)
    // TRC-2: that its file changed is said, without a word of either version
    const change = { state: 'changed', changedAt: '2026-12-23T10:00:00.000Z', readBetter: false, was: null, now: null }
    expect(RequirementSource.parse({ ...hidden, change }).change).toEqual(change as never)
    expect(RequirementSource.safeParse({ ...hidden, change: { ...change, state: 'same' } }).success).toBe(false)
    // TRC-3: that its file was withdrawn is said, without the note
    const withdrawn = { at: '2026-12-23T10:00:00.000Z', reason: null, note: null, toCheck: true }
    expect(RequirementSource.parse({ ...hidden, withdrawn }).withdrawn).toEqual(withdrawn as never)
    expect(RequirementSource.safeParse({ ...hidden, withdrawn: { ...withdrawn, byName: 'Ana' } }).success).toBe(false)
  })
  test('"Still right" says which change was looked at, with a note of at most 500 characters', () => {
    const changedAt = '2026-12-23T10:00:00.000Z'
    const ok = (body: unknown) => ConfirmRequirementSourceBody.safeParse(body).success
    expect([ok({ changedAt }), ok({ changedAt, note: 'Only the wording changed.' }), ok({ changedAt, note: 'x'.repeat(500) })]).toEqual([true, true, true])
    expect([ok({}), ok({ changedAt: 'today' }), ok({ changedAt, note: 'x'.repeat(501) }), ok({ changedAt, by: ID })]).toEqual([false, false, false, false])
  })
})

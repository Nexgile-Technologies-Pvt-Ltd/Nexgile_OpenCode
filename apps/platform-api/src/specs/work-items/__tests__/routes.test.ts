/**
 * The work item API without a database (SPC-10 step 6): what the bodies accept and refuse, keys and references, pull
 * request addresses, the status rules of programs, the history values, the error codes, and what each route declares
 * (its action, rate limit and audit). The database cases are in work-items.integration.ts and
 * src/specs/__tests__/api.integration.ts (the role matrix).
 */
import { describe, expect, test } from 'bun:test'
import {
  AddWorkItemLinkBody,
  CreateWorkItemBody,
  ERROR_CODES,
  isWorkItemKey,
  parsePullRequestUrl,
  SPECS_WORK_ITEM_ROUTES,
  UpdateWorkItemBody,
  WORK_ITEM_LIMITS,
  WORK_ITEM_REF_PATTERN,
  WorkItemListQuery,
  workItemKey,
  type WorkItemStatus,
} from '@nexgile/platform-client'
import { testConfig } from '../../../config.ts'
import { createDeps } from '../../../http/deps.ts'
import { ApiError } from '../../../http/errors.ts'
import { createLogger } from '../../../observability/logger.ts'
import { READS, WRITES } from '../../http.ts'
import { EXPORTS } from '../view-routes.ts'
import type { SpecsSource } from '../../authz.ts'
import { chars, historyValue, isTooLongForSection, labelColour, LABEL_COLOURS, OPEN_STATUSES, PROGRAM_STATUSES, sameValue, sectionThatFits, statusRefusal, textArray, uuidArray } from '../rules.ts'
import { workItemHandlers } from '../routes.ts'

const ID = '01a2273d-97a2-7000-9e62-0000000000a1'
const fails = (r: { success: boolean }) => !r.success

describe('keys and references', () => {
  test('a key is the project key, a dash and a number from 1', () => {
    expect(workItemKey('NEX', 12)).toBe('NEX-12')
    for (const ok of ['NEX-1', 'AB-999999999', 'A1B2C3-7']) expect(isWorkItemKey(ok)).toBe(true)
    for (const bad of ['nex-1', 'NEX-0', 'NEX-01', 'N-1', 'TOOLONG-1', 'NEX-1234567890', 'NEX1', 'NEX-1 ', '-1']) expect(isWorkItemKey(bad)).toBe(false)
  })

  test('a reference is a key or an id', () => {
    expect(WORK_ITEM_REF_PATTERN.test('NEX-3')).toBe(true)
    expect(WORK_ITEM_REF_PATTERN.test(ID)).toBe(true)
    expect(WORK_ITEM_REF_PATTERN.test('NEX-3; drop table')).toBe(false)
    expect(WORK_ITEM_REF_PATTERN.test('../NEX-3')).toBe(false)
  })
})

describe('bodies', () => {
  test('a title is 1 to 300 characters on one line, counted as characters', () => {
    expect(CreateWorkItemBody.safeParse({ title: 'x'.repeat(300) }).success).toBe(true)
    expect(CreateWorkItemBody.safeParse({ title: '😀'.repeat(300) }).success).toBe(true)
    expect(fails(CreateWorkItemBody.safeParse({ title: 'x'.repeat(301) }))).toBe(true)
    expect(fails(CreateWorkItemBody.safeParse({ title: '😀'.repeat(301) }))).toBe(true)
    expect(fails(CreateWorkItemBody.safeParse({ title: '   ' }))).toBe(true)
    expect(fails(CreateWorkItemBody.safeParse({ title: 'two\nlines' }))).toBe(true)
    expect(fails(CreateWorkItemBody.safeParse({ title: 'bell\u0007' }))).toBe(true)
    expect(CreateWorkItemBody.parse({ title: '  Trimmed  ' }).title).toBe('Trimmed')
  })

  test('each description section is at most 16 KB; acceptance lines are one line each, 100 at most', () => {
    const section = 'é'.repeat(WORK_ITEM_LIMITS.sectionBytes / 2)
    expect(CreateWorkItemBody.safeParse({ title: 't', description: { purpose: section } }).success).toBe(true)
    expect(fails(CreateWorkItemBody.safeParse({ title: 't', description: { purpose: `${section}é` } }))).toBe(true)
    expect(fails(CreateWorkItemBody.safeParse({ title: 't', description: { outOfScope: 'a\u0000b' } }))).toBe(true)
    expect(CreateWorkItemBody.safeParse({ title: 't', description: { purpose: 'line one\nline two\ttabbed' } }).success).toBe(true)
    expect(CreateWorkItemBody.safeParse({ title: 't', description: { acceptance: Array.from({ length: 100 }, (_, i) => `line ${i}`) } }).success).toBe(true)
    expect(fails(CreateWorkItemBody.safeParse({ title: 't', description: { acceptance: Array.from({ length: 101 }, (_, i) => `line ${i}`) } }))).toBe(true)
    expect(fails(CreateWorkItemBody.safeParse({ title: 't', description: { acceptance: ['two\nlines'] } }))).toBe(true)
    expect(fails(CreateWorkItemBody.safeParse({ title: 't', description: { other: 'x' } }))).toBe(true)
  })

  test('criterion ids, labels and dates', () => {
    expect(CreateWorkItemBody.safeParse({ title: 't', requirementIds: ['1.2', 'E1', 'login-flow:2.3'] }).success).toBe(true)
    expect(fails(CreateWorkItemBody.safeParse({ title: 't', requirementIds: ['1.2', '1.2'] }))).toBe(true)
    expect(fails(CreateWorkItemBody.safeParse({ title: 't', requirementIds: ['"; drop'] }))).toBe(true)
    expect(fails(CreateWorkItemBody.safeParse({ title: 't', requirementIds: Array.from({ length: 101 }, (_, i) => `${i}`) }))).toBe(true)
    expect(fails(CreateWorkItemBody.safeParse({ title: 't', labels: ['UI', 'ui'] }))).toBe(true)
    expect(fails(CreateWorkItemBody.safeParse({ title: 't', labels: Array.from({ length: 21 }, (_, i) => `l${i}`) }))).toBe(true)
    expect(CreateWorkItemBody.safeParse({ title: 't', startDate: '2026-12-03', dueDate: '2026-12-31' }).success).toBe(true)
    expect(fails(CreateWorkItemBody.safeParse({ title: 't', dueDate: '2026-02-30' }))).toBe(true)
    expect(fails(CreateWorkItemBody.safeParse({ title: 't', dueDate: '03/12/2026' }))).toBe(true)
  })

  test('an item is not created canceled; a blocked reason is 1 to 2,000 characters', () => {
    expect(fails(CreateWorkItemBody.safeParse({ title: 't', status: 'canceled' }))).toBe(true)
    expect(CreateWorkItemBody.safeParse({ title: 't', status: 'blocked', blockedReason: 'The SMTP secret is missing' }).success).toBe(true)
    expect(fails(CreateWorkItemBody.safeParse({ title: 't', status: 'blocked', blockedReason: 'x'.repeat(2001) }))).toBe(true)
  })

  test('an update names its version and changes at least one field', () => {
    expect(UpdateWorkItemBody.safeParse({ version: 3, priority: 'high' }).success).toBe(true)
    expect(fails(UpdateWorkItemBody.safeParse({ priority: 'high' }))).toBe(true)
    expect(fails(UpdateWorkItemBody.safeParse({ version: 3 }))).toBe(true)
    expect(fails(UpdateWorkItemBody.safeParse({ version: 3, takeOver: true }))).toBe(true)
    expect(fails(UpdateWorkItemBody.safeParse({ version: 0, title: 'x' }))).toBe(true)
    expect(fails(UpdateWorkItemBody.safeParse({ version: 3, number: 9 }))).toBe(true)
  })

  test('links: the address of a pull request on any Git host, or a cloud thread', () => {
    for (const path of ['github.com/acme/web/pull/42', 'gitlab.com/acme/web/-/merge_requests/42', 'gitlab.com/acme/web/merge_requests/42', 'dev.azure.com/acme/shop/_git/web/pullrequest/42', 'bitbucket.org/acme/web/pull-requests/42']) {
      expect([path, AddWorkItemLinkBody.safeParse({ kind: 'pull_request', url: `https://${path}` }).success]).toEqual([path, true])
    }
    expect(fails(AddWorkItemLinkBody.safeParse({ kind: 'pull_request', url: 'https://github.com/acme/web/issues/42' }))).toBe(true)
    expect(fails(AddWorkItemLinkBody.safeParse({ kind: 'pull_request', url: 'http://github.com/acme/web/pull/42' }))).toBe(true)
    expect(AddWorkItemLinkBody.safeParse({ kind: 'thread', workspaceId: ID, threadId: 'thr_1' }).success).toBe(true)
    expect(fails(AddWorkItemLinkBody.safeParse({ kind: 'thread', workspaceId: 'not-an-id', threadId: 'thr_1' }))).toBe(true)
    expect(fails(AddWorkItemLinkBody.safeParse({ kind: 'issue', url: 'https://github.com/acme/web/issues/1' }))).toBe(true)
  })

  test('parsePullRequestUrl takes owner/name and the number, from any tab of the page, and nothing else', () => {
    expect(parsePullRequestUrl('https://github.com/acme/web/pull/42')).toEqual({ repo: 'acme/web', number: 42 })
    expect(parsePullRequestUrl('https://github.com/acme/web.site/pull/7/files')).toEqual({ repo: 'acme/web.site', number: 7 })
    expect(parsePullRequestUrl('https://github.com/acme/web/pull/7/files#diff-1')).toEqual({ repo: 'acme/web', number: 7 })
    expect(parsePullRequestUrl('https://github.com/acme/web/pull/7a')).toBeNull()
    expect(parsePullRequestUrl('https://github.com/acme/web/pull/7/')).toEqual({ repo: 'acme/web', number: 7 })
    expect(parsePullRequestUrl('https://github.com/acme/web/pull/7#discussion')).toEqual({ repo: 'acme/web', number: 7 })
    expect(parsePullRequestUrl('https://github.com/acme/web/pull/0')).toBeNull()
    expect(parsePullRequestUrl('https://github.com.evil.test/acme/web/pull/1')).toBeNull()
    expect(parsePullRequestUrl('https://github.com/acme/web/issues/1')).toBeNull()
  })

  test('the list filters', () => {
    expect(WorkItemListQuery.parse({ assignee: 'me', status: 'ready', q: ' NEX-3 ' })).toEqual({ limit: 25, assignee: ['me'], status: ['ready'], q: 'NEX-3' })
    expect(fails(WorkItemListQuery.safeParse({ assignee: 'someone' }))).toBe(true)
    expect(fails(WorkItemListQuery.safeParse({ q: 'x'.repeat(201) }))).toBe(true)
    // SPC-11 raised the page to 200
    expect(fails(WorkItemListQuery.safeParse({ limit: '201' }))).toBe(true)
    expect(WorkItemListQuery.parse({ limit: '200' }).limit).toBe(200)
  })
})

describe('status rules', () => {
  const PROGRAMS: SpecsSource[] = ['agent', 'automation', 'mcp', 'api']
  const ALL: WorkItemStatus[] = ['backlog', 'ready', 'blocked', 'in_progress', 'in_review', 'done', 'canceled']
  const refusal = (source: SpecsSource, from: WorkItemStatus, to: WorkItemStatus, extra: { blockedReason?: string | null; hasMergedPullRequest?: boolean } = {}) =>
    statusRefusal({ source, from, to, blockedReason: extra.blockedReason ?? null, hasMergedPullRequest: extra.hasMergedPullRequest ?? false })

  test('a person may set any status (Blocked with a reason)', () => {
    for (const from of ALL) for (const to of ALL) if (to !== 'blocked') expect(refusal('person', from, to)).toBeNull()
    expect(refusal('person', 'ready', 'blocked', { blockedReason: 'Waiting on legal' })).toBeNull()
  })

  test('programs may set In progress, In review and Blocked, and move Blocked back to In progress', () => {
    expect(PROGRAM_STATUSES).toEqual(['in_progress', 'in_review', 'blocked'])
    for (const source of PROGRAMS) {
      expect(refusal(source, 'ready', 'in_progress')).toBeNull()
      expect(refusal(source, 'in_progress', 'in_review')).toBeNull()
      expect(refusal(source, 'in_progress', 'blocked', { blockedReason: 'The SMTP secret is missing' })).toBeNull()
      expect(refusal(source, 'blocked', 'in_progress')).toBeNull()
    }
  })

  test('Done from a program needs a merged pull request; Canceled, Backlog and Ready need a person (403 needs_person)', () => {
    for (const source of PROGRAMS) {
      const done = refusal(source, 'in_review', 'done')
      expect(done).toBeInstanceOf(ApiError)
      expect({ code: done?.code, status: done?.status }).toEqual({ code: 'needs_person', status: 403 })
      expect(refusal(source, 'in_review', 'done', { hasMergedPullRequest: true })).toBeNull()
      for (const to of ['canceled', 'backlog', 'ready'] as const) expect(refusal(source, 'in_progress', to)?.code).toBe('needs_person')
    }
  })

  test('Blocked needs a reason from everyone (422 blocked_reason_required); no change is no refusal', () => {
    for (const source of ['person', ...PROGRAMS] as SpecsSource[]) {
      expect(refusal(source, 'in_progress', 'blocked')?.code).toBe('blocked_reason_required')
      expect(refusal(source, 'in_progress', 'blocked', { blockedReason: '   ' })?.code).toBe('blocked_reason_required')
      expect(refusal(source, 'canceled', 'canceled')).toBeNull()
    }
  })

  test('open statuses are the ones member removal unassigns', () => {
    expect(OPEN_STATUSES).toEqual(['backlog', 'ready', 'blocked', 'in_progress', 'in_review'])
  })
})

describe('history values and helpers', () => {
  test('description sections are recorded without their text; long values are cut', () => {
    expect(historyValue('purpose', 'customer text')).toBeNull()
    expect(historyValue('acceptance', ['a'])).toBeNull()
    expect(historyValue('outOfScope', 'x')).toBeNull()
    expect(historyValue('title', 'New title')).toBe('New title')
    expect(historyValue('status', 'done')).toBe('done')
    expect(historyValue('assignee', undefined)).toBeNull()
    expect((historyValue('title', 'x'.repeat(2500)) as string).length).toBe(2001)
    // never half of an emoji
    expect(historyValue('blockedReason', `${'x'.repeat(1999)}😀😀`)).toBe(`${'x'.repeat(1999)}…`)
    expect(historyValue('blockedReason', `${'x'.repeat(1998)}😀😀`)).toBe(`${'x'.repeat(1998)}😀…`)
  })

  test('a section that the platform writes itself is cut to its room in bytes, at a whole character', () => {
    const max = WORK_ITEM_LIMITS.sectionBytes
    for (const text of ['', 'Short.', 'x'.repeat(max), '語'.repeat(5_461)]) expect([sectionThatFits(text) === text, isTooLongForSection(text)]).toEqual([true, false])
    for (const sign of ['x', 'é', '語', '😀']) for (const before of ['', 'a', 'ab', 'abc']) {
      const text = before + sign.repeat(max + 1)
      const cut = sectionThatFits(text)
      expect(isTooLongForSection(text)).toBe(true)
      expect(Buffer.byteLength(cut)).toBeLessThanOrEqual(max)
      expect(Buffer.byteLength(cut)).toBeGreaterThan(max - 5)
      expect(cut.endsWith(`${sign}…`)).toBe(true)
      expect(text.startsWith(cut.slice(0, -1))).toBe(true)
    }
    for (const none of [undefined, null]) expect(isTooLongForSection(none)).toBe(false)
  })

  test('sameValue compares arrays element by element and null with undefined', () => {
    expect(sameValue(['a', 'b'], ['a', 'b'])).toBe(true)
    expect(sameValue(['a', 'b'], ['b', 'a'])).toBe(false)
    expect(sameValue(null, undefined)).toBe(true)
    expect(sameValue('a', 'a')).toBe(true)
    expect(sameValue(1, '1')).toBe(false)
  })

  test('labels take the colours in turn; characters are counted as PostgreSQL counts them', () => {
    expect(labelColour(0)).toBe(LABEL_COLOURS[0])
    expect(labelColour(LABEL_COLOURS.length)).toBe(LABEL_COLOURS[0])
    expect(labelColour(13)).toBe(LABEL_COLOURS[1])
    for (const c of LABEL_COLOURS) expect(c).toMatch(/^#[0-9a-f]{6}$/)
    expect(chars('😀é')).toBe(2)
  })

  test('array literals take only checked values', () => {
    expect(textArray(['1.2', 'E1'])).toBe('{"1.2","E1"}')
    expect(textArray([])).toBe('{}')
    expect(() => textArray(['a"b'])).toThrow(TypeError)
    expect(uuidArray([ID])).toBe(`{${ID}}`)
    expect(() => uuidArray(['x'])).toThrow(TypeError)
  })
})

describe('error codes', () => {
  test("SPC-10's codes have their statuses and words", () => {
    const want: Record<string, number> = {
      version_conflict: 409,
      dependency_cycle: 409,
      blocked_reason_required: 422,
      needs_person: 403,
      assigned_to_other: 409,
      repository_not_connected: 422,
      work_item_linked: 409,
    }
    for (const [code, status] of Object.entries(want)) {
      const info = ERROR_CODES[code as keyof typeof ERROR_CODES]
      expect({ code, status: info.status as number, key: info.i18nKey.startsWith('specs.workItems.errors.') }).toEqual({ code, status, key: true })
      expect(new ApiError(code as keyof typeof ERROR_CODES).status as number).toBe(status)
    }
  })
})

describe('the routes', () => {
  const deps = createDeps(testConfig(), createLogger({ env: 'test', version: 'test', level: 'fatal', format: 'json', write: () => {} }))
  const handlers = workItemHandlers(deps) as unknown as Record<string, { authz: { action: string; transaction?: string }; rateLimit: unknown; audit: unknown }>

  test('one handler per route, all session routes of an organisation', () => {
    expect(Object.keys(handlers).sort()).toEqual(Object.keys(SPECS_WORK_ITEM_ROUTES).sort())
    for (const r of Object.values(SPECS_WORK_ITEM_ROUTES)) {
      expect({ id: r.id, auth: r.auth, scope: r.scope, org: r.path.startsWith('/api/v1/orgs/:orgId/') }).toEqual({ id: r.id, auth: 'session', scope: 'org', org: true })
    }
  })

  test('reads are for viewers at 600 a minute; writes for editors at 120 a minute, with their own audit rows', () => {
    // "My work" (SPC-11) reads across the organisation's projects: a member, and its query keeps the projects they can view
    const orgWide = new Set(['specs.workItems.myWork'])
    for (const [id, h] of Object.entries(handlers)) {
      const method = SPECS_WORK_ITEM_ROUTES[id as keyof typeof SPECS_WORK_ITEM_ROUTES].method
      if (id === 'specs.workItems.export') {
        // WI-6: a file of up to 10,000 items: viewers, 10 a minute, audited by its handler, in a transaction of its own
        expect({ action: h.authz.action, transaction: h.authz.transaction, rate: h.rateLimit, audit: typeof (h.audit as { none?: string })?.none }).toEqual({ action: 'specs.project.view', transaction: 'authz-only', rate: EXPORTS, audit: 'string' })
      } else if (method === 'GET') {
        expect({ id, action: h.authz.action, rate: h.rateLimit, audit: h.audit }).toEqual({ id, action: orgWide.has(id) ? 'org.read' : 'specs.project.view', rate: READS, audit: null })
      } else {
        expect({ id, rate: h.rateLimit, audit: typeof (h.audit as { none?: string })?.none }).toEqual({ id, rate: WRITES, audit: 'string' })
      }
    }
    expect(handlers['specs.workItems.delete']?.authz.action).toBe('specs.workItem.delete')
    expect(handlers['specs.workItems.comment']?.authz.action).toBe('specs.document.comment')
    for (const id of ['create', 'update', 'cancel', 'restore', 'addDependency', 'removeDependency', 'addLink', 'removeLink']) {
      expect(handlers[`specs.workItems.${id}`]?.authz.action).toBe('specs.workItem.write')
    }
  })

  test('creating takes an Idempotency-Key, and so do the routes answering 201', () => {
    for (const r of Object.values(SPECS_WORK_ITEM_ROUTES)) if (r.method === 'POST' && (r as { status?: number }).status === 201) expect({ id: r.id, idem: (r as { idempotency?: unknown }).idempotency }).toEqual({ id: r.id, idem: 'supported' })
  })
})

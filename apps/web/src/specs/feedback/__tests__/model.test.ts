/**
 * SAG-05's feedback page rules with no React: who may triage, the inbox's filters in the address (unknown values left
 * out, written back in a fixed order), who sent an item in words, the sentence of each refused call, and Suggest
 * themes' proposals grouped by theme with the counts of its report.
 */
import { describe, expect, test } from 'bun:test'
import { checkFeedbackFields } from '@nexgile/platform-client'
import { en } from '../../__tests__/fixtures'
import {
  feedbackProblem,
  fieldProblem,
  filtersOfSearch,
  groupProposals,
  hasFilters,
  linkProblem,
  listQueryOf,
  mayTriage,
  NO_FILTERS,
  openProposals,
  publicFormProblem,
  searchOfFilters,
  SETTABLE_STATUSES,
  submitterWords,
  suggestCounts,
  suggestEndKey,
} from '../model'
import { job, proposal, theme, uuid } from './fixtures'

const t = (key: string, values?: Record<string, unknown>) => en(key, values)
const err = (code: string, status: number, details?: unknown, retryAfterSeconds?: number) => Object.assign(new Error(code), { code, status, details, ...(retryAfterSeconds ? { retryAfterSeconds } : {}) })

describe('who may triage', () => {
  test('owners, admins and editors; commenters and viewers read only', () => {
    expect((['owner', 'admin', 'editor', 'commenter', 'viewer'] as const).map((myRole) => mayTriage({ myRole }))).toEqual([true, true, true, false, false])
  })

  test('Duplicate is not set by hand: it comes with the other item', () => {
    expect(SETTABLE_STATUSES).toEqual(['new', 'triaged', 'planned', 'done', 'declined'])
  })
})

describe("the inbox's filters in the address", () => {
  const THEME = uuid('7e00', 3)

  test('read back what was written, in a fixed order', () => {
    const filters = { status: 'triaged' as const, theme: THEME, source: 'api' as const, days: 7, query: '  export to CSV ' }
    const search = searchOfFilters(filters)
    expect(search).toBe(`?status=triaged&theme=${THEME}&source=api&days=7&q=export+to+CSV`)
    expect(filtersOfSearch(search)).toEqual({ ...filters, query: 'export to CSV' })
    expect(searchOfFilters(NO_FILTERS)).toBe('')
    expect(filtersOfSearch('')).toEqual(NO_FILTERS)
  })

  test('values it does not know are left out, never sent to the server', () => {
    expect(filtersOfSearch('?status=bogus&theme=1%27%20or%201=1&source=fax&q=x')).toEqual({ status: null, theme: null, source: null, days: null, query: 'x' })
    for (const days of ['0', '-7', '7.5', '367', '1e2', 'week', '07']) expect([days, filtersOfSearch(`?days=${days}`).days]).toEqual([days, null])
    expect(filtersOfSearch('?days=366').days).toBe(366)
    expect(filtersOfSearch('?theme=none').theme).toBe('none')
    expect(filtersOfSearch(`?q=${'a'.repeat(500)}`).query).toHaveLength(200)
  })

  test('a filter is on only when it narrows the list; spaces alone do not', () => {
    expect(hasFilters(NO_FILTERS)).toBe(false)
    expect(hasFilters({ ...NO_FILTERS, query: '   ' })).toBe(false)
    expect(hasFilters({ ...NO_FILTERS, theme: 'none' })).toBe(true)
    expect(hasFilters({ ...NO_FILTERS, days: 7 })).toBe(true)
  })

  test("the list's query: a page of 50, only the filters that are on, and the cursor of the next page", () => {
    expect(listQueryOf(NO_FILTERS)).toEqual({ limit: 50 })
    expect(listQueryOf({ status: 'new', theme: 'none', source: null, days: 30, query: ' FB-12 ' }, 'next-1')).toEqual({ limit: 50, status: 'new', theme: 'none', days: 30, query: 'FB-12', cursor: 'next-1' })
  })
})

describe('who sent an item', () => {
  test('a member, a deleted member, a token and an MCP client', () => {
    expect(submitterWords({ kind: 'member', userId: 'u', displayName: 'Ann Owner', deleted: false }, t)).toBe('Ann Owner')
    expect(submitterWords({ kind: 'member', userId: null, displayName: null, deleted: true }, t)).toBe('Deleted user')
    expect(submitterWords({ kind: 'api_token', tokenId: uuid('0000', 1), userId: 'u', displayName: 'Ann Owner' }, t)).toBe('Ann Owner through an API token')
    expect(submitterWords({ kind: 'mcp_client', clientName: 'Cursor', userId: 'u', displayName: 'Ann Owner' }, t)).toBe('Ann Owner through Cursor')
  })

  test('BTN-4: the tool that sent an alarm by its name; one of the customer’s own without one', () => {
    expect((['alertmanager', 'grafana', 'sentry', 'datadog', 'pagerduty', 'own'] as const).map((tool) => submitterWords({ kind: 'monitoring', tool }, t))).toEqual(['Prometheus Alertmanager', 'Grafana', 'Sentry', 'Datadog', 'PagerDuty', 'your monitoring'])
  })

  test("an outsider: name and email for people who may triage; without them (a viewer's answer) never a guess", () => {
    expect(submitterWords({ kind: 'external', name: 'Rae', email: 'rae@example.com' }, t)).toBe('Rae (rae@example.com)')
    expect(submitterWords({ kind: 'external', name: null, email: 'rae@example.com' }, t)).toBe('rae@example.com')
    expect(submitterWords({ kind: 'external' }, t)).toBe('someone outside the organisation')
    expect(submitterWords({ kind: 'external', name: '  ', email: '' }, t)).toBe('someone outside the organisation')
  })
})

describe('the sentence of a refused call', () => {
  test("a field's 422 goes under that field, with the server's limit", () => {
    const p = feedbackProblem(err('invalid_feedback', 422, { field: 'title', rule: 'max_chars', max: 200 }))
    expect(p).toEqual({ key: 'specs.feedback.errors.maxChars', values: { max: 200 }, field: 'title' })
    expect(en(p.key, p.values)).toBe('Use at most 200 characters.')
    expect(feedbackProblem(err('invalid_feedback', 422, { field: 'metadata.plan', rule: 'metadata_value' })).field).toBe('metadata')
    expect(feedbackProblem(err('invalid_feedback', 422, {})).key).toBe('specs.feedback.errors.invalid')
  })

  test('C2: right-to-left text, emoji, zero-width characters, accented names, a + address and an IDN domain are accepted', () => {
    const world = 'שלום עולם 👩‍💻 مرحبا\u200b'
    expect(checkFeedbackFields({ title: world, body: world, name: 'Zoë Ñúñez', email: 'zoe+feedback@example.com' })).toEqual([])
    expect(checkFeedbackFields({ title: 'T', body: 'B', email: 'zoe@xn--bcher-kva.example' })).toEqual([])
    expect(checkFeedbackFields({ title: 'T', body: 'B', email: 'zoe@bücher.example' })).toEqual([])
    // a control character is refused and named
    expect(checkFeedbackFields({ title: 'a\u0007b', body: 'B' }).map((p) => fieldProblem(p))).toEqual([{ key: 'specs.feedback.errors.controlCharacters', field: 'title' }])
  })

  test('the checks the forms run before sending have a sentence for every rule', () => {
    const found = checkFeedbackFields({ title: '', body: 'x'.repeat(100_000) })
    expect(found.length).toBeGreaterThan(0)
    for (const f of found) expect(en(fieldProblem(f).key, fieldProblem(f).values)).not.toContain('specs.')
  })

  test('the twenty web addresses of an item or a theme are not called its files', () => {
    const full = err('limit_reached', 422, { limit: 'external_links_per_feedback_item', max: 20 })
    expect(linkProblem(full)).toMatchObject({ key: 'specs.feedback.links.errors.limit', values: { max: 20 } })
    expect(en(linkProblem(full).key, linkProblem(full).values)).toBe('No more than 20 web addresses fit here. Remove one that is no longer needed first.')
    expect(en(linkProblem(err('limit_reached', 422, { limit: 'external_links_per_theme', max: 20 })).key, { max: 20 })).not.toContain('files')
    // every other refusal reads as it does elsewhere
    expect(linkProblem(err('version_conflict', 409, { current: {} }))).toEqual(feedbackProblem(err('version_conflict', 409, { current: {} })))
    expect(linkProblem(err('not_found', 404)).gone).toBe(true)
  })

  test('a version conflict, a stale proposal, no new items, the limit of files, rate limits and the switch', () => {
    expect(feedbackProblem(err('version_conflict', 409, { current: {} }))).toMatchObject({ conflict: true, key: 'specs.feedback.errors.versionConflict' })
    expect(feedbackProblem(err('stale', 409))).toMatchObject({ stale: true })
    expect(feedbackProblem(err('invalid_target', 422, { reason: 'no_new_items' })).key).toBe('specs.feedback.suggest.errors.noNewItems')
    expect(feedbackProblem(err('limit_reached', 409)).key).toBe('specs.feedback.errors.limitReached')
    const limited = feedbackProblem(err('rate_limited', 429, undefined, 125))
    expect(limited).toEqual({ key: 'specs.feedback.errors.rateLimited', values: { minutes: 3 }, retryable: true })
    expect(en(limited.key, limited.values)).toBe('Too many changes at once. Try again in 3 min.')
    expect(feedbackProblem(err('feature_disabled', 403)).key).toBe('specs.feedback.errors.disabled')
  })

  test('two items that would be duplicates of each other: the words name that, not control characters', () => {
    const refused = feedbackProblem(err('validation_failed', 400, [{ path: 'body.duplicateOf', message: 'must not be an item that is a duplicate of this one' }] as never))
    expect(en(refused.key, refused.values)).toBe("The other item is marked as a duplicate of this one already. Change that item's status first.")
  })

  test("everything else reads as the specs pages' sentence (a 403 says the person may no longer, a 404 that it is gone)", () => {
    expect(feedbackProblem(err('forbidden', 403))).toMatchObject({ notAllowed: true })
    expect(feedbackProblem(err('not_found', 404))).toMatchObject({ gone: true })
  })

  test('the public form never names a project or a team, and a closed form says only that', () => {
    expect(publicFormProblem(err('feature_disabled', 403))).toEqual({ key: 'specs.feedback.form.closed', gone: true })
    expect(publicFormProblem(err('not_found', 404)).key).toBe('specs.feedback.public.notFound')
    expect(publicFormProblem(err('unauthenticated', 401)).key).toBe('specs.feedback.public.signInNeeded')
    expect(publicFormProblem(err('csrf_invalid', 403)).key).toBe('specs.feedback.public.reload')
    expect(publicFormProblem(err('rate_limited', 429)).key).toBe('specs.feedback.public.rateLimited')
    expect(publicFormProblem(err('network', 0)).key).toBe('specs.feedback.public.offline')
    expect(publicFormProblem(err('internal', 500)).key).toBe('specs.feedback.public.failed')
    for (const key of ['form.closed', 'public.notFound', 'public.signInNeeded', 'public.reload', 'public.offline', 'public.failed']) {
      expect(en(`specs.feedback.${key}`, { minutes: 1 }).toLowerCase()).not.toMatch(/project|team|organi[sz]ation/)
    }
  })
})

describe("Suggest themes' proposals", () => {
  const THM = theme(3)

  test("grouped by theme in the agent's order: an existing theme, and a new one with its description", () => {
    const proposals = [
      proposal(1, { theme: { id: THM.id, key: THM.key, title: THM.title } }),
      proposal(2, { newTheme: { ref: 'new:1', title: 'Export', description: 'Ways out of the app' } }),
      proposal(3, { theme: { id: THM.id, key: THM.key, title: THM.title } }),
      proposal(4, { newTheme: { ref: 'new:1', title: 'Export', description: 'Ways out of the app' } }),
    ]
    const groups = groupProposals(proposals)
    expect(groups.map((g) => [g.id, g.title, g.themeKey, g.isNew, g.proposals.map((p) => p.item.key)])).toEqual([
      [THM.id, 'Theme 3', 'THM-3', false, ['FB-1', 'FB-3']],
      ['new:1', 'Export', null, true, ['FB-2', 'FB-4']],
    ])
    expect(groups[1]!.description).toBe('Ways out of the app')
  })

  test('after the first accept made the new theme, its other proposals stay in the same group, which now links to it', () => {
    const made = { id: uuid('7e00', 9), key: 'THM-9', title: 'Export' }
    const groups = groupProposals([
      proposal(2, { newTheme: { ref: 'new:1', title: 'Export', description: '' }, theme: made, state: 'accepted' }),
      proposal(4, { newTheme: { ref: 'new:1', title: 'Export', description: '' } }),
    ])
    expect(groups).toHaveLength(1)
    expect(groups[0]).toMatchObject({ id: made.id, themeKey: 'THM-9', isNew: true })
    expect(groups[0]!.proposals.map((p) => p.state)).toEqual(['accepted', 'open'])
  })

  test('only open proposals are accepted by Accept all', () => {
    expect(openProposals([proposal(1), proposal(2, { state: 'stale' }), proposal(3, { state: 'rejected' })]).map((p) => p.item.key)).toEqual(['FB-1'])
  })

  test("the report's counts, and nothing before there is one", () => {
    expect(suggestCounts(job(1))).toBeNull()
    expect(suggestCounts(job(1, { status: 'succeeded', result: { kind: 'group_feedback', counts: { items: 200, more: 13, proposals: 180, newThemes: 4, skipped: 2 } } } as never))).toEqual({ items: 200, more: 13, proposals: 180, newThemes: 4, skipped: 2 })
    expect(suggestCounts(job(1, { result: { kind: 'analyze_requirements' } } as never))).toBeNull()
  })

  test('a run that ended without proposals says why', () => {
    expect(suggestEndKey(job(1, { status: 'failed', errorCode: 'no_verdict' }))).toBe('specs.feedback.suggest.noGrouping')
    expect(suggestEndKey(job(1, { status: 'refused', errorCode: 'target_gone' }))).toBe('specs.feedback.suggest.noNewItems')
    expect(suggestEndKey(job(1, { status: 'running' }))).toBeNull()
    expect(suggestEndKey(job(1, { status: 'succeeded' }))).toBeNull()
  })
})

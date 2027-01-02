/**
 * IMP-10 in the web app, without a browser: the findings list for a contact, for a person on a list and for anyone else
 * (the same words whether the project has findings or not); a finding's page for a Commenter and up and for a Viewer; the
 * security contacts tab for an Owner and for everyone else; the navigation's entry; the link on a work item; each
 * refusal's sentence; and the work item's proposed title, which names a file and nothing of the finding.
 * The clicks are checked in a browser (`e2e/specs/specs-security-findings.e2e.ts`).
 */
import { describe, expect, test } from 'bun:test'
import { SECURITY_FINDING_KINDS, SECURITY_FINDING_LIMITS, SECURITY_FINDING_SEVERITIES, SECURITY_FINDING_STATES, type SecurityContacts, type SecurityFinding, type SecurityFindingSummary } from '@nexgile/platform-client'
import type { PagedListSnapshot } from '../../../settings/components/paged-list'
import { OnlyRead } from '../../components/only-read'
import { en, i18n, PROJECT_ID, render, textOf } from '../../__tests__/fixtures'
import { fileOf, findingProblem, KIND_KEYS, placeLine, SEVERITY_KEYS, STATE_KEYS, stateFilterOf, stateFilterSearch } from '../model'
import { ContactsView } from '../SecurityContactsSettings'
import { FindingView, type FindingViewProps } from '../SecurityFindingPage'
import { findingsInBar, FindingsView } from '../SecurityFindingsPage'

const T0 = '2026-12-01T10:00:00.000Z'
const NOW = Date.parse('2026-12-01T12:00:00.000Z')
const ID = '01a2273d-97a2-7000-9e62-918f72541cb0'
const ME = '00000000-0000-4000-8000-00000000000a'
const OTHER = '00000000-0000-4000-8000-00000000000b'
const summary: SecurityFindingSummary = { id: ID, projectId: PROJECT_ID, title: 'Prices can be set by anyone', kind: 'access_check', severity: 'high', state: 'open', workItem: null, reports: 1, createdAt: T0, lastReportedAt: T0 }
const finding = (overrides: Partial<SecurityFinding> = {}): SecurityFinding => ({
  ...summary,
  description: 'The route **never checks** the role. <img src=x onerror=alert(1)>',
  evidence: [
    { repository: 'acme/shop', path: 'src/api/prices.ts', startLine: 12, endLine: 20, place: 'updatePrice' },
    { repository: null, path: 'src/api/admin.ts', startLine: null, endLine: null, place: null },
  ],
  people: [
    { userId: ME, displayName: 'Olivia Owner', via: 'contact', addedAt: T0 },
    { userId: OTHER, displayName: 'Eddie Editor', via: 'added', addedAt: T0 },
  ],
  reportedFor: { userId: OTHER, displayName: 'Eddie Editor' },
  version: 3,
  updatedAt: T0,
  mayMakeWorkItem: true,
  mayChange: true,
  someoneMayChange: true,
  ...overrides,
})
const list = (items: SecurityFindingSummary[], overrides: Partial<PagedListSnapshot<SecurityFindingSummary>> = {}): PagedListSnapshot<SecurityFindingSummary> => ({ items, status: 'ready', error: null, hasMore: false, loadingMore: false, ...overrides })
const noop = () => {}
const showList = (options: { items?: SecurityFindingSummary[]; contact?: boolean; state?: 'open' | null; snapshot?: Partial<PagedListSnapshot<SecurityFindingSummary>> } = {}) =>
  render(<FindingsView orgSlug="acme-dev" projectKey="NEX" list={list(options.items ?? [], options.snapshot)} contact={options.contact ?? false} state={options.state ?? null} now={NOW} onState={noop} onMore={noop} onRetry={noop} />)
const view = (f: SecurityFinding, props: Partial<FindingViewProps> = {}) =>
  <FindingView orgSlug="acme-dev" projectKey="NEX" finding={f} me={ME} people={{ status: 'loading' }} now={NOW} busy={false} problem={null} said="" onChange={noop} onAdd={async () => true} onRemove={noop} onMakeWorkItem={noop} {...props} />
const showFinding = (...of: Parameters<typeof view>) => render(view(...of))

describe('the words', () => {
  test('every kind, severity and status has its English word', () => {
    for (const key of [...SECURITY_FINDING_KINDS.map(k => KIND_KEYS[k]), ...SECURITY_FINDING_SEVERITIES.map(s => SEVERITY_KEYS[s]), ...SECURITY_FINDING_STATES.map(s => STATE_KEYS[s])]) expect(en(key)).not.toBe(key)
  })

  test('a place in the code as one line', () => {
    const at = (startLine: number | null, endLine: number | null) => placeLine({ repository: null, path: 'src/a.ts', startLine, endLine, place: null })
    expect([at(12, 20), at(12, 12), at(12, null), at(null, null)]).toEqual(['src/a.ts:12-20', 'src/a.ts:12', 'src/a.ts:12', 'src/a.ts'])
  })

  test('the filter in the address: a status, or every finding for anything else', () => {
    expect(stateFilterOf('?state=fixed')).toBe('fixed')
    for (const search of ['', '?state=', '?state=closed', '?other=open']) expect(stateFilterOf(search)).toBeNull()
    expect([stateFilterSearch('dismissed'), stateFilterSearch(null)]).toEqual(['?state=dismissed', ''])
  })

  test("the work item's proposed title names the first file, without its folders, and nothing of the finding", () => {
    expect(fileOf(finding())).toBe('prices.ts')
    expect(en('specs.security.workItem.title', { file: fileOf(finding()) })).toBe('Review prices.ts')
    expect(fileOf({ evidence: [] })).toBeNull()
  })

  test('each refusal has its sentence', () => {
    const error = (code: string, status: number, details?: unknown) => ({ code, status, details })
    expect(findingProblem(error('version_conflict', 409, { version: 4 }))).toEqual({ key: 'specs.security.errors.changed', conflict: true })
    expect(findingProblem(error('conflict', 409, { reason: 'last_person' }))).toEqual({ key: 'specs.security.errors.lastPerson' })
    expect(findingProblem(error('conflict', 409, { reason: 'has_work_item' }))).toEqual({ key: 'specs.security.errors.hasWorkItem', conflict: true })
    expect(findingProblem(error('limit_reached', 422, { limit: 'people_per_finding' })).key).toBe('specs.security.errors.full')
    expect(findingProblem(error('validation_failed', 400, [{ path: 'params.userId', message: 'x' }])).key).toBe('specs.security.errors.noRole')
    expect(findingProblem(error('validation_failed', 400, [{ path: 'body.userIds', message: 'x' }])).key).toBe('specs.security.errors.noRole')
    expect(findingProblem(error('validation_failed', 400, [{ path: 'body.title', message: 'x' }])).key).toBe('specs.security.errors.tellsWhat')
    expect(findingProblem(error('validation_failed', 400, [{ path: 'body.purpose', message: 'x' }])).key).toBe('specs.security.errors.tellsWhat')
    expect(findingProblem(error('not_found', 404))).toMatchObject({ gone: true })
    expect(findingProblem(error('forbidden', 403))).toMatchObject({ notAllowed: true })
    for (const key of ['changed', 'lastPerson', 'hasWorkItem', 'full', 'noRole', 'tellsWhat']) expect(en(`specs.security.errors.${key}`)).not.toBe(`specs.security.errors.${key}`)
  })
})

describe('the list', () => {
  test('someone who is no contact and on no list reads one sentence that says nothing about whether there are findings', () => {
    const markup = showList()
    expect(markup).toContain('data-findings-empty="none"')
    expect(textOf(markup)).toContain(en('specs.security.emptyNone'))
    expect(markup).not.toContain('data-findings-filter')
    // whom to ask is one press away in the page's bar
    expect(findingsInBar(i18n.t, '/o/acme-dev/specs/NEX/settings/security-contacts').entries).toMatchObject([{ label: en('specs.security.seeContacts'), href: '/o/acme-dev/specs/NEX/settings/security-contacts' }])
  })

  test('a contact without findings, and a filter that matches none', () => {
    expect(showList({ contact: true })).toContain('data-findings-empty="contact"')
    expect(showList({ contact: true })).toContain('data-findings-filter')
    expect(showList({ contact: true, state: 'open' })).toContain('data-findings-empty="filter"')
  })

  test('a row: title, kind, severity, status, how often, its work item; markup in a title stays text', () => {
    const markup = showList({ items: [{ ...summary, title: '<b>Prices</b>', reports: 3, state: 'fixed', severity: 'critical', workItem: { id: ID, key: 'NEX-7', title: 'Review prices.ts', status: 'todo' } }] })
    const text = textOf(markup)
    expect(markup).toContain(`href="/o/acme-dev/specs/NEX/security/${ID}"`)
    expect(markup).not.toContain('<b>')
    expect(text).toContain('<b>Prices</b>')
    for (const words of ['Missing access check', 'Reported 3 times', 'Critical', 'Fixed', 'NEX-7']) expect(text).toContain(words)
    expect(textOf(showList({ items: [summary] }))).not.toContain('Reported 1 time')
  })

  test('loading, a failed read with Retry, more to read, and a failed "Show more" that keeps the rows', () => {
    expect(showList({ snapshot: { status: 'loading' } })).toContain('data-specs-skeleton')
    const failed = showList({ snapshot: { status: 'error', error: { code: 'unavailable', status: 503 } } })
    expect(textOf(failed)).toContain(en('specs.project.retry'))
    expect(failed).not.toContain('data-findings-empty')
    expect(showList({ items: [summary], snapshot: { hasMore: true } })).toContain('data-findings-more')
    const kept = showList({ items: [summary], snapshot: { hasMore: true, error: { code: 'network' } } })
    expect(kept).toContain('data-finding-row')
    expect(textOf(kept)).toContain(en('specs.project.errors.offline'))
  })
})

describe('a finding', () => {
  test('what it is, where, whom the agent worked for and who sees it; HTML in the text stays text', () => {
    const markup = showFinding(finding({ reports: 2 }))
    const text = textOf(markup)
    expect(markup).toContain('<strong>never checks</strong>')
    expect(markup).not.toContain('<img')
    for (const words of ['src/api/prices.ts:12-20', 'updatePrice', 'acme/shop', 'src/api/admin.ts', 'Eddie Editor', 'Olivia Owner', 'Security contact', '2, the last one']) expect(text).toContain(words)
  })

  test('a Commenter and above changes it; a Viewer reads the same page without one control', () => {
    const changer = showFinding(finding({ mayMakeWorkItem: false }))
    for (const mark of ['data-finding-field="state"', 'data-finding-field="severity"', 'data-person-input', `data-finding-remove="${OTHER}"`]) expect(changer).toContain(mark)
    expect(changer).not.toContain('data-finding-make-item-open')
    const viewer = showFinding(finding({ mayChange: false, mayMakeWorkItem: false }))
    expect(viewer).not.toMatch(/<(button|select|input|textarea)/)
    expect(viewer).toContain('data-finding-state="open"')
    expect(viewer).toContain('data-finding-severity="high"')
    expect(viewer).toContain('data-finding-reads="others"')
    expect(textOf(viewer)).toContain(en('specs.security.page.readsOnly'))
    expect(changer).not.toContain('data-finding-reads')
  })

  test('a Viewer on a list on which nobody may change it reads which role to ask for', () => {
    const viewer = showFinding(finding({ mayChange: false, mayMakeWorkItem: false, someoneMayChange: false }))
    expect(viewer).toContain('data-finding-reads="nobody"')
    expect(textOf(viewer)).toContain(en('specs.security.page.nobodyMayChange'))
    // #2550: no role helps once the system is switched off
    const off = textOf(render(<OnlyRead.Provider value>{view(finding({ mayChange: false, mayMakeWorkItem: false, someoneMayChange: false }))}</OnlyRead.Provider>))
    expect([off.includes(en('specs.closing.note.onlyRead')), off.includes(en('specs.security.page.nobodyMayChange'))]).toEqual([true, false])
  })

  test('the last person cannot be taken off; a full list offers no one more', () => {
    const alone = showFinding(finding({ people: [finding().people[0]!] }))
    expect(alone).not.toContain('data-finding-remove')
    expect(alone).toContain('data-finding-only-you')
    const people = Array.from({ length: SECURITY_FINDING_LIMITS.people }, (_, i) => ({ userId: `00000000-0000-4000-8000-${(i + 0x100).toString(16).padStart(12, '0')}`, displayName: null, via: 'added' as const, addedAt: T0 }))
    expect(showFinding(finding({ people }))).not.toContain('data-person-input')
  })

  test('Make work item for a person who may write work items, until there is one', () => {
    expect(showFinding(finding())).toContain('data-finding-make-item-open')
    const made = showFinding(finding({ workItem: { id: ID, key: 'NEX-7', title: 'Review prices.ts', status: 'todo' } }))
    expect(made).not.toContain('data-finding-make-item-open')
    expect(made).toContain('href="/o/acme-dev/specs/NEX/items/NEX-7"')
  })

  test('while a change runs every control waits; a refusal shows its sentence', () => {
    const busy = showFinding(finding(), { busy: true })
    expect(busy).toMatch(/<select[^>]*disabled=""[^>]*data-finding-field="state"/)
    expect(busy).toMatch(/<button[^>]*disabled=""[^>]*data-finding-remove=/)
    expect(textOf(showFinding(finding(), { problem: { key: 'specs.security.errors.changed', conflict: true } }))).toContain(en('specs.security.errors.changed'))
  })
})

describe('the security contacts', () => {
  const contacts = (overrides: Partial<SecurityContacts> = {}): SecurityContacts => ({ people: [{ userId: ME, displayName: 'Olivia Owner', mayChangeFindings: true }], source: 'named', mayChange: true, ...overrides })
  const show = (c: SecurityContacts, alone = false) => render(<ContactsView alone={alone} contacts={c} people={{ status: 'loading' }} busy={false} problem={null} said="" onAdd={async () => true} onRemove={noop} />)

  test('named: an Owner adds and removes; everyone else reads who they are and who may change them', () => {
    expect(show(contacts())).toContain(`data-security-contact-remove="${ME}"`)
    expect(show(contacts())).toContain('data-person-input')
    const reader = show(contacts({ mayChange: false }))
    expect(reader).not.toMatch(/<(button|select|input)/)
    expect(textOf(reader)).toContain('Olivia Owner')
    expect(reader).toContain('data-security-contacts-read-only')
  })

  test('nobody named: the Owners are listed as the contacts, with nothing to remove', () => {
    const markup = show(contacts({ source: 'owners' }))
    expect(markup).toContain('data-security-contacts-owners')
    expect(markup).not.toContain('data-security-contact-remove')
    expect(markup).toContain('data-person-input')
  })

  test('in a personal space only the person stands there: nobody to name, nobody to remove', () => {
    for (const source of ['owners', 'named'] as const) {
      const markup = show(contacts({ source }), true)
      expect(textOf(markup)).toContain('Olivia Owner')
      expect(markup).not.toMatch(/<(button|select|input)/)
      expect(markup).not.toMatch(/data-security-contacts-(owners|leaving|read-only)/)
    }
    expect(showFinding(finding(), { alone: true })).not.toContain('data-finding-people')
    expect(showFinding(finding())).toContain('data-finding-people')
  })

  test('a contact who may only read is marked; when none may change a finding, the page says that it would stay open', () => {
    const reader = { userId: OTHER, displayName: 'Victor Viewer', mayChangeFindings: false }
    const both = show(contacts({ people: [...contacts().people, reader] }))
    expect(both).toContain(`data-security-contact-reads="${OTHER}"`)
    expect(both).not.toContain(`data-security-contact-reads="${ME}"`)
    expect(both).not.toContain('data-security-contacts-nobody')
    const alone = show(contacts({ people: [reader] }))
    expect(alone).toContain('data-security-contacts-nobody')
    expect(textOf(alone)).toContain(en('specs.security.contacts.nobodyMayChange'))
  })

  test('whoever may change them reads first what somebody loses who is no contact any more', () => {
    expect(textOf(show(contacts({ source: 'owners' })))).toContain('the Owners are no longer contacts and no longer see the findings they had as one')
    expect(textOf(show(contacts()))).toContain('A person you remove no longer sees the findings they had as a contact')
    expect(show(contacts({ mayChange: false }))).not.toContain('data-security-contacts-leaving')
    expect(show(contacts({ source: 'owners', mayChange: false }))).not.toContain('data-security-contacts-leaving')
  })

  test('at the limit: no box to name another, and why', () => {
    const people = Array.from({ length: SECURITY_FINDING_LIMITS.contacts }, (_, i) => ({ userId: `00000000-0000-4000-8000-${(i + 0x100).toString(16).padStart(12, '0')}`, displayName: `P${i}`, mayChangeFindings: true }))
    expect(show(contacts({ people }))).not.toContain('data-person-input')
    expect(textOf(show(contacts({ people })))).toContain('at most 20')
  })
})

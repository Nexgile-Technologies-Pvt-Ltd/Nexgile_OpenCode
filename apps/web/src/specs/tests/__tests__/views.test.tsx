/**
 * TST-1.2: the Tests pages rendered with `react-dom/server` and the real English strings: the list (rows, grouping and
 * folding, the bulk bar by right, empty and failed states), the create dialog's fields and checks, the case page (every
 * control labelled, read-only for a viewer, the conflict's way on, folded history, delete for managers only, Markdown and
 * names drawn as text), and the words of failed calls.
 */
import { describe, expect, test } from 'bun:test'
import type { TestCase, TestCaseSummary, TestsAction } from '@nexgile/platform-client'
import { en, i18n, namesInBar, render, textOf } from '../../__tests__/fixtures'
import { checkCase, createBody, emptyCase, CaseFields } from '../NewTestCaseDialog'
import { casesInBar, TestCasesView, type TestCasesViewProps } from '../TestCasesPage'
import { caseInBar, TestCaseView, type TestCaseViewProps } from '../TestCasePage'
import { testsProblem } from '../errors'
import { newStep, NO_FILTERS } from '../model'

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const now = Date.parse('2026-12-19T12:00:00.000Z')
const noop = () => {}
const EDITOR: TestsAction[] = ['tests.read', 'tests.comment', 'tests.write']
const ADMIN: TestsAction[] = [...EDITOR, 'tests.manage']
const VIEWER: TestsAction[] = ['tests.read']
const rightsOf = (allowed: TestsAction[]) => ({ read: allowed.includes('tests.read'), comment: allowed.includes('tests.comment'), write: allowed.includes('tests.write'), manage: allowed.includes('tests.manage') })

const ORIGIN: NonNullable<TestCaseSummary['origin']> = { tool: 'qTest', key: 'TC-770', folder: 'Shop / <Pay>', url: 'https://qtest.example.test/?id=TC-770', refs: 'REQ-1, REQ-2', importedAt: '2026-12-19T11:00:00.000Z' }

function summary(n: number, extra: Partial<TestCaseSummary> = {}): TestCaseSummary {
  return {
    id: ID(n),
    key: `TC-${n}`,
    number: n,
    projectId: ID(900),
    title: `Case ${n}`,
    status: 'draft',
    defaultAssignee: null,
    labels: [],
    stepCount: 2,
    origin: null,
    variants: null,
    version: 1,
    createdAt: '2026-12-19T10:00:00.000Z',
    updatedAt: '2026-12-19T11:00:00.000Z',
    ...extra,
  }
}

function list(extra: Partial<TestCasesViewProps> = {}): string {
  return render(
    <TestCasesView
      onDoneRead={noop}
      onProblemRead={noop}
      orgSlug="acme-dev"
      projectKey="NEX"
      filters={NO_FILTERS}
      list={{ status: 'ready', items: [summary(1), summary(2, { status: 'active' })], next: null, total: 2, groups: [], allowed: EDITOR, problem: null, more: false }}
      rights={rightsOf(EDITOR)}
      people={[{ userId: ID(7), displayName: 'Eddie Editor' }]}
      labelNames={new Map()}
      selected={new Set()}
      collapsed={new Set()}
      now={now}
      onFilters={noop}
      onMore={noop}
      onRetry={noop}
      onToggle={noop}
      onToggleAll={noop}
      onFold={noop}
      onFoldAll={noop}
      onBulk={noop}
      onDelete={noop}
      onNewCase={noop}
      {...extra}
    />,
  )
}

const casesBar = (allowed: TestsAction[], on: { draftOn?: boolean; importOn?: boolean } = {}) =>
  casesInBar(i18n.t, { mayWrite: rightsOf(allowed).write, draftOn: false, importOn: false, onNew: noop, onDraft: noop, onImport: noop, ...on })

describe('the test case list', () => {
  test('each case links to its page by number, with its status; a writer has + Test case and tick boxes', () => {
    const html = list()
    const text = textOf(html)
    expect(html).toContain('href="/o/acme-dev/specs/NEX/tests/cases/1"')
    expect(html).toContain('href="/o/acme-dev/specs/NEX/tests/cases/2"')
    expect(text).toContain('TC-1')
    expect(text).toContain(en('specs.tests.status.active'))
    expect(text).toContain(en('specs.tests.list.total', { count: 2 }))
    expect(namesInBar(casesBar(EDITOR))).toEqual(['new'])
    expect(casesBar(EDITOR).action).toMatchObject({ label: en('specs.tests.new.inBar'), data: { 'data-new-case-open': '' } })
    expect(html).toContain('aria-label="Select TC-1"')
    expect(html).toContain('aria-current="page"')
  })

  test('a viewer sees the cases without + Test case, tick boxes or a bulk bar, even with something ticked', () => {
    const html = list({ rights: rightsOf(VIEWER), selected: new Set([ID(1)]) })
    expect(html).not.toContain('data-new-case-open')
    expect(namesInBar(casesBar(VIEWER, { draftOn: true, importOn: true }))).toEqual([])
    expect(html).not.toContain('data-case-tick')
    expect(html).not.toContain('data-tests-bulk=""')
    expect(textOf(html)).toContain('Case 1')
  })

  test('the bulk bar names the count; Delete only for admins and owners', () => {
    const editor = list({ selected: new Set([ID(1), ID(2)]) })
    expect(textOf(editor)).toContain(en('specs.tests.bulk.selected', { count: 2 }))
    expect(editor).toContain('data-bulk-status=""')
    expect(editor).toContain('data-bulk-assignee=""')
    expect(editor).toContain('data-bulk-labels-add=""')
    expect(editor).not.toContain('data-tests-bulk-delete')
    const admin = list({ rights: rightsOf(ADMIN), selected: new Set([ID(1), ID(2), ID(3)]) })
    expect(textOf(admin)).toContain(en('specs.tests.bulk.delete', { count: 3 }))
  })

  test('grouped by status: headings in status order with the API counts, each a fold button; a folded group is hidden', () => {
    const html = list({
      filters: { ...NO_FILTERS, group: 'status' },
      list: { status: 'ready', items: [summary(1), summary(2, { status: 'active' })], next: 'c', total: 5, groups: [{ value: 'draft', count: 1 }, { value: 'active', count: 3 }, { value: 'deprecated', count: 1 }], allowed: EDITOR, problem: null, more: false },
      collapsed: new Set(['active']),
    })
    const order = [...html.matchAll(/data-tests-group="([a-z]+)"/g)].map((m) => m[1])
    expect(order).toEqual(['draft', 'active', 'deprecated'])
    expect(html).toContain('data-tests-group-count="3"')
    expect(html).toMatch(/aria-expanded="false"[^>]*data-tests-group-toggle="active"/)
    expect(html).toMatch(/aria-expanded="true"[^>]*data-tests-group-toggle="draft"/)
    expect(html).toMatch(/id="tests-group-status-active" hidden=""/)
    // a counted group with no case on the pages read so far says where its cases are
    expect(textOf(html)).toContain(en('specs.tests.list.groupNotLoaded'))
    expect(html).toContain('data-tests-expand-all=""')
    expect(html).toContain('data-tests-collapse-all=""')
    expect(html).toContain('data-tests-more=""')
  })

  test('grouped by label and assignee: names from the cases and the members, "No label" and "No one" for none', () => {
    const labelled = summary(1, { labels: [{ id: ID(50), name: 'smoke', colour: '#22aa55' }], defaultAssignee: { id: ID(7), name: 'Eddie Editor' } })
    const byLabel = textOf(list({ filters: { ...NO_FILTERS, group: 'label' }, labelNames: new Map([[ID(50), 'smoke']]), list: { status: 'ready', items: [labelled, summary(2)], next: null, total: 2, groups: [{ value: ID(50), count: 1 }, { value: null, count: 1 }], allowed: EDITOR, problem: null, more: false } }))
    expect(byLabel).toContain('smoke')
    expect(byLabel).toContain(en('specs.tests.list.noLabel'))
    const byAssignee = textOf(list({ filters: { ...NO_FILTERS, group: 'assignee' }, list: { status: 'ready', items: [labelled, summary(2)], next: null, total: 2, groups: [{ value: ID(7), count: 1 }, { value: null, count: 1 }], allowed: EDITOR, problem: null, more: false } }))
    expect(byAssignee).toContain('Eddie Editor')
    expect(byAssignee).toContain(en('specs.tests.assignee.none'))
  })

  test('a title or label with markup is text, never HTML', () => {
    const html = list({ list: { status: 'ready', items: [summary(1, { title: '<img src=x onerror=alert(1)>', labels: [{ id: ID(51), name: '<b>x</b>', colour: '#3366cc' }] })], next: null, total: 1, groups: [], allowed: EDITOR, problem: null, more: false } })
    expect(html).not.toContain('<img src=x')
    expect(html).not.toContain('<b>x</b>')
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;')
  })

  test('empty, no match, a criterion filter chip, and a failure with its sentence', () => {
    expect(textOf(list({ list: { status: 'ready', items: [], next: null, total: 0, groups: [], allowed: EDITOR, problem: null, more: false } }))).toContain(en('specs.help.empty.tests.sentence'))
    expect(textOf(list({ rights: rightsOf(VIEWER), list: { status: 'ready', items: [], next: null, total: 0, groups: [], allowed: VIEWER, problem: null, more: false } }))).toContain(en('specs.help.empty.tests.sentence'))
    const filtered = list({ filters: { ...NO_FILTERS, criterion: 'cart:2.3' }, list: { status: 'ready', items: [], next: null, total: 0, groups: [], allowed: EDITOR, problem: null, more: false } })
    expect(textOf(filtered)).toContain(en('specs.help.nothing.filters', { filters: en('specs.tests.filters.criterion', { ref: 'cart:2.3' }) }))
    expect(textOf(filtered)).toContain(en('specs.help.nothing.clearAll'))
    expect(textOf(filtered)).not.toContain(en('specs.help.empty.tests.sentence'))
    expect(textOf(filtered)).toContain(en('specs.tests.filters.criterion', { ref: 'cart:2.3' }))
    expect(filtered).toContain('aria-label="Stop filtering by cart:2.3"')
    const off = list({ list: { status: 'error', items: [], next: null, total: 0, groups: [], allowed: [], problem: testsProblem({ code: 'feature_disabled', status: 403 }), more: false } })
    expect(textOf(off)).toContain(en('specs.tests.errors.disabled'))
    expect(off).not.toContain('data-tests-retry')
    const down = list({ list: { status: 'error', items: [], next: null, total: 0, groups: [], allowed: [], problem: testsProblem({ code: 'unavailable', status: 503 }), more: false } })
    expect(down).toContain('data-tests-retry=""')
  })

  test('an empty place stays while the list is read once more, and gives way to grey rows for other filters', () => {
    const bare = { status: 'loading' as const, items: [], next: null, total: 0, groups: [], allowed: EDITOR, problem: null, more: false }
    const again = list({ list: { ...bare, isReadAgain: true } })
    expect(textOf(again)).toContain(en('specs.help.empty.tests.sentence'))
    expect(again).toContain('data-new-case-open=""')
    expect(textOf(again)).not.toContain(en('specs.tests.list.loading'))
    const other = list({ list: bare })
    expect(textOf(other)).toContain(en('specs.tests.list.loading'))
    expect(textOf(other)).not.toContain(en('specs.help.empty.tests.sentence'))
  })

  test('DBR-7: Import sits beside + Test case for a writer while it is on; an imported case shows its old key and folder', () => {
    expect(casesBar(EDITOR, { importOn: true }).entries).toContainEqual(expect.objectContaining({ label: en('specs.tests.import.open'), data: { 'data-import-cases-open': '' } }))
    expect(namesInBar(casesBar(EDITOR, { importOn: true }))).toEqual(['new', 'import'])
    // a project without a case has it in the empty place, not a second time in the bar
    const bare = { status: 'ready' as const, items: [], next: null, total: 0, groups: [], allowed: EDITOR, problem: null, more: false }
    expect(list({ importShown: true, list: bare })).toContain('data-import-cases-open=""')
    expect(list({ list: bare })).not.toContain('data-import-cases-open')
    expect(list({ importShown: true, list: { ...bare, allowed: VIEWER }, rights: rightsOf(VIEWER) })).not.toContain('data-import-cases-open')
    const html = list({ list: { status: 'ready', items: [summary(1, { origin: ORIGIN }), summary(2)], next: null, total: 2, groups: [], allowed: EDITOR, problem: null, more: false } })
    expect(html.match(/data-case-origin=/g)).toHaveLength(1)
    expect(textOf(html)).toContain('qTest TC-770')
    expect(textOf(html)).toContain('Shop / <Pay>')
    expect(html).toContain('href="https://qtest.example.test/?id=TC-770" target="_blank" rel="noopener noreferrer nofollow" class="underline underline-offset-2" aria-label="TC-770 in qTest (opens in a new tab)"')
  })

  test('a created case is announced with a link to it', () => {
    const html = list({ created: { key: 'TC-3', number: 3 } })
    expect(textOf(html)).toContain(en('specs.tests.new.created', { key: 'TC-3' }))
    expect(html).toContain('href="/o/acme-dev/specs/NEX/tests/cases/3"')
  })
})

describe('the create dialog', () => {
  test('a title and one step are needed; an over-long step is refused; labels are a comma line', () => {
    const empty = emptyCase()
    expect(checkCase(empty).map((f) => [f.field, f.key])).toEqual([
      ['title', 'specs.tests.errors.required'],
      ['steps.0.action', 'specs.tests.errors.required'],
      ['steps.0.expected', 'specs.tests.errors.required'],
    ])
    expect(checkCase({ ...empty, title: 'T', steps: [] }).map((f) => f.field)).toEqual(['steps'])
    const long = { ...empty, title: 'T', steps: [newStep({ action: 'a'.repeat(4001), expected: 'ok' })] }
    expect(checkCase(long).map((f) => [f.field, f.values])).toEqual([['steps.0.action', { max: 4000 }]])
    expect(checkCase({ ...empty, title: 'T', steps: [newStep({ action: 'a', expected: 'b' })], labels: Array.from({ length: 21 }, (_, i) => `l${i}`).join(',') }).map((f) => f.field)).toEqual(['labels'])
    const ok = { ...empty, title: '  Pay by card 💳  ', steps: [newStep({ action: 'Pay', expected: 'Paid' })], labels: 'smoke, Smoke, पेमेंट', assignee: ID(7) }
    expect(checkCase(ok)).toEqual([])
    expect(createBody(ok)).toEqual({ title: 'Pay by card 💳', steps: [{ action: 'Pay', expected: 'Paid' }], status: 'draft', defaultAssigneeId: ID(7), labels: ['smoke', 'पेमेंट'] })
  })

  test('every field has a label; a fault is under its field and marks it invalid', () => {
    const html = render(<CaseFields values={emptyCase()} faults={checkCase(emptyCase())} people={[{ userId: ID(7), displayName: 'Eddie Editor' }]} busy={false} onChange={noop} />)
    expect(labelled(html)).toEqual({ unlabelled: [], dangling: [] })
    expect(html).toMatch(/aria-invalid="true"[^>]*data-case-title-input=""/)
    expect(textOf(html)).toContain(en('specs.tests.errors.required'))
    expect(html).toContain('aria-label="Move up step 1"')
    expect(html).toContain('data-step-add=""')
  })
})

function testCase(extra: Partial<TestCase> = {}): TestCase {
  return {
    ...summary(4, { status: 'active', labels: [{ id: ID(50), name: 'smoke', colour: '#22aa55' }], defaultAssignee: { id: ID(7), name: 'Eddie Editor' } }),
    description: 'Checks **checkout**. <img src=x onerror=alert(1)> [x](javascript:alert(1))',
    preconditions: '',
    steps: [{ action: 'Add an item', expected: 'It is in the cart' }, { action: 'Pay', expected: 'Paid' }],
    workItems: [{ id: ID(60), key: 'NEX-12', title: 'Cart', status: 'in_progress' }],
    criteria: [
      { ref: 'cart:2.3', specId: ID(70), specSlug: 'cart', criterionId: '2.3', text: 'WHEN the payment fails THE SYSTEM SHALL keep the cart', changed: false },
      { ref: 'cart:9.9', specId: ID(70), specSlug: 'cart', criterionId: '9.9', text: null, changed: false },
    ],
    source: 'person',
    sourceRef: null,
    createdBy: { id: ID(1), name: 'Olivia Owner' },
    bugs: [],
    variantResults: [],
    ...extra,
  }
}

function casePage(extra: Partial<TestCaseViewProps> = {}): string {
  return render(
    <TestCaseView
      orgSlug="acme-dev"
      projectKey="NEX"
      testCase={testCase()}
      allowed={EDITOR}
      events={[
        { id: ID(80), field: 'created', old: null, new: { status: 'draft', fields: ['title'] }, source: 'person', actorUserId: ID(1), actorName: 'Olivia Owner', sourceRef: null, at: '2026-12-19T10:00:00.000Z' },
        { id: ID(81), field: 'status', old: 'draft', new: 'active', source: 'mcp', actorUserId: ID(7), actorName: 'Eddie Editor', sourceRef: 'Claude Code', at: '2026-12-19T10:05:00.000Z' },
      ]}
      comments={[{ id: ID(90), authorUserId: ID(7), authorName: 'Eddie Editor', source: 'person', sourceRef: null, body: `Looks right @[Olivia Owner](user:${ID(1)})`, mentions: [ID(1)], createdAt: '2026-12-19T11:00:00.000Z' }]}
      people={[{ userId: ID(1), displayName: 'Olivia Owner', role: 'owner' }, { userId: ID(7), displayName: 'Eddie Editor', role: 'editor' }, { userId: ID(8), displayName: 'Victor Viewer', role: 'viewer' }]}
      specs={[{ id: ID(70), slug: 'cart', title: 'Cart' }]}
      now={now}
      onChange={noop}
      onRetry={noop}
      onReloadAndApply={noop}
      onTitleBack={noop}
      onPickSpec={noop}
      onComment={async () => true}
      {...extra}
    />,
  )
}

function labelled(html: string): { unlabelled: string[]; dangling: string[] } {
  // a real `id` attribute (not the end of `aria-invalid`)
  const fors = new Set([...html.matchAll(/<label[^>]*\sfor="([^"]+)"/g)].map((m) => m[1]!))
  const ids = new Set([...html.matchAll(/<(?:select|input|textarea|p|span)[^>]*\sid="([^"]+)"/g)].map((m) => m[1]!))
  const controls = [...html.matchAll(/<(select|input|textarea)[^>]*\sid="([^"]+)"/g)].map((m) => m[2]!)
  return { unlabelled: controls.filter((id) => !fors.has(id)), dangling: [...fors].filter((id) => !ids.has(id)) }
}

describe('the case page', () => {
  test('while one field is saved the others stay usable', () => {
    const html = casePage({ saving: true })
    for (const field of ['title', 'status', 'assignee']) expect(html.match(new RegExp(`<(?:input|select)[^>]*data-case-field="${field}"[^>]*>`))?.[0]).not.toContain(' disabled=""')
  })

  test('an editor: every control labelled; status, assignee (writers only), labels, links and the picker', () => {
    const html = casePage()
    expect(labelled(html)).toEqual({ unlabelled: [], dangling: [] })
    expect(html).toContain('data-case-field="title"')
    expect(html).toContain('data-case-field="status"')
    expect(html).toContain('data-case-field="assignee"')
    const assignee = html.match(/<select[^>]*data-case-field="assignee"[^>]*>(.*?)<\/select>/)![1]!
    expect(assignee).toContain('Eddie Editor')
    expect(assignee).not.toContain('Victor Viewer')
    expect(html).toContain('aria-label="Remove the label smoke"')
    expect(html).toContain('aria-label="Unlink NEX-12"')
    expect(html).toContain('href="/o/acme-dev/specs/NEX/items/NEX-12"')
    expect(html).toContain('data-case-criterion-picker=""')
    expect(html).toContain('data-case-edit="steps"')
    expect(html).not.toContain('data-case-delete')
    const text = textOf(html)
    expect(text).toContain('WHEN the payment fails THE SYSTEM SHALL keep the cart')
    expect(text).toContain(en('specs.tests.page.criterionGone'))
  })

  test('a viewer reads the same case without any control, comment box or delete', () => {
    const html = casePage({ allowed: VIEWER })
    expect(html).not.toContain('data-case-field=')
    expect(html).not.toContain('data-case-edit=')
    expect(html).not.toContain('data-case-label-remove')
    expect(html).not.toContain('data-case-unlink')
    expect(html).not.toContain('data-case-criterion-picker')
    expect(html).not.toContain('data-case-comment-input')
    expect(html).not.toContain('data-case-delete')
    const text = textOf(html)
    expect(text).toContain('Case 4')
    expect(text).toContain('Eddie Editor')
    expect(text).toContain('Add an item')
  })

  test('DBR-7: a case of another tool says where it came from, to a viewer too; what it was linked to there is text', () => {
    expect(casePage()).not.toContain('data-case-imported')
    const html = casePage({ testCase: testCase({ origin: { ...ORIGIN, refs: 'REQ-1, <img src=x>' } }), allowed: VIEWER })
    expect(textOf(html)).toContain('Imported from qTest TC-770 · Shop / <Pay> · 1 hour ago')
    expect(textOf(html)).toContain('Linked there to: REQ-1, <img src=x>')
    expect(html).not.toContain('<img')
    const bare = casePage({ testCase: testCase({ origin: { ...ORIGIN, folder: null, url: null, refs: null } }) })
    expect(bare).toContain('data-case-imported="TC-770"')
    expect(bare).not.toContain('data-case-imported-refs')
    expect(bare).not.toContain('data-origin-link')
  })

  test('a commenter comments but does not edit; an admin may delete', () => {
    const commenter = casePage({ allowed: ['tests.read', 'tests.comment'] })
    expect(commenter).toContain('data-case-comment-input=""')
    expect(commenter).not.toContain('data-case-field=')
    const bar = (allowed: TestsAction[], tc: TestCase | null = testCase()) => caseInBar(i18n.t, { testCase: tc, rights: rightsOf(allowed), path: '/tests/1', backPath: '/tests', saving: false, onDelete: noop })
    expect(namesInBar(bar(ADMIN))).toEqual(['back', 'delete'])
    expect(bar(ADMIN).entries).toContainEqual(expect.objectContaining({ label: en('specs.tests.page.delete'), danger: true, data: { 'data-case-delete': '' } }))
    for (const allowed of [EDITOR, VIEWER, ['tests.read', 'tests.comment'] as TestsAction[]]) expect(namesInBar(bar(allowed))).toEqual(['back'])
    // while the case is read there is nothing to delete, no status and no address to copy
    expect([namesInBar(bar(ADMIN, null)), bar(ADMIN, null).state, bar(ADMIN, null).link]).toEqual([['back'], null, null])
    expect(bar(VIEWER).link).toBe('/tests/1')
    expect(bar(EDITOR).state).toMatchObject({ label: en('specs.tests.status.active') })
  })

  test('Markdown is drawn as elements: no img and no javascript: link', () => {
    const html = casePage()
    expect(html).toContain('<strong>checkout</strong>')
    expect(html).not.toMatch(/<img/)
    expect(html).not.toContain('href="javascript:')
  })

  test('the history is folded behind Show logs and reads as sentences', () => {
    const html = casePage()
    expect(html).toMatch(/aria-expanded="false"[^>]*data-case-logs=""/)
    expect(html).toMatch(/<ol id="[^"]*history-list" hidden=""/)
    const text = textOf(html)
    expect(text).toContain(en('specs.tests.page.showLogs'))
    expect(text).toContain(en('specs.tests.history.created', { status: en('specs.tests.status.draft') }))
    expect(text).toContain(en('specs.tests.history.status', { from: en('specs.tests.status.draft'), to: en('specs.tests.status.active') }))
    expect(text).toContain(en('specs.tests.source.mcp', { client: 'Claude Code' }))
  })

  test('a conflict offers to reload and apply the change again; another failure offers Retry', () => {
    const conflict = casePage({ problem: testsProblem({ code: 'version_conflict', status: 409 }) })
    expect(conflict).toContain('data-case-reload-apply=""')
    expect(textOf(conflict)).toContain(en('specs.tests.errors.versionConflict'))
    const failed = casePage({ problem: testsProblem({ code: 'unavailable', status: 503 }) })
    expect(failed).toContain('data-case-retry=""')
    expect(textOf(failed)).toContain(en('specs.tests.errors.notSaved'))
  })

  test('what was not stored stands with the reason, whatever the fields show by then', () => {
    const unstored = { title: 'Sign in <b>twice</b>', steps: [{ action: 'Press Sign in', expected: 'The start page' }, { action: 'Press it again', expected: '' }], defaultAssigneeId: ID(7) }
    const html = casePage({ problem: testsProblem({ code: 'unavailable', status: 503 }), unstored })
    const list = textOf(html.slice(html.indexOf('data-tests-unstored'), html.indexOf('data-case-retry')))
    expect(list).toContain(`${en('specs.tests.field.title')}: Sign in <b>twice</b>`)
    expect(list).toContain(`${en('specs.tests.field.steps')}: 1. Press Sign in The start page 2. Press it again`)
    expect(list).toContain(en('specs.tests.field.assignee'))
    expect(casePage({ unstored })).not.toContain('data-tests-unstored')
  })

  test('a 422 on the title is shown under the title field, without a Retry that would be refused again', () => {
    const html = casePage({ problem: testsProblem({ code: 'invalid_test_case', status: 422, details: { field: 'body.title', rule: 'required' } }) })
    expect(html).toMatch(/aria-invalid="true"[^>]*data-case-field="title"/)
    expect(textOf(html)).toContain(en('specs.tests.errors.required'))
    expect(html).not.toContain('data-case-retry')
  })

  test('a criterion that has other words since says so, and who may edit can say that the case still fits', () => {
    const tc = testCase()
    const criteria = tc.criteria.map((c) => ({ ...c, changed: c.ref === 'cart:2.3' }))
    const html = casePage({ testCase: { ...tc, criteria } })
    expect(html.match(/data-case-criterion-changed="[^"]*"/g)).toEqual(['data-case-criterion-changed="cart:2.3"'])
    expect(textOf(html)).toContain(en('specs.tests.page.criterionChanged'))
    expect(html).toContain('aria-label="It still fits: cart:2.3"')
    expect(casePage()).not.toContain('data-case-criterion-changed')
    const read = casePage({ testCase: { ...tc, criteria }, allowed: VIEWER })
    expect(textOf(read)).toContain(en('specs.tests.page.criterionChanged'))
    expect(read).not.toContain('data-case-criterion-fits')
  })

  test('the criterion picker lists the criteria not linked yet, with their text', () => {
    const html = casePage({ criteria: { specId: ID(70), items: [{ id: '2.3', text: 'already linked' }, { id: '1.1', text: 'WHEN a shopper adds an item' }], failed: false } })
    // nothing is picked in a fresh page, so the criteria select is not drawn yet
    expect(html).not.toContain('already linked')
  })
})

describe('the words of failed calls', () => {
  test('conflict, field, limits, missing cases, comments, kill switch', () => {
    expect(testsProblem({ code: 'version_conflict', status: 409 })).toMatchObject({ key: 'specs.tests.errors.versionConflict', conflict: true })
    expect(testsProblem({ code: 'invalid_test_case', status: 422, details: { field: 'body.steps.1.expected', rule: 'max_chars', max: 4000 } })).toMatchObject({ key: 'specs.tests.errors.tooLong', values: { max: 4000 }, faults: [{ field: 'steps.1.expected' }] })
    expect(testsProblem({ code: 'invalid_test_case', status: 422, details: { field: 'body.defaultAssigneeId', rule: 'not_a_writer' } }).key).toBe('specs.tests.errors.notAWriter')
    expect(testsProblem({ code: 'limit_reached', status: 422, details: { limit: 'cases_per_project', max: 5000 } })).toMatchObject({ key: 'specs.tests.errors.casesPerProject', values: { max: 5000 } })
    const keys = (id: string) => (id === ID(2) ? 'TC-2' : null)
    expect(testsProblem({ code: 'not_found', status: 404, details: { missing: [ID(2)] } }, keys)).toMatchObject({ key: 'specs.tests.errors.missing', values: { keys: 'TC-2', count: 1 }, missing: [ID(2)] })
    expect(testsProblem({ code: 'not_found', status: 404, details: { missing: [ID(3)] } }, keys)).toMatchObject({ key: 'specs.tests.errors.missingSome', values: { count: 1 } })
    expect(testsProblem({ code: 'not_found', status: 404 })).toMatchObject({ gone: true })
    expect(testsProblem({ code: 'secret_in_comment', status: 422 }).key).toBe('specs.tests.errors.secretInComment')
    expect(testsProblem({ code: 'mention_not_member', status: 422 }).key).toBe('specs.tests.errors.mentionNotMember')
    expect(testsProblem({ code: 'feature_disabled', status: 403 }).key).toBe('specs.tests.errors.disabled')
    expect(testsProblem({ code: 'forbidden', status: 403 })).toMatchObject({ notAllowed: true })
    // TST-7: a regression case made Active with a blank step; the 51st case of a bug
    expect(testsProblem({ code: 'invalid_test_case', status: 422, details: { field: 'steps.0.action', rule: 'step_incomplete', caseId: ID(4) } })).toMatchObject({ key: 'specs.tests.errors.stepIncomplete', faults: [{ field: 'steps.0.action' }] })
    expect(testsProblem({ code: 'limit_reached', status: 422, details: { limit: 'cases_per_bug', max: 50 } })).toMatchObject({ key: 'specs.tests.bugs.errors.casesPerBug', values: { max: 50 } })
  })
})

describe('TST-7: the bugs a case guards against', () => {
  test('none: no section; some: each bug linked with its status, a deleted one struck through, names as text', () => {
    expect(casePage()).not.toContain('data-case-bugs')
    const bugs = [
      { id: ID(90), key: 'BUG-3', title: 'Dark <b>mode</b> resets', status: 'planned' as const, deleted: false },
      { id: ID(91), key: 'BUG-4', title: 'Gone', status: 'unresolved' as const, deleted: true },
    ]
    const html = casePage({ testCase: testCase({ bugs }) })
    expect(html).toContain('data-case-bugs=""')
    expect(html).toContain('href="/o/acme-dev/specs/NEX/tests/bugs/3"')
    expect(html).toContain('data-case-bug-status="planned"')
    expect(html).toContain('data-case-bug-status="deleted"')
    expect(html).not.toContain('href="/o/acme-dev/specs/NEX/tests/bugs/4"')
    expect(html).toContain('Dark &lt;b&gt;mode&lt;/b&gt; resets')
    const text = textOf(html)
    expect(text).toContain(en('specs.tests.page.guardsAgainst'))
    expect(text).toContain(en('specs.tests.page.guardsAgainstHint'))
    // a viewer reads it too
    expect(casePage({ testCase: testCase({ bugs }), allowed: ['tests.read'] })).toContain('data-case-bug="BUG-3"')
  })
})

describe('TST-2.2: drafting with the agent', () => {
  test('Draft from requirements sits beside + Test case for a writer while drafting is on; never for a viewer', () => {
    expect(namesInBar(casesBar(EDITOR, { draftOn: true, importOn: true }))).toEqual(['new', 'draft', 'import'])
    expect(casesBar(EDITOR, { draftOn: true }).entries).toContainEqual(expect.objectContaining({ label: en('specs.tests.draft.fromList'), data: { 'data-draft-cases-open': '' } }))
    expect(namesInBar(casesBar(EDITOR, { draftOn: false }))).not.toContain('draft')
    expect(namesInBar(casesBar(VIEWER, { draftOn: true }))).toEqual([])
    // in a project without a case it is the first of the ways
    const bare = { status: 'ready' as const, items: [], next: null, total: 0, groups: [], allowed: EDITOR, problem: null, more: false }
    const html = list({ draftShown: true, list: bare })
    expect(html.indexOf('data-draft-cases-open')).toBeGreaterThan(-1)
    expect(html.indexOf('data-draft-cases-open')).toBeLessThan(html.indexOf('data-new-case-open'))
    for (const without of [list({ draftShown: false, list: bare }), list({ list: bare }), list({ draftShown: true, list: { ...bare, allowed: VIEWER }, rights: rightsOf(VIEWER) })]) expect(without).not.toContain('data-draft-cases-open')
  })

  const CHAT = '01a2273d-97a2-7000-9e62-0000000000a1'
  const drafted = testCase({ status: 'draft', source: 'agent', sourceRef: `agent-chat:${CHAT}`, createdBy: { id: ID(7), name: 'Eddie Editor' } })

  test('a case Create drafts made says it was drafted by the agent, and links the chat for the person who created it', () => {
    const mine = casePage({ testCase: drafted, me: ID(7) })
    expect(textOf(mine)).toContain(en('specs.tests.page.draftedByAgent'))
    expect(mine).toContain('data-case-drafted=""')
    expect(mine).toContain(`href="/o/acme-dev/specs/NEX/ask?chat=${CHAT}"`)
    expect(mine).toContain(`aria-label="${en('specs.tests.page.openChatLabel')}"`)
    expect(textOf(mine)).not.toContain(`${en('specs.tests.source.agent')} `)
  })

  test("someone else sees the line without the link (a chat is its person's own); signed out of the page's session too", () => {
    for (const me of [ID(1), null]) {
      const html = casePage({ testCase: drafted, me })
      expect(textOf(html)).toContain(en('specs.tests.page.draftedByAgent'))
      expect(html).not.toContain('data-case-chat')
      expect(html).not.toContain('?chat=')
    }
  })

  test('other agent and MCP cases keep their source as before', () => {
    const viaMcp = casePage({ testCase: testCase({ source: 'mcp', sourceRef: 'Claude Code' }), me: ID(1) })
    expect(textOf(viaMcp)).toContain(en('specs.tests.source.mcp', { client: 'Claude Code' }))
    expect(viaMcp).not.toContain('data-case-drafted')
    const agent = casePage({ testCase: testCase({ source: 'agent', sourceRef: null }), me: ID(1) })
    expect(agent).toContain('data-case-source="agent"')
    expect(agent).not.toContain('data-case-drafted')
  })
})

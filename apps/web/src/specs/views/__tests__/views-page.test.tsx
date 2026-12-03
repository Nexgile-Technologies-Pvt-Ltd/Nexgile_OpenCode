/**
 * SPC-11 steps 2, 3, 7 and 8 in the page: the table's markup (rows kept for SPC-10's tests, links, labelled controls,
 * sort and group rows, checkboxes, text-only titles), the workspace with its bars and messages, saved views opening and
 * saving, the bulk bar's change, "My work"'s project headings, its route, and the shared event stream's status.
 */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type SavedView, type WorkItemListItem } from '@nexgile/platform-client'
import type { ProjectEvent, ProjectEventsStatus } from '@nexgile/spec-editor/collab/events'
import { en, ORG_ID, PROJECT_ID, project, render, textOf } from '../../__tests__/fixtures'
import { matchSpecsRoute, myWorkPath } from '../../paths'
import { onProjectEvent } from '../../versions/store'
import { bulkSetOf, EMPTY_BULK } from '../BulkBar'
import { NO_LOOKUPS, type CellActions } from '../cells'
import { columnsOfLayout, DEFAULT_COLUMNS, MY_WORK_COLUMNS } from '../model/columns'
import { builtInState, MY_WORK_DEFAULT } from '../model/query-url'
import { hasOwnQuery, layoutOf, openSaved, viewChanged, viewGroups } from '../model/saved-views'
import { emptySection, memberOf, rowsOf, withPage, withProjectRows } from '../model/sections'
import { TableStore, type TableClient } from '../model/table-store'
import { TableView } from '../TableView'
import { initialViewState, ViewsWorkspace } from '../ViewsWorkspace'

const ME = '00000000-0000-4000-8000-0000000000e1'
const OTHER = '00000000-0000-4000-8000-0000000000e2'
const RECT = { width: 1200, height: 600 }
const org = { orgId: ORG_ID, slug: 'acme-dev', name: 'Acme Dev', role: 'owner' } as never
const noop = () => {}

const item = (n: number, more: Partial<WorkItemListItem> = {}): WorkItemListItem => ({
  id: `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`,
  key: `NEX-${n}`,
  number: n,
  projectId: PROJECT_ID,
  version: 1,
  updatedAt: '2026-12-01T10:00:00.000Z',
  title: `Item ${n}`,
  status: 'ready',
  priority: 'medium',
  assigneeId: null,
  assigneeName: null,
  assigneeFormer: false,
  phaseId: null,
  dueDate: null,
  ...more,
})

const actions = (editable: CellActions['editable'] = new Set()): CellActions => ({ orgSlug: 'acme-dev', lookups: { ...NO_LOOKUPS, people: [{ userId: ME, displayName: 'Dana Owner' }], phases: [{ id: 'ph-1', name: 'Sprint 1' }] }, editable, saving: new Set(), onEdit: noop, onBlock: noop })

const view = (more: Partial<SavedView> = {}): SavedView => ({
  id: '00000000-0000-4000-8000-0000000000f1',
  projectId: PROJECT_ID,
  ownerId: ME,
  ownerName: 'Dana Owner',
  ownerFormer: false,
  name: 'Ready by priority',
  kind: 'table',
  query: { status: ['ready'], sort: ['-priority'] },
  outdated: false,
  layout: { columns: [{ id: 'key' }, { id: 'title' }, { id: 'due', width: 99 }], groupBy: 'priority' },
  shared: false,
  position: 0,
  canEdit: true,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
  ...more,
})

function table(rows: ReturnType<typeof rowsOf>, more: Partial<Parameters<typeof TableView>[0]> = {}): string {
  return render(
    <TableView
      label="Work items"
      columns={columnsOfLayout({})}
      rows={rows}
      sort={['-due_date']}
      groupBy={null}
      selection={null}
      order={[]}
      headerCheck="unchecked"
      actions={actions()}
      onSort={noop}
      onResize={noop}
      onToggleGroup={noop}
      onLoadMore={noop}
      onSelect={noop}
      onSelectAll={noop}
      initialRect={RECT}
      {...more}
    />,
  )
}

describe('the table', () => {
  test('rows keep SPC-10\'s markers, link to their items, read titles as text, and name a former member', () => {
    const section = withPage(emptySection(), [item(1, { title: '<img src=x onerror=alert(1)>', status: 'in_progress', assigneeId: ME, assigneeName: 'Dana Owner' }), item(2, { status: 'done', assigneeId: OTHER, assigneeFormer: true })], null)
    const html = table(rowsOf([section], false))
    expect(html).toContain('data-work-item-row="NEX-1"')
    expect(html).toContain('data-status="in_progress"')
    expect(html).toContain('href="/o/acme-dev/specs/NEX/items/NEX-1"')
    expect(html).toContain('data-work-item-link=""')
    expect(html).not.toContain('<img')
    expect(textOf(html)).toContain(en('specs.workItems.formerMember'))
    expect(html).toContain('role="grid"')
    expect(html).toContain('aria-rowcount="3"')
    // sorted by due date, last first; a column without a sort has no aria-sort
    expect(html).toMatch(/aria-sort="descending"[^>]*data-column="due"/)
    expect(html).toMatch(/aria-sort="none"[^>]*data-column="key"/)
    expect(html).not.toMatch(/aria-sort="[a-z]+"[^>]*data-column="phase"/)
    // read only: no controls, no checkboxes
    expect(html).not.toContain('<select')
    expect(html).not.toContain('type="checkbox"')
  })

  test('editable cells are labelled with the item\'s key; checkboxes with Shift+click; group rows fold with their counts', () => {
    const a = withPage(emptySection('ready', 'ready', null, 12), [item(1)], 'next')
    const b = { ...emptySection('done', 'done', null, 3), collapsed: true }
    const rows = rowsOf([a, b], true)
    const html = table(rows, { groupBy: 'status', selection: { ids: new Set([item(1).id]), anchor: null }, order: [item(1).id], headerCheck: 'checked', actions: actions(new Set(['status', 'priority', 'assignee', 'phase', 'dueDate'])) })
    expect(html).toContain(`aria-label="${en('specs.views.cell.label', { field: en('specs.workItems.field.status'), key: 'NEX-1' })}"`)
    expect(html).toContain(`aria-label="${en('specs.views.selectRow', { key: 'NEX-1' })}"`)
    expect(html).toContain('aria-selected="true"')
    expect(html).toContain('data-select-all=""')
    expect(html).toContain('data-group-row="ready"')
    expect(html).toContain('aria-expanded="true"')
    expect(html).toContain('aria-expanded="false"')
    expect(textOf(html)).toContain(en('specs.views.groupCount', { count: 12 }))
    expect(textOf(html)).toContain(en('specs.workItems.status.done'))
    expect(html).toContain('data-more-row="ready"')
    expect(textOf(html)).toContain('Sprint 1')
  })

  test('"My work" puts a heading before each project in the list\'s own order, none when sorted by another column', () => {
    const other = '00000000-0000-4000-8000-000000000502'
    const section = withPage(emptySection(), [item(1), item(2), { ...item(3), key: 'OPS-3', projectId: other }], null)
    const projects = new Map([[PROJECT_ID, { key: 'NEX', name: 'Specs demo' }]])
    const rows = withProjectRows(rowsOf([section], false), [], projects)
    expect(rows.map((r) => (r.kind === 'project' ? `${r.key}:${r.name}` : r.kind))).toEqual(['NEX:Specs demo', 'item', 'item', 'OPS:OPS', 'item'])
    expect(withProjectRows(rowsOf([section], false), ['-due_date'], projects).some((r) => r.kind === 'project')).toBe(false)
    const html = table(rows as never, { columns: columnsOfLayout({}, MY_WORK_COLUMNS) })
    expect(html).toContain('data-project-row="NEX"')
  })

  test('an item belongs to the group its field holds', () => {
    const labelled = item(1, { labels: [{ id: 'l', name: 'UI', colour: '#6b7280' }], assigneeId: ME, phaseId: null })
    expect(memberOf(labelled, 'label', { value: 'ui' })).toBe(true)
    expect(memberOf(labelled, 'label', { value: null })).toBe(false)
    expect(memberOf(labelled, 'assignee', { value: ME })).toBe(true)
    expect(memberOf(labelled, 'phase', { value: null })).toBe(true)
    expect(memberOf(labelled, 'status', { value: 'done' })).toBe(false)
    expect(memberOf(labelled, null, { value: null })).toBe(true)
  })
})

describe('saved views', () => {
  test('a view opens with its filters, sort, group and columns; an outdated one with the built-in filters', () => {
    const opened = openSaved(view(), builtInState('all'), DEFAULT_COLUMNS)
    expect(opened.state).toEqual({ view: view().id, filters: { status: ['ready'] }, sort: ['-priority'], group: 'priority' })
    expect(opened.columns.map((c) => [c.id, c.width])).toEqual([['key', 110], ['title', 320], ['due', 99]])
    expect(opened.outdated).toBe(false)
    const old = openSaved(view({ query: { colour: ['red'], status: ['ready'] } }), builtInState('all'), DEFAULT_COLUMNS)
    expect(old.outdated).toBe(true)
    expect(old.state.filters).toEqual({})
    expect(openSaved(view({ outdated: true }), builtInState('all'), DEFAULT_COLUMNS).outdated).toBe(true)
  })

  test('changes are noticed; the layout saved; the bar lists own views, then shared ones', () => {
    const opened = openSaved(view(), builtInState('all'), DEFAULT_COLUMNS)
    expect(viewChanged(view(), opened.state, opened.columns, DEFAULT_COLUMNS)).toBe(false)
    expect(viewChanged(view(), { ...opened.state, sort: [] }, opened.columns, DEFAULT_COLUMNS)).toBe(true)
    expect(viewChanged(view(), opened.state, opened.columns.slice(0, 2), DEFAULT_COLUMNS)).toBe(true)
    expect(layoutOf({ group: 'status' }, opened.columns, ['done'])).toEqual({ columns: [{ id: 'key' }, { id: 'title' }, { id: 'due', width: 99 }], groupBy: 'status', collapsed: ['done'] })
    const shared = view({ id: '00000000-0000-4000-8000-0000000000f2', name: 'Team', shared: true })
    expect(viewGroups([shared, view()])).toEqual({ personal: [view()], shared: [shared] })
    expect(hasOwnQuery('?view=x')).toBe(false)
    expect(hasOwnQuery('?view=x&group=status')).toBe(true)
  })

  test('the first state: a link\'s own filters, else the view it names (read once views are), else the default', () => {
    expect(initialViewState('?status=ready&group=priority', false)).toEqual({ state: { view: null, filters: { status: ['ready'] }, sort: [], group: 'priority' }, refused: [], pending: null })
    expect(initialViewState('?view=blocked', false).state).toEqual(builtInState('blocked'))
    expect(initialViewState(`?view=${view().id}`, false).pending).toBe(view().id)
    expect(initialViewState('', true).state).toEqual(MY_WORK_DEFAULT)
    expect(initialViewState('?view=all', true).state.filters).toEqual({})
    expect(initialViewState('?status=lost', false).refused).toEqual(['status'])
  })
})

describe('the bulk bar', () => {
  test('only the fields chosen are sent; Blocked needs a reason; nothing chosen sends nothing', () => {
    expect(bulkSetOf(EMPTY_BULK)).toBeNull()
    expect(bulkSetOf({ ...EMPTY_BULK, assignee: ME, priority: 'high' })).toEqual({ assignee: ME, priority: 'high' })
    expect(bulkSetOf({ ...EMPTY_BULK, assignee: '∅', phase: '∅' })).toEqual({ assignee: null, phase: null })
    expect(bulkSetOf({ ...EMPTY_BULK, status: 'blocked' })).toBeNull()
    expect(bulkSetOf({ ...EMPTY_BULK, status: 'blocked', reason: ' waiting ' })).toEqual({ status: 'blocked', blockedReason: 'waiting' })
    expect(bulkSetOf({ ...EMPTY_BULK, labelsAdd: 'ui, api', labelsRemove: 'old', due: '2027-01-05' })).toEqual({ labelsAdd: ['ui', 'api'], labelsRemove: ['old'], dueDate: '2027-01-05' })
    expect(bulkSetOf({ ...EMPTY_BULK, due: '2027-01-05', clearDue: true })).toEqual({ dueDate: null })
  })
})

describe('the workspace', () => {
  async function ready(answer: (id: string, query: Record<string, unknown>) => unknown, projectId: string | null = PROJECT_ID) {
    const client = { call: (id: string, input: { query?: Record<string, unknown> }) => Promise.resolve(answer(id, input.query ?? {})) } as unknown as TableClient
    const store = new TableStore(client, { orgId: ORG_ID, projectId })
    store.setQuery({ filters: {}, sort: [], group: null, fields: ['title', 'status'] }, new Set())
    await new Promise((r) => setTimeout(r, 0))
    return { client, store }
  }

  test('the views and filters bars, the table, and the message of a change not saved with Try again', async () => {
    const { client, store } = await ready((id) => {
      if (id === 'specs.workItems.update') throw new PlatformApiError({ status: 503, code: 'unavailable', message: 'x' })
      return { items: [item(1)], nextCursor: null }
    })
    await store.edit(item(1).id, { priority: 'high' }, { priority: 'high' })
    const html = render(<ViewsWorkspace org={org} project={project()} client={client} lookups={NO_LOOKUPS} store={store} search="" initialRect={RECT} />)
    expect(html).toContain('data-views-bar=""')
    expect(html).toContain('data-views-filters=""')
    expect(html).toContain('data-filter="status"')
    expect(html).toContain('data-work-item-row="NEX-1"')
    expect(html).toContain('data-views-failure="notSaved"')
    expect(textOf(html)).toContain(en('specs.views.errors.notSaved'))
    expect(textOf(html)).toContain(en('specs.views.tryAgain'))
    expect(textOf(html)).toContain(en('specs.views.builtIns.all'))
    // the owner may edit: checkboxes and controls
    expect(html).toContain('data-select-row="NEX-1"')
    expect(html).toContain('data-cell-edit="status"')
  })

  test('a Viewer reads only; the empty table says so; "My work" has no group rows, bulk bar or sharing', async () => {
    const viewer = project({ myRole: 'viewer', allowed: ['project.view'] as never })
    const { client, store } = await ready(() => ({ items: [item(1)], nextCursor: null }))
    const html = render(<ViewsWorkspace org={org} project={viewer} client={client} lookups={NO_LOOKUPS} store={store} search="" initialRect={RECT} />)
    expect(html).not.toContain('data-select-row')
    expect(html).not.toContain('data-cell-edit')
    const empty = await ready(() => ({ items: [], nextCursor: null }))
    expect(textOf(render(<ViewsWorkspace org={org} project={project()} client={empty.client} lookups={NO_LOOKUPS} store={empty.store} search="" />))).toContain(en('specs.workItems.list.empty'))
    const mine = await ready(() => ({ items: [], nextCursor: null }), null)
    const myHtml = render(<ViewsWorkspace org={org} project={null} client={mine.client} lookups={NO_LOOKUPS} store={mine.store} search="" />)
    expect(textOf(myHtml)).toContain(en('specs.views.myWork.empty'))
    expect(myHtml).not.toContain('data-group-by')
    expect(myHtml).not.toContain('data-filter="assignee"')
    expect(textOf(myHtml)).toContain(en('specs.views.builtIns.open'))
  })
})

describe('routes and the event stream', () => {
  test('"My work" has its own address', () => {
    expect(matchSpecsRoute('my-work')).toEqual({ page: 'myWork' })
    expect(matchSpecsRoute('my-work/x')).toEqual({ page: 'notFound' })
    expect(myWorkPath('acme dev')).toBe('/o/acme%20dev/specs/my-work')
  })

  test('the shared stream tells each listener its status now and on each change', () => {
    let status: (s: ProjectEventsStatus) => void = () => {}
    const subscribe = ((_o: string, _p: string, _e: (e: ProjectEvent) => void, opts?: { onStatus?: (s: ProjectEventsStatus) => void }) => {
      status = opts?.onStatus ?? (() => {})
      return { close: () => {} }
    }) as Parameters<typeof onProjectEvent>[3]
    const a: string[] = []
    const b: string[] = []
    const stopA = onProjectEvent(ORG_ID, 'p-status', noop, subscribe, (s) => a.push(s))
    status('open')
    const stopB = onProjectEvent(ORG_ID, 'p-status', noop, subscribe, (s) => b.push(s))
    status('reconnecting')
    stopA()
    status('open')
    stopB()
    expect(a).toEqual(['connecting', 'open', 'reconnecting'])
    expect(b).toEqual(['open', 'reconnecting', 'open'])
  })
})


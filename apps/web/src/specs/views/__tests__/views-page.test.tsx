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
import { BoardCard, CardFace } from '../BoardCard'
import { BoardColumnBox } from '../BoardColumn'
import { bulkSetOf, EMPTY_BULK } from '../BulkBar'
import { exportProblem } from '../ExportCsv'
import { SpecsProblemNotice } from '../../components/parts'
import { specsProblem } from '../../specs-errors'
import { NO_LOOKUPS, type CellActions } from '../cells'
import { columnsOfLayout, DEFAULT_COLUMNS, MY_WORK_COLUMNS } from '../model/columns'
import { builtInState, MY_WORK_DEFAULT } from '../model/query-url'
import { hasOwnQuery, layoutOf, openSaved, otherLook, viewChanged, viewGroups } from '../model/saved-views'
import { emptySection, memberOf, rowsOf, withPage, withProjectRows } from '../model/sections'
import { TableStore, type TableClient, type TableQuery, type TableStoreOptions } from '../model/table-store'
import { valueName } from '../BoardView'
import { RoadmapOnPaper } from '../RoadmapOnPaper'
import { RoadmapView } from '../RoadmapView'
import { groupName, TableView } from '../TableView'
import { initialViewState, refusalWords, ViewsWorkspace } from '../ViewsWorkspace'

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

describe('a card of the board', () => {
  test('an item of somebody who left says so, and is not called unassigned', () => {
    const card = (more: Partial<WorkItemListItem>) => textOf(render(<CardFace item={item(1, more)} orgSlug="acme-dev" />))
    expect(card({ assigneeId: OTHER, assigneeName: null, assigneeFormer: true })).toContain(en('specs.workItems.formerMember'))
    expect(card({ assigneeId: OTHER, assigneeName: null, assigneeFormer: true })).not.toContain(en('specs.workItems.unassigned'))
    expect(card({ assigneeId: ME, assigneeName: 'Dana Owner', assigneeFormer: false })).toContain('Dana Owner')
    expect(card({ assigneeId: null, assigneeName: null })).toContain(en('specs.workItems.unassigned'))
  })
})

describe('a card and a bar with the new screens (WRK-1)', () => {
  const card = (more: Partial<Parameters<typeof BoardCard>[0]> = {}) => render(<BoardCard item={item(1)} orgSlug="acme-dev" movable saving={false} dragging={false} onMoveTo={noop} opensSheet isShown={false} {...more} />)

  test('the whole card is a link that opens the item beside the board; Move to… lies above it', () => {
    const html = card()
    expect(html).toMatch(/<a[^>]*class="[^"]*after:absolute after:inset-0[^"]*"[^>]*draggable="false"/)
    expect(html).toContain('data-sheet-link="item:NEX-1"')
    expect(html).toContain('href="/o/acme-dev/specs/NEX/items/NEX-1"')
    expect(/<button[^>]*class="([^"]*)"[^>]*data-move-to="NEX-1"/.exec(html)?.[1]).toMatch(/(^| )relative /)
    expect(card({ isShown: true })).toContain('border-accent bg-accent-tint')
    // Its copy under the pointer lies in the page beside it: a second link to the item would take the focus back
    expect(render(<CardFace item={item(1)} orgSlug="acme-dev" />)).not.toContain('data-sheet-link')
  })

  test('without them the key is the link to the page, as before', () => {
    const html = card({ opensSheet: false })
    expect(html).toContain('href="/o/acme-dev/specs/NEX/items/NEX-1"')
    expect(html).not.toContain('data-sheet-link')
    expect(html).not.toContain('after:inset-0')
  })
})

describe('a cell of a lane without cards', () => {
  const cell = (complete: boolean, laneName: string | null) => {
    const section = { ...emptySection('ready', 'ready', null, 60), cursor: complete ? null : 'next', complete }
    const column = { id: 'ready', value: 'ready', name: null, count: 60, section }
    return textOf(render(
      <BoardColumnBox column={column} folded={false} name="Ready" head={false} headingId="h" lane={{ id: 'l', value: 'l', name: 'Checkout' }} laneName={laneName} items={[]}
        orgSlug="acme-dev" movable saving={new Set()} draggingId={null} onToggle={noop} onMoveTo={noop} onLoadMore={noop} />,
    ))
  }

  test('says "No items" only when every card of the column was read; before that, none so far', () => {
    expect(cell(true, 'Checkout')).toContain('No items')
    expect(cell(false, 'Checkout')).toContain('None among the cards loaded so far')
    expect(cell(false, 'Checkout')).not.toContain('No items')
    // without lanes the column has its Load more there
    expect(cell(false, null)).not.toContain('None among the cards')
  })
})

describe('a person without a name', () => {
  test('is named so in a group, a column and a lane while they are in the project; after that they are a former member', () => {
    const t = (key: string) => en(key)
    const gone = { id: OTHER, value: OTHER, name: null }
    expect(groupName('assignee', gone, t, [{ userId: OTHER }])).toBe('Unnamed member')
    expect(groupName('assignee', gone, t, [{ userId: ME }])).toBe('Former member')
    expect(valueName(t, 'assignee', gone, [{ userId: OTHER }])).toBe('Unnamed member')
    expect(valueName(t, 'assignee', gone)).toBe('Former member')
  })
})

describe('the table', () => {
  test('"My work" says the name of a project\'s own status; the other choices are the built-in ones', () => {
    const section = withPage(emptySection(), [item(1, { status: 'in_review', statusId: OTHER, statusName: 'QA <b>' }), item(2, { status: 'in_review' })], null)
    const [mine, other] = table(rowsOf([section], false), { actions: actions(new Set(['status'])) }).split('data-work-item-row="NEX-2"').map((html) => html.match(/<select[^>]*data-cell-edit="status"[^>]*>(.*?)<\/select>/s)![1]!)
    expect(mine).toContain('<option value="in_review" selected="">QA &lt;b&gt;</option>')
    expect(mine).toContain(`<option value="ready">${en('specs.workItems.status.ready')}</option>`)
    expect(other).toContain(`<option value="in_review" selected="">${en('specs.workItems.status.inReview')}</option>`)
  })

  test('rows keep SPC-10\'s markers, link to their items, read titles as text, and name a former member', () => {
    const section = withPage(emptySection(), [item(1, { title: '<img src=x onerror=alert(1)>', status: 'in_progress', assigneeId: ME, assigneeName: 'Dana Owner' }), item(2, { status: 'done', assigneeId: OTHER, assigneeFormer: true })], null)
    const html = table(rowsOf([section], false))
    expect(html).toContain('data-work-item-row="NEX-1"')
    expect(html).toContain('data-status="in_progress"')
    expect(html).toContain('href="/o/acme-dev/specs/NEX/items/NEX-1"')
    expect(html).toContain('data-work-item-link=""')
    // the title opens the item too, and is whole in the tooltip when its column cuts it short
    expect(html).toMatch(/<a[^>]*href="[^"]*NEX-2"[^>]*title="Item 2"[^>]*data-work-item-title=""/)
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

  test('JSY-2: a cell of a field that Jira sets is its value and the sentence; the same column of another item can be changed', () => {
    const ticket = { kind: 'jira' as const, key: 'SHOP-12', url: 'https://fabrikam.atlassian.net/browse/SHOP-12', there: true, sets: ['status' as const, 'dueDate' as const], sends: [], sending: false, problems: [] }
    const section = withPage(emptySection(), [item(1, { ticket, status: 'in_review', dueDate: '2027-01-31' }), item(2)], null)
    const shown = (editable: CellActions['editable']) => table(rowsOf([section], false), { actions: actions(editable) })
    const html = shown(new Set(['status', 'priority', 'dueDate']))
    const control = (field: string, key: string) => html.includes(`aria-label="${en('specs.views.cell.label', { field: en(`specs.workItems.field.${field}`), key })}"`)
    expect([control('status', 'NEX-1'), control('dueDate', 'NEX-1'), control('priority', 'NEX-1')]).toEqual([false, false, true])
    expect([control('status', 'NEX-2'), control('dueDate', 'NEX-2')]).toEqual([true, true])
    expect(html.split(`title="${en('specs.workItems.ticket.setInJira', { tracker: 'Jira', key: 'SHOP-12' })}"`)).toHaveLength(3)
    expect(textOf(html)).toContain(en('specs.workItems.status.inReview'))
    // who cannot change anything is not told about Jira in every cell
    expect(shown(new Set())).not.toContain('data-set-in-jira')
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

describe('WRK-4: By phase, the first view of the new screens', () => {
  test('it opens without an address and for one that only filters; an address that says how to group, sort or draw is followed', () => {
    const phase = builtInState('phase')
    const opens = (search: string) => initialViewState(search, false, 'table', true).state
    expect(opens('')).toEqual(phase)
    expect(opens('?status=ready&specId=none')).toEqual({ ...phase, filters: { status: ['ready'], specId: ['none'] } })
    expect(opens('?view=all')).toEqual(builtInState('all'))
    expect(opens('?view=board')).toEqual(phase)
    expect(opens('?group=priority')).toEqual({ view: null, filters: {}, sort: [], group: 'priority' })
    expect(opens('?sort=due_date&status=ready')).toEqual({ view: null, filters: { status: ['ready'] }, sort: ['due_date'], group: null })
    // An address that asks for the table alone gets the table, with what it filters
    expect(opens('?look=table')).toEqual(builtInState('all'))
    expect(opens('?priority=high&look=table')).toMatchObject({ view: 'all', group: null, filters: { priority: ['high'] } })
    expect(initialViewState(`?view=${view().id}`, false, 'table', true).pending).toBe(view().id)
    // The old screens, the board, the roadmap and My work open as before
    expect(initialViewState('', false).state).toMatchObject({ view: null, group: null })
    expect(initialViewState('', false, 'board', true).state).toMatchObject({ view: null, group: null })
    expect(initialViewState('', false, 'roadmap', true).state).toMatchObject({ view: null, group: null })
    expect(initialViewState('', true, 'table', true).state).toEqual(MY_WORK_DEFAULT)
  })

  test('the table is one press away and one press back, with the same filters and order', () => {
    const phase = { ...builtInState('phase'), filters: { status: ['ready' as const] }, sort: ['priority'] }
    const all = otherLook(phase)
    expect(all).toEqual({ view: 'all', filters: { status: ['ready'] }, sort: ['priority'], group: null })
    expect(otherLook(all)).toEqual(phase)
    // Any other keeps its groups
    const people = { ...phase, group: 'assignee' as const }
    expect(otherLook(people)).toEqual({ view: 'phase', filters: { status: ['ready'] }, sort: ['priority'], group: 'assignee' })
    expect(otherLook(otherLook(people))).toEqual(people)
    expect(otherLook(builtInState('blocked'))).toEqual({ ...builtInState('blocked'), look: 'list' })
  })

  test('a view that is saved from the list opens as the list, with its groups and what was folded; those of before stay tables', () => {
    const state = { ...builtInState('phase'), group: 'spec' as const }
    const layout = layoutOf(state, columnsOfLayout({}), ['s-1'])
    expect(layout).toMatchObject({ groupBy: 'spec', look: 'list', collapsed: ['s-1'] })
    const saved = view({ query: {}, layout })
    const opened = openSaved(saved, builtInState('phase'), DEFAULT_COLUMNS)
    expect(opened.state).toEqual({ view: saved.id, filters: {}, sort: [], group: 'spec', look: 'list' })
    expect(opened.collapsed).toEqual(['s-1'])
    expect(viewChanged(saved, opened.state, opened.columns, DEFAULT_COLUMNS)).toBe(false)
    expect(viewChanged(saved, otherLook(opened.state), opened.columns, DEFAULT_COLUMNS)).toBe(true)
  })

  test('ten saved views of before: what they open, their address and their layout are the same, letter by letter', () => {
    const before: Partial<SavedView>[] = [
      { query: {}, layout: {} },
      { query: { status: ['ready'] }, layout: { groupBy: 'phase' } },
      { query: { status: ['ready', 'in_progress'], sort: ['-priority'] }, layout: { columns: [{ id: 'key' }, { id: 'title' }], groupBy: 'assignee', collapsed: [ME] } },
      { query: { assignee: ['me'] }, layout: { columns: [{ id: 'key' }, { id: 'title', width: 500 }, { id: 'phase' }] } },
      { query: { blocked: true, sort: ['due_date', 'key'] }, layout: { groupBy: null } },
      { query: { label: ['ui', 'api'], due: 'overdue' }, layout: { groupBy: 'label' } },
      { query: { q: 'basket', type: ['bug'] }, layout: { groupBy: 'type', collapsed: ['bug'] } },
      { query: { phase: ['current'] }, layout: { groupBy: 'status' } },
      { kind: 'board', query: { priority: ['high'] }, layout: { groupBy: 'priority', swimlanes: 'assignee', collapsed: ['low'] } },
      { kind: 'roadmap', query: {}, layout: { swimlanes: 'phase', zoom: 'quarter' } },
    ]
    expect(before).toHaveLength(10)
    for (const more of before) {
      const saved = view(more)
      const opened = openSaved(saved, builtInState(saved.kind === 'table' ? 'phase' : saved.kind), DEFAULT_COLUMNS)
      expect(opened.outdated).toBe(false)
      expect(opened.state.look).toBeUndefined()
      expect<string | null>(opened.state.group).toBe((saved.layout as { groupBy?: string | null }).groupBy ?? null)
      const { sort, ...filters } = saved.query as { sort?: string[] }
      expect(opened.state.sort).toEqual(sort ?? [])
      expect(opened.state.filters).toEqual(filters)
      expect(opened.columns).toEqual(columnsOfLayout(saved.layout))
      expect(viewChanged(saved, opened.state, opened.columns, DEFAULT_COLUMNS)).toBe(false)
      const kept = layoutOf(opened.state, opened.columns, opened.collapsed, saved.kind)
      expect(kept).not.toHaveProperty('look')
    }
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
  test('a refused change of many items says which item it was refused for and what is wrong with it', () => {
    const t = (key: string, values: Record<string, unknown> = {}) => en(key).replace(/{{(\w+)}}/g, (_, name: string) => String(values[name]))
    const refused = (code: string, status: number, details: unknown) => refusalWords(new PlatformApiError({ status, code, message: 'x', details } as never), t)
    // the server names the item beside the list of what is wrong
    expect(refused('validation_failed', 400, { errors: [{ path: 'body.dueDate', message: 'must not be before the start date' }], item: 'NEX-4' })).toBe("Nothing was changed because of NEX-4: The due date can't be before the start date.")
    expect(refused('validation_failed', 400, { errors: [{ path: 'body.set.labelsAdd', message: 'would give the item more than 50 labels' }], item: 'NEX-5' })).toStartWith('Nothing was changed because of NEX-5: ')
    expect(refused('conflict', 409, { reason: 'has_children', children: ['NEX-7'], item: 'NEX-6' })).toContain('NEX-7')
    // one item, or a body that no item takes: only what is wrong
    expect(refused('validation_failed', 400, [{ path: 'body.dueDate', message: 'must not be before the start date' }])).toBe("The due date can't be before the start date.")
  })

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
    const html = render(<ViewsWorkspace org={org} project={project()} client={client} lookups={NO_LOOKUPS} stores={{ main: store, unscheduled: null }} search="" initialRect={RECT} />)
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

  test('WI-5: the phase filter lists the phases relative to today first, then No phase and the named ones; a chosen one is shown by name', async () => {
    const { client, store } = await ready(() => ({ items: [], nextCursor: null }))
    const phases = [{ id: 'ph-1', name: 'Sprint 1' }]
    const html = render(<ViewsWorkspace org={org} project={project()} client={client} lookups={{ ...NO_LOOKUPS, phases }} phases={phases as never} stores={{ main: store, unscheduled: null }} search="?phase=current" initialRect={RECT} />)
    const phaseMenu = html.slice(html.indexOf('data-filter="phase"'), html.indexOf('</details>', html.indexOf('data-filter="phase"')))
    const values = [...phaseMenu.matchAll(/data-filter-value="([^"]+)"/g)].map((m) => m[1])
    expect(values).toEqual(['current', 'previous', 'next', 'past', 'upcoming', 'none', 'ph-1'])
    const text = textOf(phaseMenu)
    for (const key of ['phaseCurrent', 'phasePrevious', 'phaseNext', 'phasePast', 'phaseUpcoming']) expect(text).toContain(en(`specs.views.filters.${key}`))
    expect(text).toContain(`${en('specs.workItems.field.phase')}: ${en('specs.views.filters.phaseCurrent')}`)
    expect(phaseMenu).toContain('data-filter-value="current" checked=""')
    expect(phaseMenu).not.toContain('data-filter-value="next" checked=""')
  })

  test('WI-6: Export CSV is on the table of a project, not on the board, the roadmap or "My work"; a view over the limit says how many items it has', async () => {
    const { client, store } = await ready(() => ({ items: [item(1)], nextCursor: null }))
    const exportClient = { download: () => Promise.reject(new Error('not in this test')) }
    const table = render(<ViewsWorkspace org={org} project={project()} client={client} exportClient={exportClient} lookups={NO_LOOKUPS} stores={{ main: store, unscheduled: null }} search="" initialRect={RECT} />)
    expect(table).toContain('data-export-csv=""')
    expect(textOf(table)).toContain(en('specs.views.export.button'))
    // a Viewer may export what they see
    const viewer = { ...project(), role: 'viewer', allowed: ['specs.project.view'] } as never
    expect(render(<ViewsWorkspace org={org} project={viewer} client={client} exportClient={exportClient} lookups={NO_LOOKUPS} stores={{ main: store, unscheduled: null }} search="" initialRect={RECT} />)).toContain('data-export-csv=""')
    expect(render(<ViewsWorkspace org={org} project={project()} client={client} exportClient={exportClient} lookups={NO_LOOKUPS} stores={{ main: store, unscheduled: null }} search="" kind="board" />)).not.toContain('data-export-csv')
    expect(render(<ViewsWorkspace org={org} project={null} client={client} exportClient={exportClient} lookups={NO_LOOKUPS} stores={{ main: store, unscheduled: null }} search="" />)).not.toContain('data-export-csv')
    expect(render(<ViewsWorkspace org={org} project={project()} client={client} lookups={NO_LOOKUPS} stores={{ main: store, unscheduled: null }} search="" initialRect={RECT} />)).not.toContain('data-export-csv')

    const over = exportProblem(new PlatformApiError({ status: 422, code: 'limit_reached', message: 'x', details: { limit: 'rows_per_export', max: 10_000, count: 12_345 } }))
    expect(over).toEqual({ key: 'specs.views.export.tooMany', values: { total: '12,345', max: '10,000' } })
    expect(textOf(render(<SpecsProblemNotice problem={over} />))).toBe('This view has 12,345 items, and an export holds at most 10,000. Narrow the filters to export it.')
    // another limit, a failure or a refusal: the Specs pages' own words
    expect(exportProblem(new PlatformApiError({ status: 422, code: 'limit_reached', message: 'x', details: { limit: 'links_per_item', max: 1 } })).key).not.toBe('specs.views.export.tooMany')
    expect(exportProblem(new PlatformApiError({ status: 503, code: 'unavailable', message: 'x' })).key).toBe(specsProblem(new PlatformApiError({ status: 503, code: 'unavailable', message: 'x' })).key)
  })

  test('a Viewer reads only; the empty table says so; "My work" has no group rows, bulk bar or sharing', async () => {
    const viewer = project({ myRole: 'viewer', allowed: ['project.view'] as never })
    const { client, store } = await ready(() => ({ items: [item(1)], nextCursor: null }))
    const html = render(<ViewsWorkspace org={org} project={viewer} client={client} lookups={NO_LOOKUPS} stores={{ main: store, unscheduled: null }} search="" initialRect={RECT} />)
    expect(html).not.toContain('data-select-row')
    expect(html).not.toContain('data-cell-edit')
    const empty = await ready(() => ({ items: [], nextCursor: null }))
    expect(textOf(render(<ViewsWorkspace org={org} project={project()} client={empty.client} lookups={NO_LOOKUPS} stores={{ main: empty.store, unscheduled: null }} search="" />))).toContain(en('specs.workItems.list.empty'))
    const mine = await ready(() => ({ items: [], nextCursor: null }), null)
    const myHtml = render(<ViewsWorkspace org={org} project={null} client={mine.client} lookups={NO_LOOKUPS} stores={{ main: mine.store, unscheduled: null }} search="" />)
    expect(textOf(myHtml)).toContain(en('specs.views.myWork.empty'))
    expect(myHtml).not.toContain('data-group-by')
    expect(myHtml).not.toContain('data-filter="assignee"')
    expect(textOf(myHtml)).toContain(en('specs.views.builtIns.open'))
  })
})

describe('the board and the roadmap', () => {
  const PHASES = [
    { id: '00000000-0000-4000-8000-0000000000a7', projectId: PROJECT_ID, name: 'Sprint 1', position: 0, startDate: '2026-12-01', targetDate: '2026-12-14', itemCount: 2, doneCount: 0, openCount: 2, finishedAt: null, createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z' },
  ]
  /** A store that read its sections from a fake client, as the page sets it up. */
  async function boardStore(groups: Array<{ value: string | null; name: string | null; count: number }>, items: WorkItemListItem[], query: Partial<TableQuery> = {}, opts: TableStoreOptions = {}) {
    const client = {
      call: (id: string, input: { query?: Record<string, unknown> }) => {
        if (id === 'specs.workItems.groups') return Promise.resolve({ groupBy: 'status', total: items.length, truncated: false, groups })
        const status = (input.query?.status as string[] | undefined)?.[0]
        return Promise.resolve({ items: status ? items.filter((i) => i.status === status) : items, nextCursor: null })
      },
    } as unknown as TableClient
    const store = new TableStore(client, { orgId: ORG_ID, projectId: PROJECT_ID }, opts)
    store.setQuery({ filters: {}, sort: ['order'], group: 'status', fields: ['title', 'status'], ...query }, new Set(['done', 'canceled']))
    for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0))
    return { client, store }
  }

  test('the board: seven status columns with their counts, Done and Canceled folded, cards with Move to…, the kind tabs', async () => {
    const cards = [item(1, { status: 'ready', priority: 'high', assigneeName: 'Dana Owner', assigneeId: ME, waitsFor: [{ key: 'NEX-9', status: 'in_progress', dueDate: null }] }), item(2, { status: 'blocked', blockedReason: 'Waiting for the API key' })]
    const { client, store } = await boardStore([{ value: 'ready', name: null, count: 1 }, { value: 'blocked', name: null, count: 1 }, { value: 'done', name: null, count: 4 }], cards)
    const html = render(<ViewsWorkspace org={org} project={project()} client={client} lookups={NO_LOOKUPS} stores={{ main: store, unscheduled: null }} search="" kind="board" />)
    expect(html).toContain('data-views-kind="board"')
    expect(html).toContain('data-board-region=""')
    expect(html.match(/data-board-column="/g)?.length).toBe(7)
    expect(html).toContain('data-board-column="done" data-folded=""')
    expect(html).toContain('data-board-card="NEX-1"')
    expect(html).toContain('data-move-to="NEX-1"')
    expect(textOf(html)).toContain(en('specs.views.board.moveTo'))
    expect(textOf(html)).toContain('Waiting for the API key')
    expect(textOf(html)).toContain(en('specs.workItems.priority.high'))
    expect(html).toContain('data-card-waits="1"')
    expect(html).toContain('data-board-column="canceled" data-folded=""')
    expect(html).toContain('data-column-count="4"')
    expect(html).toContain('data-board-field=""')
    expect(html).toContain('data-board-lanes=""')
    // the table's own controls are not on the board
    expect(html).not.toContain('data-group-by')
    expect(html).not.toContain('data-columns-menu')
    for (const k of ['table', 'board', 'roadmap']) expect(html).toContain(`data-view-kind="${k}"`)
    expect(textOf(html)).toContain(en('specs.views.builtIns.board'))
    // a Viewer sees the cards but cannot move them
    const viewer = project({ myRole: 'viewer', allowed: ['project.view'] as never })
    expect(render(<ViewsWorkspace org={org} project={viewer} client={client} lookups={NO_LOOKUPS} stores={{ main: store, unscheduled: null }} search="" kind="board" />)).not.toContain('data-move-to=')
  })

  test('the roadmap: the days of a phase in another year say the year, so two "Winter" phases can be told apart', async () => {
    const winters = [2027, 2028].map((year, i) => ({ ...PHASES[0]!, id: `00000000-0000-4000-8000-0000000000b${i}`, name: 'Winter', position: i + 1, startDate: `${year}-01-01`, targetDate: `${year}-03-31` }))
    const phases = [...PHASES, ...winters]
    const main = await boardStore(phases.map((p) => ({ value: p.id, name: p.name, count: 0 })), [], { group: 'phase', sort: [] })
    const side = await boardStore([], [], { group: null, sort: [] })
    const html = render(<ViewsWorkspace org={org} project={project()} client={main.client} lookups={{ ...NO_LOOKUPS, phases }} phases={phases} stores={{ main: main.store, unscheduled: side.store }} search="" kind="roadmap" today="2026-12-03" initialRect={RECT} />)
    const dates = [...html.matchAll(/data-phase-dates="">([^<]*)</g)].map((m) => m[1])
    expect(dates).toEqual(['Dec 1 to Dec 14', 'Jan 1, 2027 to Mar 31, 2027', 'Jan 1, 2028 to Mar 31, 2028'])
    // KNW-4: what a meeting said about its time stands under the dates of the phase, in one line
    expect(html).not.toContain('data-phase-said')
    const noted = [...PHASES, { ...winters[0]!, note: 'Invoice payment: not before February\nPrices: after the fair' }]
    const withNote = render(<ViewsWorkspace org={org} project={project()} client={main.client} lookups={{ ...NO_LOOKUPS, phases: noted }} phases={noted} stores={{ main: main.store, unscheduled: side.store }} search="" kind="roadmap" today="2026-12-03" initialRect={RECT} />)
    expect([...withNote.matchAll(/data-phase-said="">([^<]*)</g)].map((m) => m[1])).toEqual(['Invoice payment: not before February; Prices: after the fair'])
  })

  test('the roadmap: phase lanes with their dates, bars, late dependency lines, today, Unscheduled and the phases button', async () => {
    const dated = [
      item(1, { startDate: '2026-12-01', dueDate: '2026-12-05', phaseId: PHASES[0]!.id }),
      item(2, { startDate: '2026-12-03', dueDate: '2026-12-09', phaseId: PHASES[0]!.id, waitsFor: [{ key: 'NEX-1', status: 'in_progress', dueDate: '2026-12-05' }] }),
      // JSY-2: Jira sets its due date, so its bar does not move
      item(4, { startDate: '2026-12-03', dueDate: '2026-12-09', phaseId: PHASES[0]!.id, ticket: { kind: 'jira', key: 'SHOP-12', url: 'https://fabrikam.atlassian.net/browse/SHOP-12', there: true, sets: ['dueDate'], sends: [], sending: false, problems: [] } }),
    ]
    const main = await boardStore([], dated, { group: null, sort: ['start_date'] }, { readAll: true })
    const side = await boardStore([], [item(3)], { group: null, sort: [] })
    const html = render(<ViewsWorkspace org={org} project={project()} client={main.client} lookups={{ ...NO_LOOKUPS, phases: PHASES }} phases={PHASES} stores={{ main: main.store, unscheduled: side.store }} search="" kind="roadmap" today="2026-12-03" initialRect={RECT} />)
    expect(html).toContain('data-views-kind="roadmap"')
    expect(html).toContain(`data-roadmap-lane="${PHASES[0]!.id}"`)
    expect(html).toContain('data-phase-dates=""')
    expect(html).toContain('data-roadmap-bar="NEX-1"')
    expect(html).toContain('data-start="2026-12-01" data-end="2026-12-05"')
    expect(html).toContain('data-dependency="NEX-1&gt;NEX-2"')
    expect(html).toContain('data-late="true"')
    expect(html).toContain('data-roadmap-today-line="2026-12-03"')
    expect(html).toContain('data-unscheduled="NEX-3"')
    expect(html).toContain('data-schedule="NEX-3"')
    expect(html).toContain('data-roadmap-phases=""')
    // #1112: the phases are the whole project's: somebody with a part of it, or a guest, plans with them and does not change them
    for (const less of [{ areas: [{ documentId: 'a', title: 'Shipping' }] }, { guest: true }]) {
      const theirs = render(<ViewsWorkspace org={org} project={project(less as never)} client={main.client} lookups={{ ...NO_LOOKUPS, phases: PHASES }} phases={PHASES} stores={{ main: main.store, unscheduled: side.store }} search="" kind="roadmap" today="2026-12-03" initialRect={RECT} />)
      expect([theirs.includes('data-views-kind="roadmap"'), theirs.includes('data-roadmap-phases')]).toEqual([true, false])
    }
    expect(textOf(html)).toContain(en('specs.views.roadmap.unscheduled'))
    expect(html).toContain('aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight Shift+Alt+ArrowLeft Shift+Alt+ArrowRight"')
    const bar = (key: string) => new RegExp(`<button[^>]*data-roadmap-bar="${key}"[^>]*>`).exec(html)![0]
    expect([bar('NEX-2').includes('aria-keyshortcuts'), bar('NEX-4').includes('aria-keyshortcuts')]).toEqual([true, false])
    const label = en('specs.views.roadmap.barLabel').replace('{{key}}', 'NEX-1').replace('{{title}}', 'Item 1').replace('{{status}}', en('specs.workItems.status.ready')).replace('{{start}}', '2026-12-01').replace('{{end}}', '2026-12-05')
    expect(html).toContain(`aria-label="${label}"`)
  })

  test('views and addresses: lanes and zoom round-trip; a built-in of another page opens this page\'s own; layouts per kind', () => {
    expect(initialViewState('?view=board', false, 'table').state).toEqual(builtInState('all'))
    expect(initialViewState('?view=board', false, 'board').state).toEqual(builtInState('board'))
    expect(initialViewState('?lanes=phase&zoom=quarter', false, 'roadmap').state).toMatchObject({ lanes: 'phase', zoom: 'quarter' })
    expect(initialViewState('?lanes=nope', false, 'board').refused).toEqual(['lanes'])
    expect(layoutOf({ group: 'priority', lanes: 'assignee' }, [], ['low'], 'board')).toEqual({ groupBy: 'priority', swimlanes: 'assignee', collapsed: ['low'] })
    expect(layoutOf({ group: null, lanes: 'spec', zoom: 'week' }, [], [], 'roadmap')).toEqual({ swimlanes: 'spec', zoom: 'week' })
    const roadmap = view({ kind: 'roadmap', query: {}, layout: { swimlanes: 'assignee', zoom: 'quarter' } })
    const opened = openSaved(roadmap, builtInState('roadmap'), DEFAULT_COLUMNS)
    expect(opened.state).toMatchObject({ lanes: 'assignee', zoom: 'quarter' })
    expect(viewChanged(roadmap, opened.state, [], DEFAULT_COLUMNS)).toBe(false)
    expect(viewChanged(roadmap, { ...opened.state, zoom: 'month' }, [], DEFAULT_COLUMNS)).toBe(true)
    expect(hasOwnQuery('?view=x&zoom=week')).toBe(true)
  })

  test('the table is a grid with one Tab stop, and its controls are reached from their cell', () => {
    const rows = rowsOf([withPage(emptySection('', null, null, 2), [item(1), item(2)], null)], false)
    const html = table(rows, { actions: actions(new Set(['status', 'priority'])) })
    // the header's resize handles are Tab stops of their own; of the cells, only one
    expect(html.match(/tabindex="0" data-grid-cell="[^"]+"/g)).toEqual(['tabindex="0" data-grid-cell="0:0"'])
    expect(html.match(/tabindex="-1" data-grid-cell="/g)?.length).toBeGreaterThan(10)
    expect(html).toMatch(/<select tabindex="-1"[^>]*data-cell-edit="status"/)
  })

  test('a row that saves keeps its controls focusable: marked aria-disabled, never disabled (the focus stays in the cell)', () => {
    const rows = rowsOf([withPage(emptySection('', null, null, 2), [item(1, { dueDate: '2026-12-01' }), item(2)], null)], false)
    const saving = { ...actions(new Set(['status', 'priority', 'assignee', 'phase', 'dueDate'])), saving: new Set([item(1).id]) }
    const html = table(rows, { actions: saving })
    const row1 = html.slice(html.indexOf('NEX-1<'), html.indexOf('NEX-2<'))
    for (const edit of ['status', 'priority', 'assignee', 'phase', 'dueDate']) {
      const control = row1.match(new RegExp(`<(select|input)[^>]*data-cell-edit="${edit}"[^>]*>`))?.[0] ?? ''
      expect(control).toContain('aria-disabled="true"')
      expect(control).not.toMatch(/ disabled=""/)
    }
    expect(row1.match(/<input[^>]*data-cell-edit="dueDate"[^>]*>/)?.[0]).toMatch(/readonly=""/i)
    const row2 = html.slice(html.indexOf('NEX-2<'))
    expect(row2.match(/<select[^>]*data-cell-edit="status"[^>]*>/)?.[0]).not.toContain('aria-disabled="')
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

describe('the roadmap of a project with thousands of items', () => {
  const window = { from: '2026-11-01', to: '2027-07-31', days: 273 }
  const roadmap = (over: Partial<Parameters<typeof RoadmapView>[0]>) =>
    render(
      <RoadmapView label="Roadmap" zoom="month" lanes="phase" window={window} today="2026-12-25" items={[]} unscheduled={null} phases={[]} specs={new Map()} editable saving={new Set()} onZoom={noop} onLanes={noop} onShift={noop} onSchedule={noop} onLoadMoreUnscheduled={noop} initialRect={RECT} {...over} />,
    )

  test('Unscheduled says that there are more than were read, not that these are all, and "more" names no made-up number', () => {
    const some = withPage(emptySection(), [item(1), item(2)], 'next', () => true)
    expect(some.count).toBeNull()
    const text = textOf(roadmap({ unscheduled: some }))
    expect(text).toContain('More than 2 items')
    expect(text).toContain(en('specs.views.board.loadMoreUnknown'))
    expect(text).not.toContain('Show 0 more')
    const all = textOf(roadmap({ unscheduled: withPage(emptySection(), [item(1), item(2)], null, () => true) }))
    expect(all).toContain('2 items')
    expect(all).not.toContain('More than')
  })

  test('with the new screens a bar and an item of Unscheduled are links that open it beside the roadmap; without them a bar is a button', () => {
    const items = [item(1, { startDate: '2026-12-01', dueDate: '2026-12-05' })]
    const unscheduled = withPage(emptySection(), [item(2)], null, () => true)
    const html = roadmap({ items, unscheduled, opensSheet: true, orgSlug: 'acme-dev', shown: 'NEX-1' })
    expect(html).toMatch(/<a [^>]*data-sheet-link="item:NEX-1"[^>]*data-roadmap-bar="NEX-1"/)
    expect(html).toMatch(/<a [^>]*href="\/o\/acme-dev\/specs\/NEX\/items\/NEX-1"[^>]*aria-current="true"/)
    expect(html).toContain('data-sheet-link="item:NEX-2"')
    // The dates of an item without any are still typed in there
    expect(html).toContain('data-schedule="NEX-2"')
    const before = roadmap({ items, unscheduled })
    expect(before).toMatch(/<button [^>]*type="button"[^>]*data-roadmap-bar="NEX-1"/)
    expect(before).not.toContain('data-sheet-link')
  })

  test('on paper it is a list of all items, lane by lane, with the dates that they have', () => {
    const bar = (one: WorkItemListItem, laneId: string) => ({ item: one, laneId, row: 0, start: one.startDate ?? one.dueDate!, end: one.dueDate ?? one.startDate!, x: 0, y: 0, width: 9 })
    const lane = (id: string, name: string | null, hasBand = false) => ({ id, value: name && id, name, band: hasBand ? { start: '2026-12-01', end: null } : null, top: 0, rows: 1, height: 9 })
    const html = render(
      <RoadmapOnPaper
        label="Roadmap"
        range="November to July"
        lanes="phase"
        layout={{
          lanes: [lane('p1', 'First'), lane('p2', 'Second', true), lane('p3', 'Third'), lane('NONE', null)],
          bars: [
            bar(item(1, { title: 'Both days', startDate: '2026-12-01', dueDate: '2026-12-05', status: 'in_progress' }), 'p1'),
            bar(item(2, { title: 'Only due', startDate: null, dueDate: '2026-12-09', status: 'ready' }), 'NONE'),
            bar(item(3, { title: 'Only begun <b>', startDate: '2026-12-11', dueDate: null, status: 'ready' }), 'NONE'),
          ],
        }}
        dayOf={(date) => `day ${date.slice(-2)}`}
        datesOf={(id) => (id === 'p2' ? 'December to …' : null)}
      />,
    )
    const cells = [...html.matchAll(/<tr data-roadmap-paper-item="[^"]*">(.*?)<\/tr>/g)].map(([, row]) => [...row!.matchAll(/<td[^>]*>(.*?)<\/td>/g)].map(([, cell]) => textOf(cell!).trim()))
    expect(cells).toEqual([
      ['NEX-1 Both days', 'In progress', 'day 01', 'day 05'],
      ['NEX-2 Only due', 'Ready', '', 'day 09'],
      ['NEX-3 Only begun <b>', 'Ready', 'day 11', ''],
    ])
    // a phase with dates is named although nothing is in it; one without both is not
    expect(html).toContain('data-roadmap-paper-lane="p2"')
    expect(textOf(html)).toMatch(/Second\s*· December to …/)
    expect(html).not.toContain('data-roadmap-paper-lane="p3"')
    expect(textOf(html)).toContain('Roadmap: November to July')
  })

  test('says when the period has more dated items than it shows', () => {
    const shown = [item(1, { startDate: '2026-12-01', dueDate: '2026-12-05' }), item(2, { startDate: '2026-12-02', dueDate: '2026-12-05' })]
    expect(textOf(roadmap({ items: shown, cutOff: true }))).toContain('Only the 2 items that start first in this period are shown.')
    expect(textOf(roadmap({ items: shown }))).not.toContain('Only the')
  })
})

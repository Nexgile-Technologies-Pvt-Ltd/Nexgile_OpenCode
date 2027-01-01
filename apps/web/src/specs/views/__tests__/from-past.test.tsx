/**
 * PAS-2 in the lists, on the board and on the roadmap: what is folded away and what the server is asked for, the address, the phases that
 * are drawn and offered, the line that stands for the work from before, and the mark. With nothing from before, all is as it was.
 */
import { describe, expect, test } from 'bun:test'
import type { WorkItemListItem, WorkItemPhase } from '@nexgile/platform-client'
import { en, ORG_ID, PROJECT_ID, project, render, textOf } from '../../__tests__/fixtures'
import { changesPhases } from '../../hooks/use-choices'
import { CardFace } from '../BoardCard'
import { filterNames } from '../filter-names'
import { FromPastMark } from '../FromPastMark'
import { listGroups } from '../model/by-phase'
import { askedFor, dayToShow, isFolded, mayHavePast, narrows, phasesFor, phasesToDraw, withoutFilters } from '../model/from-past'
import { exportQuery, readViewSearch, viewSearch, withFilter } from '../model/query-url'
import { emptySection, withPage } from '../model/sections'
import { TableStore, type TableClient } from '../model/table-store'
import { NO_LOOKUPS } from '../cells'
import { PastFold } from '../PastFold'
import { roadmapBar } from '../RoadmapBar'
import { ViewsWorkspace, type ViewsWorkspaceProps } from '../ViewsWorkspace'

const phase = (id: string, more: Partial<WorkItemPhase> = {}): WorkItemPhase =>
  ({ id, projectId: PROJECT_ID, name: id, position: 0, startDate: '2024-01-05', targetDate: '2024-05-30', itemCount: 12, doneCount: 12, openCount: 0, finishedAt: null, createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z', ...more }) as WorkItemPhase
const before = phase('Foundation', { fromPast: true, finishedAt: '2024-05-30T00:00:00.000Z' })
const today = phase('Growth', { position: 1, doneCount: 1, openCount: 3, itemCount: 4 })
const PHASES = [before, today]
const item = (n: number, more: Partial<WorkItemListItem> = {}): WorkItemListItem =>
  ({ id: `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`, key: `SHOP-${n}`, number: n, projectId: PROJECT_ID, version: 1, updatedAt: '2026-12-01T10:00:00.000Z', title: `Item ${n}`, status: 'done', priority: 'none', assigneeId: null, assigneeName: null, assigneeFormer: false, phaseId: null, dueDate: null, ...more }) as WorkItemListItem
const ids = (phases: readonly { id: string }[]) => phases.map((p) => p.id)

describe('what is folded away', () => {
  test('all work from before, until somebody asks for it or looks for one of its phases', () => {
    expect(isFolded({}, PHASES)).toBe(true)
    expect(isFolded({ status: ['done'], phase: ['Growth'] }, PHASES)).toBe(true)
    expect(isFolded({ phase: ['Growth', 'Foundation'] }, PHASES)).toBe(false)
    expect([isFolded({ fromPast: 'with' }, PHASES), isFolded({ fromPast: 'only' }, PHASES)]).toEqual([false, false])
  })

  test('the server is asked to leave it out only where the project can have such work', () => {
    const filters = { status: ['ready' as const] }
    expect(askedFor(filters, PHASES, true)).toEqual({ status: ['ready'], fromPast: 'without' })
    expect(askedFor(filters, [today], false)).toBe(filters)
    expect(askedFor({ fromPast: 'only' }, PHASES, true)).toEqual({ fromPast: 'only' })
    expect(askedFor({ phase: ['Foundation'] }, PHASES, true)).toEqual({ phase: ['Foundation'] })
  })

  test('showing it is no filter: nothing is left out by it, and taking the filters away keeps it', () => {
    expect([narrows({}), narrows({ fromPast: 'with' }), narrows({ fromPast: 'only' }), narrows({ fromPast: 'with', q: 'basket' })]).toEqual([false, false, true, true])
    expect(withoutFilters({ q: 'basket', fromPast: 'with' })).toEqual({ fromPast: 'with' })
    expect(withoutFilters({ q: 'basket', fromPast: 'only' })).toEqual({})
    const t = ((key: string) => en(key)) as Parameters<typeof filterNames>[1]
    expect(filterNames({ fromPast: 'with' }, t)).toEqual([])
    expect(filterNames({ fromPast: 'only' }, t)).toEqual([en('specs.pastWork.mark')])
  })

  test('the address says it, and says nothing while it is folded', () => {
    const { state } = readViewSearch('?view=phase&fromPast=with')
    expect(state.filters).toEqual({ fromPast: 'with' })
    expect(viewSearch(state)).toBe('?view=phase&fromPast=with')
    expect(viewSearch(withFilter(state, 'fromPast', undefined))).toBe('?view=phase')
    // the usual way needs no words in the address
    expect(readViewSearch('?fromPast=without')).toEqual({ state: { view: null, filters: {}, sort: [], group: null }, refused: [] })
    expect(readViewSearch('?fromPast=yes').refused).toEqual(['fromPast'])
    expect(exportQuery({ filters: { fromPast: 'without' }, sort: [] }, ['title'], 'Asia/Kolkata')).toEqual({ fromPast: 'without', columns: ['title'], tz: 'Asia/Kolkata' })
  })
})

describe('the phases', () => {
  test('those from the past stand there while their work is shown, or when work of today is in one', () => {
    expect(ids(phasesToDraw(PHASES, {}, new Set()))).toEqual(['Growth'])
    expect(ids(phasesToDraw(PHASES, {}, new Set(['Foundation'])))).toEqual(['Foundation', 'Growth'])
    expect(phasesToDraw(PHASES, { fromPast: 'with' }, new Set())).toBe(PHASES)
    // with nothing but work from before, a planned phase without any of it is noise
    expect(ids(phasesToDraw(PHASES, { fromPast: 'only' }, new Set()))).toEqual(['Foundation'])
    // a project without any keeps the very same list
    const none = [today]
    expect(phasesToDraw(none, {}, new Set())).toBe(none)
  })

  test('nobody plans something into the past; an item from before moves among its phases', () => {
    expect(ids(phasesFor(PHASES, item(1)))).toEqual(['Growth'])
    expect(ids(phasesFor(PHASES, null))).toEqual(['Growth'])
    expect(ids(phasesFor(PHASES, item(1, { phaseId: 'Foundation' })))).toEqual(['Foundation', 'Growth'])
    expect(ids(phasesFor(PHASES, item(1, { fromPast: true })))).toEqual(['Foundation', 'Growth'])
  })

  test('what is folded away is not counted as hidden by a filter', () => {
    const sections = [withPage(emptySection('Foundation', 'Foundation', 'Foundation', 1), [item(1)], null)]
    const hidden = (isPastFolded: boolean) => listGroups(sections, 'phase', PHASES, { today: '2026-12-30', isFiltered: true, isPastFolded }).map((g) => [g.section.id, g.hidden])
    expect(hidden(true)).toEqual([['Foundation', 0], ['Growth', 4]])
    expect(hidden(false)).toEqual([['Foundation', 11], ['Growth', 4]])
  })

  test('they are read again when work from before was taken over or taken back', () => {
    expect(changesPhases({ objectType: 'past_work', verb: 'specs.past_work.changed' })).toBe(true)
  })
})

describe('the line that stands for it', () => {
  const line = (count: number | null, shows?: 'with' | 'only') => render(<PastFold count={count} shows={shows} onChange={() => {}} />)
  test('it says how many there are and what a press does', () => {
    expect(textOf(line(38))).toBe('38 from before, show')
    expect(textOf(line(1))).toBe('1 from before, show')
    expect(textOf(line(38, 'with'))).toBe('38 from before, hide')
    expect(textOf(line(38, 'only'))).toBe('Only what is from before is shown (38). Show the work of today')
  })
  test('nothing stands there while it is counted, or when the filters find nothing from before', () => {
    expect([line(null), line(0), line(0, 'with')]).toEqual(['', '', ''])
    // but whoever sees nothing else has a way back to the work of today
    expect(textOf(line(0, 'only'))).toBe('Only what is from before is shown (0). Show the work of today')
  })
})

test('only a project that has a past, or could have one, asks for its list without it', () => {
  expect(mayHavePast({ count: 0, isFullDepth: true, knewNone: false })).toBe(true)
  expect(mayHavePast({ count: 0, isFullDepth: true, knewNone: true })).toBe(false)
  expect(mayHavePast({ count: 3, isFullDepth: true, knewNone: true })).toBe(true)
  // the switch is off again: what was taken over stays folded away
  expect(mayHavePast({ count: 3, isFullDepth: false, knewNone: false })).toBe(true)
  expect(mayHavePast({ count: 0, isFullDepth: false, knewNone: false })).toBe(false)
})

test('the roadmap goes to where the last phase from before began, also when an earlier one ended after it', () => {
  const early = phase('Basket', { fromPast: true, startDate: '2025-02-04', targetDate: '2026-10-22' })
  const last = phase('Mobile', { fromPast: true, startDate: '2026-02-06', targetDate: '2026-09-09' })
  expect(dayToShow([last, early, today])).toBe('2026-02-06')
  expect(dayToShow([today])).toBeNull()
  expect(dayToShow([phase('Without days', { fromPast: true, startDate: null, targetDate: null })])).toBeNull()
})

describe('the mark', () => {
  test('a card and a bar of the roadmap say it, and only theirs', () => {
    const words = en('specs.pastWork.mark')
    expect(textOf(render(<FromPastMark />))).toBe(words)
    expect(textOf(render(<CardFace item={item(1, { fromPast: true })} orgSlug="acme-dev" />))).toContain(words)
    expect(textOf(render(<CardFace item={item(1)} orgSlug="acme-dev" />))).not.toContain(words)
    const bar = (of: WorkItemListItem) => render(roadmapBar({ item: of, start: '2024-01-05', end: '2024-02-01', x: 0, y: 0, width: 80, label: '', editable: false, saving: false, moving: false, onPointerDown: () => {}, onKeyMove: () => {}, onOpen: () => {} }))
    expect(bar(item(1, { fromPast: true }))).toContain('data-from-past=""')
    expect(bar(item(1))).not.toContain('data-from-past')
  })

  test('work that goes on again loses it with the answer to the change', async () => {
    const client = { call: (id: string) => Promise.resolve(id === 'specs.workItems.update' ? { ...item(1), status: 'in_progress', version: 2 } : { items: [item(1, { fromPast: true })], nextCursor: null }) } as unknown as TableClient
    const store = new TableStore(client, { orgId: ORG_ID, projectId: PROJECT_ID })
    store.setQuery({ filters: { fromPast: 'with' }, sort: [], group: null, fields: ['title', 'status'] }, new Set())
    await new Promise((r) => setTimeout(r, 0))
    expect(store.getSnapshot().sections[0]!.items[0]!.fromPast).toBe(true)
    const seen: Array<true | undefined> = []
    store.subscribe(() => seen.push(store.getSnapshot().sections[0]?.items[0]?.fromPast))
    await store.edit(item(1).id, { status: 'in_progress' }, { status: 'in_progress' })
    expect(seen).toContain(undefined)
  })
})

describe('the page', () => {
  const shown = async (more: Partial<ViewsWorkspaceProps>, items: WorkItemListItem[] = [], search = '') => {
    const client = { call: (id: string) => Promise.resolve(id === 'specs.workItems.groups' ? { groupBy: 'phase', total: items.length, truncated: false, groups: [] } : { items, nextCursor: null }) } as unknown as TableClient
    const main = new TableStore(client, { orgId: ORG_ID, projectId: PROJECT_ID })
    main.setQuery({ filters: {}, sort: [], group: null, fields: ['title', 'status'] }, new Set())
    await new Promise((r) => setTimeout(r, 0))
    return render(<ViewsWorkspace org={{ orgId: ORG_ID, slug: 'acme-dev', name: 'Acme Dev', role: 'owner' } as never} project={project()} client={client} lookups={{ ...NO_LOOKUPS, phases: PHASES }} phases={PHASES} stores={{ main, unscheduled: null }} search={search} {...more} />)
  }
  test('the line stands above the items of a project that has such work, and nowhere else', async () => {
    expect(textOf(await shown({ pastCount: 38 }, [item(1)]))).toContain('38 from before, show')
    expect(await shown({}, [item(1)])).not.toContain('data-past-fold')
    expect(await shown({ pastCount: 0 }, [item(1)])).not.toContain('data-past-fold')
    expect(textOf(await shown({ pastCount: 38 }, [item(1)], '?fromPast=with'))).toContain('38 from before, hide')
  })
  test('also when nothing is planned yet, beside what the empty page offers', async () => {
    const html = await shown({ pastCount: 38, phases: [before], lookups: { ...NO_LOOKUPS, phases: [before] }, whenEmpty: <p>Make the first one</p> })
    expect(textOf(html)).toContain('38 from before, show')
    expect(textOf(html)).toContain('Make the first one')
  })
  test('the filter of phases offers those from the past only while they are shown', async () => {
    const offered = (html: string) => {
      const from = html.indexOf('data-filter="phase"')
      return [...html.slice(from, html.indexOf('</details>', from)).matchAll(/data-filter-value="([^"]+)"/g)].map((m) => m[1]).filter((v) => v === 'Foundation' || v === 'Growth')
    }
    expect(offered(await shown({ pastCount: 12 }, [item(1)]))).toEqual(['Growth'])
    expect(offered(await shown({ pastCount: 12 }, [item(1)], '?fromPast=with'))).toEqual(['Foundation', 'Growth'])
  })
})

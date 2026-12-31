/**
 * WRK-4: the list by phase, apart from React: the order of the phases and which one is the current, the groups with what the filters
 * hide, what is folded and what the browser remembers of it, the lines, what a row says that needs somebody, and the keys.
 */
import { describe, expect, test } from 'bun:test'
import type { WorkItemListItem, WorkItemPhase } from '@nexgile/platform-client'
import { attentionOf, currentPhase, FINISHED, finishedNow, foldedNow, groupBeside, keepFolds, linesOf, listGroups, NO_FOLDS, phasesInOrder, readFolds, readingOrder, toggleFold } from '../model/by-phase'
import { moveInList, type ListPos, type NavLine } from '../model/list-nav'
import { emptySection, NONE, withPage, type Section } from '../model/sections'

const TODAY = '2026-12-28'

const phase = (id: string, more: Partial<WorkItemPhase> = {}): WorkItemPhase =>
  ({ id, name: id, position: 0, startDate: null, targetDate: null, itemCount: 4, doneCount: 1, openCount: 3, finishedAt: null, version: 1, createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z', ...more }) as WorkItemPhase
const finished = (id: string, more: Partial<WorkItemPhase> = {}) => phase(id, { itemCount: 8, doneCount: 8, openCount: 0, finishedAt: '2026-12-12T09:00:00.000Z', ...more })
const item = (n: number, more: Partial<WorkItemListItem> = {}): WorkItemListItem => ({ id: `id-${n}`, key: `SHOP-${n}`, number: n, projectId: 'p', version: 1, updatedAt: '2026-12-01T10:00:00.000Z', title: `Item ${n}`, status: 'ready', ...more })
const section = (id: string, items: WorkItemListItem[], count = items.length, cursor: string | null = null): Section => withPage(emptySection(id, id === NONE ? null : id, null, count), items, cursor)

const names = (phases: readonly WorkItemPhase[]) => phases.map((p) => p.name)

describe('the order of the phases', () => {
  test('the finished ones first, then the current one, then the others in the order of the project', () => {
    const phases = [phase('Later', { position: 3 }), phase('Payments', { position: 1 }), finished('Foundation', { position: 0 }), phase('Baskets', { position: 2, startDate: '2026-12-15', targetDate: '2027-01-16' })]
    expect(names(phasesInOrder(phases, TODAY))).toEqual(['Foundation', 'Baskets', 'Payments', 'Later'])
    // Finished late: the phases after it are not moved
    expect(names(phasesInOrder([phase('A', { position: 0 }), finished('B', { position: 1 }), phase('C', { position: 2 })], TODAY))).toEqual(['B', 'A', 'C'])
  })

  test('the current phase: the one of today with something left to do, else the first with something left, else the one of today, else the first', () => {
    const now = { startDate: '2026-12-01', targetDate: '2026-12-31' }
    const nothingLeft = { openCount: 0, doneCount: 0, itemCount: 0 }
    expect(currentPhase([phase('A'), phase('B', now)], TODAY)?.name).toBe('B')
    expect(currentPhase([phase('A'), phase('B')], TODAY)?.name).toBe('A')
    expect(currentPhase([phase('A'), phase('B', { ...now, ...nothingLeft })], TODAY)?.name).toBe('A')
    expect(currentPhase([phase('A', nothingLeft), phase('B', { ...now, ...nothingLeft })], TODAY)?.name).toBe('B')
    expect(currentPhase([phase('A', nothingLeft), phase('B', nothingLeft)], TODAY)?.name).toBe('A')
    // Its last day is over, and there is work left: it stays the current one until the next begins
    expect(currentPhase([phase('Late', { targetDate: '2026-12-20' }), phase('Next', { startDate: '2027-01-05', targetDate: '2027-02-01' })], TODAY)?.name).toBe('Late')
    expect(currentPhase([finished('A')], TODAY)).toBeNull()
    expect(currentPhase([], TODAY)).toBeNull()
    // The first and the last day belong to the phase
    expect(currentPhase([phase('A'), phase('B', { startDate: TODAY, targetDate: TODAY })], TODAY)?.name).toBe('B')
  })

  test('the first rows are read in the same order', () => {
    const phases = [finished('F'), phase('A', { position: 1 }), phase('B', { position: 2 })]
    const sections = [section(NONE, []), section('B', []), section('gone', []), section('A', []), section('F', [])]
    expect(readingOrder(sections, 'phase', phases, TODAY).map((s) => s.id)).toEqual(['F', 'A', 'B', NONE, 'gone'])
    expect(readingOrder(sections, 'assignee', phases, TODAY).map((s) => s.id)).toEqual(sections.map((s) => s.id))
  })
})

describe('the groups', () => {
  const phases = [finished('F'), phase('A', { position: 1 }), phase('Empty', { position: 2, itemCount: 0, doneCount: 0, openCount: 0 })]

  test('a phase stands there without items too; what has no phase comes at the end, and only when there is something', () => {
    const groups = listGroups([section('A', [item(1)]), section(NONE, [item(9)])], 'phase', phases, { today: TODAY, isFiltered: false })
    expect(groups.map((g) => [g.section.id, g.phase?.name ?? null, g.isFinished, g.section.items.length, g.section.complete])).toEqual([
      ['F', 'F', true, 0, true],
      ['A', 'A', false, 1, true],
      ['Empty', 'Empty', false, 0, true],
      [NONE, null, false, 1, true],
    ])
    expect(listGroups([section(NONE, [])], 'phase', phases, { today: TODAY, isFiltered: false }).map((g) => g.section.id)).toEqual(['F', 'A', 'Empty'])
  })

  test('hidden by the filter: what the phase has less what is shown, also when the filters hide all; without a filter nothing is hidden', () => {
    const read = [section('A', [item(1)], 1)]
    expect(listGroups(read, 'phase', phases, { today: TODAY, isFiltered: true }).map((g) => g.hidden)).toEqual([8, 3, 0])
    expect(listGroups([], 'phase', phases, { today: TODAY, isFiltered: true }).map((g) => g.hidden)).toEqual([8, 4, 0])
    // The counts of the phases are read a moment later than the rows: nothing is said to be hidden
    expect(listGroups([section('A', [item(1)], 3)], 'phase', phases, { today: TODAY, isFiltered: false }).map((g) => g.hidden)).toEqual([0, 0, 0])
    expect(listGroups([section('A', [], 9)], 'phase', phases, { today: TODAY, isFiltered: true })[1]!.hidden).toBe(0)
  })

  test('items of a phase that is gone stay in sight; other groups keep the order they were read in', () => {
    expect(listGroups([section('gone', [item(1)]), section(NONE, [item(2)])], 'phase', [phase('A')], { today: TODAY, isFiltered: false }).map((g) => [g.section.id, g.phase === null])).toEqual([['A', false], ['gone', true], [NONE, true]])
    const people = [section('mia', [item(1)]), section(NONE, [item(2)]), section('adam', [])]
    expect(listGroups(people, 'assignee', phases, { today: TODAY, isFiltered: true }).map((g) => [g.section.id, g.phase, g.hidden])).toEqual([['mia', null, 0], [NONE, null, 0], ['adam', null, 0]])
  })
})

describe('folding', () => {
  const phases = [finished('F'), phase('A', { position: 1 })]

  test('finished phases are folded by themselves, the others open; each can be turned and turned back', () => {
    expect([...foldedNow(NO_FOLDS, 'phase', phases)]).toEqual(['F'])
    expect([...foldedNow(NO_FOLDS, 'assignee', phases)]).toEqual([])
    const opened = toggleFold(NO_FOLDS, 'F', true)
    expect([...foldedNow(opened, 'phase', phases)]).toEqual([])
    const folded = toggleFold(opened, 'A', false)
    expect([...foldedNow(folded, 'phase', phases)]).toEqual(['A'])
    expect([...foldedNow(toggleFold(toggleFold(folded, 'F', false), 'A', true), 'phase', phases)]).toEqual(['F'])
  })

  test('a phase that is finished now folds; one that was folded by hand stays folded when it is taken up again', () => {
    const byHand = toggleFold(NO_FOLDS, 'A', false)
    expect([...foldedNow(byHand, 'phase', [phase('A')])]).toEqual(['A'])
    expect([...foldedNow(NO_FOLDS, 'phase', [finished('A')])]).toEqual(['A'])
  })

  test('with a filter a finished phase shows what is found in it, and stays one grey line when there is nothing', () => {
    const two = [finished('F1'), finished('F2', { position: 1 }), phase('A', { position: 2 })]
    const found = (counts: Record<string, number>, folds = NO_FOLDS, isFiltered = true) => {
      const groups = listGroups(Object.entries(counts).map(([id, n]) => section(id, Array.from({ length: n }, (_, i) => item(i)))), 'phase', two, { today: TODAY, isFiltered })
      return finishedNow(folds, groups, isFiltered)
    }
    expect([...foldedNow(NO_FOLDS, 'phase', two, true)]).toEqual([])
    expect(found({ F2: 1, A: 1 })).toEqual({ isOpen: true, folded: ['F1'] })
    expect(found({ A: 1 })).toEqual({ isOpen: false, folded: ['F1', 'F2'] })
    // What the person folds stays folded, and what they open stays open
    expect(found({ F2: 1 }, toggleFold(NO_FOLDS, FINISHED, false))).toEqual({ isOpen: false, folded: ['F1'] })
    expect([...foldedNow(toggleFold(NO_FOLDS, 'F2', false), 'phase', two, true)]).toEqual(['F2'])
    expect(found({}, toggleFold(toggleFold(NO_FOLDS, FINISHED, true), 'F1', true))).toEqual({ isOpen: true, folded: ['F2'] })
    // Without a filter only the person opens them
    expect(found({ F1: 8, F2: 8 }, NO_FOLDS, false)).toEqual({ isOpen: false, folded: [] })
  })

  test('PAS-2: whoever shows the work from before sees its phases with that one press, until they fold them', () => {
    const phases = [finished('F1', { fromPast: true }), finished('F2', { position: 1, fromPast: true }), phase('A', { position: 2 })]
    const groups = listGroups([section('F1', [item(1)]), section('A', [item(2)])], 'phase', phases, { today: TODAY, isFiltered: false })
    expect(finishedNow(NO_FOLDS, groups, false, false)).toEqual({ isOpen: true, folded: [] })
    expect(finishedNow(toggleFold(NO_FOLDS, FINISHED, false), groups, false, false).isOpen).toBe(false)
    expect(finishedNow(NO_FOLDS, groups, false).isOpen).toBe(false)
    const planned = listGroups([section('F1', [item(1)])], 'phase', [finished('F1'), finished('F2', { position: 1 })], { today: TODAY, isFiltered: false })
    expect(finishedNow(NO_FOLDS, planned, false, false).isOpen).toBe(false)
  })

  test('this browser remembers it for each project and each way to group, and something odd in its memory is no fault', () => {
    const kept = new Map<string, string>()
    const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) }
    const folds = toggleFold(toggleFold(NO_FOLDS, 'F', true), 'A', false)
    keepFolds('p-1', 'phase', folds, [], storage)
    expect(readFolds('p-1', 'phase', [], storage)).toEqual(folds)
    expect(readFolds('p-1', 'assignee', [], storage)).toEqual(NO_FOLDS)
    expect(readFolds('p-2', 'phase', [], storage)).toEqual(NO_FOLDS)
    keepFolds('p-1', 'phase', NO_FOLDS, [], storage)
    expect(kept.size).toBe(0)
    for (const odd of ['{', '7', '"a"', '[]', '{"closed":"A","opened":[1,"F"]}']) expect(readFolds('p', 'phase', [], { getItem: () => odd }).closed.size).toBe(0)
    expect(readFolds('p', 'phase', [], { getItem: () => { throw new Error('refused') } })).toEqual(NO_FOLDS)
    keepFolds('p', 'phase', folds, [], { ...storage, setItem: () => { throw new Error('full') } })
    // A saved view folds what it was saved with, until somebody opens it: then that is remembered, also when nothing is folded any more
    expect([...readFolds('v-1', 'phase', ['A'], storage).closed]).toEqual(['A'])
    keepFolds('v-1', 'phase', NO_FOLDS, ['A'], storage)
    expect(readFolds('v-1', 'phase', ['A'], storage)).toEqual(NO_FOLDS)
  })
})

describe('the lines', () => {
  const phases = [finished('F1'), finished('F2', { position: 1 }), phase('A', { position: 2 })]
  const read = [section('F1', [item(1)]), section('F2', [item(2)]), section('A', [item(3), item(4)], 9, 'next'), section(NONE, [item(5)])]
  const linesNow = (folds = NO_FOLDS, { some = phases, canAdd = true, isGrouped = true } = {}) => {
    const groups = listGroups(read.filter((s) => s.id === NONE || some.some((p) => p.id === s.id)), 'phase', some, { today: TODAY, isFiltered: false })
    return linesOf(groups, { isGrouped, folded: foldedNow(folds, 'phase', some), isFinishedOpen: folds.opened.has(FINISHED), canAdd: () => canAdd }).map((l) => l.id)
  }

  test('several finished phases are one line; opened, each is a folded line of its own', () => {
    const rest = ['g:A', 'i:A:id-3', 'i:A:id-4', 'm:A', 'n:A', `g:${NONE}`, `i:${NONE}:id-5`, `n:${NONE}`]
    expect(linesNow()).toEqual([FINISHED, ...rest])
    const opened = toggleFold(NO_FOLDS, FINISHED, true)
    expect(linesNow(opened)).toEqual([FINISHED, 'g:F1', 'g:F2', ...rest])
    expect(linesNow(toggleFold(opened, 'F2', true))).toEqual([FINISHED, 'g:F1', 'g:F2', 'i:F2:id-2', 'n:F2', ...rest])
  })

  test('one finished phase is its own line; a folded phase shows only its heading; without a right there is no place to write', () => {
    const one = [phases[0]!, phases[2]!]
    expect(linesNow(NO_FOLDS, { some: one })[0]).toBe('g:F1')
    expect(linesNow(toggleFold(NO_FOLDS, 'A', false), { some: one, canAdd: false })).toEqual(['g:F1', 'g:A', `g:${NONE}`, `i:${NONE}:id-5`])
  })

  test('without groups there is no heading; an item with two labels has a line in both groups', () => {
    const flat = listGroups([section('', [item(1), item(2)])], null, [], { today: TODAY, isFiltered: false })
    expect(linesOf(flat, { isGrouped: false, folded: new Set(['']), isFinishedOpen: false, canAdd: () => true }).map((l) => l.kind)).toEqual(['item', 'item', 'new'])
    const labels = listGroups([section('ui', [item(1)]), section('api', [item(1)])], 'label', [], { today: TODAY, isFiltered: false })
    const ids = linesOf(labels, { isGrouped: true, folded: new Set(), isFinishedOpen: false, canAdd: () => false }).map((l) => l.id)
    expect(new Set(ids).size).toBe(4)
  })

  test('the group above and below, for the keys', () => {
    const groups = listGroups(read, 'phase', phases, { today: TODAY, isFiltered: false })
    expect(groupBeside(groups, 'A', -1)?.section.id).toBe('F2')
    expect(groupBeside(groups, 'A', 1)?.section.id).toBe(NONE)
    expect(groupBeside(groups, NONE, 1)).toBeNull()
    expect(groupBeside(groups, 'F1', -1)).toBeNull()
    expect(groupBeside(groups, 'unknown', 1)).toBeNull()
  })
})

describe('what needs somebody', () => {
  const waits = (...states: string[]) => states.map((status, n) => ({ id: `w-${n}`, key: `SHOP-${n + 1}`, status })) as never
  test('blocked before overdue before waiting; what is done or canceled needs nobody', () => {
    const late = { dueDate: '2026-12-27', waitsFor: waits('ready') }
    expect(attentionOf(item(1, { status: 'blocked', blockedReason: 'No key', ...late }), TODAY)).toEqual({ kind: 'blocked', why: 'No key' })
    expect(attentionOf(item(1, late), TODAY)).toEqual({ kind: 'overdue', day: '2026-12-27' })
    expect(attentionOf(item(1, { dueDate: TODAY, waitsFor: waits('done', 'in_progress', 'canceled', 'ready') }), TODAY)).toEqual({ kind: 'waits', keys: ['SHOP-2', 'SHOP-4'] })
    expect(attentionOf(item(1, { dueDate: TODAY, waitsFor: waits('done') }), TODAY)).toBeNull()
    expect(attentionOf(item(1, { status: 'done', ...late }), TODAY)).toBeNull()
    expect(attentionOf(item(1, { status: 'canceled', ...late }), TODAY)).toBeNull()
    expect(attentionOf(item(1), TODAY)).toBeNull()
  })

  test('a requirement that changed after the work began: after blocked, before overdue, and for what is done too', () => {
    const changed = { rewordedCriteria: ['1.2', '2.1'], dueDate: '2026-12-27', waitsFor: waits('ready') }
    for (const status of ['in_progress', 'in_review', 'done'] as const) expect(attentionOf(item(1, { status, ...changed }), TODAY)).toEqual({ kind: 'reworded', criteria: ['1.2', '2.1'] })
    expect(attentionOf(item(1, { status: 'blocked', blockedReason: null, ...changed }), TODAY)).toEqual({ kind: 'blocked', why: null })
    expect(attentionOf(item(1, { status: 'canceled', ...changed }), TODAY)).toBeNull()
    expect(attentionOf(item(1, { status: 'done', rewordedCriteria: [] }), TODAY)).toBeNull()
  })
})

describe('the keys of the list', () => {
  // A finished line, a folded heading, an open heading with two items and the place to write
  const lines: NavLine[] = [
    { cols: 1, isOpen: false, heading: null },
    { cols: 2, isOpen: true, heading: null },
    { cols: 7, heading: 1 },
    { cols: 7, heading: 1 },
    { cols: 1, heading: 1 },
  ]
  const press = (row: number, col: number, key: string, more: { ctrlKey?: boolean; altKey?: boolean; isBack?: boolean } = {}) => moveInList({ row, col }, { key, ...more }, lines, { isBack: more.isBack ?? false })
  const to = (row: number, col: number): { to: ListPos } => ({ to: { row, col } })

  test('up and down go from line to line and stay at the ends; left and right go through the parts', () => {
    expect(press(2, 3, 'ArrowDown')).toEqual(to(3, 3))
    expect(press(0, 0, 'ArrowUp')).toEqual(to(0, 0))
    expect(press(4, 0, 'ArrowDown')).toEqual(to(4, 0))
    expect(press(2, 6, 'ArrowRight')).toEqual(to(2, 6))
    expect(press(2, 3, 'ArrowLeft')).toEqual(to(2, 2))
    expect(press(2, 3, 'Home')).toEqual(to(2, 0))
    expect(press(2, 3, 'End')).toEqual(to(2, 6))
    expect(press(2, 3, 'Home', { ctrlKey: true })).toEqual(to(0, 0))
    expect(press(2, 3, 'End', { ctrlKey: true })).toEqual(to(4, 0))
    expect(press(0, 0, 'PageDown')).toEqual(to(4, 0))
  })

  test('on a heading right opens and left folds; from the first part of an item left goes to its heading', () => {
    expect(press(0, 0, 'ArrowRight')).toEqual({ fold: false })
    expect(press(1, 0, 'ArrowLeft')).toEqual({ fold: true })
    expect(press(1, 0, 'ArrowRight')).toEqual(to(1, 1))
    expect(press(0, 0, 'ArrowLeft')).toEqual(to(0, 0))
    expect(press(3, 0, 'ArrowLeft')).toEqual(to(1, 0))
    // Written from right to left the arrows change places
    expect(press(0, 0, 'ArrowLeft', { isBack: true })).toEqual({ fold: false })
  })

  test('Alt and other keys are not its own', () => {
    expect(press(2, 0, 'ArrowDown', { altKey: true })).toBeNull()
    expect(press(2, 0, 'a')).toBeNull()
    expect(moveInList({ row: 0, col: 0 }, { key: 'ArrowDown' }, [])).toBeNull()
  })
})

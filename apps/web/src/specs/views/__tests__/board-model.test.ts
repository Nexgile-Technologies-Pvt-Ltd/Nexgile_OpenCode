/**
 * SPC-11 step 4: the board's columns for each field, the swimlanes, the move's body and where a dropped or "Move to…"
 * card lands among the others.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { WORK_ITEM_STATUSES, type WorkItemListItem } from '@nexgile/platform-client'
import {
  BOARD_FOLDED,
  doneColumns,
  boardColumns,
  boardField,
  CARD_FIELDS,
  dropIndex,
  dropNeeds,
  fieldChange,
  indexOfPlace,
  lanesOf,
  mayMoveTo,
  neighboursAt,
  prStateOf,
  shownOf,
  valueOf,
  waitingOn,
} from '../model/board-model'
import { emptySection, NONE, withPage } from '../model/sections'

const item = (n: number, more: Partial<WorkItemListItem> = {}): WorkItemListItem => ({
  id: `id-${n}`,
  key: `NEX-${n}`,
  number: n,
  projectId: 'p',
  version: 1,
  updatedAt: '2026-12-01T10:00:00.000Z',
  ...more,
})
const keys = (items: readonly { key: string }[]) => items.map((i) => i.key)
const phases = [
  { id: 'ph-1', name: 'Sprint 1' },
  { id: 'ph-2', name: 'Sprint 2' },
]

describe('columns', () => {
  test('status shows all seven statuses in order, even empty ones, with each group count; Done and Canceled start folded', () => {
    const ready = withPage(emptySection('ready', 'ready', null, 12), [item(1, { status: 'ready' })], 'next')
    const cols = boardColumns('status', [ready], phases)
    expect(cols.map((c) => c.value)).toEqual([...WORK_ITEM_STATUSES])
    expect(cols.length).toBe(7)
    expect(cols.find((c) => c.value === 'ready')).toMatchObject({ id: 'ready', count: 12 })
    expect(cols.find((c) => c.value === 'ready')!.section!.items.length).toBe(1)
    expect(cols.find((c) => c.value === 'done')).toMatchObject({ count: 0, section: null })
    expect(BOARD_FOLDED.status).toEqual(['done', 'canceled'])
    // PAS-2: the ones that open with the work from before
    const own = (value: string, category: 'done' | 'canceled' | 'ready') => ({ value, label: value, category, id: value })
    expect(doneColumns([{ value: 'done', label: 'Done', category: 'done', id: null }, own('s1', 'done'), own('s2', 'canceled'), own('s3', 'ready')])).toEqual(['done', 's1'])
  })

  test('phase columns follow the project order and end with No phase; assignee columns are the people read, then Unassigned', () => {
    expect(boardColumns('phase', [], phases).map((c) => [c.id, c.name])).toEqual([
      ['ph-1', 'Sprint 1'],
      ['ph-2', 'Sprint 2'],
      [NONE, null],
    ])
    const ana = emptySection('u-ana', 'u-ana', 'Ana', 2)
    const nobody = emptySection(NONE, null, null, 5)
    const cols = boardColumns('assignee', [ana, nobody], phases)
    expect(cols.map((c) => [c.id, c.name, c.count])).toEqual([
      ['u-ana', 'Ana', 2],
      [NONE, null, 5],
    ])
  })

  test('a group field that is not a column (label, none) falls back to status', () => {
    expect(boardField('label')).toBe('status')
    expect(boardField(null)).toBe('status')
    expect(boardField('priority')).toBe('priority')
    expect(boardField('phase')).toBe('phase')
  })
})

describe('the move', () => {
  test('a column gives its field to the move; Blocked asks why and Canceled asks to confirm', () => {
    expect(fieldChange('status', 'in_review')).toEqual({ status: 'in_review' })
    expect(fieldChange('assignee', null)).toEqual({ assigneeId: null })
    expect(fieldChange('phase', 'ph-2')).toEqual({ phaseId: 'ph-2' })
    expect(fieldChange('priority', 'high')).toEqual({ priority: 'high' })
    expect(dropNeeds('status', 'blocked')).toBe('reason')
    expect(dropNeeds('status', 'canceled')).toBe('confirm')
    expect(dropNeeds('status', 'done')).toBeNull()
    expect(dropNeeds('priority', 'urgent')).toBeNull()
  })

  test('JSY-2: a card whose ticket sets the field stays in its column, but for own statuses of the same category', () => {
    const statuses = [{ value: 'todo-1', category: 'ready' }, { value: 'todo-2', category: 'ready' }, { value: 'late', category: 'done' }] as never
    const follows = { status: 'ready', ticket: { key: 'SHOP-12', url: 'https://fabrikam.atlassian.net/browse/SHOP-12', there: true, sets: ['status', 'priority'], problems: [] } } as never
    expect([mayMoveTo(follows, 'status', 'done'), mayMoveTo(follows, 'priority', 'high'), mayMoveTo(follows, 'assignee', 'u-ana'), mayMoveTo(follows, 'phase', null)]).toEqual([false, false, true, true])
    expect(['todo-1', 'todo-2', 'late', 'gone'].map((value) => mayMoveTo(follows, 'status', value, statuses))).toEqual([true, true, false, false])
    expect(mayMoveTo({ status: 'ready' } as never, 'status', 'done', statuses)).toBe(true)
  })

  test('the card shows the change at once: a person moved to Unassigned loses the name; a new person takes theirs', () => {
    expect(shownOf({ status: 'blocked', blockedReason: 'Waiting for the API key' })).toEqual({ status: 'blocked', blockedReason: 'Waiting for the API key' })
    expect(shownOf({ assigneeId: null }, { assigneeName: 'Ana' })).toEqual({ assigneeId: null, assigneeName: null, assigneeFormer: false })
    expect(shownOf({ assigneeId: 'u-ana' }, { assigneeName: 'Ana' })).toEqual({ assigneeId: 'u-ana', assigneeName: 'Ana', assigneeFormer: false })
    expect(shownOf({})).toEqual({})
  })

  test('neighbours: between two cards both; at the top only before; at the end only after; alone neither', () => {
    const cards = [item(1), item(2), item(3)]
    expect(neighboursAt(cards, 'id-9', 1)).toEqual({ after: 'NEX-1', before: 'NEX-2', index: 1 })
    expect(neighboursAt(cards, 'id-9', 0)).toEqual({ before: 'NEX-1', index: 0 })
    expect(neighboursAt(cards, 'id-9', 3)).toEqual({ after: 'NEX-3', index: 3 })
    expect(neighboursAt(cards, 'id-9', 99)).toEqual({ after: 'NEX-3', index: 3 })
    expect(neighboursAt([], 'id-9', 0)).toEqual({ index: 0 })
    // the card itself is left out: moving NEX-1 below NEX-2 puts it between NEX-2 and NEX-3
    expect(neighboursAt(cards, 'id-1', 1)).toEqual({ after: 'NEX-2', before: 'NEX-3', index: 1 })
  })

  test('a drop on a card lands before it in its upper half and after it in its lower half; on the column, at its end', () => {
    const cards = [item(1), item(2), item(3)]
    expect(dropIndex(cards, 'id-9', 'id-2', false)).toBe(1)
    expect(dropIndex(cards, 'id-9', 'id-2', true)).toBe(2)
    expect(dropIndex(cards, 'id-9', null, false)).toBe(3)
    // dragging NEX-1 onto the lower half of NEX-3 within its column
    expect(dropIndex(cards, 'id-1', 'id-3', true)).toBe(2)
    expect(neighboursAt(cards, 'id-1', dropIndex(cards, 'id-1', 'id-3', true))).toEqual({ after: 'NEX-3', index: 2 })
  })

  test('"Move to…" places: top, bottom, after a chosen card (a card not read goes to the bottom)', () => {
    const cards = [item(1), item(2), item(3)]
    expect(indexOfPlace(cards, 'id-2', { at: 'top' })).toBe(0)
    expect(indexOfPlace(cards, 'id-2', { at: 'bottom' })).toBe(2)
    expect(indexOfPlace(cards, 'id-9', { at: 'after', key: 'NEX-1' })).toBe(1)
    expect(indexOfPlace(cards, 'id-9', { at: 'after', key: 'NEX-404' })).toBe(3)
    expect(neighboursAt(cards, 'id-9', indexOfPlace(cards, 'id-9', { at: 'after', key: 'NEX-2' }))).toEqual({ after: 'NEX-2', before: 'NEX-3', index: 2 })
  })
})

describe('swimlanes', () => {
  test('phase lanes are every phase in the project order (empty ones too), then No phase when a card has none', () => {
    const cards = [item(1, { phaseId: 'ph-2' }), item(2, { phaseId: null })]
    expect(lanesOf(cards, 'phase', { phases, specs: new Map() }).map((l) => [l.id, l.name])).toEqual([
      ['ph-1', 'Sprint 1'],
      ['ph-2', 'Sprint 2'],
      [NONE, null],
    ])
    expect(lanesOf([item(1, { phaseId: 'ph-1' })], 'phase', { phases, specs: new Map() }).map((l) => l.id)).toEqual(['ph-1', 'ph-2'])
  })

  test('assignee and spec lanes are by name, then the lane without one; no cards still draws one lane', () => {
    const cards = [item(1, { assigneeId: 'u-zed', assigneeName: 'Zed' }), item(2, { assigneeId: 'u-ana', assigneeName: 'Ana' }), item(3, { assigneeId: null })]
    expect(lanesOf(cards, 'assignee', { phases, specs: new Map() }).map((l) => l.name)).toEqual(['Ana', 'Zed', null])
    const specs = new Map([['s-1', { name: 'Billing' }]])
    expect(lanesOf([item(1, { specId: 's-1' })], 'spec', { phases, specs }).map((l) => [l.id, l.name])).toEqual([['s-1', 'Billing']])
    expect(lanesOf([], 'assignee', { phases, specs }).map((l) => l.id)).toEqual([NONE])
    expect(valueOf(item(1, { specId: 's-1' }), 'spec')).toBe('s-1')
  })
})

describe('the card', () => {
  test('"waits for 2" counts only what is not Done or Canceled; the pull request state shown is the liveliest one', () => {
    const waits = [
      { key: 'NEX-2', status: 'in_progress' as const, dueDate: null },
      { key: 'NEX-3', status: 'ready' as const, dueDate: null },
      { key: 'NEX-4', status: 'done' as const, dueDate: null },
    ]
    expect(waitingOn(item(1, { waitsFor: waits }))).toBe(2)
    expect(waitingOn(item(1))).toBe(0)
    // SGN-5: open requests to other projects count too
    expect(waitingOn(item(1, { waitsFor: waits, openRequests: 3 }))).toBe(5)
    const pr = (number: number, state: 'open' | 'draft' | 'merged' | 'closed' | null) => ({ repo: 'acme/app', number, url: `https://github.com/acme/app/pull/${number}`, title: null, state, checks: null, review: null })
    expect(prStateOf(item(1, { pullRequests: [pr(1, 'merged'), pr(2, 'open')] }))).toBe('open')
    expect(prStateOf(item(1, { pullRequests: [pr(1, 'closed'), pr(2, 'merged')] }))).toBe('merged')
    expect(prStateOf(item(1, { pullRequests: [pr(1, null)] }))).toBeNull()
    expect(prStateOf(item(1))).toBeNull()
    expect(keys([item(1)])).toEqual(['NEX-1'])
  })
})

describe('the fields a card reads', () => {
  test('every field BoardCard shows is read for the board (Blocked\'s reason vanished after the move\'s recheck without it)', () => {
    const source = readFileSync(join(import.meta.dir, '..', 'BoardCard.tsx'), 'utf8')
    // always in a list item, whatever the fields asked for
    const always = new Set(['id', 'key', 'number', 'projectId', 'version', 'updatedAt', 'fromPast'])
    const shown = [...new Set([...source.matchAll(/\bitem\.(\w+)/g)].map((m) => m[1]!))].filter((f) => !always.has(f))
    expect(shown).toContain('blockedReason')
    expect(shown.filter((f) => !(CARD_FIELDS as readonly string[]).includes(f))).toEqual([])
    // and what `assigneeWords` reads for it
    expect(CARD_FIELDS).toEqual(expect.arrayContaining(['assigneeId', 'assigneeName', 'assigneeFormer']))
  })
})

/**
 * WI-4: a project's own work item statuses in the web app. The choices (built-in words translated, a project's own by
 * name, in the order of the work or of the board), what a choice sends, the board's columns and drops, the groups'
 * filters, the bulk bar, the history, the live event, and the settings screen's draft: rename, add, move, remove,
 * default, the problems the server would refuse (counted in characters as the server counts them: an emoji is one),
 * the body sent and how the screen looks for an admin and for a reader.
 */
import { describe, expect, test } from 'bun:test'
import { WORK_ITEM_STATUS_LIMITS, WORK_ITEM_STATUSES, type WorkItemListItem, type WorkItemStatus, type WorkItemStatusList } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { boardColumns, dropNeeds, fieldChange, foldedColumns, shownOf, valueOf } from '../../views/model/board-model'
import { eventKind } from '../../views/model/live'
import { groupFilter, memberOf } from '../../views/model/sections'
import { bulkSetOf, EMPTY_BULK } from '../../views/BulkBar'
import { historyWords, shownEvents } from '../model'
import {
  addStatus,
  charsLeft,
  draftChanged,
  draftOf,
  draftOfBoth,
  draftProblem,
  freshName,
  isStatusId,
  mayRemove,
  moveStatus,
  rememberStatusOrder,
  removedStatuses,
  removeStatus,
  renameStatus,
  setDefaultStatus,
  statusChange,
  statusChoices,
  statusesBody,
  statusGroupLabel,
  statusLabel,
  statusRank,
  statusValue,
  type StatusDraft,
} from '../statuses'
import { draftProblemWords, statusesProblem, StatusesSettingsView } from '../StatusesSettings'

const t = (key: string, values?: Record<string, unknown>) => en(key, values)
let n = 0xb00
const uuid = () => `00000000-0000-4000-8000-${(++n).toString(16).padStart(12, '0')}`

const BUILTIN: WorkItemStatusList = {
  projectId: 'p',
  custom: false,
  revision: 'builtin',
  items: WORK_ITEM_STATUSES.map((category) => ({ id: null, name: category, category, position: 0, isDefault: category === 'backlog', itemCount: category === 'ready' ? 5 : 0 })),
}

/** A project's own list: In review renamed QA, Ready for release added after it, Won't do next to Canceled. */
function custom(): WorkItemStatusList {
  const rows: [WorkItemStatus, string, number, boolean, number][] = [
    ['backlog', 'Backlog', 0, true, 2],
    ['ready', 'Ready', 0, false, 0],
    ['blocked', 'Blocked', 0, false, 0],
    ['in_progress', 'In progress', 0, false, 1],
    ['in_review', 'QA', 0, false, 3],
    ['in_review', 'Ready for release', 1, false, 4],
    ['done', 'Done', 0, false, 0],
    ['canceled', 'Canceled', 0, false, 0],
    ['canceled', "Won't do", 1, false, 1],
  ]
  return { projectId: 'p', custom: true, revision: 'a'.repeat(32), items: rows.map(([category, name, position, isDefault, itemCount]) => ({ id: uuid(), name, category, position, isDefault, itemCount })) }
}

const item = (more: Partial<WorkItemListItem> = {}): WorkItemListItem => ({ id: 'i1', key: 'NEX-1', number: 1, projectId: 'p', version: 1, updatedAt: '2026-12-01T10:00:00.000Z', ...more })
const rowOf = (draft: StatusDraft, name: string) => draft.rows.find((r) => r.name === name)!

describe('choices', () => {
  test('a project without its own statuses offers the seven built-in ones by category, translated; work order puts Blocked after In review', () => {
    const work = statusChoices(BUILTIN, t)
    expect(work.map((c) => c.value)).toEqual(['backlog', 'ready', 'in_progress', 'in_review', 'blocked', 'done', 'canceled'])
    expect(work.every((c) => c.id === null)).toBe(true)
    expect(work.find((c) => c.value === 'in_review')!.label).toBe('In review')
    expect(statusChoices(null, t, { order: 'board' }).map((c) => c.value)).toEqual([...WORK_ITEM_STATUSES])
    expect(statusChoices(BUILTIN, t, { canceled: false }).map((c) => c.value)).not.toContain('canceled')
  })

  test("a project's own statuses are offered by name and id, by category then place; Canceled can be left out", () => {
    const list = custom()
    const board = statusChoices(list, t, { order: 'board' })
    expect(board.map((c) => c.label)).toEqual(['Backlog', 'Ready', 'Blocked', 'In progress', 'QA', 'Ready for release', 'Done', 'Canceled', "Won't do"])
    expect(board.every((c) => isStatusId(c.value))).toBe(true)
    const menu = statusChoices(list, t, { canceled: false })
    expect(menu.map((c) => c.label)).toEqual(['Backlog', 'Ready', 'In progress', 'QA', 'Ready for release', 'Blocked', 'Done'])
  })

  test('labels, values and changes: a name wins over the category, a deleted status falls back to its category', () => {
    const list = custom()
    const choices = statusChoices(list, t)
    const qa = choices.find((c) => c.label === 'QA')!
    expect(statusLabel(t, { status: 'in_review', statusName: 'QA' })).toBe('QA')
    expect(statusLabel(t, { status: 'in_review', statusName: null })).toBe('In review')
    expect(statusValue({ status: 'in_review', statusId: qa.id }, choices)).toBe(qa.value)
    // a status removed since the item was read: the category's first
    expect(statusValue({ status: 'in_review', statusId: uuid() }, choices)).toBe(qa.value)
    expect(statusValue({ status: 'ready' }, statusChoices(BUILTIN, t))).toBe('ready')
    expect(statusChange(qa)).toEqual({ change: { statusId: qa.id! }, shown: { status: 'in_review', statusId: qa.id, statusName: 'QA' } })
    expect(statusChange(statusChoices(BUILTIN, t)[1]!)).toEqual({ change: { status: 'ready' }, shown: { status: 'ready', statusId: null, statusName: null } })
    expect(statusGroupLabel(qa.value, choices, t)).toBe('QA')
    expect(statusGroupLabel('done', [], t)).toBe('Done')
    expect(statusGroupLabel(uuid(), [], t, 'Gone one')).toBe('Gone one')
    expect(isStatusId('in_review')).toBe(false)
    expect(isStatusId(null)).toBe(false)
  })

  test("the client's status order is the server's: category place times 100 plus the status's place", () => {
    const list = custom()
    rememberStatusOrder(list)
    const release = list.items.find((s) => s.name === 'Ready for release')!
    const qa = list.items.find((s) => s.name === 'QA')!
    expect(statusRank({ status: 'in_review', statusId: release.id })).toBe(401)
    expect(statusRank({ status: 'in_review', statusId: qa.id })).toBe(400)
    expect(statusRank({ status: 'ready' })).toBe(100)
  })
})

describe('views', () => {
  test("the board has a column per status of the project's own (Ready for release among them); folded: its Done and Canceled ones", () => {
    const choices = statusChoices(custom(), t, { order: 'board' })
    const cols = boardColumns('status', [], [], choices)
    expect(cols.map((c) => c.name)).toEqual(['Backlog', 'Ready', 'Blocked', 'In progress', 'QA', 'Ready for release', 'Done', 'Canceled', "Won't do"])
    const folded = foldedColumns('status', choices)
    expect(folded).toEqual(['done', 'canceled', ...choices.filter((c) => c.category === 'done' || c.category === 'canceled').map((c) => c.value)])
    // without its own statuses, the seven categories as before
    expect(boardColumns('status', [], [], statusChoices(BUILTIN, t, { order: 'board' })).map((c) => c.value)).toEqual([...WORK_ITEM_STATUSES])
    expect(boardColumns('status', [], []).map((c) => c.value)).toEqual([...WORK_ITEM_STATUSES])
  })

  test('a drop sends the status id; its category decides whether it asks first; the card shows the name at once', () => {
    const choices = statusChoices(custom(), t, { order: 'board' })
    const release = choices.find((c) => c.label === 'Ready for release')!
    const blocked = choices.find((c) => c.category === 'blocked')!
    const wontDo = choices.find((c) => c.label === "Won't do")!
    expect(fieldChange('status', release.value)).toEqual({ statusId: release.value })
    expect(fieldChange('status', 'in_review')).toEqual({ status: 'in_review' })
    expect(dropNeeds('status', release.value, choices)).toBeNull()
    expect(dropNeeds('status', blocked.value, choices)).toBe('reason')
    expect(dropNeeds('status', wontDo.value, choices)).toBe('confirm')
    expect(dropNeeds('status', 'canceled')).toBe('confirm')
    expect(shownOf({ statusId: release.value }, { status: release })).toEqual({ status: 'in_review', statusId: release.value, statusName: 'Ready for release' })
    expect(shownOf({ status: 'done' })).toEqual({ status: 'done' })
    expect(valueOf(item({ status: 'in_review', statusId: release.value }), 'status')).toBe(release.value)
    expect(valueOf(item({ status: 'in_review' }), 'status')).toBe('in_review')
  })

  test("a group of the project's own status filters by its id and holds the items in it; a category group as before", () => {
    const id = uuid()
    expect(groupFilter('status', { value: id })).toEqual({ statusId: [id] })
    expect(groupFilter('status', { value: 'ready' })).toEqual({ status: ['ready'] })
    expect(groupFilter('status', { value: null })).toEqual({})
    expect(memberOf(item({ status: 'in_review', statusId: id }), 'status', { value: id })).toBe(true)
    expect(memberOf(item({ status: 'in_review', statusId: uuid() }), 'status', { value: id })).toBe(false)
    expect(memberOf(item({ status: 'ready' }), 'status', { value: 'ready' })).toBe(true)
  })

  test("the bulk bar sends a status of the project's own by id, and asks Blocked's reason by its category", () => {
    const choices = statusChoices(custom(), t, { canceled: false })
    const qa = choices.find((c) => c.label === 'QA')!
    const blocked = choices.find((c) => c.category === 'blocked')!
    expect(bulkSetOf({ ...EMPTY_BULK, status: qa.value }, choices)).toEqual({ statusId: qa.value })
    expect(bulkSetOf({ ...EMPTY_BULK, status: blocked.value }, choices)).toBeNull()
    expect(bulkSetOf({ ...EMPTY_BULK, status: blocked.value, reason: '  waits for design ' }, choices)).toEqual({ statusId: blocked.value, blockedReason: 'waits for design' })
    expect(bulkSetOf({ ...EMPTY_BULK, status: uuid() }, choices), 'a status no longer listed sends nothing').toBeNull()
    expect(bulkSetOf({ ...EMPTY_BULK, status: 'done' })).toEqual({ status: 'done' })
  })

  test('a change of the statuses reads the views again; history says the names and hides the paired category row', () => {
    expect(eventKind({ type: 'specs.work_item_statuses.updated', objectType: 'work_item_statuses' })).toBe('statuses')
    expect(eventKind({ type: 'x', objectType: 'work_item' })).toBe('item')
    const at = '2026-12-19T10:00:00.000Z'
    const both = [
      { field: 'status', at, source: 'person' as const, actorUserId: 'u1', old: 'in_review', new: 'in_review' },
      { field: 'customStatus', at, source: 'person' as const, actorUserId: 'u1', old: { id: 'a', name: 'QA' }, new: { id: 'b', name: 'Ready for release' } },
      { field: 'status', at: '2026-12-19T11:00:00.000Z', source: 'person' as const, actorUserId: 'u1', old: 'ready', new: 'in_progress' },
    ]
    expect(shownEvents(both).map((e) => e.field)).toEqual(['customStatus', 'status'])
    const person = () => null
    expect(t(historyWords(both[1]!, t, person).key, historyWords(both[1]!, t, person).values)).toBe('changed Status from QA to Ready for release')
    const set = historyWords({ field: 'customStatus', old: null, new: { id: 'b', name: 'QA' } }, t, person)
    expect(t(set.key, set.values)).toBe('set Status to QA')
  })

  test('QAL-1: the history says for which requirements somebody said that the item still fits', () => {
    const words = (ids: unknown) => {
      const said = historyWords({ field: 'stillFits', old: null, new: ids }, t, () => null)
      return t(said.key, said.values)
    }
    expect(words(['1.1'])).toBe('said that the item still fits requirement 1.1 as it is now')
    expect(words(['1.1', '2.3'])).toBe('said that the item still fits requirements 1.1, 2.3 as they are now')
  })
})

describe('the settings draft', () => {
  test("a project without its own statuses starts from the built-in words; nothing changed until something is (Save stays off)", () => {
    const draft = draftOf(BUILTIN, t)
    expect(draft.rows.map((r) => r.name)).toEqual(['Backlog', 'Ready', 'Blocked', 'In progress', 'In review', 'Done', 'Canceled'])
    expect(draft.rows.every((r) => r.builtin && r.id === null)).toBe(true)
    expect(draftChanged(draft, BUILTIN, t)).toBe(false)
    expect(draftProblem(draft)).toBeNull()
    const renamed = renameStatus(draft, rowOf(draft, 'In review').key, 'QA')
    expect(draftChanged(renamed, BUILTIN, t)).toBe(true)
    // renamed back: nothing to save
    expect(draftChanged(renameStatus(renamed, rowOf(draft, 'In review').key, 'In review'), BUILTIN, t)).toBe(false)
  })

  test('the first body marks each built-in row, so its category keeps its items wherever it is placed', () => {
    let draft = draftOf(BUILTIN, t)
    draft = addStatus(draft, 'ready', 'Ready for dev')
    draft = moveStatus(draft, rowOf(draft, 'Ready for dev').key, -1)
    const body = statusesBody(draft)
    expect(body.revision).toBe('builtin')
    expect(body.statuses.slice(1, 3)).toEqual([
      { name: 'Ready for dev', category: 'ready' },
      { name: 'Ready', category: 'ready', builtin: true },
    ])
    expect(body.statuses[0]).toEqual({ name: 'Backlog', category: 'backlog', isDefault: true, builtin: true })
  })

  test("a project's own list: ids kept, names trimmed, the default marked, no built-in marks", () => {
    const list = custom()
    let draft = draftOf(list, t)
    expect(draftChanged(draft, list, t)).toBe(false)
    draft = renameStatus(draft, rowOf(draft, 'QA').key, '  Quality check  ')
    const body = statusesBody(draft)
    expect(body.revision).toBe(list.revision)
    expect(body.statuses[4]).toEqual({ id: list.items[4]!.id!, name: 'Quality check', category: 'in_review' })
    expect(body.statuses.filter((s) => s.isDefault)).toHaveLength(1)
    expect(body.statuses.some((s) => 'builtin' in s)).toBe(false)
  })

  test('add puts a new status at the end of its category with a free name; move stays within the category', () => {
    let draft = draftOf(custom(), t)
    expect(freshName(draft, 'New status')).toBe('New status')
    draft = addStatus(draft, 'in_review', freshName(draft, 'New status'))
    expect(freshName(draft, 'New status')).toBe('New status 2')
    expect(freshName(draft, 'new STATUS')).toBe('new STATUS 2')
    expect(draft.rows.filter((r) => r.category === 'in_review').map((r) => r.name)).toEqual(['QA', 'Ready for release', 'New status'])
    expect(draft.rows.indexOf(rowOf(draft, 'New status'))).toBe(6)
    const top = moveStatus(draft, rowOf(draft, 'QA').key, -1)
    expect(top, 'the first of its category does not move up into another').toBe(draft)
    const down = moveStatus(draft, rowOf(draft, 'QA').key, 1)
    expect(down.rows.filter((r) => r.category === 'in_review').map((r) => r.name)).toEqual(['Ready for release', 'QA', 'New status'])
    expect(moveStatus(draft, rowOf(draft, 'New status').key, 1)).toBe(draft)
    expect(moveStatus(draft, 'nope', 1)).toBe(draft)
  })

  test('remove: never the last of a category nor the default; the screen says where the items go', () => {
    const list = custom()
    let draft = draftOf(list, t)
    expect(mayRemove(draft, rowOf(draft, 'Backlog')), 'the default').toBe(false)
    expect(mayRemove(draft, rowOf(draft, 'Done')), 'the last Done').toBe(false)
    expect(removeStatus(draft, rowOf(draft, 'Done').key)).toBe(draft)
    expect(mayRemove(draft, rowOf(draft, 'QA'))).toBe(true)
    draft = removeStatus(draft, rowOf(draft, 'QA').key)
    expect(removedStatuses(draft, list, t)).toEqual([{ key: list.items[4]!.id!, name: 'QA', itemCount: 3, to: 'Ready for release' }])
    expect(mayRemove(draft, rowOf(draft, 'Ready for release')), 'now the last In review').toBe(false)
    draft = setDefaultStatus(draft, rowOf(draft, 'Ready').key)
    expect(mayRemove(draft, rowOf(draft, 'Backlog')), 'the last Backlog').toBe(false)
    expect(rowOf(draft, 'Ready').isDefault).toBe(true)
    expect(draft.rows.filter((r) => r.isDefault)).toHaveLength(1)
  })

  test('problems: empty, blank, too long (in characters: 40 emoji pass, 41 do not), repeated ignoring case, too many', () => {
    const base = draftOf(custom(), t)
    const qa = rowOf(base, 'QA').key
    expect(draftProblem(renameStatus(base, qa, ''))).toEqual({ kind: 'empty', key: qa })
    expect(draftProblem(renameStatus(base, qa, '   '))).toEqual({ kind: 'empty', key: qa })
    expect(draftProblem(renameStatus(base, qa, '🚀'.repeat(40)))).toBeNull()
    expect(charsLeft('🚀'.repeat(40))).toBe(0)
    expect(draftProblem(renameStatus(base, qa, '🚀'.repeat(41)))).toEqual({ kind: 'tooLong', key: qa })
    expect(charsLeft('🚀'.repeat(41))).toBe(-1)
    expect(draftProblem(renameStatus(base, qa, 'x'.repeat(40)))).toBeNull()
    expect(draftProblem(renameStatus(base, qa, `  ${'x'.repeat(40)}  `)), 'spaces around are trimmed').toBeNull()
    expect(draftProblem(renameStatus(base, qa, 'مراجعة الجودة'))).toBeNull()
    expect(draftProblem(renameStatus(base, qa, 'QA \u202Eenod'))).toEqual({ kind: 'turned', key: qa })
    expect(draftProblem(renameStatus(base, qa, 'ready for RELEASE'))).toEqual({ kind: 'repeated', key: rowOf(base, 'Ready for release').key })
    // with a blank out of a web page, and with a sign that nobody sees
    for (const twin of ['Ready\u00a0for release', 'Ready for\u200b  release']) expect(draftProblem(renameStatus(base, qa, twin))?.kind).toBe('repeated')
    let many = base
    while (many.rows.length < WORK_ITEM_STATUS_LIMITS.statusesPerProject) many = addStatus(many, 'ready', freshName(many, 'Extra'))
    expect(draftProblem(many)).toBeNull()
    expect(draftProblem(addStatus(many, 'ready', 'One too many'))).toEqual({ kind: 'tooMany' })
    expect(draftProblem({ ...base, rows: base.rows.map((r) => ({ ...r, isDefault: false })) })).toEqual({ kind: 'noDefault' })
    for (const kind of ['empty', 'tooLong', 'turned', 'repeated', 'tooMany', 'noDefault'] as const) {
      const words = draftProblemWords(kind === 'tooMany' || kind === 'noDefault' ? { kind } : { kind, key: 'k' })
      expect(en(words.key, words.values)).not.toBe(words.key)
    }
    expect(en(draftProblemWords({ kind: 'tooLong', key: 'k' }).key, draftProblemWords({ kind: 'tooLong', key: 'k' }).values)).toBe('A name has at most 40 characters.')
  })

  test('a change made meanwhile has its own sentence', () => {
    const error = (status: number, code: string, details?: Record<string, unknown>) => Object.assign(new Error('x'), { status, code, details })
    expect(statusesProblem(error(409, 'version_conflict')).key).toBe('web.settings.changedMeanwhile')
    expect(statusesProblem(error(409, 'conflict', { reason: 'status_gone' })).key).toBe('web.settings.changedMeanwhile')
    expect(statusesProblem(error(403, 'forbidden')).notAllowed).toBe(true)
    expect(statusesProblem(error(400, 'validation_failed')).key).toBe('specs.project.errors.invalidText')
  })
})

describe('two people change the statuses at once', () => {
  const names = (draft: StatusDraft, category?: WorkItemStatus) => draft.rows.filter((r) => !category || r.category === category).map((r) => r.name)
  /** The list as somebody else saved it. */
  const after = (list: WorkItemStatusList, change: (draft: StatusDraft) => StatusDraft): WorkItemStatusList => {
    const { rows } = change(draftOf(list, t))
    const at = new Map<WorkItemStatus, number>()
    return {
      ...list,
      custom: true,
      revision: 'b'.repeat(32),
      items: rows.map((r) => {
        const position = at.get(r.category) ?? 0
        at.set(r.category, position + 1)
        return { id: r.id ?? uuid(), name: r.name, category: r.category, position, isDefault: r.isDefault, itemCount: r.itemCount }
      }),
    }
  }
  const idOf = (list: WorkItemStatusList, name: string) => list.items.find((s) => s.name === name)!.id!

  test('what each of them did stays: names, new statuses, removed ones, the order and the default; the revision is the new one', () => {
    const before = custom()
    const now = after(before, (d) => addStatus(renameStatus(d, idOf(before, 'Done'), 'Shipped'), 'done', 'Announced'))
    let mine = renameStatus(draftOf(before, t), idOf(before, 'Blocked'), 'Stuck')
    mine = addStatus(mine, 'in_progress', 'Pairing')
    mine = removeStatus(mine, idOf(before, "Won't do"))
    mine = moveStatus(mine, idOf(before, 'Ready for release'), -1)
    mine = setDefaultStatus(mine, idOf(before, 'Ready'))
    const { draft, both } = draftOfBoth(mine, before, now, t)
    expect(names(draft)).toEqual(['Backlog', 'Ready', 'Stuck', 'In progress', 'Pairing', 'Ready for release', 'QA', 'Shipped', 'Announced', 'Canceled'])
    expect(draft.rows.filter((r) => r.isDefault).map((r) => r.name)).toEqual(['Ready'])
    expect(draft.revision).toBe(now.revision)
    expect(both).toEqual([])
    expect(draftProblem(draft)).toBeNull()
    expect(removedStatuses(draft, now, t).map((r) => r.name)).toEqual(["Won't do"])
  })

  test('nothing of this person: it is the list as it is now; the same done by both leaves nothing to save', () => {
    const before = custom()
    const now = after(before, (d) => moveStatus(renameStatus(d, idOf(before, 'QA'), 'Testing'), idOf(before, 'QA'), 1))
    expect(draftOfBoth(draftOf(before, t), before, now, t)).toEqual({ draft: draftOf(now, t), both: [] })
    const same = moveStatus(renameStatus(draftOf(before, t), idOf(before, 'QA'), 'Testing '), idOf(before, 'QA'), 1)
    const joined = draftOfBoth(same, before, now, t)
    expect(joined.both).toEqual([])
    expect(draftChanged(joined.draft, now, t)).toBe(false)
  })

  test("a name that both changed is this person's, and the other one's is said", () => {
    const before = custom()
    const now = after(before, (d) => renameStatus(d, idOf(before, 'QA'), 'Testing'))
    const joined = draftOfBoth(renameStatus(draftOf(before, t), idOf(before, 'QA'), 'Review'), before, now, t)
    expect(names(joined.draft, 'in_review')).toEqual(['Review', 'Ready for release'])
    expect(joined.both).toEqual([{ was: 'QA', theirs: 'Testing' }])

    // somebody saves again, something else or the same name: the person at the page is still told
    const next = after(now, (d) => renameStatus(d, idOf(before, 'Done'), 'Shipped'))
    const again = draftOfBoth(joined.draft, now, next, t, joined.both)
    expect(names(again.draft, 'in_review')).toEqual(['Review', 'Ready for release'])
    expect(again.both).toEqual([{ was: 'QA', theirs: 'Testing' }])
    const renamed = after(next, (d) => renameStatus(d, idOf(before, 'QA'), 'Checking'))
    expect(draftOfBoth(again.draft, next, renamed, t, again.both).both).toEqual([{ was: 'Testing', theirs: 'Checking' }])
    // they took this person's name: there is nothing to say any more
    const agreed = after(next, (d) => renameStatus(d, idOf(before, 'QA'), 'Review'))
    expect(draftOfBoth(again.draft, next, agreed, t, again.both).both).toEqual([])
  })

  test('a status that the other one removed is gone, with what was changed in it; the default goes to theirs', () => {
    const before = custom()
    const now = after(setDefault(before, 'Ready'), (d) => d)
    const gone = { ...now, items: now.items.filter((s) => s.name !== 'Ready for release') }
    let mine = renameStatus(draftOf(before, t), idOf(before, 'Ready for release'), 'Waits for the release')
    mine = moveStatus(mine, idOf(before, 'Ready for release'), -1)
    const { draft } = draftOfBoth(mine, before, gone, t)
    expect(names(draft, 'in_review')).toEqual(['QA'])
    expect(draft.rows.find((r) => r.isDefault)?.name).toBe('Ready')
    // the status that this person made the default is gone: the default is theirs
    const withTwo = after(before, (d) => addStatus(d, 'ready', 'Planned'))
    const planned = setDefaultStatus(draftOf(withTwo, t), idOf(withTwo, 'Planned'))
    expect(draftOfBoth(planned, withTwo, { ...withTwo, items: withTwo.items.filter((s) => s.name !== 'Planned') }, t).draft.rows.find((r) => r.isDefault)?.name).toBe('Backlog')
  })

  test('a status that this person removed stays where it may not go any more: it is the default now, or the last of its category', () => {
    const before = after(custom(), (d) => addStatus(d, 'ready', 'Planned'))
    const mine = removeStatus(removeStatus(draftOf(before, t), idOf(before, 'Planned')), idOf(before, 'QA'))
    const now = setDefault({ ...before, items: before.items.filter((s) => s.name !== 'Ready for release') }, 'Planned')
    const { draft } = draftOfBoth(mine, before, now, t)
    expect(names(draft, 'ready')).toEqual(['Ready', 'Planned'])
    expect(names(draft, 'in_review')).toEqual(['QA'])
    expect(draftProblem(draft)).toBeNull()
  })

  test('two new statuses of one name: the screen says that the name is there twice', () => {
    const before = custom()
    const now = after(before, (d) => addStatus(d, 'done', 'Announced'))
    const { draft } = draftOfBoth(addStatus(draftOf(before, t), 'done', 'announced'), before, now, t)
    expect(names(draft, 'done')).toEqual(['Done', 'Announced', 'announced'])
    expect(draftProblem(draft)?.kind).toBe('repeated')
  })

  test("the first save of a project's own statuses, and Reset to built-in, by the other one", () => {
    const own = after(BUILTIN, (d) => addStatus(renameStatus(d, rowOf(d, 'In review').key, 'QA'), 'done', 'Announced'))
    const first = draftOf(BUILTIN, t)
    const mine = addStatus(renameStatus(renameStatus(first, rowOf(first, 'Blocked').key, 'Stuck'), rowOf(first, 'In review').key, 'Review'), 'backlog', 'Ideas')
    const joined = draftOfBoth(mine, BUILTIN, own, t)
    expect(names(joined.draft)).toEqual(['Backlog', 'Ideas', 'Ready', 'Stuck', 'In progress', 'Review', 'Done', 'Announced', 'Canceled'])
    expect(joined.both).toEqual([{ was: 'In review', theirs: 'QA' }])
    expect(statusesBody(joined.draft).statuses.some((s) => 'builtin' in s)).toBe(false)
    expect(joined.draft.rows.filter((r) => r.name !== 'Ideas').every((r) => r.id !== null)).toBe(true)

    const reset = draftOfBoth(addStatus(renameStatus(draftOf(own, t), idOf(own, 'QA'), 'Review'), 'ready', 'Planned'), own, BUILTIN, t)
    expect(names(reset.draft)).toEqual(['Backlog', 'Ready', 'Planned', 'Blocked', 'In progress', 'In review', 'Done', 'Canceled'])
    expect(statusesBody(reset.draft).statuses.filter((s) => 'builtin' in s)).toHaveLength(7)
  })
})

/** The same list with another default. */
function setDefault(list: WorkItemStatusList, name: string): WorkItemStatusList {
  return { ...list, items: list.items.map((s) => ({ ...s, isDefault: s.name === name })) }
}

describe('the Statuses tab', () => {
  const noop = () => {}
  const view = (props: Partial<Parameters<typeof StatusesSettingsView>[0]> & { list: WorkItemStatusList }) =>
    render(<StatusesSettingsView draft={props.draft ?? draftOf(props.list, t)} canManage onDraft={noop} onSave={noop} onDiscard={noop} onAskReset={noop} onReset={noop} {...props} />)

  test('an admin edits each status by category; Save and Discard are off until something changes; no Reset for built-in statuses', () => {
    const html = view({ list: BUILTIN })
    const text = textOf(html)
    expect(text).toContain(en('specs.workItems.statuses.builtinNote'))
    expect(html.match(/data-status-name=""/g)).toHaveLength(7)
    expect(html.match(/<section/g)).toHaveLength(7)
    expect(html).toContain(`aria-label="${en('specs.workItems.statuses.nameLabel', { n: 1, category: 'In review' })}"`)
    expect(html.match(/type="radio"/g), 'the default: Backlog or Ready').toHaveLength(2)
    expect(text).toContain('5 items')
    expect(html).toMatch(/data-statuses-save=""[^>]*disabled=""|disabled=""[^>]*data-statuses-save=""/)
    expect(html).not.toContain('data-statuses-reset=""')
    expect(html.match(/data-status-remove=""/g), 'one status per category: none can go').toBeNull()
    expect(text).toContain('7 of 20 statuses')
  })

  test("a project's own list: Reset to built-in; a removed status says where its items go; a problem shows on its row", () => {
    const list = custom()
    let draft = draftOf(list, t)
    draft = removeStatus(draft, rowOf(draft, 'QA').key)
    draft = renameStatus(draft, rowOf(draft, "Won't do").key, '🚀'.repeat(41))
    const html = view({ list, draft })
    const text = textOf(html)
    expect(html).toContain('data-statuses-reset=""')
    expect(text).toContain('QA: its 3 items move to Ready for release')
    expect(html).toContain('data-status-error="tooLong"')
    expect(html).toContain('aria-invalid="true"')
    expect(text).toContain('1 character too many')
    expect(html, 'a problem keeps Save off').toMatch(/data-statuses-save=""[^>]*disabled=""|disabled=""[^>]*data-statuses-save=""/)
  })

  test('at 20 statuses no more can be added', () => {
    let draft = draftOf(custom(), t)
    while (draft.rows.length < WORK_ITEM_STATUS_LIMITS.statusesPerProject) draft = addStatus(draft, 'blocked', freshName(draft, 'Waiting'))
    const html = view({ list: custom(), draft })
    expect(html.match(/data-status-add="[a-z_]+"[^>]*disabled=""|disabled=""[^>]*data-status-add=/g)).toHaveLength(7)
    expect(textOf(html)).toContain('20 of 20 statuses')
  })

  test('a reader sees the names and the default, no field and no button; script in a name stays text', () => {
    const list = custom()
    list.items[4]!.name = '<script>alert(1)</script>'
    const html = view({ list, canManage: false })
    expect(html).not.toContain('<input')
    expect(html).not.toContain('<button')
    expect(html).toContain('data-statuses-read-only=""')
    expect(html).toContain('data-status-default-badge=""')
    expect(html).not.toContain('<script>alert(1)</script>')
    expect(textOf(html)).toContain('<script>alert(1)</script>')
  })

  test('the saved, reset and conflict sentences', () => {
    const list = custom()
    expect(textOf(view({ list, done: 'saved' }))).toContain(en('specs.workItems.statuses.saved'))
    expect(textOf(view({ list, done: 'reset' }))).toContain(en('specs.workItems.statuses.resetDone'))
    expect(textOf(view({ list, problem: { key: 'web.settings.changedMeanwhile' }, both: [{ was: 'QA', theirs: 'Testing' }] }))).toMatch(/Their changes and yours .*QA.*Testing/)
    const asking = view({ list, confirmReset: true })
    expect(asking).toContain('data-statuses-reset-confirm=""')
    expect(textOf(asking)).toContain(en('specs.workItems.statuses.resetHint'))
    const saving = view({ list, busy: 'save', draft: renameStatus(draftOf(list, t), list.items[4]!.id!, 'QA team') })
    expect(textOf(saving)).toContain(en('specs.workItems.statuses.saving'))
  })
})

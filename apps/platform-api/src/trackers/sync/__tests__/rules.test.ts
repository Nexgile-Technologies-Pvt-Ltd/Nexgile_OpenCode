/**
 * JSY-2.1 (#1090): what a ticket makes of its work item. The cases of each field, then made-up tickets and items by the
 * thousand, for each set of owners: only the fields that Jira sets change, they get Jira's value, and a second look
 * changes nothing; whatever the order in which the news comes.
 */
import { describe, expect, test } from 'bun:test'
import { WORK_ITEM_LIMITS, WORK_ITEM_PRIORITIES, WORK_ITEM_STATUSES, WORK_ITEM_TICKET_FIELDS, type TrackerOwners, type WorkItemPriority } from '@nexgile/platform-client'
import { priorityProposal } from '../../mapping.ts'
import { DEFAULT_OWNERS, labelsHere, ownersOf, setsOf, settle, textHere, titleHere, type FromTicket, type ItemFacts, type Meanings, type TicketFacts } from '../rules.ts'

const ALL = Object.fromEntries(WORK_ITEM_TICKET_FIELDS.map((f) => [f, 'jira'])) as TrackerOwners
const NONE = Object.fromEntries(WORK_ITEM_TICKET_FIELDS.map((f) => [f, 'none'])) as TrackerOwners
const TICKET: TicketFacts = { key: 'SHOP-1', title: 'Refund', status: 'ready', statusName: 'To Do', priority: 'Medium', assignee: null, dueDate: null, labels: [], body: 'Pay back.', leftOut: false, sprint: null }
const ITEM: ItemFacts = { title: 'Refund', status: 'ready', priority: 'medium', assigneeId: null, startDate: null, dueDate: null, labels: [], purpose: 'Pay back.', phaseId: null, hasTaskLine: false }
const MEAN: Meanings = {
  priority: priorityProposal,
  person: (id) => (id === 'mia' ? { userId: 'u-mia' } : id === 'eve' ? 'no_access' : id === 'nexgile' ? 'agent' : null),
  phase: (name) => (name.toLowerCase() === 'sprint 7' ? 'p-7' : null),
  onlyOpen: false,
  onlyClosed: false,
}
const look = (ticket: Partial<TicketFacts>, item: Partial<ItemFacts> = {}, owners = ALL) => settle(owners, { ...TICKET, ...ticket }, { ...ITEM, ...item }, MEAN)
/** What an item is after a change. */
const after = (item: ItemFacts, c: FromTicket): ItemFacts => ({ ...item, ...(c as Partial<ItemFacts>) })

describe('each field', () => {
  test('nothing to do when both say the same, whatever the words of Jira', () => {
    expect(look({})).toMatchObject({ change: {}, problems: [] })
    expect(look({ statusName: 'Selected for development' }).change).toEqual({})
  })

  test('status, title, text and date take the value of Jira', () => {
    expect(look({ status: 'done', statusName: 'Closed', title: ' New\nname ', body: 'New text', dueDate: '2027-01-31' })).toEqual({
      change: { status: 'done', title: 'New name', purpose: 'New text', dueDate: '2027-01-31' },
      known: {
        status: { theirs: 'Closed', ours: 'done' }, assignee: { theirs: null, ours: null }, title: { theirs: ' New\nname ', ours: 'New name' }, purpose: { theirs: 'New text', ours: 'New text' }, priority: { theirs: 'Medium', ours: 'medium' },
        dueDate: { theirs: '2027-01-31', ours: '2027-01-31' }, labels: { theirs: '', ours: '' }, phase: { theirs: null, ours: null },
      },
      problems: [],
    })
    expect(look({ dueDate: null }, { dueDate: '2027-01-31' }).change).toEqual({ dueDate: null })
  })

  test('where the tracker knows only open and closed, an open ticket says nothing of an item that is open', () => {
    const only = (status: TicketFacts['status'], item: ItemFacts['status']) => settle(ALL, { ...TICKET, status, statusName: 'Open' }, { ...ITEM, status: item }, { ...MEAN, onlyOpen: true })
    expect(only('backlog', 'in_review')).toMatchObject({ change: {}, known: { status: { theirs: 'Open', ours: 'in_review' } } })
    // opened again, and closed
    expect(only('backlog', 'done').change).toEqual({ status: 'backlog' })
    expect(only('done', 'in_review').change).toEqual({ status: 'done' })
    // and where it has one word for closed too, a closed ticket does not make a dropped item a done one
    const closed = (item: ItemFacts['status'], onlyClosed: boolean) => settle(ALL, { ...TICKET, status: 'done', statusName: 'Closed' }, { ...ITEM, status: item }, { ...MEAN, onlyOpen: true, onlyClosed }).change.status
    expect([closed('canceled', true), closed('canceled', false), closed('done', true), closed('in_progress', true)]).toEqual([undefined, 'done', undefined, 'done'])
  })

  test('a person: the member a person named; nobody, and why, for one that nobody named or who may not edit items', () => {
    expect(look({ assignee: { accountId: 'mia', name: 'Mia' } }).change).toEqual({ assigneeId: 'u-mia' })
    expect(look({ assignee: { accountId: 'bob', name: 'Bob' } }, { assigneeId: 'u-mia' })).toMatchObject({ change: { assigneeId: null }, problems: [{ field: 'assignee', code: 'person_unknown', value: 'Bob' }] })
    // the account of an agent (DOR-7) is nobody here, and nothing to be mended
    expect(look({ assignee: { accountId: 'nexgile', name: 'Nexgile' } }, { assigneeId: 'u-mia' })).toMatchObject({ change: { assigneeId: null }, problems: [] })
    expect(look({ assignee: { accountId: null, name: 'Bob' } })).toMatchObject({ change: {}, problems: [{ field: 'assignee', code: 'person_unknown', value: 'Bob' }] })
    expect(look({ assignee: { accountId: 'eve', name: 'Eve' } })).toMatchObject({ change: {}, problems: [{ field: 'assignee', code: 'person_no_access', value: 'Eve' }] })
    expect(look({ assignee: null }, { assigneeId: 'u-mia' }).change).toEqual({ assigneeId: null })
  })

  test('a priority with no meaning, a sprint without a phase, a day before the start: the item keeps what it has', () => {
    expect(look({ priority: 'P2' }, { priority: 'high' })).toMatchObject({ change: {}, problems: [{ field: 'priority', code: 'priority_unknown', value: 'P2' }] })
    expect(look({ priority: null }, { priority: 'high' }).change).toEqual({ priority: 'none' })
    expect(look({ sprint: 'SPRINT 7' }).change).toEqual({ phaseId: 'p-7' })
    expect(look({ sprint: 'Sprint 9' }, { phaseId: 'p-7' })).toMatchObject({ change: {}, problems: [{ field: 'phase', code: 'phase_unknown', value: 'Sprint 9' }] })
    expect(look({ sprint: null }, { phaseId: 'p-7' }).change).toEqual({ phaseId: null })
    expect(look({ dueDate: '2027-01-01' }, { startDate: '2027-01-02' })).toMatchObject({ change: {}, problems: [{ field: 'dueDate', code: 'due_before_start', value: '2027-01-01' }] })
    expect(look({ dueDate: '2027-01-02' }, { startDate: '2027-01-02' }).change).toEqual({ dueDate: '2027-01-02' })
  })

  test('labels are the same whatever their order and case; more than an item can have are left alone', () => {
    expect(look({ labels: ['Shop', 'law'] }, { labels: ['LAW', 'shop'] }).change).toEqual({})
    expect(look({ labels: ['Shop', 'shop', ' ', 'x'.repeat(80)] }).change).toEqual({ labels: ['Shop', 'x'.repeat(50)] })
    expect(look({ labels: Array.from({ length: 21 }, (_, i) => `l${i}`) }, { labels: ['law'] })).toMatchObject({ change: {}, problems: [{ field: 'labels', code: 'labels_too_many', value: null }] })
  })

  test('a text that was not copied changes nothing; the title of an item with a task line is the line', () => {
    expect(look({ leftOut: true, title: 'SHOP-1', body: '' })).toMatchObject({ change: {}, problems: [{ field: 'title', code: 'text_left_out' }, { field: 'purpose', code: 'text_left_out' }] })
    expect(look({ leftOut: true, title: 'Other', body: '' })).toMatchObject({ change: { title: 'Other' }, problems: [{ field: 'purpose', code: 'text_left_out' }] })
    const lined = look({ title: 'Other' }, { hasTaskLine: true })
    expect(lined).toMatchObject({ change: {}, problems: [] })
    expect(lined.known.title).toBeUndefined()
  })

  test('texts as an item can hold them: any script, cut at a whole character', () => {
    expect(titleHere('😀'.repeat(400))).toBe(`${'😀'.repeat(299)}…`)
    expect(titleHere('a\u202eb')).toBe('a b')
    expect(textHere('é'.repeat(8192))).toHaveLength(8192)
    for (const word of ['é', '😀', 'word ', '漢']) {
      const cut = textHere(word.repeat(20_000))
      expect(Buffer.byteLength(cut)).toBeLessThanOrEqual(WORK_ITEM_LIMITS.sectionBytes)
      expect(Buffer.byteLength(cut)).toBeGreaterThan(WORK_ITEM_LIMITS.sectionBytes - 16)
      expect(cut.isWellFormed()).toBe(true)
      expect(textHere(cut)).toBe(cut)
    }
    expect(labelsHere(['a\nb', ''])).toEqual(['a b'])
  })
})

test('owners: what is stored counts, the rest has its default; something strange counts as not stored', () => {
  expect(ownersOf({})).toEqual(DEFAULT_OWNERS)
  expect(ownersOf({ status: 'none' })).toEqual({ ...DEFAULT_OWNERS, status: 'none' })
  expect(ownersOf({ status: 'moon' })).toEqual(DEFAULT_OWNERS)
  expect(setsOf(NONE)).toEqual([])
  expect(setsOf(DEFAULT_OWNERS)).toEqual(['status', 'assignee', 'title', 'priority', 'dueDate'])
})

// ── made-up cases ────────────────────────────────────────────────────────────

/** The same numbers in every run. */
function numbers(seed: number) {
  let s = seed
  const next = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x80000000)
  const pick = <T>(from: readonly T[]): T => from[Math.floor(next() * from.length)]!
  return { next, pick }
}
const STATUS = [...WORK_ITEM_STATUSES]
const DAYS = [null, '2027-01-01', '2027-01-15', '2027-02-01']
function madeUp({ pick, next }: ReturnType<typeof numbers>) {
  const status = pick(STATUS)
  const ticket: TicketFacts = {
    key: 'SHOP-1', title: pick(['Refund', 'Refund\nnow', 'x'.repeat(400), 'SHOP-1', 'مرحبا', '😀 pay']), status, statusName: `${status} there`, priority: pick([null, 'Highest', 'High', 'Medium', 'Low', 'P2', 'Hoch']),
    assignee: pick([null, { accountId: 'mia', name: 'Mia' }, { accountId: 'bob', name: 'Bob' }, { accountId: 'eve', name: 'Eve' }, { accountId: null, name: 'Old' }]),
    dueDate: pick(DAYS), labels: pick([[], ['a'], ['A', 'b'], ['b', 'a', 'a'], Array.from({ length: 21 }, (_, i) => `l${i}`)]), body: pick(['', 'Text', 'é'.repeat(20_000)]), leftOut: next() < 0.1, sprint: pick([null, 'Sprint 7', 'sprint 7', 'Sprint 9']),
  }
  const item: ItemFacts = {
    title: pick(['Refund', 'Mine']), status: pick(STATUS), priority: pick(WORK_ITEM_PRIORITIES), assigneeId: pick([null, 'u-mia', 'u-olivia']), startDate: pick(DAYS), dueDate: pick(DAYS), labels: pick([[], ['a'], ['mine']]),
    purpose: pick(['', 'Mine']), phaseId: pick([null, 'p-7', 'p-8']), hasTaskLine: next() < 0.2,
  }
  const owners = Object.fromEntries(WORK_ITEM_TICKET_FIELDS.map((f) => [f, pick(['jira', 'none'] as const)])) as TrackerOwners
  return { ticket, item, owners }
}
/** The field of an item that each name stands for. */
const IN_ITEM = { status: 'status', assignee: 'assigneeId', title: 'title', purpose: 'purpose', priority: 'priority', dueDate: 'dueDate', labels: 'labels', phase: 'phaseId' } as const satisfies Record<(typeof WORK_ITEM_TICKET_FIELDS)[number], keyof ItemFacts>

/** What an item has to have after its ticket was applied; undefined where a problem says why it has not. */
function wanted(t: TicketFacts, item: ItemFacts): Partial<Record<keyof ItemFacts, unknown>> {
  const person = t.assignee?.accountId ? MEAN.person(t.assignee.accountId) : null
  const priority: WorkItemPriority | null = t.priority === null ? 'none' : priorityProposal(t.priority)
  return {
    status: t.status,
    assigneeId: person && typeof person === 'object' ? person.userId : null,
    title: item.hasTaskLine || (t.leftOut && t.title === t.key) ? undefined : titleHere(t.title),
    purpose: t.leftOut ? undefined : textHere(t.body),
    priority: priority ?? undefined,
    dueDate: t.dueDate !== null && item.startDate !== null && t.dueDate < item.startDate ? undefined : t.dueDate,
    labels: labelsHere(t.labels)?.map((l) => l.toLowerCase()).sort(),
    phaseId: t.sprint === null ? null : (MEAN.phase(t.sprint) ?? undefined),
  }
}

test('10,000 made-up pairs with any owners: only what Jira sets changes, it is right after one look, and a second one finds nothing', () => {
  const some = numbers(1090)
  const seen = new Set<string>()
  for (let i = 0; i < 10_000; i++) {
    const { ticket, item, owners } = madeUp(some)
    const first = settle(owners, ticket, item, MEAN)
    const now = after(item, first.change)
    const right = wanted(ticket, item)
    for (const field of WORK_ITEM_TICKET_FIELDS) {
      const name = IN_ITEM[field]
      const value = name === 'labels' ? now.labels.map((l) => l.toLowerCase()).sort() : now[name]
      const before = name === 'labels' ? item.labels.map((l) => l.toLowerCase()).sort() : item[name]
      if (owners[field] === 'none' || right[name] === undefined) expect(value).toEqual(before as never)
      else expect(value).toEqual(right[name] as never)
      if (owners[field] === 'none') expect(first.problems.some((p) => p.field === field) || field in first.known).toBe(false)
      if (first.problems.some((p) => p.field === field)) seen.add(field)
    }
    const second = settle(owners, ticket, now, MEAN)
    expect(second.change).toEqual({})
    expect(second.problems).toEqual(first.problems)
  }
  // the cases above did meet each kind of problem
  expect([...seen].sort()).toEqual(['assignee', 'dueDate', 'labels', 'phase', 'priority', 'purpose', 'title'])
})

test('changes of a ticket told in any order, late, twice or not at all: the item ends as the last one says', () => {
  const some = numbers(7)
  for (let round = 0; round < 500; round++) {
    const { item, owners } = madeUp(some)
    const states = Array.from({ length: 6 }, () => madeUp(some).ticket)
    // a message makes Nexgile read the ticket as it is at that moment, so what a message is about does not matter
    const news = states.flatMap((_, i) => Array.from({ length: Math.floor(some.next() * 3) }, () => ({ at: i + some.next() * 4 }))).sort((a, b) => a.at - b.at)
    let now = item
    let done = -1
    let changes = 0
    for (const { at } of [...news, { at: 99 }]) {
      const last = Math.min(states.length - 1, Math.floor(at))
      if (last === done) continue
      done = last
      const { change } = settle(owners, states[last]!, now, MEAN)
      if (Object.keys(change).length > 0) changes++
      now = after(now, change)
    }
    const right = wanted(states.at(-1)!, item)
    for (const field of setsOf(owners)) {
      const name = IN_ITEM[field]
      if (right[name] === undefined) continue
      expect(name === 'labels' ? now.labels.map((l) => l.toLowerCase()).sort() : now[name]).toEqual(right[name] as never)
    }
    expect(changes).toBeLessThanOrEqual(states.length)
  }
})

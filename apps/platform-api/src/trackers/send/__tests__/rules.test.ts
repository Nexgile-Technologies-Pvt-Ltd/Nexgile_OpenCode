/**
 * JSY-2.2 (#1091): what a work item makes of its ticket. The cases of each field; then made-up tickets and items by the
 * thousand, for each set of owners: only the fields that are set here change, the ticket gets the item's value, a second look
 * changes nothing, and a change in Jira is put right as often as it may be.
 */
import { describe, expect, test } from 'bun:test'
import { TRACKER_SENDING_LIMITS, WORK_ITEM_PRIORITIES, WORK_ITEM_STATUSES, type TrackerOwners, type WorkItemStatus, type WorkItemTicketField } from '@nexgile/platform-client'
import { priorityProposal } from '../../mapping.ts'
import { productOf } from '../../products.ts'
import { sendsOf, type Known } from '../../sync/rules.ts'
import { knownAfter, labelsThere, planFor, statusesFor, titleThere, type ItemNow, type MeaningsThere, type MeantStatus, type Plan, type TicketNow } from '../rules.ts'

const status = (id: string, name: string, means: WorkItemStatus): MeantStatus => ({ id, name, means, category: means === 'done' || means === 'canceled' ? 'done' : means === 'backlog' ? 'todo' : 'doing' })
const SIMPLE = [status('1', 'To Do', 'backlog'), status('2', 'In Progress', 'in_progress'), status('3', 'Done', 'done')]
const FULL = [...SIMPLE, status('4', 'Selected', 'ready'), status('5', 'In Review', 'in_review'), status('6', 'On hold', 'blocked'), status('7', 'Rejected', 'canceled')]
const mean = (more: Partial<MeaningsThere> = {}): MeaningsThere => ({
  priority: (name) => priorityProposal(name),
  person: (id) => ({ mia: 'u-mia', bob: 'u-bob' })[id] ?? null,
  agent: (id) => id === 'nexgile',
  account: (id) => ({ 'u-mia': 'mia', 'u-bob': 'bob' })[id] ?? null,
  dropped: (name) => /won't/i.test(name),
  statuses: SIMPLE,
  chosen: {},
  forms: productOf('jira_cloud').forms,
  ...more,
})
const NOW = new Date('2026-12-23T10:00:00.000Z')
const minutesLater = (n: number) => new Date(NOW.getTime() + n * 60_000)
const TICKET: TicketNow = { statusId: '1', statusName: 'To Do', state: 'backlog', title: 'Refund', body: 'Text', leftOut: { title: false, body: false }, priority: 'Medium', assignee: null, dueDate: null, labels: [] }
const ITEM: ItemNow = { title: 'Refund', status: 'backlog', priority: 'medium', assignee: null, dueDate: null, labels: [], purpose: 'Text' }
const ALL: WorkItemTicketField[] = ['status', 'assignee', 'title', 'purpose', 'priority', 'dueDate', 'labels']
const plan = (ticket: Partial<TicketNow>, item: Partial<ItemNow>, before: Known = {}, more: Partial<MeaningsThere> = {}, now = NOW, sends = ALL) => planFor(sends, { ...TICKET, ...ticket }, { ...ITEM, ...item }, before, mean(more), now)
const steps = (p: Plan) => p.steps.map((s) => `${s.field}: ${s.from ?? '-'} > ${s.to ?? '-'}${s.putsBack ? ' (back)' : ''}`)

describe('each field', () => {
  test('both sides the same: nothing goes, and both are known', () => {
    const p = plan({}, {})
    expect([p.steps, p.edit, p.status, p.problems]).toEqual([[], {}, null, []])
    expect(p.known).toMatchObject({ title: { theirs: 'Refund', ours: 'Refund' }, status: { theirs: 'To Do', ours: 'backlog' }, labels: { theirs: null, ours: null } })
  })

  test('only the fields that are set here go', () => {
    const p = plan({}, { title: 'Refunds', dueDate: '2027-01-01', status: 'done' }, {}, {}, NOW, ['title'])
    expect(steps(p)).toEqual(['title: Refund > Refunds'])
    expect(p).toMatchObject({ edit: { title: 'Refunds' }, status: null })
    expect(plan({}, { title: 'Refunds' }, {}, {}, NOW, []).steps).toEqual([])
    // a sprint is never set from here
    expect(plan({}, {}, {}, {}, NOW, ['phase'])).toMatchObject({ steps: [], problems: [], known: {} })
  })

  test('what is empty here takes nothing away the first time, and does once both were compared', () => {
    const full: Partial<TicketNow> = { dueDate: '2027-01-01', labels: ['law'], assignee: { accountId: 'mia', name: 'Mia' } }
    const none = { purpose: '' }
    const first = plan(full, none)
    expect(first.steps).toEqual([])
    // still empty, and somebody changed it there: still theirs
    expect(plan({ ...full, dueDate: '2027-02-02' }, none, first.known).steps).toEqual([])
    const filled = plan(full, { dueDate: '2027-01-01', labels: ['Law'], assignee: { userId: 'u-mia', name: 'Mia' }, purpose: 'Text' }, first.known)
    expect(filled.steps).toEqual([])
    const p = plan(full, none, filled.known)
    expect(steps(p).toSorted()).toEqual(['assignee: Mia > -', 'dueDate: 2027-01-01 > -', 'labels: law > -', 'purpose: Text > -'])
    expect(p.edit).toEqual({ dueDate: null, labels: [], assignee: null, purpose: '' })
  })

  test('a title as Jira can hold it, and what was cut there is no difference', () => {
    expect(titleThere('a\nb\u2028c ')).toBe('a b c')
    expect(titleThere('x'.repeat(255))).toHaveLength(255)
    for (const long of ['x'.repeat(300), '😀'.repeat(200), 'é'.repeat(256), 'word '.repeat(60)]) {
      const there = titleThere(long)
      expect(there.length).toBeLessThanOrEqual(255)
      expect(there.isWellFormed() && there.endsWith('…')).toBe(true)
      expect(plan({ title: there }, { title: long }).steps).toEqual([])
    }
  })

  test('labels have no spaces there; order and case are no difference', () => {
    expect(labelsThere(['needs care', 'Needs  care', ' ', 'shop'], productOf('jira_cloud').forms)).toEqual(['Needs-care', 'shop'])
    expect(plan({ labels: ['SHOP', 'needs-care'] }, { labels: ['needs care', 'shop'] }).steps).toEqual([])
    expect(plan({ labels: ['shop'] }, { labels: ['shop', 'needs care'] }).edit).toEqual({ labels: ['shop', 'needs-care'] })
  })

  test('a text that only went through the format of Jira is no difference; one that was not copied is not written over', () => {
    expect(plan({ body: 'One\n\n*   two' }, { purpose: 'One\n\n- two' }).steps).toEqual([])
    expect(plan({ body: '', leftOut: { title: true, body: true }, title: 'SHOP-1' }, { purpose: 'Ours', title: 'Ours' })).toMatchObject({ steps: [], problems: [{ field: 'title', code: 'text_left_out' }, { field: 'purpose', code: 'text_left_out' }] })
    // it was the same once: it counts as what it was
    const { known } = plan({}, {})
    const left = { body: '', leftOut: { title: false, body: true } }
    expect(plan(left, {}, known).steps).toEqual([])
    expect(plan(left, { purpose: 'Better' }, known)).toMatchObject({ edit: { purpose: 'Better' }, steps: [{ from: null, to: 'Better', putsBack: false }] })
  })

  test('a priority of None is not sent; one that is called something else and means the same is no difference', () => {
    expect(plan({ priority: 'High' }, { priority: 'none' }).steps).toEqual([])
    expect(plan({ priority: 'Hoch' }, { priority: 'high' }).steps).toEqual([])
    expect(plan({ priority: 'P7' }, { priority: 'low' }).edit).toEqual({ priority: 'low' })
  })

  test('where a ticket can be without a priority, None goes too: not the first time, and from then on as any value', () => {
    const there: Partial<MeaningsThere> = { noPriority: true }
    const go = (ticket: string | null, item: ItemNow['priority'], before: Known = {}) => plan({ priority: ticket }, { priority: item }, before, there)
    expect(go(null, 'none').known.priority).toEqual({ theirs: null, ours: null })
    const first = go('High', 'none')
    expect([first.steps, first.edit]).toEqual([[], {}])
    // both were the same once, and somebody took it away here
    const { known } = go('High', 'high')
    expect(go('High', 'none', known)).toMatchObject({ edit: { priority: 'none' }, steps: [{ field: 'priority', from: 'High', to: null, putsBack: false }] })
    const gone = go(null, 'none', known).known
    expect(steps(go('Low', 'none', gone))).toEqual(['priority: Low > - (back)'])
    expect(steps(go(null, 'low', gone))).toEqual(['priority: - > low'])
    expect(go(null, 'none', gone).steps).toEqual([])
  })

  test('a person without an account there is a problem, and the ticket keeps its own', () => {
    expect(plan({ assignee: { accountId: 'mia', name: 'Mia' } }, { assignee: { userId: 'u-olivia', name: 'Olivia\nO.' } })).toMatchObject({ steps: [], problems: [{ field: 'assignee', code: 'no_account', value: 'Olivia O.' }] })
    expect(plan({}, { assignee: { userId: 'u-bob', name: 'Bob' } }).edit).toEqual({ assignee: 'bob' })
    // an old account of Data Center without an id
    expect(steps(plan({ assignee: { accountId: null, name: 'Old' } }, { assignee: { userId: 'u-bob', name: 'Bob' } }))).toEqual(['assignee: Old > Bob'])
  })

  test('a ticket that was given to an agent stays with it, until somebody here says who it is for (DOR-7)', () => {
    const [agent, bob, mia] = [{ accountId: 'nexgile', name: 'Nexgile' }, { userId: 'u-bob', name: 'Bob' }, { userId: 'u-mia', name: 'Mia' }]
    for (const assignee of [null, bob]) {
      // nothing is known of it yet, and it was Bob's or nobody's before
      for (const known of [{}, plan({ assignee: assignee && { accountId: 'bob', name: 'Bob' } }, { assignee }).known]) {
        const held = plan({ assignee: agent }, { assignee }, known)
        expect([held.steps, held.problems]).toEqual([[], []])
        expect(plan({ assignee: agent }, { assignee }, held.known).steps).toEqual([])
        const taken = plan({ assignee: agent }, { assignee: mia }, held.known)
        expect([steps(taken), taken.edit]).toEqual([['assignee: Nexgile > Mia'], { assignee: 'mia' }])
        // the sending did not arrive: it goes again
        expect(plan({ assignee: agent }, { assignee: mia }, { ...held.known, ...taken.sent }).edit).toEqual({ assignee: 'mia' })
      }
    }
    // an account that is no agent's is put right as before
    expect(steps(plan({ assignee: { accountId: 'eve', name: 'Eve' } }, { assignee: bob }, plan({ assignee: { accountId: 'bob', name: 'Bob' } }, { assignee: bob }).known))).toEqual(['assignee: Eve > Bob (back)'])
  })
})

describe('the status', () => {
  const goes = (state: WorkItemStatus, ticket: Partial<TicketNow>, more: Partial<MeaningsThere> = {}) => {
    const p = plan(ticket, { status: state }, {}, more)
    return p.status ? { to: p.status.wanted.map((s) => s.name), closes: p.status.closes, byResolution: p.status.byResolution } : p.problems.length > 0 ? p.problems.map((x) => x.code) : null
  }

  test('where the Jira has one for each', () => {
    const all = { statuses: FULL }
    for (const state of WORK_ITEM_STATUSES) expect(statusesFor(state, mean(all)).to.map((s) => s.means)).toEqual([state])
    expect(goes('canceled', {}, all)).toEqual({ to: ['Rejected'], closes: 'dropped', byResolution: false })
    const near = (state: WorkItemStatus) => plan({ statusId: '99', state: 'backlog' }, { status: state }, {}, all).status?.near.map((s) => s.name)
    expect(near('in_review')).toEqual(FULL.filter((s) => s.means === 'in_progress').map((s) => s.name))
    expect(near('canceled')).toEqual([])
    expect(goes('blocked', { statusId: '2', statusName: 'In Progress', state: 'in_progress' }, all)).toEqual({ to: ['On hold'], closes: null, byResolution: false })
  })

  test('where it has three: the nearest that says nothing wrong, and a ticket that is there stays', () => {
    const inProgress = { statusId: '2', statusName: 'In Progress', state: 'in_progress' } as const
    const done = { statusId: '3', statusName: 'Done', state: 'done' } as const
    expect(goes('ready', {})).toBeNull()
    expect(goes('in_review', {})).toEqual({ to: ['In Progress'], closes: null, byResolution: false })
    expect(goes('in_review', inProgress)).toBeNull()
    expect(goes('blocked', {})).toBeNull()
    expect(goes('blocked', inProgress)).toBeNull()
    expect(goes('blocked', done)).toEqual({ to: ['In Progress'], closes: null, byResolution: false })
    expect(goes('done', inProgress)).toEqual({ to: ['Done'], closes: 'built', byResolution: false })
    expect(goes('canceled', done)).toEqual({ to: ['Done'], closes: 'dropped', byResolution: true })
    // it is in Done, and its resolution says that nobody built it
    expect(goes('canceled', { ...done, state: 'canceled' })).toBeNull()
    expect(goes('done', { ...done, state: 'canceled' })).toEqual({ to: ['Done'], closes: 'built', byResolution: false })
  })

  test('a person chose one: it counts first, also for Blocked; one that is gone counts no more', () => {
    const chosen = { statuses: [...SIMPLE, status('8', 'Waiting', 'in_progress')], chosen: { blocked: '8', in_progress: '8', done: '99' } }
    expect(goes('blocked', {}, chosen)).toEqual({ to: ['Waiting'], closes: null, byResolution: false })
    expect(goes('in_progress', {}, chosen)?.valueOf()).toMatchObject({ to: ['Waiting', 'In Progress'] })
    expect(goes('done', {}, chosen)).toMatchObject({ to: ['Done'] })
    // another of the same meaning is as good
    expect(goes('in_progress', { statusId: '2', statusName: 'In Progress', state: 'in_progress' }, chosen)).toBeNull()
  })

  test('GitLab without statuses says only that an item is closed: that is right for one that is dropped, and no reason is asked for', () => {
    const [open, closed] = [status('open', 'Open', 'backlog'), status('closed', 'Closed', 'done')]
    const gitlab = { statuses: [open, closed], forms: productOf('gitlab_issues').forms }
    const at = (s: MeantStatus) => ({ statusId: s.id, statusName: s.name, state: s.means })
    expect(goes('canceled', at(open), gitlab)).toMatchObject({ to: ['Closed'], byResolution: false })
    for (const state of ['canceled', 'done'] as const) expect(goes(state, at(closed), gitlab)).toBeNull()
    expect(goes('in_progress', at(closed), gitlab)).toMatchObject({ to: ['Open'] })
    // with more to say it, "Done" is not said of what was dropped; and Jira has a resolution for it
    expect(goes('canceled', at(open), { ...gitlab, statuses: [open, status('doing', 'Doing', 'in_progress'), closed] })).toMatchObject({ byResolution: true })
    expect(goes('canceled', at(open), { statuses: [open, closed] })).toMatchObject({ byResolution: true })
  })
  test('where it knows only open and closed: open is right for everything that is not closed', () => {
    const only = { statuses: [status('open', 'Open', 'backlog'), status('completed', 'Completed', 'done'), status('not_planned', 'Not planned', 'canceled')] }
    const [open, completed] = [{ statusId: 'open', statusName: 'Open', state: 'backlog' }, { statusId: 'completed', statusName: 'Completed', state: 'done' }] as const
    for (const state of ['backlog', 'ready', 'in_progress', 'in_review', 'blocked'] as const) {
      expect(goes(state, open, only)).toBeNull()
      expect(goes(state, completed, only)).toMatchObject({ to: ['Open'], closes: null })
    }
    expect(goes('done', open, only)).toMatchObject({ to: ['Completed'], closes: 'built' })
    expect(goes('canceled', open, only)).toMatchObject({ to: ['Not planned'], closes: 'dropped', byResolution: false })
  })

  test('nothing for it at all', () => {
    expect(goes('done', {}, { statuses: [SIMPLE[0]!] })).toEqual(['no_status'])
    expect(goes('in_progress', {}, { statuses: [SIMPLE[0]!] })).toEqual(['no_status'])
  })
})

describe('what somebody changed in Jira', () => {
  const settled = (p: Plan, before: Known, ticket: Partial<TicketNow>) => knownAfter(p, before, new Set(p.steps.map((s) => s.field)), { ...TICKET, ...ticket })

  test('is put right five times in an hour, then said; a new value here, or an hour later, goes again', () => {
    let known = plan({}, {}).known
    for (let i = 0; i < TRACKER_SENDING_LIMITS.putRight; i++) {
      const p = plan({ title: 'Theirs' }, {}, known, {}, minutesLater(i * 5))
      expect(steps(p)).toEqual(['title: Theirs > Refund (back)'])
      known = settled(p, known, {})
      expect(known.title?.back).toEqual({ times: i + 1, since: NOW.toISOString() })
      expect(plan({}, {}, known, {}, minutesLater(i * 5)).steps).toEqual([])
    }
    const over = plan({ title: 'Theirs' }, {}, known, {}, minutesLater(30))
    expect(over).toMatchObject({ steps: [], problems: [{ field: 'title', code: 'changed_back', value: 'Theirs' }] })
    expect(steps(plan({ title: 'Theirs' }, { title: 'New' }, known, {}, minutesLater(30)))).toEqual(['title: Theirs > New (back)'])
    expect(steps(plan({ title: 'Theirs' }, {}, known, {}, minutesLater(61)))).toEqual(['title: Theirs > Refund (back)'])
  })

  test('a putting right that did not arrive stays one: it is said, and it is counted once', () => {
    const first = plan({ title: 'Theirs' }, {}, plan({}, {}).known)
    expect(steps(first)).toEqual(['title: Theirs > Refund (back)'])
    // Jira could not be reached, three times
    let onItsWay: Known = { ...first.known, ...first.sent }
    for (let i = 1; i <= 3; i++) {
      const p = plan({ title: 'Theirs' }, {}, onItsWay, {}, minutesLater(i))
      expect(steps(p)).toEqual(['title: Theirs > Refund (back)'])
      expect(p.sent.title?.back).toEqual({ times: 1, since: NOW.toISOString() })
      onItsWay = { ...p.known, ...p.sent }
    }
    // it had arrived all the same: nothing goes, and it counts
    expect(plan({}, {}, onItsWay, {}, minutesLater(4))).toMatchObject({ steps: [], known: { title: { back: { times: 1 } } } })
    // or it has a third value: whose that is nobody knows, and it counts
    const third = plan({ title: 'THEIRS' }, {}, onItsWay, {}, minutesLater(4))
    expect([steps(third), third.sent.title?.back?.times]).toEqual([['title: THEIRS > Refund'], 1])
    // the last one that is allowed goes also when it did not arrive at once; the next one does not
    const last = { title: { theirs: 'Refund', ours: 'Refund', back: { times: TRACKER_SENDING_LIMITS.putRight - 1, since: NOW.toISOString() } } }
    const p = plan({ title: 'Theirs' }, {}, { ...first.known, ...last }, {}, minutesLater(20))
    const lastAgain = plan({ title: 'Theirs' }, {}, { ...p.known, ...p.sent }, {}, minutesLater(21))
    expect(steps(lastAgain)).toEqual(['title: Theirs > Refund (back)'])
    const known = settled(lastAgain, p.sent, {})
    expect(plan({ title: 'Theirs' }, {}, known, {}, minutesLater(25))).toMatchObject({ steps: [], problems: [{ field: 'title', code: 'changed_back' }] })
  })

  test('a value of both sides that did not arrive at once is still said to have gone over the other one', () => {
    const first = plan({ title: 'Theirs' }, { title: 'Ours' }, plan({}, {}).known)
    expect(steps(first)).toEqual(['title: Theirs > Ours (back)'])
    const p = plan({ title: 'Theirs' }, { title: 'Ours' }, { ...first.known, ...first.sent }, {}, minutesLater(1))
    expect([steps(p), p.sent.title?.back]).toEqual([['title: Theirs > Ours (back)'], undefined])
  })

  test('is nobody\'s change while a value is on its way', () => {
    const { known } = plan({}, {})
    const p = plan({}, { title: 'New' }, known)
    // the process ended after Jira took it: the ticket has the new value already, or still the old one
    const onItsWay = { ...known, ...p.sent }
    expect(plan({ title: 'New' }, { title: 'New' }, onItsWay).steps).toEqual([])
    expect(steps(plan({}, { title: 'New' }, onItsWay))).toEqual(['title: Refund > New'])
    expect(steps(plan({ title: 'As Jira wrote it' }, { title: 'New' }, onItsWay))).toEqual(['title: As Jira wrote it > New'])
  })

  test('a value that Jira writes in its own way is known after it arrived, and is sent once', () => {
    const p = plan({}, { title: 'New' }, plan({}, {}).known)
    const known = settled(p, {}, { title: 'NEW (by a rule)' })
    expect(plan({ title: 'NEW (by a rule)' }, { title: 'New' }, known).steps).toEqual([])
  })

  test('refused: what was known before counts, so that it goes again when somebody tries', () => {
    const before = plan({}, {}).known
    const p = plan({}, { title: 'New', dueDate: '2027-01-01' }, before)
    const known = knownAfter(p, before, new Set(['title']), { ...TICKET, title: 'New' })
    expect(known).toMatchObject({ title: { theirs: 'New', ours: 'New' }, dueDate: { theirs: null, ours: null } })
    expect(steps(plan({ title: 'New' }, { title: 'New', dueDate: '2027-01-01' }, known))).toEqual(['dueDate: - > 2027-01-01'])
  })
})

test.each([[false], [true]])('10,000 made-up pairs with any owners: the ticket gets what the item says, only in the fields that are set here, and a second look finds nothing (a ticket can be without a priority: %p)', (noPriority) => {
  let seed = 1091
  const next = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x80000000)
  const pick = <T>(from: readonly T[]): T => from[Math.floor(next() * from.length)]!
  const people = [null, { accountId: 'mia', name: 'Mia' }, { accountId: 'eve', name: 'Eve' }]
  const met = new Set<string>()
  for (let i = 0; i < 10_000; i++) {
    const statuses = pick([SIMPLE, FULL])
    const m = mean({ statuses, ...(noPriority ? { noPriority } : {}) })
    const at = pick(statuses)
    const ticket: TicketNow = { ...TICKET, statusId: at.id, statusName: at.name, state: at.means, title: pick(['Refund', 'Other']), body: pick(['', 'Text', 'Theirs']), priority: pick([null, 'High', 'Low', 'P7']), assignee: pick(people), dueDate: pick([null, '2027-01-01']), labels: pick([[], ['a'], ['B', 'a']]) }
    const item: ItemNow = { title: pick(['Refund', 'Mine', 'x'.repeat(300)]), status: pick(WORK_ITEM_STATUSES), priority: pick(WORK_ITEM_PRIORITIES), assignee: pick([null, { userId: 'u-mia', name: 'Mia' }, { userId: 'u-olivia', name: 'Olivia' }]), dueDate: pick([null, '2027-02-02']), labels: pick([[], ['a b'], ['A', 'b']]), purpose: pick(['', 'Text']) }
    const owners = Object.fromEntries([...ALL, 'phase'].map((f) => [f, f === 'phase' ? 'none' : pick(['jira', 'nexgile', 'none'] as const)])) as TrackerOwners
    const sends = sendsOf(owners)
    const first = planFor(sends, ticket, item, {}, m, NOW)
    for (const p of first.problems) met.add(p.code)
    for (const field of ALL) if (!sends.includes(field)) expect([first.steps.some((s) => s.field === field), field in first.known, first.problems.some((p) => p.field === field)]).toEqual([false, false, false])
    const { edit } = first
    const to = statuses.find((s) => s.id === first.status?.wanted[0]!.id)
    const now: TicketNow = {
      ...ticket,
      ...(edit.title !== undefined ? { title: edit.title } : {}),
      ...(edit.purpose !== undefined ? { body: edit.purpose } : {}),
      ...(edit.priority !== undefined ? { priority: edit.priority === 'none' ? null : edit.priority } : {}),
      ...(edit.dueDate !== undefined ? { dueDate: edit.dueDate } : {}),
      ...(edit.labels !== undefined ? { labels: edit.labels } : {}),
      ...(edit.assignee !== undefined ? { assignee: edit.assignee === null ? null : { accountId: edit.assignee, name: edit.assignee } } : {}),
      ...(to ? { statusId: to.id, statusName: to.name, state: first.status!.closes === 'dropped' ? ('canceled' as const) : to.means } : {}),
    }
    if (sends.includes('title')) expect(now.title).toBe(titleThere(item.title))
    if (sends.includes('dueDate') && item.dueDate !== null) expect(now.dueDate).toBe(item.dueDate)
    if (sends.includes('priority') && item.priority !== 'none') expect(m.priority(now.priority!)).toBe(item.priority)
    if (sends.includes('assignee') && item.assignee?.userId === 'u-mia') expect(now.assignee?.accountId).toBe('mia')
    if (sends.includes('labels') && item.labels.length > 0) expect(now.labels.map((l) => l.toLowerCase()).toSorted()).toEqual(labelsThere(item.labels, productOf('jira_cloud').forms).map((l) => l.toLowerCase()).toSorted())
    const known = knownAfter(first, {}, new Set(first.steps.map((s) => s.field)), now)
    const second = planFor(sends, now, item, known, m, NOW)
    expect(second.steps).toEqual([])
    expect(second.problems).toEqual(first.problems)
  }
  expect([...met]).toEqual(['no_account'])
})

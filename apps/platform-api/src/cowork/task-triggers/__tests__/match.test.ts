/** AUT-2: the filters of a trigger, what of a change of a ticket or of a push counts, and the guard against loops. Without a database. */
import { describe, expect, test } from 'bun:test'
import { TASK_TRIGGER_LIMITS, TASK_TRIGGER_TYPES, TRIGGER_CATALOGUE, type TaskTrigger } from '@nexgile/platform-client'
import type { GitEvent } from '../../../modules/git/event-bus.ts'
import { contentOf, isLoop, titleFor, TEXT_MAX } from '../event.ts'
import { matchAlarm, matchMessage, matchPush, matchTicket, starts, ticketChanges, type AlarmFacts, type MessageFacts, type PushFacts, type TicketFacts } from '../match.ts'
import { eventOfPush, pushedOf } from '../push.ts'
import { taskTypesOf } from '../specs.ts'
import { changeOf, TICKET_NEWS_MS, type TicketBefore } from '../tickets-queue.ts'
import { exampleOf, lastChange } from '../try.ts'

const names = (list: ReadonlyArray<{ filter: string }>) => list.map((c) => c.filter)

describe('alarms', () => {
  const alarm: AlarmFacts = { tool: 'grafana', severity: 'Critical', service: 'checkout', environment: null, title: 'Too many errors', text: '38 of 200 requests failed.', isBack: false }
  test('no filter: every alarm; each filter for itself, without regard to capital letters', () => {
    expect(matchAlarm({ type: 'alarm' }, alarm)).toEqual({ matched: [], missed: [] })
    const checks = matchAlarm({ type: 'alarm', tools: ['sentry', 'grafana'], severities: [' critical '], services: ['checkout'], words: ['FAILED', 'nowhere'], onlyNew: true }, alarm)
    expect(checks.missed).toEqual([])
    expect(checks.matched).toEqual([{ filter: 'tools', found: ['grafana'] }, { filter: 'severities', found: ['Critical'] }, { filter: 'services', found: ['checkout'] }, { filter: 'words', found: ['FAILED'] }, { filter: 'onlyNew', found: ['new'] }])
  })
  test('one filter that misses is enough, and says what was there', () => {
    const checks = matchAlarm({ type: 'alarm', severities: ['low'], environments: ['production'], tools: ['grafana'], onlyNew: true }, { ...alarm, isBack: true })
    expect(starts(checks)).toBe(false)
    expect(checks.missed).toEqual([{ filter: 'severities', found: ['Critical'] }, { filter: 'environments', found: [] }, { filter: 'onlyNew', found: ['back'] }])
    expect(names(checks.matched)).toEqual(['tools'])
  })
  test('a severity is a word of its own: "crit" is none of "critical"', () => {
    expect(starts(matchAlarm({ type: 'alarm', severities: ['crit'] }, alarm))).toBe(false)
  })
})

describe('tickets', () => {
  const ticket: TicketFacts = { title: 'Checkout answers 500', text: 'Since this morning', type: 'Bug', status: 'In Progress', assignee: 'Mia Member', labels: ['Error', 'checkout'], added: ['Error'], isAssigned: true, from: 'To Do' }
  test('labels as Specs reads them: build-it, Build It and build_it are one; only those that were put on now', () => {
    const labeled = (labels: string[], added = ticket.added) => matchTicket({ type: 'ticket_labeled', labels }, { ...ticket, added })
    expect(labeled(['error']).matched).toEqual([{ filter: 'labels', found: ['Error'] }])
    expect(starts(labeled(['checkout']))).toBe(false)
    for (const label of ['build-it', 'Build It', 'build_it']) expect(starts(labeled(['Build it'], [label]))).toBe(true)
  })
  test('people, statuses, types and words', () => {
    expect(starts(matchTicket({ type: 'ticket_assigned' }, ticket))).toBe(true)
    expect(starts(matchTicket({ type: 'ticket_assigned', people: ['mia member'] }, ticket))).toBe(true)
    expect(matchTicket({ type: 'ticket_assigned', people: ['Mia'] }, ticket).missed).toEqual([{ filter: 'people', found: ['Mia Member'] }])
    expect(starts(matchTicket({ type: 'ticket_status', to: ['in progress'], from: ['to do'], types: ['BUG'], words: ['morning'] }, ticket))).toBe(true)
    expect(names(matchTicket({ type: 'ticket_status', to: ['Done'], from: ['Done'], types: ['Story'], words: ['x'] }, ticket).missed)).toEqual(['to', 'from', 'types', 'words'])
  })
  test('which triggers one change can be for', () => {
    expect(ticketChanges(ticket)).toEqual(['ticket_labeled', 'ticket_assigned', 'ticket_status'])
    expect(ticketChanges({ added: [], isAssigned: false, from: null })).toEqual([])
  })

  const now = Date.parse('2026-12-31T12:00:00Z')
  const row = (facts: Record<string, unknown>, more: { status?: string; created_on?: string; changed_on?: string } = {}) => ({ status: 'To Do', facts, created_on: '2026-12-01T00:00:00Z', changed_on: '2026-12-31T11:59:00Z', ...more })
  const before: TicketBefore = { status: 'To Do', labels: ['checkout'], person: 'id:m' }
  test('what of a ticket changed: a label more, another person by id, another status', () => {
    expect(changeOf('t', before, row({ labels: ['checkout'], assignee: 'Mia', assigneeId: 'm' }), now)).toBeNull()
    expect(changeOf('t', before, row({ labels: ['Checkout', 'error'], assignee: 'Another name', assigneeId: 'm' }), now)).toMatchObject({ added: ['error'], isAssigned: false, status: null })
    expect(changeOf('t', before, row({ labels: [], assignee: 'Mia', assigneeId: 'm' }), now)).toBeNull()
    expect(changeOf('t', before, row({ labels: ['checkout'], assignee: 'Eddie', assigneeId: 'e' }), now)).toMatchObject({ added: [], isAssigned: true })
    expect(changeOf('t', before, row({ labels: ['checkout'], assignee: null, assigneeId: null }), now)).toBeNull()
    expect(changeOf('t', before, row({ labels: ['checkout'], assigneeId: 'm', assignee: 'Mia' }, { status: 'Done' }), now)).toMatchObject({ status: { from: 'To Do', to: 'Done' } })
    // a tracker without ids knows people by their name
    expect(changeOf('t', { ...before, person: 'Mia' }, row({ labels: ['checkout'], assignee: 'Eddie' }), now)).toMatchObject({ isAssigned: true })
  })
  test('news is at most a day old, and a ticket that is new here must be new there', () => {
    const labels = { labels: ['checkout', 'error'] }
    const old = new Date(now - TICKET_NEWS_MS - 1).toISOString()
    expect(changeOf('t', before, row(labels, { changed_on: old }), now)).toBeNull()
    expect(changeOf('t', null, row(labels), now)).toBeNull()
    expect(changeOf('t', null, row(labels, { created_on: new Date(now - 60_000).toISOString() }), now)).toMatchObject({ added: ['checkout', 'error'], status: null })
  })
  test('odd facts are none', () => {
    expect(changeOf('t', { status: 'To Do', labels: [], person: null }, row({ labels: 'error', assignee: 7, assigneeId: {} }), now)).toBeNull()
  })
  test('the newest change that "Try" can still see', () => {
    const it = { id: 't', key: 'A-1', title: 'x', text: '', type: 'Bug', status: 'Done', facts: { labels: ['a'], assignee: 'Mia' } as Record<string, unknown>, changedOn: new Date(now), history: [{ at: '2026-12-31T10:00:00Z', what: 'type', from: 'A', to: 'B' }, { at: '2026-12-31T09:00:00Z', what: 'status', from: 'To Do', to: 'Done' }] as unknown }
    expect(lastChange('ticket_labeled', it)).toMatchObject({ added: ['a'], at: now })
    expect(lastChange('ticket_assigned', it)).toMatchObject({ isAssigned: true })
    expect(lastChange('ticket_status', it)).toMatchObject({ status: { from: 'To Do', to: 'Done' }, at: Date.parse('2026-12-31T09:00:00Z') })
    for (const type of ['ticket_labeled', 'ticket_assigned', 'ticket_status'] as const) expect(lastChange(type, { ...it, facts: {}, history: 'none' })).toBeNull()
  })
})

describe('pushes', () => {
  const push = (more: Partial<PushFacts> = {}): PushFacts => ({ name: 'main', defaultBranch: 'main', ofRelease: false, isNew: false, isLinked: null, ...more })
  test('the default branch without any, those that match, and the branches of releases when they are not new', () => {
    expect(matchPush({ branches: [] }, push())).toEqual({ matched: [{ filter: 'branches', found: ['main'] }], missed: [] })
    expect(matchPush({ branches: [] }, push({ name: 'x' })).missed).toEqual([{ filter: 'branches', found: ['x'] }])
    expect(starts(matchPush({ branches: ['release/*'] }, push({ name: 'release/5' })))).toBe(true)
    const releases = { branches: [], releaseBranches: { ofReleases: true, patterns: ['hotfix/*'] } }
    expect(matchPush(releases, push({ name: 'v5', ofRelease: true })).matched).toEqual([{ filter: 'releaseBranches', found: ['v5'] }])
    expect(starts(matchPush(releases, push({ name: 'hotfix/a' })))).toBe(true)
    expect(starts(matchPush(releases, push({ name: 'hotfix/a', isNew: true })))).toBe(false)
  })
  test('linked files: not one is a miss, nobody knows is none', () => {
    expect(names(matchPush({ branches: [], linkedFilesOnly: true }, push({ isLinked: false })).missed)).toEqual(['linkedFilesOnly'])
    expect(starts(matchPush({ branches: [], linkedFilesOnly: true }, push({ isLinked: null })))).toBe(true)
    expect(starts(matchPush({ branches: [], linkedFilesOnly: true }, push({ isLinked: true })))).toBe(true)
  })
  const event = (more: Partial<NonNullable<GitEvent['push']>> = {}, payload: unknown = {}): GitEvent => ({
    provider: 'github', orgId: 'o', repositoryId: 'r', event: 'push', action: null, deliveryId: 'd', payload,
    push: { branch: 'main', tag: null, change: 'updated', forced: null, before: 'a'.repeat(40), after: 'b'.repeat(40), defaultBranch: 'main', files: ['a'], complete: false, ...more },
  })
  test('what is no push: a tag, a branch that is gone, one that is read again, the branches of our threads, a repository that nobody knows', () => {
    expect(pushedOf(event())).toMatchObject({ branch: 'main', files: null, some: ['a'], isByProgram: false })
    for (const more of [{ branch: null, tag: 'v1' }, { change: 'deleted' as const }, { again: true as const }, { branch: 'nexgile/thread-x' }]) expect(pushedOf(event(more))).toBeNull()
    expect(pushedOf({ ...event(), repositoryId: null })).toBeNull()
    expect(pushedOf(event({}, { sender: { type: 'Bot' } }))!.isByProgram).toBe(true)
  })
  test('a push to the main branch by a person is another thing each time; the others count for their branch', () => {
    const repository = { fullName: 'acme/shop', provider: 'github', htmlUrl: 'https://github.example/acme/shop', defaultBranch: 'main' } as const
    const of = (more: Parameters<typeof event>[0], payload?: unknown) => eventOfPush(pushedOf(event(more, payload))!, repository, Array.from({ length: 205 }, (_, i) => `f${i}`))
    expect(of({}).subject).toBeNull()
    expect(of({}, { sender: { type: 'Bot' } }).subject).toBe('push:r:main')
    expect(of({ branch: 'x' }).subject).toBe('push:r:x')
    expect(of({}).fields).toMatchObject({ moreFiles: 5, link: expect.stringContaining('/compare/') })
  })
})

describe('what a run gets, and no loops', () => {
  test('the kind, what happened in words, what has something in it; keys hidden, texts cut', () => {
    const { value } = contentOf({ type: 'ticket_labeled', fields: { key: 'A-1', assignee: null, priority: '', text: `password=hunter2hunter2 ${'x'.repeat(TEXT_MAX)}` } }) as { value: Record<string, string> }
    expect(Object.keys(value)).toEqual(['trigger', 'happened', 'key', 'text'])
    expect(value).toMatchObject({ trigger: 'ticket_labeled', happened: TRIGGER_CATALOGUE.ticket_labeled.words })
    expect(value.text!.length).toBeLessThanOrEqual(TEXT_MAX + 100)
    expect(value.text).not.toContain('hunter2')
  })
  test('a title is one line', () => {
    expect(titleFor('  A\n b\0c \u{d800}')).toBe('A bc \u{fffd}')
    expect(titleFor(' \n ')).toBeNull()
  })
  const task = { workspaceId: 'w', taskId: 't' }
  test('its own run, a long chain, or the same thing ten times within the hour', () => {
    expect(isLoop({ by: null, chainDepth: 2 }, task, 9)).toBe(false)
    expect(isLoop({ by: { ...task }, chainDepth: 1 }, task, 0)).toBe(true)
    expect(isLoop({ by: { ...task, taskId: 'other' }, chainDepth: 1 }, task, 0)).toBe(false)
    expect(isLoop({ by: { ...task, workspaceId: 'other' }, chainDepth: 1 }, task, 0)).toBe(false)
    expect(isLoop({ by: null, chainDepth: TASK_TRIGGER_LIMITS.chain }, task, 0)).toBe(true)
    expect(isLoop({ by: null, chainDepth: 0 }, task, TASK_TRIGGER_LIMITS.sameInAnHour)).toBe(true)
  })
})

describe('messages in a channel', () => {
  const message: MessageFacts = { text: 'The Checkout is broken again', program: null, isReply: false, mark: null }
  const said = (trigger: Omit<Parameters<typeof matchMessage>[0] & { type: 'chat_message' }, 'type'>, more: Partial<MessageFacts> = {}) => matchMessage({ type: 'chat_message', ...trigger }, { ...message, ...more })

  test('one of the words is enough, without regard to capital letters, and it is told which', () => {
    expect(said({ words: ['checkout', 'BROKEN', 'cart'] })).toEqual({ matched: [{ filter: 'words', found: ['checkout', 'BROKEN'] }], missed: [] })
    expect(said({ words: ['cart'] })).toEqual({ matched: [], missed: [{ filter: 'words', found: [message.text] }] })
  })
  test('programs and answers count only where the trigger says so, and are named only when they matter', () => {
    const words = ['broken']
    expect(said({ words, programs: true, replies: true }).matched.map((one) => one.filter)).toEqual(['words'])
    expect(said({ words }, { program: 'Shop errors' }).missed).toEqual([{ filter: 'programs', found: ['Shop errors'] }])
    expect(said({ words, programs: true }, { program: 'Shop errors' }).matched).toContainEqual({ filter: 'programs', found: ['Shop errors'] })
    expect(starts(said({ words }, { isReply: true }))).toBe(false)
    expect(starts(said({ words, replies: true }, { isReply: true }))).toBe(true)
  })
  test('a sign: one of those that are named, and the words too where there are some; who wrote it does not matter', () => {
    const marked = (more: { marks: string[]; words?: string[] }, mark: string) => matchMessage({ type: 'chat_marked', ...more }, { ...message, mark, program: 'Shop errors', isReply: true })
    expect(marked({ marks: ['bug', 'eyes'] }, 'eyes')).toEqual({ matched: [{ filter: 'marks', found: ['eyes'] }], missed: [] })
    expect(starts(marked({ marks: ['bug'] }, 'bugs'))).toBe(false)
    expect(starts(marked({ marks: ['bug'], words: ['cart'] }, 'bug'))).toBe(false)
    expect(starts(marked({ marks: ['bug'], words: ['cart', 'checkout'] }, 'bug'))).toBe(true)
  })
})

describe('the made-up event of "Try"', () => {
  test('has the first value of each filter where the event has a field for it', () => {
    expect(exampleOf({ type: 'alarm', projectId: 'p', severities: ['page', 'low'], services: ['pay'] })).toMatchObject({ severity: 'page', service: 'pay', environment: 'production' })
    expect(exampleOf({ type: 'work_item_created', projectId: 'p', labels: ['late'] } as TaskTrigger)).toMatchObject({ labels: 'late' })
    expect(exampleOf({ type: 'code_push', repositoryId: 'r', branches: ['release/*'] } as TaskTrigger)).toMatchObject({ branch: 'main' })
    expect(exampleOf({ type: 'ticket_status', trackerId: 't', to: ['Closed'], from: ['Open'] })).toMatchObject({ status: 'Closed', statusBefore: 'Open' })
    expect(exampleOf({ type: 'chat_marked', roomId: 'r', marks: ['bug'] })).toMatchObject({ mark: 'bug' })
    // the catalogue itself stays as it is
    expect(TRIGGER_CATALOGUE.alarm.example.severity).toBe('critical')
  })
})

test('the verbs of the activity are told as types of the catalogue only', () => {
  expect(taskTypesOf('specs.spec.created')).toEqual(['document_created'])
  expect(taskTypesOf('specs.comment.created')).toEqual([])
  for (const type of taskTypesOf('specs.work_item.updated')) expect(TASK_TRIGGER_TYPES).toContain(type)
})

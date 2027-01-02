/**
 * THR-23 (#164): the rules around the app's life: which threads Resume carries on, what they and
 * the coordinator are told, and which notifications a change to a project sends.
 */

import { describe, expect, it } from 'bun:test'
import {
  allNotificationsOff,
  stoppedNoteText,
  appClosedThreads,
  noticeSnapshot,
  notificationsAllOff,
  projectNotices,
  reminderNotice,
  resumable,
  resumeRefusal,
  resumeText, unreadAtStop,
  RUNNING_ELSEWHERE_REFUSAL,
  waitsOver,
  type NoticeView,
} from '../lifecycle.ts'
import { DEFAULT_PROJECT_NOTIFICATIONS } from '../project-settings.ts'
import { threadStateLabelKey } from '../waits.ts'
import { threadSteps } from '../pane.ts'
import type { ProjectChatEntry, ThreadRecord, ThreadReport } from '../types.ts'

const AT = '2026-11-11T10:00:00.000Z'
const base = (over: Partial<ThreadRecord> = {}): ThreadRecord => ({
  id: 't1', title: 'Fix login', task: 'x', createdAt: AT, folder: '/w', isolation: 'folder', waitsFor: [], doneWhen: [], labels: [], sessionId: 's1', ...over,
})
const report = (outcome: ThreadReport['outcome']): ThreadReport => ({ outcome, summary: 'ok', asked: '', did: '', assumed: [], couldNotReach: [], doneWhen: [] })

describe('Resume', () => {
  it('carries on a thread the app closing, Pause or Archive stopped, and no other', () => {
    const closed = base({ stopped: { reason: 'app_closed', at: AT } })
    expect(resumable(closed)).toBe(true)
    expect(resumable(base({ stopped: { reason: 'paused', at: AT } }))).toBe(true)
    expect(resumable(base({ stopped: { reason: 'archived', at: AT } }))).toBe(true)
    expect(resumable(base({ stopped: { reason: 'person', at: AT } }))).toBe(false)
    expect(resumable({ ...closed, running: true })).toBe(false)
    expect(resumable({ ...closed, resolvedAt: AT })).toBe(false)
    expect(resumable({ ...closed, sessionId: undefined })).toBe(false)
    expect(appClosedThreads([closed, base({ id: 't2', stopped: { reason: 'paused', at: AT } })]).map(t => t.id)).toEqual(['t1'])
  })

  it('tells it again what it may not have read, and only that', () => {
    const said = (type: string, content: string) => ({ type, content })
    expect(unreadAtStop([])).toEqual([])
    expect(unreadAtStop([said('user', 'Do it'), said('assistant', 'Yes'), said('user', 'And blue. '), said('user', 'Or red.')])).toEqual(['And blue.', 'Or red.'])
    // The agent began with them
    for (const type of ['assistant', 'tool', 'plan']) expect(unreadAtStop([said('user', 'Do it'), said(type, 'x')])).toEqual([])
    // What the thread hears in another way: the chat's own line, and the notes that go with the resume
    expect(unreadAtStop([said('user', 'Do it'), { ...said('user', 'In the line.'), isQueued: true }])).toEqual(['Do it'])
    expect(unreadAtStop([said('user', 'Do it'), said('user', 'Also the docs.')], ['Eddie wrote: Also the docs.'])).toEqual(['Do it'])
    // A line of the app is no answer, and an earlier resume no words
    expect(unreadAtStop([said('user', 'Do it'), said('status', 'Stopped'), said('user', resumeText('app_closed', { automatic: true })), said('info', 'x')])).toEqual(['Do it'])
    expect(resumeText('app_closed', { unread: ['And blue.', 'Or red.'] })).toEndWith('They were:\n\nAnd blue.\n\nOr red.')
    expect(resumeText('app_closed', { unread: [] })).toBe(resumeText('app_closed'))
  })

  it('says where it stopped, labels it, and tells the coordinator quietly', () => {
    expect(resumeText('app_closed')).toContain('The app closed while you were working')
    expect(resumeText('paused')).toContain('The project was paused')
    expect(resumeText('archived')).toContain('archived')
    expect(resumeText('app_closed')).toContain('Carry on from where you stopped')
    // RUN-08: the cloud runner's own resume says so, not that the person reopened it
    expect(resumeText('app_closed', { automatic: true })).toStartWith('The cloud runner stopped while you were working')
    expect(resumeText('app_closed', { automatic: true })).toContain('Carry on from where you stopped')
    expect(resumeText('paused', { automatic: true })).toStartWith('The project was paused')
    expect(threadStateLabelKey(base({ stopped: { reason: 'app_closed', at: AT } }))).toBe('threads.state.stoppedAppClosed')
    expect(threadStateLabelKey(base({ stopped: { reason: 'paused', at: AT } }))).toBe('threads.state.stoppedPaused')
    expect(threadStateLabelKey(base({ stopped: { reason: 'archived', at: AT } }))).toBe('threads.state.stoppedArchived')
    // The pane shows it as the app's message, not the person's.
    const steps = threadSteps([{ id: 'a', role: 'user', content: 'Do it', timestamp: 1 }, { id: 'b', role: 'user', content: resumeText('app_closed'), timestamp: 2 }, { id: 'c', role: 'user', content: resumeText('app_closed', { automatic: true }), timestamp: 3 }]).steps
    expect(steps.map(s => s.kind)).toEqual(['task', 'project', 'project'])
    const note = stoppedNoteText([{ id: 't1', title: 'Fix login' }])
    expect(note).toContain('"Fix login" (id t1)')
    expect(note).toContain('Do not start or message them')
    expect(stoppedNoteText([{ id: 't1', title: 'Fix login' }], 'archived')).toStartWith('Stopped when the person archived the project, before reporting: "Fix login" (id t1).')
  })

  it('is refused while the project is archived, paused, or runs in another window', () => {
    expect(resumeRefusal({ archived: true, paused: true })).toContain('archived')
    expect(resumeRefusal({ paused: true })).toContain('paused')
    expect(resumeRefusal({ runningElsewhere: true })).toBe(RUNNING_ELSEWHERE_REFUSAL)
    expect(resumeRefusal({})).toBeNull()
  })
})

describe('notifications', () => {
  const away: NoticeView = { focused: false, onScreen: false }
  const looking: NoticeView = { focused: true, onScreen: true }
  const elsewhere: NoticeView = { focused: true, onScreen: false }
  const notices = (before: ThreadRecord[], after: ThreadRecord[], view: NoticeView, chat: ProjectChatEntry[] = [], settings = DEFAULT_PROJECT_NOTIFICATIONS, chatBefore: ProjectChatEntry[] = []) =>
    projectNotices(noticeSnapshot(before, chatBefore), noticeSnapshot(after, chat), chat, settings, view)
  const working = base({ running: true })

  it('the first look tells nothing', () => {
    expect(projectNotices(undefined, noticeSnapshot([base({ needsYou: true })], []), [], DEFAULT_PROJECT_NOTIFICATIONS, away)).toEqual([])
  })

  it('EVR-1: a thread that waited and does not any more, however that came', () => {
    const over = (before: ThreadRecord[] | undefined, after: ThreadRecord[]) => waitsOver(before && noticeSnapshot(before, []), noticeSnapshot(after, []))
    const asks = base({ running: true, needsYou: true, asks: [{ id: 'a1', kind: 'bash', command: 'npm test', at: AT } as never] })
    const asked = base({ lastReport: { at: AT, report: { ...report('blocked'), question: { text: 'Yes?', suggestions: ['Yes', 'No'] } } } })
    // allowed, answered, resolved, deleted
    expect(over([asks], [working])).toEqual(['t1'])
    expect(over([asked], [{ ...asked, running: true }])).toEqual(['t1'])
    expect(over([asked], [{ ...asked, personSaid: [{ text: 'Yes', at: '2026-11-11T10:05:00.000Z' }] }])).toEqual(['t1'])
    expect(over([asks], [{ ...asks, resolvedAt: AT }])).toEqual(['t1'])
    expect(over([asks], [])).toEqual(['t1'])
    // it still waits, also for something else; or it never did
    expect(over([asks], [asks])).toEqual([])
    expect(over([asks], [{ ...asks, asks: [{ id: 'a2', kind: 'bash', command: 'npm run build', at: AT } as never] }])).toEqual([])
    expect(over([working], [base({ lastReport: { at: AT, report: report('finished') } })])).toEqual([])
    expect(over([working], [asks])).toEqual([])
    // the first look says nothing, and only the thread that changed is named
    expect(over(undefined, [working])).toEqual([])
    expect(over([asks, { ...asks, id: 't2' }], [working, { ...asks, id: 't2' }])).toEqual(['t1'])
  })

  it('a thread that needs the person or hit an error, unless its project is on screen', () => {
    const asks = base({ running: true, asks: [{ id: 'a1', kind: 'bash', command: 'npm test', at: AT } as never] })
    expect(notices([working], [asks], away).map(n => [n.kind, n.english])).toEqual([['needs_you', '"Fix login" needs your input']])
    expect(notices([working], [asks], looking)).toEqual([])
    expect(notices([working], [asks], elsewhere).map(n => n.kind)).toEqual(['needs_you'])
    const failed = base({ lastReport: { at: AT, report: report('failed') } })
    expect(notices([working], [failed], away).map(n => [n.kind, n.key])).toEqual([['error', 'threads.notify.error']])
    // Nothing new: nothing told again.
    expect(notices([asks], [asks], away)).toEqual([])
  })

  it('#2305: an account that has to be repaired is told once, however many threads wait for it', () => {
    const waits = (id: string, trouble: 'account' | 'away' | 'limit') => base({ id, title: `Task ${id}`, running: true, retry: { kind: 'provider_limit', trouble, attempt: 1, since: AT, until: AT } })
    const told = (before: ThreadRecord[], after: ThreadRecord[], view = away) => notices(before, after, view).map(n => [n.kind, n.key, n.threadId])
    const t2 = base({ id: 't2', running: true })
    expect(told([working, t2], [waits('t1', 'account'), waits('t2', 'account')])).toEqual([['needs_you', 'threads.notify.repair', 't1']])
    expect(notices([working], [waits('t1', 'account')], away)[0]!.english).toBe('"Task t1" waits: the AI provider refuses the key or the account')
    // another thread, or another try, of the same trouble says nothing more; a new trouble after the repair does
    expect(told([waits('t1', 'account'), t2], [waits('t1', 'account'), waits('t2', 'account')])).toEqual([])
    expect(told([waits('t1', 'account')], [working])).toEqual([])
    expect(told([working], [waits('t1', 'account')], looking)).toEqual([])
    // nobody has to do anything about these
    expect(told([working], [waits('t1', 'away')])).toEqual([])
    expect(told([working], [waits('t1', 'limit')])).toEqual([])
  })

  it('THR-22: a report that puts a question to the person needs them, each new question once', () => {
    const question = { text: 'Which database?', suggestions: ['Postgres', 'SQLite'] }
    const asked = base({ lastReport: { at: AT, report: { ...report('blocked'), question } } })
    expect(notices([working], [asked], away).map(n => [n.kind, n.english])).toEqual([['needs_you', '"Fix login" needs your input']])
    expect(notices([working], [asked], looking)).toEqual([])
    expect(notices([asked], [asked], away)).toEqual([])
    const again = base({ lastReport: { at: '2026-11-30T10:00:00.000Z', report: { ...report('blocked'), question: { text: 'Which port?', suggestions: [] } } } })
    expect(notices([asked], [again], away).map(n => n.kind)).toEqual(['needs_you'])
    expect(notices([working], [asked], away, [], { ...DEFAULT_PROJECT_NOTIFICATIONS, needsYou: false })).toEqual([])
  })

  it("THR-20: a scheduled run that found nothing new is kept, but no one is told", () => {
    const scheduled = { taskId: 'task1', name: 'Audit', trigger: 'schedule' as const }
    const quiet = base({ scheduled, lastReport: { at: AT, report: { ...report('finished'), nothingNew: true } } })
    const always = { ...DEFAULT_PROJECT_NOTIFICATIONS, finished: 'always' as const, threadTurns: true }
    expect(notices([working], [quiet], away, [], always)).toEqual([])
    const found = base({ scheduled, lastReport: { at: AT, report: report('finished') } })
    expect(notices([working], [found], away, [], always).map(n => n.kind)).toEqual(['finished'])
  })

  it('a finished task: in the background by default, always, or never', () => {
    const done = base({ lastReport: { at: AT, report: report('finished') } })
    expect(notices([working], [done], away).map(n => n.kind)).toEqual(['finished'])
    expect(notices([working], [done], elsewhere)).toEqual([])
    expect(notices([working], [done], looking, [], { ...DEFAULT_PROJECT_NOTIFICATIONS, finished: 'always' }).map(n => n.kind)).toEqual(['finished'])
    expect(notices([working], [done], away, [], { ...DEFAULT_PROJECT_NOTIFICATIONS, finished: 'never' })).toEqual([])
    // Each time a thread finishes a turn: told when its task-finished notice is not.
    expect(notices([working], [done], elsewhere, [], { ...DEFAULT_PROJECT_NOTIFICATIONS, threadTurns: true }).map(n => n.kind)).toEqual(['turn'])
    const stopped = base({ lastReport: { at: AT, report: report('stopped') }, stopped: { reason: 'coordinator', at: AT } })
    expect(notices([working], [stopped], away, [], { ...DEFAULT_PROJECT_NOTIFICATIONS, threadTurns: true }).map(n => n.kind)).toEqual(['turn'])
  })

  it('the coordinator\'s new posts, cut, unless switched off', () => {
    const post: ProjectChatEntry = { id: 'm1', at: AT, kind: 'coordinator_message', text: `Started two threads. ${'x'.repeat(300)}` }
    const told = notices([], [], away, [post])
    expect(told.map(n => n.kind)).toEqual(['coordinator'])
    expect(told[0]!.detail!.length).toBeLessThanOrEqual(140)
    expect(notices([], [], away, [post], DEFAULT_PROJECT_NOTIFICATIONS, [post])).toEqual([])
    expect(notices([], [], away, [post], { ...DEFAULT_PROJECT_NOTIFICATIONS, coordinatorPosts: false })).toEqual([])
  })

  it('Turn all off turns every one off', () => {
    const off = notificationsAllOff(DEFAULT_PROJECT_NOTIFICATIONS)
    expect(allNotificationsOff(off)).toBe(true)
    expect(allNotificationsOff(DEFAULT_PROJECT_NOTIFICATIONS)).toBe(false)
    const done = base({ lastReport: { at: AT, report: report('failed') } })
    expect(notices([working], [done], away, [{ id: 'm', at: AT, kind: 'coordinator_message', text: 'hi' }], off)).toEqual([])
  })

  it('raises a waiting thread again with how long it waited', () => {
    expect(reminderNotice('t1', 'Fix login', 15)).toMatchObject({ kind: 'reminder', english: '"Fix login" has waited on you for 15 minutes', values: { minutes: '15' } })
  })
})

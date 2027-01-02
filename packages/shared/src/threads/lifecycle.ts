/**
 * THR-23 (issue #164): what happens to a project's threads around the app: resuming the threads
 * that stopped when the app closed (or when the project was paused or archived), one window
 * running a project while the others show it read-only, and the notifications a project sends
 * (Project settings > Notifications).
 *
 * Pure and browser-safe: the project chat's "stopped when the app closed" line and the server's
 * notifier read the same rules.
 */

import type { ProjectNotifications } from './project-settings.ts'
import { needsYouKeys } from './overview.ts'
import { threadState, type ThreadState, waitsForRepair } from './state.ts'
import type { ProjectChatEntry, ThreadRecord, ThreadStopReason } from './types.ts'

// ─── Resume ─────────────────────────────────────────────────────────────────

/** The stops a thread carries on from with **Resume**: the app closed, the project was paused or archived, a set of rules did not allow it (CTL-6). */
export const RESUMABLE_STOPS: readonly ThreadStopReason[] = ['app_closed', 'paused', 'archived', 'rules']

type ResumeFields = Pick<ThreadRecord, 'resolvedAt' | 'running' | 'sessionId' | 'stopped'>

/** Whether **Resume** carries the thread on: it started, is not working or resolved, and one of `RESUMABLE_STOPS` stopped it. */
export function resumable(thread: ResumeFields): boolean {
  return !thread.resolvedAt && !thread.running && !!thread.sessionId && !!thread.stopped && RESUMABLE_STOPS.includes(thread.stopped.reason)
}

/** The threads that stopped when the app closed and wait for **Resume** (the line above the project chat). */
export function appClosedThreads<T extends ResumeFields>(threads: readonly T[]): T[] {
  return threads.filter(th => resumable(th) && th.stopped?.reason === 'app_closed')
}

/** How a resumed thread's message begins, by why it stopped (the pane shows it as the app's, not the person's). */
export const RESUME_TEXT_STARTS = {
  paused: 'The project was paused while you were working, and the person resumed it.',
  archived: 'The project was archived while you were working, and the person brought it back.',
  app_closed: 'The app closed while you were working, before you reported, and the person reopened it.',
  /** CTL-6: it goes on by itself once the rules leave room, or when somebody resumes it. */
  rules: 'A set of rules of the organisation stopped you while you were working: it allows no more threads at the same time, or not what you worked with. Now you may go on.',
  /** RUN-08: the cloud runner resumed it by itself after a stop (idle, a deploy, a node failure) cut it off. */
  runner_restarted: 'The cloud runner stopped while you were working, before you reported, and started again by itself.',
} as const

/** It had asked somebody something when it stopped. */
const RESUME_WAITED = 'When you were stopped, you had asked the person something and waited. No answer came: nothing was allowed and nothing was decided. If you still need it, ask again.'

/** What an agent does in a chat; a line of the app about a stop is none of it. */
const ANSWERS: ReadonlySet<string> = new Set(['assistant', 'tool', 'plan'])

/**
 * The words at the end of a chat that nothing followed: the stop may have come before the agent read them. Not those that it hears anyway: a
 * message in the line of the chat, which the chat sends itself, and what stands in `notes` already.
 */
export function unreadAtStop(messages: ReadonlyArray<{ type?: string; content?: string; isQueued?: boolean }>, notes: readonly string[] = []): string[] {
  const words = messages.slice(messages.findLastIndex(message => ANSWERS.has(message.type ?? '')) + 1).flatMap(message => (message.type === 'user' && !message.isQueued ? [message.content?.trim() ?? ''] : []))
  // An earlier resume that was cut off too is not worth telling again
  return words.filter(text => text && !notes.some(note => note.includes(text)) && !Object.values(RESUME_TEXT_STARTS).some(start => text.startsWith(start)))
}

/**
 * What a resumed thread is told: where it stopped and that it carries on from there. `automatic`: the cloud runner
 * resumed it by itself (RUN-08), not the person. `unread`: `unreadAtStop`.
 */
export function resumeText(reason: ThreadStopReason | undefined, options: { automatic?: boolean; unread?: readonly string[]; waited?: boolean } = {}): string {
  const why = reason === 'paused' || reason === 'archived' || reason === 'rules' ? RESUME_TEXT_STARTS[reason]
    : options.automatic ? RESUME_TEXT_STARTS.runner_restarted
    : RESUME_TEXT_STARTS.app_closed
  return [
    why,
    'Carry on from where you stopped: check what you had already done (your messages above, the files and their git status), finish the task, and report as before.',
    ...(options.waited ? [RESUME_WAITED] : []),
    ...(options.unread?.length ? ['The last words in this chat may not have reached you before the stop. They were:', '', options.unread.join('\n\n')] : []),
  ].join('\n')
}

/**
 * What the coordinator reads at its next turn about threads the app's closing, Pause or Archive
 * stopped. It is told quietly: no turn starts for it (the person paused or archived the project
 * themselves and has **Resume** on each card), and it does not start a request on its own for them.
 */
export function stoppedNoteText(threads: ReadonlyArray<Pick<ThreadRecord, 'id' | 'title'>>, reason: ThreadStopReason = 'app_closed'): string {
  const names = threads.map(th => `"${th.title}" (id ${th.id})`).join(', ')
  return [
    `Stopped when ${reason === 'paused' || reason === 'archived' ? `the person ${reason} the project` : 'Nexgile Code stopped'}, before reporting: ${names}.`,
    'The person resumes them with Resume in the project chat, or by writing to them. Do not start or message them for this on your own.',
  ].join('\n')
}

/** Why **Resume** does nothing now, or null when it may run. */
export function resumeRefusal(project: { paused?: boolean; archived?: boolean; runningElsewhere?: boolean }): string | null {
  if (project.archived) return 'The workstream is archived. Unarchive it to resume its threads.'
  if (project.paused) return 'The workstream is paused. Resume the workstream first.'
  if (project.runningElsewhere) return RUNNING_ELSEWHERE_REFUSAL
  return null
}

// ─── Several windows ────────────────────────────────────────────────────────

/** Why this window may not change a project another window runs. */
export const RUNNING_ELSEWHERE_REFUSAL = 'This project is running in another window. Use that window, or close it to run the project here.'

// ─── Notifications ──────────────────────────────────────────────────────────

/** What a notification is about. */
export type ThreadNoticeKind = 'needs_you' | 'error' | 'coordinator' | 'turn' | 'finished' | 'reminder'

/** One notification to show: its kind, its words' i18n key and values, and what it is about. */
export interface ThreadNotice {
  kind: ThreadNoticeKind
  /** i18n key of the line (`threads.notify.*`); the title is the project's name. */
  key: string
  values: Record<string, string>
  /** The English line, for hosts with no translations loaded. */
  english: string
  threadId?: string
  /** A coordinator post: its words, cut. */
  detail?: string
}

/** Where the person is: the app in front (`focused`), and this project's page on screen in a focused window (`onScreen`). */
export interface NoticeView {
  focused: boolean
  onScreen: boolean
}

/** **Turn all off**: every switch off and finished threads never. */
export function notificationsAllOff(settings: ProjectNotifications): ProjectNotifications {
  return { ...settings, needsYou: false, coordinatorPosts: false, threadTurns: false, finished: 'never' }
}

/** Whether every notification is off. */
export function allNotificationsOff(settings: ProjectNotifications): boolean {
  return !settings.needsYou && !settings.coordinatorPosts && !settings.threadTurns && settings.finished === 'never'
}

/** What the notifier remembers of a project between two looks. */
export interface NoticeSnapshot {
  /** `quiet`: its last report is a scheduled run's Nothing new (THR-20), which no one is told about. `repair`: it waits for a key or an account (#2305). */
  threads: Record<string, { title: string; state: ThreadState; reportAt?: string; keys: string[]; quiet?: true; repair?: true }>
  /** The coordinator's posts seen so far. */
  posts: string[]
}

/** The keys that mean "it waits on the person for something new" (not a report or a stop). */
const WAIT_KEY = /^(ask|budget|wait|folder):/

/** The parts of a project the notifier compares. */
export function noticeSnapshot(threads: readonly ThreadRecord[], chat: readonly ProjectChatEntry[]): NoticeSnapshot {
  const out: NoticeSnapshot = { threads: {}, posts: [] }
  for (const th of threads) {
    if (th.resolvedAt) continue
    out.threads[th.id] = {
      title: th.title,
      state: threadState(th),
      ...(th.lastReport ? { reportAt: th.lastReport.at } : {}),
      ...(th.lastReport?.report.nothingNew ? { quiet: true as const } : {}),
      keys: needsYouKeys(th).filter(key => WAIT_KEY.test(key)),
      ...(waitsForRepair(th) ? { repair: true as const } : {}),
    }
  }
  for (const entry of chat) if (entry.kind === 'coordinator_message') out.posts.push(entry.id)
  return out
}

/** The longest coordinator post a notification shows. */
export const NOTICE_DETAIL_MAX = 140

const cut = (text: string) => {
  const one = text.replace(/\s+/g, ' ').trim()
  return one.length > NOTICE_DETAIL_MAX ? `${one.slice(0, NOTICE_DETAIL_MAX - 1)}…` : one
}

/**
 * The notifications between two looks at a project, by Project settings > Notifications. Nothing
 * is shown for what happens while its page is on screen in a focused window, except a finished
 * thread with **When a thread finishes its task** set to Always. The first look (`before`
 * undefined) shows nothing: it is what later looks compare with.
 */
export function projectNotices(
  before: NoticeSnapshot | undefined,
  after: NoticeSnapshot,
  chat: readonly ProjectChatEntry[],
  settings: ProjectNotifications,
  view: NoticeView,
): ThreadNotice[] {
  if (!before) return []
  const notices: ThreadNotice[] = []
  const away = !view.onScreen
  // #2305: twenty threads may wait for the same key: the first one says it for all
  const waiting = Object.entries(after.threads).find(([, now]) => now.repair)
  if (waiting && settings.needsYou && away && !Object.values(before.threads).some(was => was.repair)) {
    const [threadId, { title: thread }] = waiting
    notices.push({ kind: 'needs_you', key: 'threads.notify.repair', values: { thread }, english: `"${thread}" waits: the AI provider refuses the key or the account`, threadId })
  }
  for (const [threadId, now] of Object.entries(after.threads)) {
    const was = before.threads[threadId]
    const thread = now.title
    const reported = !!now.reportAt && now.reportAt !== was?.reportAt
    const newWait = now.keys.some(key => !was?.keys.includes(key))
    if (reported && (now.state === 'failed' || now.state === 'blocked')) {
      if (settings.needsYou && away) notices.push({ kind: 'error', key: 'threads.notify.error', values: { thread }, english: `"${thread}" hit an error`, threadId })
      continue
    }
    // A report that leaves it needing the person (THR-22's question) is a new wait too.
    if (newWait || (now.state === 'needs_you' && (reported || (was && was.state !== 'needs_you')))) {
      if (settings.needsYou && away) notices.push({ kind: 'needs_you', key: 'threads.notify.needsYou', values: { thread }, english: `"${thread}" needs your input`, threadId })
      continue
    }
    // THR-20: a scheduled run that found nothing new is kept, but no one is told.
    if (reported && now.quiet) continue
    if (reported && now.state === 'finished') {
      const finishedShown = settings.finished === 'always' || (settings.finished === 'background' && !view.focused)
      if (finishedShown) notices.push({ kind: 'finished', key: 'threads.notify.finished', values: { thread }, english: `"${thread}" finished its task`, threadId })
      else if (settings.threadTurns && away) notices.push({ kind: 'turn', key: 'threads.notify.turn', values: { thread }, english: `"${thread}" finished a turn`, threadId })
      continue
    }
    if (reported && settings.threadTurns && away) notices.push({ kind: 'turn', key: 'threads.notify.turn', values: { thread }, english: `"${thread}" finished a turn`, threadId })
  }
  if (settings.coordinatorPosts && away) {
    const seen = new Set(before.posts)
    for (const entry of chat) {
      if (entry.kind !== 'coordinator_message' || seen.has(entry.id) || !after.posts.includes(entry.id)) continue
      notices.push({ kind: 'coordinator', key: 'threads.notify.coordinator', values: {}, english: 'The coordinator posted in the project chat', detail: cut(entry.text) })
    }
  }
  return notices
}

/** EVR-1: the threads that waited on the person at the look before and do not now: answered, gone on, resolved or gone. */
export function waitsOver(before: NoticeSnapshot | undefined, after: NoticeSnapshot): string[] {
  if (!before) return []
  const waits = (thread: NoticeSnapshot['threads'][string] | undefined) => thread !== undefined && (thread.state === 'needs_you' || thread.keys.length > 0)
  return Object.keys(before.threads).filter(id => waits(before.threads[id]) && !waits(after.threads[id]))
}

/** The notification that raises a thread that has waited on the person too long, once per wait. */
export function reminderNotice(threadId: string, title: string, minutes: number): ThreadNotice {
  return {
    kind: 'reminder',
    key: 'threads.notify.reminder',
    values: { thread: title, minutes: String(minutes) },
    english: `"${title}" has waited on you for ${minutes} minutes`,
    threadId,
  }
}

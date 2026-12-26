/**
 * The Overview of a project's threads (THR-18, issue #159), as the Coding Agent's "The Overview"
 * and "Pin, snooze, color, rename and export" (`threadFilters.ts`, `threadSnooze.ts`,
 * `threadExport.ts`).
 *
 * - Rows are grouped by state with the threads that need you first; pinned threads sit first,
 *   under **Pinned** (a resolved pinned one sits first in **Resolved**).
 * - Filters **All**, **Unread**, **Needs you**, **Errors** and **Snoozed** with their counts. A
 *   resolved thread shows only under **All**; a snoozed one only under **Snoozed**.
 * - **Snooze** holds until its time passes or the thread needs the person for something new.
 * - **Rename…** takes one line of 1 to 80 characters.
 * - **Export…** writes a Markdown file: the thread's facts, its latest report, then its chat.
 *
 * Pin, snooze, color and the title are the person's: only the project page sets them, never the
 * coordinator. Pure and browser-safe, so the rows, the counts and **Mark all as read** agree.
 */

import { THREADS_TITLE_MAX, type ThreadRecord, type ThreadSnooze } from './types.ts'
import { THREAD_STATE_LABEL_KEYS, threadState, type ThreadState } from './state.ts'

/** What the Overview's rows read of a thread. */
export type OverviewThread = Pick<
  ThreadRecord,
  | 'id'
  | 'title'
  | 'createdAt'
  | 'lastActivityAt'
  | 'sessionId'
  | 'running'
  | 'needsYou'
  | 'lastReport'
  | 'stopped'
  | 'resolvedAt'
  | 'unread'
  | 'pinned'
  | 'snoozed'
> & Partial<Pick<ThreadRecord, 'budget' | 'waitFailed' | 'asks' | 'folderRequest' | 'workItem'>>

export const THREAD_FILTERS = ['all', 'unread', 'needs_you', 'errors', 'snoozed'] as const
export type ThreadFilter = (typeof THREAD_FILTERS)[number]

/**
 * The order of the Overview's state groups: what needs you first (Needs you, Blocked, Failed,
 * Stopped), then what works (Working, Queued), then Finished and Resolved.
 */
export const OVERVIEW_STATE_ORDER: readonly ThreadState[] = [
  'needs_you',
  'blocked',
  'failed',
  'stopped',
  'working',
  'queued',
  'finished',
  'resolved',
]

/**
 * Whether the thread waits on the person, as the project's line counts it (THR-02): Needs you,
 * Blocked, Failed, and Stopped unless the coordinator stopped it.
 */
export function waitsOnPerson(thread: OverviewThread): boolean {
  switch (threadState(thread)) {
    case 'needs_you':
    case 'blocked':
    case 'failed':
      return true
    case 'stopped':
      // A thread the coordinator stopped, or the person rewound, waits on nothing (THR-12).
      return thread.stopped?.reason !== 'coordinator' && thread.stopped?.reason !== 'rewound'
    default:
      return false
  }
}

/**
 * Whether the same work item runs in a newer thread: nobody has to answer an earlier one that failed or stopped, because
 * somebody ran its item again.
 */
export function isRunAgain(thread: OverviewThread, threads: readonly OverviewThread[]): boolean {
  const item = thread.workItem?.id
  const state = threadState(thread)
  if (!item || (state !== 'failed' && state !== 'stopped')) return false
  return threads.some(other => other.id !== thread.id && other.workItem?.id === item && other.createdAt > thread.createdAt)
}

/** Whether the person has to look at the thread, among all threads of its project: the line's number, **Waiting on you** and **Needs you** all go by this. */
export function isWaiting(thread: OverviewThread, threads: readonly OverviewThread[]): boolean {
  return !thread.resolvedAt && waitsOnPerson(thread) && !isRunAgain(thread, threads)
}

/** An error: its latest report says it failed, or it stopped on an error. */
export function isThreadError(thread: OverviewThread): boolean {
  return threadState(thread) === 'failed' || (threadState(thread) === 'stopped' && thread.stopped?.reason === 'error')
}

/**
 * What the thread needs the person for now, as keys that stay the same for as long as the same
 * thing holds (the reference's `needsYouKeys`): a question or approval it waits on, a stop, and
 * each report (blocked, failed, stopped, or finished and ready for the person to look at).
 */
export function needsYouKeys(thread: OverviewThread): string[] {
  if (thread.resolvedAt) return []
  const keys: string[] = []
  // THR-22: each thing it asks to approve is its own key, so a new ask brings a snoozed thread back.
  if (thread.asks?.length) for (const ask of thread.asks) keys.push(`ask:${ask.id}`)
  else if (thread.needsYou) keys.push(`ask:${thread.lastActivityAt ?? thread.createdAt}`)
  // THR-10: at its budget, and a thread it waits for that failed or was stopped.
  if (thread.budget?.ask) keys.push(`budget:${thread.budget.ask.at}`)
  if (thread.waitFailed && !thread.sessionId) keys.push(`wait:${thread.waitFailed.at}`)
  // THR-13: a folder request waiting on the person.
  if (thread.folderRequest && !thread.running) keys.push(`folder:${thread.folderRequest.id}`)
  if (!thread.running) {
    if (thread.stopped && thread.stopped.reason !== 'coordinator' && thread.stopped.reason !== 'rewound') keys.push(`stopped:${thread.stopped.at}`)
    if (thread.lastReport) keys.push(`report:${thread.lastReport.at}`)
  }
  return [...new Set(keys)]
}

/** Whether a snooze still holds: its time has not passed, and the thread needs the person for nothing new. */
export function snoozeHolds(snooze: ThreadSnooze | undefined, keys: readonly string[], now: number): boolean {
  if (!snooze) return false
  if (snooze.until !== undefined && Date.parse(snooze.until) <= now) return false
  const seen = new Set(snooze.seen ?? [])
  return keys.every(key => seen.has(key))
}

/** The snooze to keep on a thread: from `at`, until `until` or until it needs you, with what it needs you for now. */
export function newSnooze(at: string, until: string | undefined, keys: readonly string[]): ThreadSnooze {
  return {
    at,
    ...(until !== undefined ? { until } : {}),
    ...(keys.length > 0 ? { seen: keys.slice(0, 20) } : {}),
  }
}

/** Snoozed now: its snooze holds. A resolved thread is never shown as snoozed. */
export function isSnoozed(thread: OverviewThread, now: number = Date.now()): boolean {
  if (!thread.snoozed || thread.resolvedAt) return false
  return snoozeHolds(thread.snoozed, needsYouKeys(thread), now)
}

/** **Until tomorrow 9:00**: 9:00 the next day, in the person's time zone. */
export function tomorrowAtNine(now: Date = new Date()): Date {
  const at = new Date(now)
  at.setDate(at.getDate() + 1)
  at.setHours(9, 0, 0, 0)
  return at
}

/** Whether a row shows under a filter, among all threads of its project. A resolved thread shows only under All; a snoozed one only under Snoozed. */
export function matchesFilter(thread: OverviewThread, filter: ThreadFilter, threads: readonly OverviewThread[], now: number = Date.now()): boolean {
  const snoozed = isSnoozed(thread, now)
  if (filter === 'snoozed') return snoozed
  if (snoozed) return false
  if (filter === 'all') return true
  if (thread.resolvedAt) return false
  switch (filter) {
    case 'unread':
      return !!thread.unread
    case 'needs_you':
      return isWaiting(thread, threads)
    case 'errors':
      return isThreadError(thread)
  }
}

/** How many rows each filter shows. */
export function filterCounts(threads: readonly OverviewThread[], now: number = Date.now()): Record<ThreadFilter, number> {
  const counts = { all: 0, unread: 0, needs_you: 0, errors: 0, snoozed: 0 }
  for (const thread of threads) {
    for (const filter of THREAD_FILTERS) if (matchesFilter(thread, filter, threads, now)) counts[filter]++
  }
  return counts
}

/** One group of the Overview: Pinned, or a state. */
export interface OverviewGroup<T extends OverviewThread = OverviewThread> {
  key: 'pinned' | ThreadState
  threads: T[]
}

/** The time a row last changed. */
export function lastChangedAt(thread: Pick<ThreadRecord, 'createdAt' | 'lastActivityAt'>): string {
  return thread.lastActivityAt ?? thread.createdAt
}

/**
 * The rows a filter shows, grouped: **Pinned** first (open pinned threads), then each state in
 * `OVERVIEW_STATE_ORDER`, a group with no row left out. Within a group the most recently changed
 * comes first; a resolved pinned thread sits first in Resolved.
 */
export function overviewGroups<T extends OverviewThread>(
  threads: readonly T[],
  filter: ThreadFilter,
  now: number = Date.now(),
): OverviewGroup<T>[] {
  const shown = threads.filter(thread => matchesFilter(thread, filter, threads, now))
  const byRecent = (a: T, b: T) => lastChangedAt(b).localeCompare(lastChangedAt(a))
  const groups: OverviewGroup<T>[] = []
  const pinned = shown.filter(thread => thread.pinned && !thread.resolvedAt).sort(byRecent)
  if (pinned.length > 0) groups.push({ key: 'pinned', threads: pinned })
  for (const state of OVERVIEW_STATE_ORDER) {
    const rows = shown
      .filter(thread => threadState(thread) === state && !(thread.pinned && !thread.resolvedAt))
      .sort((a, b) => (state === 'resolved' && !!a.pinned !== !!b.pinned ? (a.pinned ? -1 : 1) : byRecent(a, b)))
    if (rows.length > 0) groups.push({ key: state, threads: rows })
  }
  return groups
}

/**
 * The threads **Mark all as read** marks: every unread one the filter shows now, so a report that
 * lands after the click stays unread.
 */
export function unreadIds(threads: readonly OverviewThread[], filter: ThreadFilter = 'all', now: number = Date.now()): string[] {
  return threads.filter(thread => !!thread.unread && !thread.resolvedAt && matchesFilter(thread, filter, threads, now)).map(thread => thread.id)
}

/** A title as **Rename…** saves it (one line, spaces collapsed), or null when it is not 1 to 80 characters. */
export function validThreadTitle(title: string): string | null {
  const line = title.replace(/\s+/g, ' ').trim()
  if (line.length < 1 || line.length > THREADS_TITLE_MAX) return null
  return line
}

// ─── Export… ────────────────────────────────────────────────────────────────

/** Path separators and the characters Windows refuses in a file name; control characters go too. */
const UNSAFE = '\\/:*?"<>|'

/** The file name the save dialog offers: the title, without what a file name cannot hold. */
export function threadExportFileName(title: string, untitled: string): string {
  const name = Array.from(title, char => (char < ' ' || UNSAFE.includes(char) ? ' ' : char))
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
    // A name of dots only is no file name.
    .replace(/^\.+$/, '')
    .slice(0, THREADS_TITLE_MAX)
    .trim()
  return `${name || untitled}.md`
}

/**
 * A chat's Markdown export placed under the thread's **Chat** heading: its own title line goes
 * (the thread's title heads the file), and each heading moves one level down. Lines inside a code
 * block are left as they are.
 */
export function nestChatMarkdown(markdown: string): string {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n')
  if (lines[0]?.startsWith('# ')) {
    lines.shift()
    while (lines[0] !== undefined && !lines[0].trim()) lines.shift()
  }
  let fence: string | null = null
  return lines
    .map(line => {
      const opener = /^(`{3,}|~{3,})/.exec(line)
      if (fence) {
        // A fence closes on a line of the same character, at least as long, and nothing else.
        const run = opener?.[1]
        if (run && run[0] === fence[0] && run.length >= fence.length && line.trim() === run) fence = null
        return line
      }
      if (opener) {
        fence = opener[1]!
        return line
      }
      return /^#{1,5} /.test(line) ? `#${line}` : line
    })
    .join('\n')
    .trim()
}

/** The words of the export, translated by the page. */
export type ThreadExportWords = (key: string, options?: Record<string, unknown>) => string

/**
 * The Markdown file **Export…** writes: the thread's title, its project, who started it, its
 * state and labels, its task, its latest report with every field, then its chat (`chatMarkdown`,
 * the chat's own Markdown export; absent: it has none yet).
 */
export function threadExportMarkdown({
  thread,
  projectName,
  chatMarkdown,
  t,
}: {
  thread: ThreadRecord
  projectName: string
  chatMarkdown?: string
  t: ThreadExportWords
}): string {
  const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()
  const lines: string[] = [`# ${oneLine(thread.title)}`, '']
  const facts: Array<[string, string]> = [
    [t('threads.export.project'), oneLine(projectName)],
    [t('threads.export.startedBy'), t('threads.export.startedByCoordinator')],
    [t('threads.export.state'), t(THREAD_STATE_LABEL_KEYS[threadState(thread)])],
  ]
  if (thread.labels.length > 0) facts.push([t('threads.export.labels'), thread.labels.join(', ')])
  for (const [name, value] of facts) lines.push(`- **${name}:** ${value}`)
  lines.push('', `## ${t('threads.export.task')}`, '', thread.task.trim() || t('threads.export.none'), '')

  lines.push(`## ${t('threads.export.report')}`, '')
  const last = thread.lastReport
  if (!last) {
    lines.push(t('threads.export.noReport'), '')
  } else {
    const { report } = last
    const field = (name: string, value: string | undefined) => {
      if (value?.trim()) lines.push(`**${name}:** ${value.trim()}`, '')
    }
    const list = (name: string, items: readonly string[]) => {
      if (items.length === 0) return
      lines.push(`**${name}:**`, '', ...items.map(item => `- ${item}`), '')
    }
    field(t('threads.export.outcome'), `${t(THREAD_STATE_LABEL_KEYS[report.outcome])} (${last.at})`)
    field(t('threads.export.summary'), report.summary)
    field(t('threads.export.asked'), report.asked)
    field(t('threads.export.did'), report.did)
    list(t('threads.export.assumed'), report.assumed)
    list(t('threads.export.couldNotReach'), report.couldNotReach)
    field(t('threads.export.waitsOn'), report.waitsOn)
    list(t('threads.export.delivered'), report.delivered ?? [])
    list(
      t('threads.export.doneWhen'),
      report.doneWhen.map(line => `[${line.met ? 'x' : ' '}] ${line.line}${line.how ? ` (${line.how})` : ''}`),
    )
  }

  lines.push(`## ${t('threads.export.chat')}`, '')
  const chat = chatMarkdown ? nestChatMarkdown(chatMarkdown) : ''
  lines.push(chat || t('threads.export.noChat'), '')
  return lines.join('\n')
}

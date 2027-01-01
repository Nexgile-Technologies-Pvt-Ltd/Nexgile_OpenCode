/** The groups, the filter and the order of the list of all work (CLI-8). Pure and browser-safe. */
import type { WorkEntry, WorkItem, WorkKind, WorkPlace } from './types.ts'

/** What an entry of a workspace is while that sleeps: a turn that ran there does not run, and what was asked in it is asked again later. */
export function whileAsleep<Entry extends WorkEntry>(entry: Entry): Entry {
  return entry.isInTurn ? { ...entry, state: 'stopped', isWaiting: false, isInTurn: false, ask: null, doing: null } : entry
}

export const WORK_GROUPS = ['waits', 'works', 'finished', 'older'] as const
export type WorkGroup = (typeof WORK_GROUPS)[number]

export type WorkSide = WorkPlace['side']

export interface WorkFilter {
  /** Null: all of them. */
  group: WorkGroup | null
  side: WorkSide | null
  words: string
}

export const EVERYTHING: WorkFilter = { group: null, side: null, words: '' }

export const workKey = (at: Pick<WorkPlace, 'side' | 'workspaceId'>, kind: WorkKind, id: string): string => `${at.side}/${at.workspaceId}/${kind}/${id}`

/** What is asked in the middle of a turn needs the right to approve; whatever lets a turn begin, the right to start work. */
export const mayAnswer = ({ isInTurn, at }: Pick<WorkItem, 'isInTurn' | 'at'>): boolean => at.side === 'computer' || (isInTurn ? at.mayApprove : at.mayStart)
/** Whether this person is one it waits for: whoever may only look at a workspace is asked for nothing. */
export const waitsForMe = (item: WorkItem): boolean => item.isWaiting && mayAnswer(item)

/** `dayStart`: when today began where the person is. */
export function groupOf(item: WorkItem, dayStart: number): WorkGroup {
  if (waitsForMe(item)) return 'waits'
  if (item.state === 'works' || item.state === 'queued' || item.state === 'waits') return 'works'
  return !item.isClosed && Date.parse(item.changedAt) >= dayStart ? 'finished' : 'older'
}

export function startOfDay(now: number): number {
  const day = new Date(now)
  day.setHours(0, 0, 0, 0)
  return day.getTime()
}

const plain = (text: string): string => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()

/** Everything of an entry that its row or its card says. */
export function wordsOf(entry: WorkEntry): string {
  const { title, project, ask, doing, result, repository, folder, branch, pullRequest } = entry
  const asked = ask && 'text' in ask ? ask.text : null
  return plain([title, project?.name, asked, doing, result, repository, folder, branch, pullRequest && `#${pullRequest.number}`].filter(Boolean).join('\n'))
}

/** Whether every word stands somewhere in the entry, or in the name of its workspace. */
export function hasWords(item: WorkItem, words: string): boolean {
  const wanted = plain(words).split(/\s+/).filter(Boolean)
  if (wanted.length === 0) return true
  const text = `${wordsOf(item)}\n${plain(item.at.workspaceName)}`
  return wanted.every(word => text.includes(word))
}

const latest = (one: WorkItem, other: WorkItem): number => (one.changedAt === other.changedAt ? (one.key < other.key ? -1 : 1) : one.changedAt < other.changedAt ? 1 : -1)
/** Whoever waited longest is first. */
const longest = (one: Pick<WorkItem, 'key' | 'changedAt'>, other: Pick<WorkItem, 'key' | 'changedAt'>): number => (one.changedAt === other.changedAt ? (one.key < other.key ? -1 : 1) : one.changedAt < other.changedAt ? -1 : 1)

/** The items that the filter leaves, group by group in the order of the page. */
export function groupWork(items: readonly WorkItem[], filter: WorkFilter, dayStart: number): Record<WorkGroup, WorkItem[]> {
  const groups: Record<WorkGroup, WorkItem[]> = { waits: [], works: [], finished: [], older: [] }
  for (const item of items) {
    if (filter.side && item.at.side !== filter.side) continue
    const group = groupOf(item, dayStart)
    if (filter.group && group !== filter.group) continue
    if (hasWords(item, filter.words)) groups[group].push(item)
  }
  groups.waits.sort(longest)
  for (const group of ['works', 'finished', 'older'] as const) groups[group].sort(latest)
  return groups
}

/** The one that waits after `last`, which may have been answered since; around again at the end. */
export function nextWaiting(items: readonly WorkItem[], last: Pick<WorkItem, 'key' | 'changedAt'> | null): WorkItem | null {
  const waiting = items.filter(waitsForMe).sort(longest)
  return (last && waiting.find(item => item.key !== last.key && longest(last, item) < 0)) ?? waiting.find(item => item.key !== last?.key) ?? waiting[0] ?? null
}

export const countWaiting = (items: readonly WorkItem[]): number => items.reduce((sum, item) => sum + (waitsForMe(item) ? 1 : 0), 0)

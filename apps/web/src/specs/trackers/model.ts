/**
 * The words and rules of **Tickets**, a tab of a project's settings (JSY-1.1, docs/specs/jira.md; JSY-4,
 * docs/specs/azure-boards.md), without React: what a project of a tracker that is copied here is doing now, why a reading waits or failed, and the sentence of a failed call.
 * The server decides every request.
 */
import { TRACKER_COMMENT_READING, TRACKER_LIMITS, type Tracker, type TrackerCategory, type TrackerCommentLeftOut, type TrackerCommentReading, type TrackerFieldKind, type TrackerRun } from '@nexgile/platform-client'
import { problemKey } from '../../settings/pages/connection-model'
import { codeOf, detailString, retryAfterOf } from '../../shell/errors'
import { originalHref, type StatusTone } from '../knowledge/model'
import { specsProblem, type SpecsProblem } from '../specs-errors'

/** How often the tab reads its projects again: while one is being read, and otherwise. */
export const TRACKERS_WORKING_MS = 5_000
export const TRACKERS_REFRESH_MS = 30_000

export type TrackerPhase = 'first' | 'reading' | 'waiting' | 'failed' | 'stopped' | 'ready' | 'paused' | 'connection_paused' | 'disconnected'

/** What a project is doing now, the most pressing thing first. */
export function phaseOf({ state, run }: Pick<Tracker, 'state' | 'run'>): TrackerPhase {
  if (state !== 'active') return state
  if (!run) return 'first'
  return run.state === 'running' ? 'reading' : run.state === 'done' ? 'ready' : run.state
}

export const PHASE_WORDS: Readonly<Record<TrackerPhase, { key: string; tone: StatusTone }>> = {
  first: { key: 'specs.trackers.phase.first', tone: 'busy' },
  reading: { key: 'specs.trackers.phase.reading', tone: 'busy' },
  waiting: { key: 'specs.trackers.phase.waiting', tone: 'busy' },
  failed: { key: 'specs.trackers.phase.failed', tone: 'bad' },
  stopped: { key: 'specs.trackers.phase.stopped', tone: 'neutral' },
  ready: { key: 'specs.trackers.phase.ready', tone: 'good' },
  paused: { key: 'specs.trackers.phase.paused', tone: 'neutral' },
  connection_paused: { key: 'specs.trackers.phase.connectionPaused', tone: 'neutral' },
  disconnected: { key: 'specs.trackers.phase.disconnected', tone: 'neutral' },
}

/** What it means for the copy, where the status alone does not say it. */
export const PHASE_HINTS: Readonly<Partial<Record<TrackerPhase, string>>> = {
  first: 'specs.trackers.hint.first',
  stopped: 'specs.trackers.hint.stopped',
  paused: 'specs.trackers.hint.paused',
  connection_paused: 'specs.trackers.hint.connectionPaused',
  disconnected: 'specs.trackers.hint.disconnected',
}

type CommentReadingWords = Readonly<Record<TrackerCommentReading, { name: string; help: string }>>
const COMMENT_READING_KEYS: CommentReadingWords = {
  none: { name: 'specs.trackers.comments.none', help: 'specs.trackers.comments.noneHelp' },
  open: { name: 'specs.trackers.comments.open', help: 'specs.trackers.comments.openHelp' },
  all: { name: 'specs.trackers.comments.all', help: 'specs.trackers.comments.allHelp' },
}
const EVERYBODY_OPEN = { name: 'specs.trackers.comments.everybodyOpen', help: 'specs.trackers.comments.everybodyOpenHelp' }
/** Whether whoever opens a ticket reads all its comments: Azure DevOps, GitHub and Linear have none that only some people can read. */
const allCommentsOpen = (kind: Tracker['kind']): boolean => kind === 'azure_devops' || kind === 'github_issues' || kind === 'linear'
/** JSY-3: which comments are read with the tickets. */
export const commentReadingKeys = (kind: Tracker['kind']): CommentReadingWords => (allCommentsOpen(kind) ? { ...COMMENT_READING_KEYS, open: EVERYBODY_OPEN } : COMMENT_READING_KEYS)
/** Those to choose from. `now`: what is chosen, which always stands there. */
export const commentReadings = (kind: Tracker['kind'], now: TrackerCommentReading): readonly TrackerCommentReading[] => TRACKER_COMMENT_READING.filter((choice) => !allCommentsOpen(kind) || choice !== 'all' || now === 'all')
/** Why comments are not in the copy, with how many there are. */
export const COMMENT_OUT_KEYS: Readonly<Record<TrackerCommentLeftOut, string>> = {
  limited: 'specs.trackers.comments.outLimited',
  bot: 'specs.trackers.comments.outBot',
  status: 'specs.trackers.comments.outStatus',
  secret: 'specs.trackers.comments.outSecret',
  personal_data: 'specs.trackers.comments.outPersonalData',
  older: 'specs.trackers.comments.outOlder',
}

/** The names of a list with one on each line: without empty lines and repeated ones (upper and lower case are the same). */
export function namesIn(text: string): string[] {
  const names = new Map<string, string>()
  for (const line of text.split('\n')) {
    const name = line.replace(/\s+/g, ' ').trim()
    if (name && !names.has(name.toLowerCase())) names.set(name.toLowerCase(), name)
  }
  return [...names.values()]
}
/** Why a list of names cannot be saved; null when it can. */
export function namesProblem(names: readonly string[]): { key: string; values: Record<string, number> } | null {
  if (names.length > TRACKER_LIMITS.bots) return { key: 'specs.trackers.comments.tooManyNames', values: { max: TRACKER_LIMITS.bots } }
  return names.some((name) => name.length > 255) ? { key: 'specs.sources.add.tooLong', values: { max: 255 } } : null
}

export const isWorking = (tracker: Pick<Tracker, 'state' | 'run'>): boolean => phaseOf(tracker) === 'reading' || phaseOf(tracker) === 'first'

const WAITS: Readonly<Record<string, string>> = {
  too_many_requests: 'specs.trackers.wait.tooManyRequests',
  connection_waits: 'specs.trackers.wait.connectionWaits',
  unreachable: 'specs.trackers.wait.unreachable',
  relay_away: 'specs.trackers.wait.relayAway',
  turned_off: 'specs.trackers.wait.turnedOff',
}
/** Why a run waits; each sentence takes `when`. An open list: a reason this page does not know reads in general words. */
export const waitKey = (reason: string): string => (Object.hasOwn(WAITS, reason) ? WAITS[reason]! : 'specs.trackers.wait.other')

const FAILURES: Readonly<Record<string, string>> = {
  project_gone: 'specs.trackers.failed.projectGone',
  too_many_tickets: 'specs.trackers.failed.tooManyTickets',
  not_understood: 'specs.trackers.failed.notUnderstood',
  places_closed: 'specs.trackers.failed.placesClosed',
}
const OWN_FAILURES: readonly string[] = ['connection_waits', 'turned_off', 'stopped', 'lost', 'internal']
/** Why a run ended, or why the tracker could not be asked: the tab's own words, else the ones the Connections page has. */
export function failure(code: string | null, kind?: Tracker['kind']): { key: string; values?: Record<string, number>; connection: boolean } {
  if (code !== null && Object.hasOwn(FAILURES, code)) return { key: FAILURES[code]!, values: { max: TRACKER_LIMITS.tickets }, connection: false }
  if (code === null || OWN_FAILURES.includes(code)) return { key: 'specs.trackers.failed.other', connection: false }
  return { key: problemKey(code, kind), connection: true }
}

/** How far a run is: `share` from 0 to 1 while the number of tickets is known. */
export function progressOf(run: TrackerRun): { key: string; share: number | null } {
  if (run.phase === 'preparing') return { key: 'specs.trackers.progress.preparing', share: null }
  if (run.phase === 'checking') return { key: 'specs.trackers.progress.checking', share: null }
  // more tickets than the tracker said there are: some were made while it was read
  return run.expected ? { key: 'specs.trackers.progress.of', share: Math.min(1, run.read / run.expected) } : { key: 'specs.trackers.progress.soFar', share: null }
}

/** What a run that ended well did, in the order it is said; empty when nothing had changed. */
export function didWords(run: TrackerRun): Array<{ key: string; count: number }> {
  return [
    { key: 'specs.trackers.did.added', count: run.added },
    { key: 'specs.trackers.did.changed', count: run.changed },
    { key: 'specs.trackers.did.gone', count: run.gone },
  ].filter((part) => part.count > 0)
}

export const CATEGORY_KEYS: Readonly<Record<TrackerCategory, string>> = {
  todo: 'specs.trackers.category.todo',
  doing: 'specs.trackers.category.doing',
  done: 'specs.trackers.category.done',
}
export const FIELD_KIND_KEYS: Readonly<Record<TrackerFieldKind, string>> = {
  text: 'specs.trackers.fieldKind.text',
  number: 'specs.trackers.fieldKind.number',
  choice: 'specs.trackers.fieldKind.choice',
  person: 'specs.trackers.fieldKind.person',
  date: 'specs.trackers.fieldKind.date',
  other: 'specs.trackers.fieldKind.other',
}

/** The project's page in the tracker, or null for an address that is not `https`. */
export const projectHref = ({ kind, address, key }: Pick<Tracker, 'kind' | 'address' | 'key'>): string | null => originalHref(`${address}/${PROJECT_PAGE[kind](encodeURIComponent(key))}`)
const PROJECT_PAGE: Readonly<Record<Tracker['kind'], (key: string) => string>> = {
  jira_cloud: (key) => `browse/${key}`,
  jira_datacenter: (key) => `browse/${key}`,
  azure_devops: (key) => key,
  github_issues: (key) => `${key}/issues`,
  // the key is a path: the groups and the project
  gitlab_issues: (key) => `${key.replaceAll('%2F', '/')}/-/issues`,
  linear: (key) => `team/${key}/all`,
}

const CONFLICTS: Readonly<Record<string, string>> = {
  already_there: 'specs.trackers.errors.alreadyThere',
  paused: 'specs.trackers.errors.paused',
  connection_paused: 'specs.trackers.errors.connectionPaused',
  disconnected: 'specs.trackers.errors.disconnected',
}

/** The sentence of a failed call of this tab. */
export function trackerProblem(error: unknown): SpecsProblem {
  const code = codeOf(error)
  if (code === 'rate_limited' && detailString(error, 'limit') === 'tracker_ask') return { key: 'specs.trackers.errors.tooSoon', values: { count: Math.max(1, Math.ceil(retryAfterOf(error) / 60)) } }
  if (code === 'limit_reached') return { key: 'specs.trackers.errors.limitReached', values: { max: TRACKER_LIMITS.perProject } }
  if (code === 'feature_disabled') return { key: 'specs.trackers.off' }
  if (code === 'not_found') return { key: 'specs.trackers.errors.gone', gone: true }
  if (code === 'conflict') {
    const reason = detailString(error, 'reason')
    if (reason && Object.hasOwn(CONFLICTS, reason)) return { key: CONFLICTS[reason]! }
    const found = failure(reason ?? null)
    return { key: found.key, ...(found.values ? { values: found.values } : {}), retryable: true }
  }
  return specsProblem(error)
}

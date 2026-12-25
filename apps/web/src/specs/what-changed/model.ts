/** RUL-7: the words of **What changed?**, and how its features are listed. Apart from React and requests. */
import { AGENT_JOB_ERRORS, RECHECK_LIMITS, type FeatureRecheck, type FeatureRecheckItem, type RecheckFinding, type RecheckReason } from '@nexgile/platform-client'
import { codeOf, reasonOf } from '../../shell/errors'
import { agentProblem } from '../agent/model'
import { specsProblem, type SpecsProblem } from '../specs-errors'

/** Something may still change by itself: after **Stop** the agent finishes the features it had begun. */
export const isAtWork = (r: Pick<FeatureRecheck, 'state' | 'items'> | null): boolean => r !== null && (r.state === 'looking' || r.state === 'reading' || (r.state === 'stopped' && r.items.some((i) => i.state === 'reading')))

/** What a person has to look at comes first. */
export const GROUPS = ['changed', 'left', 'gone', 'moved', 'first', 'same', 'none'] as const
export type Group = (typeof GROUPS)[number]

export const GROUP_WORDS: Readonly<Record<Group, { title: string; help: string | null }>> = {
  changed: { title: 'specs.whatChanged.group.changed', help: null },
  left: { title: 'specs.whatChanged.group.left', help: null },
  gone: { title: 'specs.whatChanged.group.gone', help: 'specs.whatChanged.group.goneHelp' },
  moved: { title: 'specs.whatChanged.group.moved', help: 'specs.whatChanged.group.movedHelp' },
  first: { title: 'specs.whatChanged.group.first', help: 'specs.whatChanged.group.firstHelp' },
  same: { title: 'specs.whatChanged.group.same', help: null },
  none: { title: 'specs.whatChanged.group.none', help: 'specs.whatChanged.group.noneHelp' },
}
/** Nothing is to do for these: they are closed until somebody opens them. */
export const CLOSED: ReadonlySet<Group> = new Set(['moved', 'first', 'same', 'none'])

export function groupOf(item: Pick<FeatureRecheckItem, 'verdict' | 'reason'>): Group {
  if (item.verdict === 'unchanged') return 'same'
  if (item.verdict !== 'unknown') return item.verdict
  if (item.reason === 'no_code') return 'none'
  return item.reason === 'first_look' ? 'first' : 'left'
}

export function groupsOf(items: readonly FeatureRecheckItem[]): Array<{ group: Group; items: FeatureRecheckItem[] }> {
  return GROUPS.flatMap((group) => {
    const own = items.filter((i) => groupOf(i) === group)
    return own.length > 0 ? [{ group, items: own }] : []
  })
}

/** The whole code was compared and does what it did: nothing has to be read or decided. */
export const isQuiet = (r: Pick<FeatureRecheck, 'state' | 'items'>): boolean => r.state === 'done' && r.items.some((i) => i.verdict !== 'unknown') && r.items.every((i) => ['moved', 'first', 'same', 'none'].includes(groupOf(i)))

const HOST_SILENT = 'specs.whatChanged.reason.hostSilent'
const INSTALLATION = 'specs.whatChanged.reason.installation'
const REASONS: Readonly<Record<RecheckReason, string>> = {
  paused: 'specs.whatChanged.reason.paused',
  not_supported: 'specs.whatChanged.reason.notSupported',
  github_unavailable: HOST_SILENT,
  host_unavailable: HOST_SILENT,
  rate_limited: HOST_SILENT,
  installation_suspended: INSTALLATION,
  installation_removed: INSTALLATION,
  repository_removed: 'specs.whatChanged.reason.repositoryRemoved',
  access_refused: 'specs.whatChanged.reason.accessRefused',
  missing_scope: 'specs.whatChanged.reason.missingScope',
  reading_files: 'specs.whatChanged.reason.readingFiles',
  first_look: 'specs.whatChanged.reason.firstLook',
  no_code: 'specs.whatChanged.reason.noCode',
  commit_gone: 'specs.whatChanged.reason.commitGone',
  files_unknown: 'specs.whatChanged.reason.filesUnknown',
  too_many_files: 'specs.whatChanged.reason.tooManyFiles',
  not_yet: 'specs.whatChanged.reason.notYet',
  internal: 'specs.whatChanged.reason.internal',
}
/** Why the reading of all features stopped, or one could not be read, where an agent job's own words do not fit. */
const READING: Readonly<Record<string, string>> = {
  feature_disabled: 'specs.whatChanged.error.turnedOff',
  turned_off: 'specs.whatChanged.error.turnedOff',
  forbidden: 'specs.whatChanged.error.personLeft',
  no_person: 'specs.whatChanged.error.personLeft',
  jobs_limit: 'specs.whatChanged.error.jobsLimit',
  cost_limit: 'specs.whatChanged.error.costLimit',
  job_running: 'specs.whatChanged.error.jobRunning',
  no_verdict: 'specs.whatChanged.error.noAnswer',
}

export interface Words {
  key: string
  values?: Record<string, string | number>
}

/** What a code of the server says; one the app does not know shows itself. `job`: of one feature's agent job. */
export function codeWords(code: string, job = false): Words {
  if (Object.hasOwn(REASONS, code)) return { key: REASONS[code as RecheckReason], ...(code === 'too_many_files' ? { values: { max: RECHECK_LIMITS.filesPerFeature } } : {}) }
  // one job's own cost limit is not the day's
  if (!(job && code === 'cost_limit') && Object.hasOwn(READING, code)) return { key: READING[code]! }
  if (Object.hasOwn(AGENT_JOB_ERRORS, code)) return { key: AGENT_JOB_ERRORS[code as keyof typeof AGENT_JOB_ERRORS] }
  return { key: 'specs.whatChanged.error.other', values: { code } }
}

export const FINDING_WORDS: Readonly<Record<RecheckFinding['verdict'], string>> = {
  changed: 'specs.whatChanged.finding.changed',
  gone: 'specs.whatChanged.finding.gone',
  new: 'specs.whatChanged.finding.new',
}
export const SUGGESTION_WORDS: Readonly<Record<NonNullable<RecheckFinding['suggestion']>['status'], string>> = {
  pending: 'specs.whatChanged.suggestion.pending',
  accepted: 'specs.whatChanged.suggestion.accepted',
  rejected: 'specs.whatChanged.suggestion.rejected',
  outdated: 'specs.whatChanged.suggestion.outdated',
  withdrawn: 'specs.whatChanged.suggestion.withdrawn',
}
export const STATE_WORDS: Readonly<Record<NonNullable<FeatureRecheckItem['state']>, string>> = {
  waiting: 'specs.whatChanged.state.waiting',
  reading: 'specs.whatChanged.state.reading',
  done: 'specs.whatChanged.state.done',
  failed: 'specs.whatChanged.state.failed',
}

type Read = Pick<FeatureRecheckItem, 'state' | 'settled' | 'findings' | 'right' | 'unsaid'>

/**
 * Somebody said that the rules are right, and no agent read this feature: it would have said something of a rule. The
 * job tells nothing, because an old job is deleted.
 */
export const saidByPerson = (item: Read): boolean => item.state === 'done' && item.settled && item.findings.length === 0 && item.right === 0 && item.unsaid.rules === 0

/** The words for how far the reading of a feature is; null where nothing is to be read. */
export const stateKey = (item: Read): string | null =>
  item.state === null ? null : saidByPerson(item) ? 'specs.whatChanged.state.byPerson' : STATE_WORDS[item.state]

/** A person may say that the rules of a feature are right as they are: what was compared is known, and is still open. */
export const maySettle = (item: Pick<FeatureRecheckItem, 'settled' | 'state' | 'commits'>): boolean => !item.settled && item.state !== 'reading' && item.commits.length > 0

/** The words of a refused press; `stale`: the page shows something older than what is there. */
export function recheckProblem(error: unknown): SpecsProblem & { stale?: boolean } {
  const reason = reasonOf(error)
  if (reason === 'recheck_active') return { key: 'specs.whatChanged.refused.active', stale: true }
  if (reason === 'recheck_state') return { key: 'specs.whatChanged.refused.state', stale: true }
  if (codeOf(error) === 'agent_not_ready') return agentProblem(error)
  const problem = specsProblem(error)
  return problem.gone ? { ...problem, stale: true } : problem
}

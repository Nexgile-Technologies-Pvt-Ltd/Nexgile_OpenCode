/**
 * What the "Drift checks" tab of a project's settings shows (SAG-06 step 7), without React: the words of a check's
 * status, conclusion and reason, its counts, the short head commit, and the spec page's `?drift=<id>` filter.
 *
 * The reasons are the server's codes (`apps/platform-api/src/drift/output.ts`): `hourly_limit`, `turned_off`,
 * `responsible_missing`, `feature_disabled`, `cost_limit`, `jobs_limit`, `could_not_run:<code>`, and on a `stale` row
 * the GitHub write's `github_access_lost` or `github_unavailable` (SYNC-6: a GitLab merge request's say GitLab). A code
 * the app does not know reads "Could not run (<code>)", never a blank.
 */
import type { DriftCheck, DriftCounts } from '@nexgile/platform-client'

export interface Words {
  key: string
  values?: Record<string, unknown>
}

const REASON_KEYS: Readonly<Record<string, string>> = {
  hourly_limit: 'specs.drift.hourlyLimit',
  turned_off: 'specs.drift.turnedOff',
  responsible_missing: 'specs.drift.responsibleMissing',
  github_access_lost: 'specs.drift.accessLost',
  github_unavailable: 'specs.drift.githubUnavailable',
  feature_disabled: 'specs.drift.featureDisabled',
  cost_limit: 'specs.drift.costLimit',
  jobs_limit: 'specs.drift.jobsLimit',
  // IMP-5: an urgent fix is not compared; its spec is owed instead
  urgent_fix: 'specs.drift.urgentFix',
  urgent_blocked: 'specs.drift.urgentBlocked',
}

/** SYNC-6: the host's own words when a GitLab merge request's status or note could not be written. */
const GITLAB_REASON_KEYS: Readonly<Record<string, string>> = {
  github_access_lost: 'specs.drift.gitlabAccessLost',
  github_unavailable: 'specs.drift.gitlabUnavailable',
}

/** Why a check compared nothing (or why it is stale), in words; null when it has no reason. */
export function reasonWords(reason: string | null, provider: 'github' | 'gitlab' = 'github'): Words | null {
  if (!reason) return null
  const key = (provider === 'gitlab' ? GITLAB_REASON_KEYS[reason] : undefined) ?? REASON_KEYS[reason]
  if (key) return { key }
  const code = reason.startsWith('could_not_run:') ? reason.slice('could_not_run:'.length) : reason
  return { key: 'specs.drift.couldNotRun', values: { code } }
}

const STATUS_KEYS: Readonly<Record<DriftCheck['status'], string>> = {
  queued: 'specs.drift.status.queued',
  running: 'specs.drift.status.running',
  completed: 'specs.drift.status.completed',
  canceled: 'specs.drift.status.canceled',
  skipped: 'specs.drift.status.skipped',
  stale: 'specs.drift.status.stale',
}

const CONCLUSION_KEYS: Readonly<Record<NonNullable<DriftCheck['conclusion']>, string>> = {
  success: 'specs.drift.conclusion.success',
  neutral: 'specs.drift.conclusion.neutral',
  failure: 'specs.drift.conclusion.failure',
  cancelled: 'specs.drift.conclusion.cancelled',
  skipped: 'specs.drift.conclusion.skipped',
}

/** The status column: the conclusion once there is one, else the status. */
export function stateWords(check: Pick<DriftCheck, 'status' | 'conclusion'> & { repository?: Pick<DriftCheck['repository'], 'provider'> }): Words {
  if (check.status === 'completed' && check.conclusion) return { key: CONCLUSION_KEYS[check.conclusion] }
  // SYNC-6: a GitLab merge request's status or note could not be written
  if (check.status === 'stale' && check.repository?.provider === 'gitlab') return { key: 'specs.drift.status.staleGitLab' }
  return { key: STATUS_KEYS[check.status] }
}

/** A tone for the state's badge: what a person may want to look at stands out, nothing is red for advice. */
export function stateTone(check: Pick<DriftCheck, 'status' | 'conclusion' | 'reason'>): 'good' | 'attention' | 'muted' {
  if (check.status === 'stale') return 'attention'
  if (check.status === 'completed' && check.conclusion === 'success') return 'good'
  if (check.status === 'completed' && check.conclusion !== null && check.reason === null && check.conclusion !== 'cancelled' && check.conclusion !== 'skipped') return 'attention'
  return 'muted'
}

/** "2 of 3 items match", then the other counts that are not zero; null before a verdict. */
export function countsWords(counts: DriftCounts | null): Words[] | null {
  if (!counts) return null
  const out: Words[] = [{ key: 'specs.drift.counts.matches', values: { matches: counts.matches, count: counts.items } }]
  if (counts.partial > 0) out.push({ key: 'specs.drift.counts.partial', values: { count: counts.partial } })
  if (counts.differs > 0) out.push({ key: 'specs.drift.counts.differs', values: { count: counts.differs } })
  if (counts.notAddressed > 0) out.push({ key: 'specs.drift.counts.notAddressed', values: { count: counts.notAddressed } })
  if (counts.suggestions > 0) out.push({ key: 'specs.drift.counts.suggestions', values: { count: counts.suggestions } })
  if (counts.unexpected > 0) out.push({ key: 'specs.drift.counts.unexpected', values: { count: counts.unexpected } })
  // SYNC-6: changed files no document's code link covers (information only)
  if (counts.uncovered !== undefined && counts.uncovered > 0) out.push({ key: 'specs.drift.counts.uncovered', values: { count: counts.uncovered } })
  // DSI-1: what the repository's API files lack of the project's API contracts
  if (counts.contractChanges !== undefined && counts.contractChanges > 0) out.push({ key: 'specs.drift.counts.contractChanges', values: { count: counts.contractChanges } })
  return out
}

/** The head commit as GitHub shortens it. */
export function shortSha(sha: string): string {
  return sha.slice(0, 7)
}

/** Only links to GitHub's web pages are drawn as links (the server builds them; this keeps a bad value inert). */
export function safeGitHubUrl(url: string | null): string | null {
  if (!url) return null
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : null
  } catch {
    return null
  }
}

/** `owner/name#12` for a GitHub pull request, `group/project!12` for a GitLab merge request (GitLab's own reference). */
export function pullRequestLabel(check: Pick<DriftCheck, 'repository' | 'pullRequest'>): string {
  return `${check.repository.fullName}${check.repository.provider === 'gitlab' ? '!' : '#'}${check.pullRequest.number}`
}

const DRIFT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * The drift check whose suggestions the spec page's address asks for (`?drift=<id>`, the check run's "Review the
 * suggested spec changes" link); null without one or for a value that is not an id.
 */
export function driftFilterOf(search: string): string | null {
  const value = new URLSearchParams(search).get('drift')
  return value && DRIFT_ID.test(value) ? value.toLowerCase() : null
}

/**
 * The drift check a check run's or commit status's "Details" link names (`/settings/drift-checks?check=<id>`), which the
 * Drift checks list marks and scrolls to; null without one or for a value that is not an id.
 */
export function linkedCheckOf(search: string): string | null {
  const value = new URLSearchParams(search).get('check')
  return value && DRIFT_ID.test(value) ? value.toLowerCase() : null
}

/** The words of the automatic review in Cowork (PRQ-1): where a review stands, why it did not come to its end, and why a press was refused. */
import type { FindingSeverity, PullRequestReview, ReviewFinding, ReviewFix } from '@nexgile/platform-client'
import { isMergeRequestUrl, requestHostOf } from '@nexgile/shared/threads/pull-requests'
import { codeOf, reasonOf, serviceWords } from '../../shell/errors'
import { agentsProblem, type AgentsProblem } from '../agents/agents-errors'

/** Where each host has its pull requests; GitHub is what is left. */
const PAGES = { gitlab: /^\S+?\/-\/merge_requests\/(\d+)/, azure_devops: /^\S+?\/pullrequest\/(\d+)/i, bitbucket: /^\S+?\/pull-requests\/(\d+)/, github: /^https:\/\/[^/\s]+\/[^/\s]+\/[^/\s]+\/pull\/(\d+)(?![^/?#])/ } as const

/** Which pull request an address names: its first page, whatever part of it the address opens, and its number. Null when it names none. */
export function pullRequestAt(url: string): { url: string; number: number } | null {
  const [page, digits] = PAGES[requestHostOf(url) ?? 'github'].exec(url) ?? []
  const number = Number(digits ?? 0)
  return page && Number.isSafeInteger(number) && number > 0 ? { url: page, number } : null
}

/** GitLab calls it a merge request. */
const MERGE_REQUEST_KEYS: Readonly<Record<string, string>> = {
  'cloud.review.fix.hint': 'cloud.review.mergeRequest.fixHint',
  'cloud.review.fix.pullRequest': 'cloud.review.mergeRequest.name',
  'cloud.review.refused.fork': 'cloud.review.mergeRequest.refusedFork',
  'cloud.review.refused.pullRequestClosed': 'cloud.review.mergeRequest.refusedClosed',
  'cloud.review.why.author': 'cloud.review.mergeRequest.author',
  'cloud.review.why.closed': 'cloud.review.mergeRequest.closed',
  'cloud.review.why.draft': 'cloud.review.mergeRequest.draft',
  'cloud.review.why.fork': 'cloud.review.mergeRequest.fork',
  'cloud.review.why.forkUnreadable': 'cloud.review.mergeRequest.forkUnreadable',
  'cloud.review.why.limitPullRequest': 'cloud.review.mergeRequest.limit',
}
/** The same words for the pull request of this address, as its host calls it. */
export const keyAt = (url: string, key: string): string => (isMergeRequestUrl(url) ? (MERGE_REQUEST_KEYS[key] ?? key) : key)

export const SEVERITY_KEYS: Readonly<Record<FindingSeverity, string>> = { must: 'cloud.review.severity.must', should: 'cloud.review.severity.should', note: 'cloud.review.severity.note' }
export const COUNT_KEYS: Readonly<Record<FindingSeverity, string>> = { must: 'cloud.review.count.must', should: 'cloud.review.count.should', note: 'cloud.review.count.note' }
export const CERTAINTY_KEYS: Readonly<Record<ReviewFinding['certainty'], string>> = { sure: 'cloud.review.certainty.sure', likely: 'cloud.review.certainty.likely', unsure: 'cloud.review.certainty.unsure' }

const STEP_KEYS: Readonly<Record<PullRequestReview['step'], string>> = { look: 'cloud.review.now.look', check: 'cloud.review.now.check', write: 'cloud.review.now.write' }

const WHY_KEYS: Readonly<Record<string, string>> = {
  cost_limit: 'cloud.review.why.cost',
  day_cost_limit: 'cloud.review.why.day',
  budget_ended: 'cloud.review.why.budget',
  timeout: 'cloud.review.why.time',
  turn_failed: 'cloud.review.why.model',
  unreadable_answer: 'cloud.review.why.model',
  no_ai_connection: 'cloud.review.why.noModel',
  runner_unavailable: 'cloud.review.why.workspace',
  checkout_failed: 'cloud.review.why.commit',
  running_limit: 'cloud.review.why.busy',
  plan_limit: 'cloud.review.why.plan',
  runner_time_limit: 'cloud.review.why.hours',
  host_unavailable: 'cloud.review.why.host',
  switched_off: 'cloud.review.why.off',
  newer_commit: 'cloud.review.why.newer',
  closed: 'cloud.review.why.closed',
  draft: 'cloud.review.why.draft',
  author_left_out: 'cloud.review.why.author',
  fork_left_out: 'cloud.review.why.fork',
  stranger_left_out: 'cloud.review.why.stranger',
  fork_unreadable: 'cloud.review.why.forkUnreadable',
  pr_cost_limit: 'cloud.review.why.limitPullRequest',
  repository_day_limit: 'cloud.review.why.limitDay',
  repository_month_limit: 'cloud.review.why.limitMonth',
}

/** Where the review stands, as one sentence; null once it is done. */
export function standKey(review: PullRequestReview | null): string | null {
  if (!review) return 'cloud.review.none'
  if (review.status === 'queued') return 'cloud.review.now.waits'
  if (review.status === 'running') return STEP_KEYS[review.step]
  if (review.status === 'completed') return null
  return review.reason !== null && Object.hasOwn(WHY_KEYS, review.reason) ? WHY_KEYS[review.reason]! : 'cloud.review.why.other'
}

/** What the review followed of the team's rules (PRQ-2): the files that were read, and whether one of them could not be. */
export function rulesOf(review: PullRequestReview | null): { files: string[]; isOneUnread: boolean } {
  const files = review?.rules?.files ?? []
  return { files: files.filter((f) => f.state === 'read' || f.state === 'cut').map((f) => f.path), isOneUnread: files.some((f) => f.state !== 'read' && f.state !== 'empty') }
}

/** The rules that open findings break, the first one found first. */
export const brokenRules = (findings: readonly ReviewFinding[]): string[] => [...new Set(findings.flatMap((f) => (f.status === 'open' && f.rule ? [f.rule.text] : [])))]

/** How the thread that repairs a finding stands. */
export function fixKey(fix: Pick<ReviewFix, 'state'> & { pullRequest: object | null }): string {
  switch (fix.state) {
    case 'queued':
    case 'starting':
      return 'cloud.review.fix.begins'
    case 'working':
      return 'cloud.review.fix.works'
    case 'needs_you':
      return 'cloud.review.fix.asks'
    case 'finished':
      return fix.pullRequest ? 'cloud.review.fix.done' : 'cloud.review.fix.nothing'
    case 'failed':
      return 'cloud.review.fix.failed'
    case 'stopped':
      return 'cloud.review.fix.stopped'
  }
}

export type ReviewProblem = AgentsProblem

const REFUSED_KEYS: Readonly<Record<string, string>> = {
  solved: 'cloud.review.refused.solved',
  closed: 'cloud.review.refused.closed',
  pull_request_closed: 'cloud.review.refused.pullRequestClosed',
  fork: 'cloud.review.refused.fork',
  access_lost: 'cloud.review.refused.access',
  review_off: 'cloud.review.refused.off',
}

export function reviewProblem(error: unknown): ReviewProblem {
  if (codeOf(error) === 'conflict') {
    const reason = reasonOf(error)
    if (reason && Object.hasOwn(REFUSED_KEYS, reason)) return { key: REFUSED_KEYS[reason]! }
  }
  const ofService = serviceWords(error)
  if (ofService) return ofService
  if (codeOf(error) === 'unavailable') return { key: 'cloud.review.refused.host' }
  if (codeOf(error) === 'not_found') return { key: 'cloud.review.refused.gone' }
  return agentsProblem(error)
}

export interface ChangeLine {
  kind: 'old' | 'new'
  /** In the file: before the proposal for an old line, after it for a new one. */
  number: number
  text: string
}

const linesOf = (text: string): string[] => (text === '' ? [] : text.replace(/\r?\n$/, '').split(/\r?\n/))

/** The lines that a finding is about, and what would stand in their place. */
export function changeLines(f: Pick<ReviewFinding, 'line' | 'startLine' | 'code' | 'suggestion'>): ChangeLine[] {
  const first = f.startLine ?? f.line
  const old: ChangeLine[] = linesOf(f.code).map((text, i) => ({ kind: 'old', number: first + i, text }))
  // an empty proposal takes the lines away
  return [...old, ...linesOf(f.suggestion ?? '').map((text, i): ChangeLine => ({ kind: 'new', number: first + i, text }))]
}

export interface WordsPart {
  text: string
  isCode: boolean
}

/** The agent writes names from the code between backticks. Nothing else in its words has a meaning here. */
export function wordsParts(text: string): WordsPart[] {
  // the parts at odd places are the ones that stood between backticks
  return text.split(/`([^`\n]+)`/).flatMap((part, i): WordsPart[] => (part === '' ? [] : [{ text: part, isCode: i % 2 === 1 }]))
}

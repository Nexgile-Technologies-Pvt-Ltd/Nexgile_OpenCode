/**
 * #2305: what keeps a request from merging that its checks, its reviews and its conflicts do not say.
 *
 * - **A queue.** A branch of GitHub can have a merge queue, a project of GitLab a merge train: nobody merges into the branch
 *   then, a request is put in, tried together with those before it, and merged by the host when its turn comes, or thrown out.
 * - **A rule.** Conversations that have to be resolved, signed commits, a check that never began, and what each host has more.
 *
 * Each host puts both into its `PrView`. Pure and browser-safe.
 */
import { z } from 'zod'

/**
 * Why a queue threw a request out. `checks`: they failed together with those before it; `conflict`: it does not fit to them; `person`:
 * somebody took it out; `unknown`: the host says something else, or nothing.
 */
export const PR_QUEUE_OUT = ['checks', 'conflict', 'person', 'unknown'] as const
export type PrQueueOut = (typeof PR_QUEUE_OUT)[number]

/** The queue of the branch that a request goes into. */
export interface PrQueue {
  /** It waits there now. */
  isIn: boolean
  /** From 1, when the host counts. */
  place?: number
  /** When it was thrown out last, and has not been put in again. */
  out?: { at: string; why: PrQueueOut }
}

/**
 * What a rule still wants. `issue`: a ticket that it names; `title`: another title; `locked`: a file is locked by somebody; `time`: it may be merged
 * later only; `other_request`: another request first; `rule`: something else, with the host's own words in `names` where it has some.
 */
export const PR_WANTS = ['conversations', 'checks', 'signatures', 'issue', 'title', 'locked', 'security', 'time', 'other_request', 'rule'] as const
export const prWantsSchema = z.object({
  what: z.enum(PR_WANTS),
  /** The checks that did not begin, or the host's own name of the rule. */
  names: z.array(z.string().max(200)).max(5).optional(),
})
export type PrWants = z.infer<typeof prWantsSchema>

/** One of each kind, with at most five names of it. */
export function wantsOf(all: readonly PrWants[]): PrWants[] {
  const found = new Map<PrWants['what'], Set<string>>()
  for (const { what, names } of all) {
    const named = found.get(what) ?? new Set()
    for (const name of names ?? []) if (name.trim()) named.add(name.replace(/\s+/g, ' ').trim().slice(0, 200))
    found.set(what, named)
  }
  return [...found].map(([what, names]) => ({ what, ...(names.size > 0 ? { names: [...names].slice(0, 5) } : {}) }))
}

// ─── GitHub ─────────────────────────────────────────────────────────────────

/**
 * What GitHub says beside `gh pr view`, in one question. `gh` has no field for the queue. A GitHub Enterprise Server from before 3.12 knows no
 * queue: the question is then asked without it (`githubRulesQuery(false)`).
 */
export const githubRulesQuery = (hasQueues: boolean): string => `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      id
      baseRefName${hasQueues ? `
      isMergeQueueEnabled
      isInMergeQueue
      mergeQueueEntry { position }
      timelineItems(last: 1, itemTypes: [ADDED_TO_MERGE_QUEUE_EVENT, REMOVED_FROM_MERGE_QUEUE_EVENT]) {
        nodes { __typename ... on RemovedFromMergeQueueEvent { createdAt reason } }
      }` : ''}
      reviewThreads(first: 100) { nodes { isResolved } }
      baseRef { refUpdateRule { requiresConversationResolution requiresLinearHistory requiresSignatures requiredStatusCheckContexts } }
    }
  }
}`

/** Puts a pull request into the queue at the commit that was read. In the form of `gh`'s own merges, which is what the runner lets through to GitHub. */
export const ENQUEUE = 'mutation PullRequestEnqueue($input: EnqueuePullRequestInput!) { enqueuePullRequest(input: $input) { clientMutationId } }'

/** What a host without merge queues says to the question with them. */
export const KNOWS_NO_QUEUE = /(?:isMergeQueueEnabled|isInMergeQueue|mergeQueueEntry|MERGE_QUEUE_EVENT|RemovedFromMergeQueueEvent)/

export interface GitHubRules {
  /** Its node, which the queue takes. */
  id?: string
  queue?: PrQueue
  /** The branch takes no merge commits. */
  isLinear: boolean
  /** What the branch's rules let it be merged with; absent: they say nothing of it. */
  methods?: Array<'merge' | 'squash' | 'rebase'>
  /** What the rules ask for that can be seen from here. */
  asks: { conversations: boolean; signatures: boolean; checks: string[] }
  unresolved: number
}

const obj = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {})
const list = (value: unknown): Array<Record<string, unknown>> => (Array.isArray(value) ? value.map(obj) : [])
const texts = (value: unknown): string[] => (Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string' && one !== '') : [])

/** GitHub documents the words of `reason` nowhere; `failed_checks` is what it says when they failed. */
function outOf(reason: unknown): PrQueueOut {
  const said = String(reason ?? '').toLowerCase()
  if (/check|ci_|timed?_?out|timeout/.test(said)) return 'checks'
  if (/conflict/.test(said)) return 'conflict'
  return /manual|dequeue|user|request/.test(said) ? 'person' : 'unknown'
}

/** The branch that it goes into, from the answer to `githubRulesQuery`. */
export const baseOfRules = (answer: unknown): string | undefined => {
  const name = obj(obj(obj(obj(answer).data).repository).pullRequest).baseRefName
  return typeof name === 'string' && name !== '' ? name : undefined
}

/** `answer`: of `githubRulesQuery`; `rules`: of `GET /repos/{owner}/{repo}/rules/branches/{branch}`, the rules of sets that count for the branch. */
export function githubRulesOf(answer: unknown, rules: unknown): GitHubRules {
  const pull = obj(obj(obj(obj(answer).data).repository).pullRequest)
  const own = obj(obj(pull.baseRef).refUpdateRule)
  const last = list(obj(pull.timelineItems).nodes).at(-1)
  const place = Number(obj(pull.mergeQueueEntry).position)
  const isIn = pull.isInMergeQueue === true
  const sets = list(rules).map(rule => ({ type: String(rule.type), says: obj(rule.parameters) }))
  const of = (type: string) => sets.filter(rule => rule.type === type)
  // each set that names some lets only those through
  const named = of('pull_request').map(rule => texts(rule.says.allowed_merge_methods)).filter(one => one.length > 0)
  const isLinear = own.requiresLinearHistory === true || of('required_linear_history').length > 0
  const methods = (['merge', 'squash', 'rebase'] as const).filter(method => named.every(one => one.includes(method)) && !(isLinear && method === 'merge'))
  return {
    ...(typeof pull.id === 'string' ? { id: pull.id } : {}),
    ...(pull.isMergeQueueEnabled === true || isIn ? {
      queue: {
        isIn,
        ...(isIn && Number.isSafeInteger(place) && place > 0 ? { place } : {}),
        ...(!isIn && last?.__typename === 'RemovedFromMergeQueueEvent' && typeof last.createdAt === 'string' ? { out: { at: last.createdAt, why: outOf(last.reason) } } : {}),
      },
    } : {}),
    isLinear,
    ...(named.length > 0 || isLinear ? { methods } : {}),
    asks: {
      conversations: own.requiresConversationResolution === true || of('pull_request').some(rule => rule.says.required_review_thread_resolution === true),
      signatures: own.requiresSignatures === true || of('required_signatures').length > 0,
      checks: [...new Set([...texts(own.requiredStatusCheckContexts), ...of('required_status_checks').flatMap(rule => list(rule.says.required_status_checks).map(one => String(one.context ?? '')))])].filter(Boolean),
    },
    unresolved: list(obj(pull.reviewThreads).nodes).filter(thread => thread.isResolved === false).length,
  }
}

/**
 * What holds a pull request that GitHub says is `BLOCKED`. `checks`: the names of those that it has. Signatures come last: GitHub does not say here
 * whether the commits have them, so they are named only when nothing else is found.
 */
export function githubWants(rules: GitHubRules, checks: readonly string[]): PrWants[] {
  const missing = rules.asks.checks.filter(name => !checks.includes(name))
  const found = wantsOf([
    ...(rules.asks.conversations && rules.unresolved > 0 ? [{ what: 'conversations' as const }] : []),
    ...(missing.length > 0 ? [{ what: 'checks' as const, names: missing }] : []),
  ])
  return found.length > 0 ? found : [{ what: rules.asks.signatures ? 'signatures' : 'rule' }]
}

// ─── GitLab ─────────────────────────────────────────────────────────────────

/** `detailed_merge_status` (https://docs.gitlab.com/api/merge_requests/#merge-status) that neither the pipeline, the approvals nor a conflict says. */
const GITLAB_WANTS: Readonly<Record<string, PrWants['what'] | undefined>> = {
  discussions_not_resolved: 'conversations', jira_association_missing: 'issue', locked_lfs_files: 'locked', locked_paths: 'locked', merge_request_blocked: 'other_request', merge_time: 'time',
  security_policy_violations: 'security', status_checks_must_pass: 'checks', title_regex: 'title',
}
/** Said in other words on the card already: the pipeline, the approvals, a reviewer; or it passes in a moment. */
const GITLAB_SAID = new Set(['mergeable', 'conflict', 'need_rebase', 'draft_status', 'unchecked', 'checking', 'preparing', 'approvals_syncing', 'ci_must_pass', 'ci_still_running', 'not_approved', 'requested_changes', 'not_open', 'commits_status', ''])

export function gitlabWants(status: string | null | undefined): PrWants[] {
  const said = (status ?? '').toLowerCase()
  const what = GITLAB_WANTS[said]
  return what ? [{ what }] : GITLAB_SAID.has(said) ? [] : [{ what: 'rule' }]
}

/** GitLab writes why into a note of its own: "removed this merge request from the merge train because …". Null: the note is about something else. */
export function gitlabOutOfTrain(note: string): PrQueueOut | null {
  const said = /^(?:removed this merge request from the merge train|aborted automatic (?:add to merge train|merge))\b(?: because ([\s\S]*))?/i.exec(note.trim())
  if (!said) return null
  const why = (said[1] ?? '').toLowerCase()
  if (!why) return 'person'
  return /conflict/.test(why) ? 'conflict' : /pipeline|check/.test(why) ? 'checks' : 'unknown'
}

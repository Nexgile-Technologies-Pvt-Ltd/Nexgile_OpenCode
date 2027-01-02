/**
 * What GitLab, Azure DevOps and Bitbucket say of a pull request's checks and reviews, in the words `gh pr view` has for GitHub's
 * (`PrView`), so that `summarizePr` gives a pull request of every host the same state, checks and review. The cloud runner
 * (its PR cards, `apps/cloud-runner/src/{gitlab,azure-devops,bitbucket}`) and platform-api (the pull requests that work items
 * follow, `apps/platform-api/src/specs/github`) read the hosts with clients of their own and take both from here.
 *
 * `…Of(json)` reads the parts of a host's answer that count; the others put them in GitHub's words:
 *
 * - **GitLab**, the head pipeline as one check named "pipeline": `success` passes; `failed` fails; `created`,
 *   `waiting_for_resource`, `preparing`, `pending`, `scheduled` are queued and `running`, `canceling` in progress (pending);
 *   `manual` waits for someone to start a job (pending); `canceled` and `skipped` are done without failing, as GitHub's cancelled
 *   and skipped checks are; an unknown status is pending (never passing); no pipeline: none. Review: `requested_changes` → changes
 *   requested; approvals still needed → review required; approved by someone → approved; else none.
 * - **Azure DevOps**, the newest status of each name (`succeeded` passes, `notApplicable` is skipped, `failed` and `error` fail,
 *   `pending` and `notSet` are pending), the builds that branch policies ask for (`approved` passes, `rejected` and `broken` fail,
 *   `queued` waits, `running` runs), and a status that a policy asks for and nobody has posted yet, which is pending. Review: a vote
 *   -10 (rejected) or -5 (waiting for the author) → changes requested; a policy on reviewers that isn't met → review required; a vote
 *   10 or 5 → approved; else none.
 * - **Bitbucket**, the build statuses of the newest commit: `SUCCESSFUL` passes, `FAILED` fails, `STOPPED` and `CANCELLED` are done
 *   without failing, and `INPROGRESS` or an unknown one is pending. Review: somebody asked for changes → changes requested; approvals
 *   that a merge check asks for are missing → review required; somebody approved → approved; else none.
 * - **What a rule still wants** beside these (`PrWants`): `azureWants`, `BitbucketMergeChecks.wants`, and for GitLab `gitlabWants`.
 *
 * Pure and browser-safe.
 */
import { wantsOf, type PrWants } from './pr-holds.ts'
import type { PrCheck } from './pr-watch.ts'

export type HostReviewDecision = 'CHANGES_REQUESTED' | 'REVIEW_REQUIRED' | 'APPROVED'

const obj = (v: unknown): Record<string, unknown> => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const text = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)
const objects = (v: unknown): Array<Record<string, unknown>> => (Array.isArray(v) ? v.map(obj) : [])

// ─── GitLab ─────────────────────────────────────────────────────────────────

export interface GitLabPipeline {
  status: string
  web_url?: string | null
}

/** `GET /projects/:id/merge_requests/:iid/approvals`, the fields read here. */
export interface GitLabApprovals {
  approved: boolean
  approvals_required: number
  approvals_left: number
  approved_by: Array<{ user: { username: string } }>
}

export const NO_APPROVALS: GitLabApprovals = { approved: false, approvals_required: 0, approvals_left: 0, approved_by: [] }

export function gitlabApprovalsOf(json: unknown): GitLabApprovals {
  const o = obj(json)
  return {
    approved: o.approved === true,
    approvals_required: typeof o.approvals_required === 'number' ? o.approvals_required : 0,
    approvals_left: typeof o.approvals_left === 'number' ? o.approvals_left : 0,
    approved_by: objects(o.approved_by).flatMap(x => {
      const username = obj(x.user).username
      return typeof username === 'string' ? [{ user: { username } }] : []
    }),
  }
}

/** GitLab's pipeline statuses (Pipelines API, checked 2026-12-04) as a check run's `status` and `conclusion`. */
const PIPELINE: Readonly<Record<string, Pick<PrCheck, 'status' | 'conclusion'>>> = {
  success: { status: 'COMPLETED', conclusion: 'SUCCESS' },
  failed: { status: 'COMPLETED', conclusion: 'FAILURE' },
  canceled: { status: 'COMPLETED', conclusion: 'CANCELLED' },
  skipped: { status: 'COMPLETED', conclusion: 'SKIPPED' },
  created: { status: 'QUEUED', conclusion: null },
  waiting_for_resource: { status: 'QUEUED', conclusion: null },
  preparing: { status: 'QUEUED', conclusion: null },
  pending: { status: 'QUEUED', conclusion: null },
  scheduled: { status: 'QUEUED', conclusion: null },
  running: { status: 'IN_PROGRESS', conclusion: null },
  canceling: { status: 'IN_PROGRESS', conclusion: null },
  manual: { status: 'WAITING', conclusion: null },
}

/** The head pipeline as one check (none without a pipeline). */
export function gitlabChecks(pipeline: GitLabPipeline | null | undefined): PrCheck[] {
  if (!pipeline || typeof pipeline.status !== 'string') return []
  const known = PIPELINE[pipeline.status.toLowerCase()] ?? { status: 'IN_PROGRESS', conclusion: null }
  return [{ __typename: 'CheckRun', name: 'pipeline', workflowName: 'GitLab', ...known, detailsUrl: pipeline.web_url ?? null }]
}

/**
 * Whether an account of GitLab belongs to a program. GitLab says so (`bot`) only of the account that asks (`/user`) and at `/users/:id`; beside a
 * note, a merge request, a push or an approval there is the user name alone. Those that it makes itself: `project_12_bot_…` and `group_12_bot_…`
 * for the tokens of a project or a group, `service_account_…` for a service account (docs.gitlab.com/api/service_accounts, read 2027-01-02).
 */
export const isGitlabProgram = (author: unknown): boolean => {
  const { bot, username } = obj(author)
  return bot === true || (typeof username === 'string' && /^(?:(?:project|group)_\d+_bot|service_account)(?:_|$)/.test(username))
}

/** `mergeStatus`: the merge request's `detailed_merge_status`. */
export function gitlabReview(mergeStatus: string | null | undefined, approvals: GitLabApprovals): HostReviewDecision | null {
  if ((mergeStatus ?? '').toLowerCase() === 'requested_changes') return 'CHANGES_REQUESTED'
  if (approvals.approvals_left > 0) return 'REVIEW_REQUIRED'
  return approvals.approved_by.length > 0 ? 'APPROVED' : null
}

// ─── Azure DevOps ───────────────────────────────────────────────────────────

export interface AzureStatus {
  id: number
  /** `genre/name`, or the name alone. */
  context: string
  state: string
  targetUrl: string | null
  iteration: number | null
}

/** A branch policy as it stands for one pull request. */
export interface AzurePolicy {
  type: string
  /** `queued`, `running`, `approved`, `rejected`, `notApplicable` or `broken`. */
  status: string
  blocking: boolean
  settings: Record<string, unknown>
  buildId: number | null
  /** How Azure DevOps calls this kind of policy. */
  name?: string
}

/** The kinds of branch policies this reads, by their ids at Azure DevOps ("Policy types"), the same in every organisation. */
export const AZURE_POLICY = {
  build: '0609b952-1397-4640-95ec-e00a01b2c241',
  status: 'cbdc66da-9728-4af8-aada-9a5a32e4a226',
  minimumReviewers: 'fa4e907d-c16b-4a4c-9dfa-4906e5d171dd',
  requiredReviewers: 'fd2167ab-b0be-447a-8ec8-39368250530e',
  mergeStrategy: 'fa4e907d-c16b-4a4c-9dfa-4916e5d171ab',
  comments: 'c6a1889d-b943-4856-b76f-9e46bb6b0df2',
  workItems: '40e92b44-2fe1-4dd6-b3d8-74a9c21d0c6e',
} as const

/** The statuses of `pullRequests/{id}/statuses`, whatever push they are of. */
export const azureStatusesOf = (json: unknown): AzureStatus[] =>
  objects(obj(json).value).flatMap((s): AzureStatus[] => {
    const { genre, name } = obj(s.context)
    if (typeof s.id !== 'number' || !text(name)) return []
    return [{ id: s.id, context: text(genre) ? `${genre}/${name}` : String(name), state: text(s.state) ?? 'notSet', targetUrl: text(s.targetUrl), iteration: typeof s.iterationId === 'number' ? s.iterationId : null }]
  })

/** The number of the last push, of `pullRequests/{id}/iterations`. */
export const azureLastIterationOf = (json: unknown): number => Math.max(0, ...objects(obj(json).value).map(i => (typeof i.id === 'number' ? i.id : 0)))

/** The newest status of each name, of the last push to the branch: one of an earlier push says nothing about the files now. */
export function azureNewestStatuses(all: readonly AzureStatus[], lastIteration: number): AzureStatus[] {
  const newest = new Map<string, AzureStatus>()
  for (const s of all.filter(s => s.iteration === null || s.iteration === lastIteration).sort((x, y) => x.id - y.id)) newest.set(s.context.toLowerCase(), s)
  return [...newest.values()]
}

/** How the branch policies stand, of `policy/evaluations`. */
export const azurePoliciesOf = (json: unknown): AzurePolicy[] =>
  objects(obj(json).value).flatMap((e): AzurePolicy[] => {
    const policy = obj(e.configuration)
    if (policy.isEnabled === false || policy.isDeleted === true) return []
    const build = obj(e.context).buildId
    const name = text(obj(policy.type).displayName)
    return [{ type: (text(obj(policy.type).id) ?? '').toLowerCase(), status: text(e.status) ?? 'queued', blocking: policy.isBlocking !== false, settings: obj(policy.settings), buildId: typeof build === 'number' ? build : null, ...(name ? { name } : {}) }]
  })

/** `state` of a status, as a commit status of GitHub. */
const AZURE_STATE: Readonly<Record<string, string>> = { succeeded: 'SUCCESS', failed: 'FAILURE', error: 'ERROR', pending: 'PENDING', notSet: 'PENDING' }
/** A build's evaluation, as a check run of GitHub. */
const AZURE_BUILD: Readonly<Record<string, Pick<PrCheck, 'status' | 'conclusion'>>> = {
  approved: { status: 'COMPLETED', conclusion: 'SUCCESS' },
  rejected: { status: 'COMPLETED', conclusion: 'FAILURE' },
  broken: { status: 'COMPLETED', conclusion: 'FAILURE' },
  running: { status: 'IN_PROGRESS', conclusion: null },
}

const said = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)

/** `url`: the pull request's page. */
export function azureChecks(f: { statuses: readonly AzureStatus[]; policies: readonly AzurePolicy[]; url: string }): PrCheck[] {
  const own = f.statuses.map((s): PrCheck => (s.state === 'notApplicable'
    ? { __typename: 'CheckRun', name: s.context, status: 'COMPLETED', conclusion: 'SKIPPED', detailsUrl: s.targetUrl }
    : { __typename: 'StatusContext', context: s.context, state: AZURE_STATE[s.state] ?? 'PENDING', targetUrl: s.targetUrl }))
  const posted = new Set(f.statuses.map(s => s.context.toLowerCase()))
  const asked = f.policies.filter(p => p.status !== 'notApplicable').flatMap((p): PrCheck[] => {
    if (p.type === AZURE_POLICY.build) {
      const project = f.url.slice(0, f.url.indexOf('/_git/'))
      return [{ __typename: 'CheckRun', name: said(p.settings.displayName) ?? 'Build', workflowName: 'Azure Pipelines', ...(AZURE_BUILD[p.status] ?? { status: 'QUEUED', conclusion: null }), detailsUrl: p.buildId === null ? null : `${project}/_build/results?buildId=${p.buildId}` }]
    }
    const name = said(p.settings.statusName)
    if (p.type !== AZURE_POLICY.status || !name || p.status === 'approved') return []
    const genre = said(p.settings.statusGenre)
    const context = genre ? `${genre}/${name}` : name
    return posted.has(context.toLowerCase()) ? [] : [{ __typename: 'StatusContext', context, state: 'PENDING', targetUrl: null }]
  })
  return [...own, ...asked]
}

/** The required policies that are not met. How it may be merged is no condition. */
export const azureUnmet = (policies: readonly AzurePolicy[]): AzurePolicy[] => policies.filter(p => p.blocking && p.type !== AZURE_POLICY.mergeStrategy && p.status !== 'approved' && p.status !== 'notApplicable')

/** #2305: what the required policies still want that the checks and the review do not say. */
export function azureWants(policies: readonly AzurePolicy[]): PrWants[] {
  const isSaid = new Set<string>([AZURE_POLICY.build, AZURE_POLICY.status, AZURE_POLICY.minimumReviewers, AZURE_POLICY.requiredReviewers])
  return wantsOf(azureUnmet(policies).filter(p => !isSaid.has(p.type)).map(p => (
    p.type === AZURE_POLICY.comments ? { what: 'conversations' } : p.type === AZURE_POLICY.workItems ? { what: 'issue' } : { what: 'rule', ...(p.name ? { names: [p.name] } : {}) }
  )))
}

export function azureReview(votes: readonly number[], policies: readonly AzurePolicy[]): HostReviewDecision | null {
  if (votes.some(v => v < 0)) return 'CHANGES_REQUESTED'
  if (azureUnmet(policies).some(p => p.type === AZURE_POLICY.minimumReviewers || p.type === AZURE_POLICY.requiredReviewers)) return 'REVIEW_REQUIRED'
  return votes.some(v => v > 0) ? 'APPROVED' : null
}

// ─── Bitbucket ──────────────────────────────────────────────────────────────

/** A build status of a commit. */
export interface BitbucketBuild {
  name: string
  /** `SUCCESSFUL`, `FAILED`, `INPROGRESS`, `STOPPED` (Data Center: `CANCELLED`), or one that a later version has. */
  state: string
  url: string | null
}

/** The build statuses of a commit, which Bitbucket Cloud and Data Center answer alike. */
export const bitbucketBuildsOf = (json: unknown): BitbucketBuild[] =>
  objects(obj(json).values).flatMap(s => {
    const name = text(s.name) ?? text(s.key)
    return name ? [{ name, state: text(s.state) ?? '', url: text(s.url) }] : []
  })

const BITBUCKET_STATE: Readonly<Record<string, string | undefined>> = { SUCCESSFUL: 'SUCCESS', FAILED: 'FAILURE' }
const STOPPED: ReadonlySet<string> = new Set(['STOPPED', 'CANCELLED'])

export const bitbucketChecks = (builds: readonly BitbucketBuild[]): PrCheck[] =>
  builds.map((b): PrCheck => (STOPPED.has(b.state)
    ? { __typename: 'CheckRun', name: b.name, status: 'COMPLETED', conclusion: 'CANCELLED', detailsUrl: b.url }
    : { __typename: 'StatusContext', context: b.name, state: BITBUCKET_STATE[b.state] ?? 'PENDING', targetUrl: b.url }))

/** Whether each of those who gave a verdict approved it (Bitbucket Cloud's `participants`, Data Center's `reviewers`). */
export const bitbucketVerdictsOf = (pullRequest: unknown): boolean[] => {
  const { participants, reviewers } = obj(pullRequest)
  const cloud = objects(participants).flatMap(p => (p.approved === true || p.state === 'changes_requested' ? [p.state !== 'changes_requested'] : []))
  return [...cloud, ...objects(reviewers).flatMap(p => (p.status === 'APPROVED' || p.status === 'NEEDS_WORK' ? [p.status === 'APPROVED'] : []))]
}

/** Whether Bitbucket would merge a pull request as it is. */
export interface BitbucketMergeChecks {
  /** Null when Bitbucket did not find out. */
  conflicts: boolean | null
  /** A check of the target branch, or what the token may do, is in the way. */
  blocked: boolean
  /** Approvals are missing. */
  approvalsMissing: boolean
  /** #2305: what else is in the way; absent: nothing that Bitbucket names. */
  wants?: PrWants[]
}

/** Cloud: `minimum_approvals`, `minimum_default_reviewer_approvals`, `minimum_group_approvals` and what may come; Data Center: a sentence. */
const APPROVALS = /approv/i

/** Bitbucket Cloud's `pullrequests/{id}/mergeability/checks`. */
export function bitbucketCloudMergeChecksOf(json: unknown): BitbucketMergeChecks {
  const checks = objects(obj(json).values)
  const git = checks.find(c => c.type === 'git_mergeability_check')
  const inTheWay = checks.filter(c => c.blocking === true && !(c === git && git.reason === 'conflicts'))
  const wants = wantsOf(inTheWay.filter(c => c !== git).map(c => String(obj(c.check).kind ?? '')).filter(kind => !APPROVALS.test(kind) && !/build/i.test(kind)).map(bitbucketWants))
  return {
    conflicts: git?.status === 'PASSED' ? false : git?.reason === 'conflicts' ? true : null,
    blocked: inTheWay.length > 0,
    approvalsMissing: inTheWay.some(c => c.type === 'standard_merge_check' && APPROVALS.test(String(obj(c.check).kind))),
    ...(wants.length > 0 ? { wants } : {}),
  }
}

/** A kind of check of Bitbucket Cloud (`no_incomplete_tasks`), or a sentence of Data Center: both call a conversation that has to be resolved a task. */
function bitbucketWants(said: string): PrWants {
  const name = /^\w+$/.test(said) ? said.replaceAll('_', ' ') : said
  return /\btasks?\b/i.test(name) ? { what: 'conversations' } : { what: 'rule', ...(name.trim() ? { names: [name] } : {}) }
}

/** Bitbucket Data Center's `pull-requests/{id}/merge`. */
export function bitbucketServerMergeChecksOf(json: unknown): BitbucketMergeChecks {
  const merge = obj(json)
  const vetoes = objects(merge.vetoes)
  const conflicts = merge.conflicted === true || merge.outcome === 'CONFLICTED' ? true : merge.outcome === 'UNKNOWN' ? null : merge.conflicted === false ? false : null
  const wants = wantsOf(vetoes.map(v => text(v.summaryMessage) ?? text(v.detailedMessage) ?? '').filter(said => !APPROVALS.test(said) && !/\bbuilds?\b/i.test(said)).map(bitbucketWants))
  return { conflicts, blocked: vetoes.length > 0 || (merge.canMerge === false && conflicts === false), approvalsMissing: vetoes.some(v => APPROVALS.test(`${String(v.summaryMessage)} ${String(v.detailedMessage)}`)), ...(wants.length > 0 ? { wants } : {}) }
}

export function bitbucketReview(verdicts: readonly boolean[], approvalsMissing: boolean): HostReviewDecision | null {
  if (verdicts.includes(false)) return 'CHANGES_REQUESTED'
  if (approvalsMissing) return 'REVIEW_REQUIRED'
  return verdicts.length > 0 ? 'APPROVED' : null
}

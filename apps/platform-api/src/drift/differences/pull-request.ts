/**
 * DFT-2: the differences that the check of a pull request finds (drift-check-kind.ts), from the check to the merge, on every host.
 *
 * - **Written down** (`recordFindingsOfCheck`): each place is looked at again as those of the agent's tool are (check-text.ts,
 *   check-code.ts): the quote must stand in the document that the check read, the extract in the file at the head. What does
 *   not is left out, and the others go on. A pull request that changes the document's own file together with the code is
 *   no difference. Nobody has to answer while it is not merged (`before_merge`).
 * - **A new head**: what its author repaired since the last check is gone (`followPullRequest`).
 * - **The end** (`drift.differences.pull_request`): the pull request is read from its host after a delivery that says it was merged,
 *   closed or opened again, after every check (it may have been merged while the check ran), and once a day for what no webhook
 *   told. Merged: its differences wait for a person. Closed without a merge: they are gone, until it is opened again
 *   (`settlePullRequest`).
 *
 * Log: `drift.differences.checked` and `drift.differences.pull_request` with counts, never a path, a quote or a title.
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import type { DriftDifference, DriftDocument } from '@nexgile/spec-model/agent-jobs-drift'
import type { JobContext, JobRegistry } from '../../jobs/registry.ts'
import { dueWhereOn } from '../../jobs/whose-turn.ts'
import type { GitEvent, GitEventBus } from '../../modules/git/event-bus.ts'
import { HOST_PULL_REQUEST_EVENTS, hostPullRequestOf, saysPullRequests } from '../../modules/git/host-pull-requests.ts'
import { ofClosedProject, readOnlyRow } from '../../specs/authz.ts'
import type { HostProvider } from '../../specs/repo-sync/host-errors.ts'
import type { HostPullRequest, HostRefusal } from '../../specs/urgent-fixes/host.ts'
import { uuidList } from '../../studio/lists.ts'
import { checkNamedCode, type NamedCode } from './check-code.ts'
import { agreesInRepository, changedInRepository, passageOf, type ReadDocument } from './check-text.ts'
import type { DifferencesEnv } from './env.ts'
import { followPullRequest } from './follow-code.ts'
import { recordDifferences, settlePullRequest, type FoundBy, type FoundDifference } from './record.ts'

export const DIFFERENCES_PULL_REQUEST_SUBSCRIBER = 'drift.differences.pull_requests'
export const DIFFERENCES_PULL_REQUEST_JOB = 'drift.differences.pull_request'
export const DIFFERENCES_PULL_REQUESTS_LOOK_JOB = 'drift.differences.pull_requests_look'
/** With the worker's backoff about ten minutes; the daily look reads an open one again. */
const READ_ATTEMPTS = 6
const LOOK_EVERY_SECONDS = 24 * 3600
/** Pull requests that one look reads again; the ones that were found longest ago first. */
const LOOK_BATCH = 500
/** The Git host has this long to say what stands in the files of one check. */
const HOST_WITHIN_MS = 60_000

// ---- what a check found ----

export interface CheckOfPullRequest {
  /** The same for the same run of the check. */
  key: string
  projectId: string
  repositoryId: string
  prNumber: number
  headSha: string
}

export interface FindingsOfCheck {
  /** The differences that this check found, known ones included. */
  found: number
  /** Those of them in which the code may be wrong: nobody decided, or somebody decided that it is. */
  counting: number
  /** How many more it found than are written down. */
  left: number
}

/** Writes down what a check found; `documents`: what it compared, by the name its answer has for them. */
export async function recordFindingsOfCheck(env: DifferencesEnv, orgId: string, check: CheckOfPullRequest, documents: ReadonlyMap<DriftDocument, ReadDocument>, all: readonly DriftDifference[], more: number): Promise<FindingsOfCheck> {
  const { projectId, repositoryId, prNumber, headSha } = check
  const read = new Map([...documents.values()].map((d) => [d.id, d]))
  const named = all.map((d) => d.code.map((c): NamedCode => ({ repositoryId, commit: headSha, path: c.path, line: c.line, extract: c.extract, value: c.value || null })))
  const code = await checkNamedCode(env, orgId, projectId, named.flat(), { byAgent: true, withinMs: HOST_WITHIN_MS })
  const texts = all.length > 0 ? await changedInRepository(env, orgId, projectId, [...read.keys()], { repositoryId, commit: headSha }, { withinMs: HOST_WITHIN_MS }) : new Map<string, string>()
  const kept: FoundDifference[] = []
  let refused = 0
  let changedToo = 0
  let at = 0
  for (const d of all) {
    const own = code.slice(at, (at += d.code.length)).flatMap((c) => (c.is === 'refused' ? [] : [c.code]))
    const passages = d.documents.flatMap((p) => {
      const doc = documents.get(p.document)
      const passage = doc && passageOf(doc, { quote: p.quote, ...(p.place ? { place: p.place } : {}), ...(p.value ? { value: p.value } : {}) })
      return passage && 'documentId' in passage ? [passage] : []
    })
    if (own.length === 0 || passages.length === 0) {
      refused++
      continue
    }
    if (agreesInRepository(texts, read, { passages, code: own })) {
      changedToo++
      continue
    }
    kept.push({ question: d.question, passages, code: own, opinion: d.opinion.reason ? d.opinion : { side: 'unsure' } })
  }
  const source: FoundBy = { by: 'pull_request', key: check.key, commit: headSha, pullRequest: { repositoryId, number: prNumber } }
  const written = (await recordDifferences(env, orgId, projectId, source, kept)).flatMap((r) => (r.is === 'refused' || r.isSettled ? [] : [r]))
  const ids = new Map(written.map((r) => [r.id, r.state]))
  const followed = await followPullRequest(env, orgId, { projectId, repositoryId, number: prNumber, commit: headSha, found: new Set(ids.keys()) })
  // it may have been merged, or closed, while the agent read it
  await env.db.withOrg(orgId, (tx) => askToReadPullRequest(tx, { repositoryId, prNumber }, `check:${check.key}`), { name: 'drift.differences.check_ended' })
  const counting = [...ids.values()].filter((state) => state === 'open' || state === 'asked' || state === 'code_wrong').length
  env.logger.info('The differences of a pull request were written down', { event: 'drift.differences.checked', org_id: orgId, project_id: projectId, repository_id: repositoryId, pr_number: prNumber, named: all.length, found: ids.size, refused, changed_too: changedToo, left: more, repaired: followed.gone })
  return { found: ids.size, counting, left: more }
}

// ---- its end ----

const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('a read of a pull request is queued in the transaction of what asks for it only')
    },
  }),
)

export interface PullRequestToRead {
  repositoryId: string
  prNumber: number
}

/** Queues one read; `why` keeps a delivery that comes twice from reading twice. */
export async function askToReadPullRequest(tx: OrgTx, read: PullRequestToRead, why: string): Promise<void> {
  await IN_TX.enqueue({ kind: DIFFERENCES_PULL_REQUEST_JOB, payload: { ...read }, dedupeKey: `drift-differences-pr:${read.repositoryId}:${read.prNumber}:${why}`.slice(0, 300), maxAttempts: READ_ATTEMPTS }, tx)
}

/** Those that the end of a pull request changes: not merged yet, and those that ended with it, in a project that can be changed. */
const ofOpenPullRequests = (tx: OrgTx) =>
  tx.fragment`(d.before_merge and (d.state <> 'gone' or d.ended_why = 'not_merged') and not ${ofClosedProject(tx, tx.fragment`d.org_id`, tx.fragment`d.project_id`)})`

const GITHUB_ACTIONS: ReadonlySet<string> = new Set(['closed', 'reopened'])
const GITLAB_ACTIONS: ReadonlySet<string> = new Set(['merge', 'close', 'reopen'])

/** The number of the pull request that a delivery says was merged, closed or opened again; null for every other. Azure DevOps and Bitbucket do not say which of these it is. */
export function endedPullRequestOf(e: Pick<GitEvent, 'provider' | 'event' | 'action' | 'payload'>): number | null {
  if (saysPullRequests(e.provider)) return hostPullRequestOf(e)?.number ?? null
  const p = (e.payload ?? {}) as Record<string, any>
  const number = e.event === 'pull_request' ? (GITHUB_ACTIONS.has(e.action ?? '') ? (p.pull_request?.number ?? p.number) : null) : e.event === 'Merge Request Hook' && GITLAB_ACTIONS.has(e.action ?? '') ? p.object_attributes?.iid : null
  return typeof number === 'number' && Number.isInteger(number) && number >= 1 ? number : null
}

/** The subscriber's work for one delivery: whether it queued a read. */
export async function differencesOfDelivery(env: Pick<DifferencesEnv, 'db' | 'enabled'>, e: GitEvent): Promise<boolean> {
  const { repositoryId } = e
  const prNumber = endedPullRequestOf(e)
  if (prNumber === null || !repositoryId || !env.enabled(e.orgId)) return false
  return env.db.withOrg(
    e.orgId,
    async (tx) => {
      const [known] = await tx.named('drift.differences.pull_request_known')<{ id: string }>`
        select d.id from drift_differences d where d.org_id = ${tx.orgId} and d.pr_repository_id = ${repositoryId} and d.pr_number = ${prNumber} and ${ofOpenPullRequests(tx)} limit 1`
      if (!known) return false
      await askToReadPullRequest(tx, { repositoryId, prNumber }, e.deliveryId)
      return true
    },
    { name: DIFFERENCES_PULL_REQUEST_SUBSCRIBER },
  )
}

export type PullRequestRead = 'off' | 'nothing' | 'not_connected' | HostRefusal | HostPullRequest['state']

/** The job of one pull request. Any number of times. */
export async function readPullRequestOfDifferences(env: DifferencesEnv, orgId: string, read: PullRequestToRead): Promise<PullRequestRead> {
  if (!env.enabled(orgId) || !env.pullRequest) return 'off'
  const { repo, projects } = await env.db.withOrg(
    orgId,
    async (tx) => ({
      repo: (
        await tx.named('drift.differences.pull_request_repository')<{ id: string; installationId: string | null; fullName: string; provider: HostProvider; removed: boolean }>`
          select id, installation_id as "installationId", full_name as "fullName", provider, removed_at is not null as removed
          from repositories where org_id = ${tx.orgId} and id = ${read.repositoryId} and provider in ('github', 'gitlab', 'azure_devops', 'bitbucket')`
      )[0],
      projects: await tx.named('drift.differences.pull_request_projects')<{ id: string }>`
        select distinct d.project_id as id from drift_differences d
        where d.org_id = ${tx.orgId} and d.pr_repository_id = ${read.repositoryId} and d.pr_number = ${read.prNumber} and ${ofOpenPullRequests(tx)} order by d.project_id`,
    }),
    { name: 'drift.differences.pull_request_read' },
  )
  if (projects.length === 0) return 'nothing'
  if (!repo || repo.removed || !repo.installationId) return 'not_connected'
  const pr = await env.pullRequest(orgId, { id: repo.id, installationId: repo.installationId, fullName: repo.fullName, provider: repo.provider }, read.prNumber)
  // no access now is not the end of the pull request: the daily look asks again
  if (pr === 'access_lost') {
    env.logger.warn('A pull request could not be read to settle its differences', { event: 'drift.differences.host_silent', org_id: orgId, repository_id: repo.id, pr_number: read.prNumber, reason: pr })
    return pr
  }
  const now = pr === 'pull_request_gone' ? null : pr
  const settled = { counted: 0, same: 0, ended: 0, back: 0 }
  for (const project of projects) {
    const of = await settlePullRequest(env, orgId, project.id, {
      repositoryId: repo.id,
      number: read.prNumber,
      title: now?.title ?? null,
      author: now?.author?.login ?? null,
      mergedAt: now?.state === 'merged' ? (now.mergedAt ?? new Date(env.now())) : null,
      isOpen: now?.state === 'open',
    })
    for (const k of ['counted', 'same', 'ended', 'back'] as const) settled[k] += of[k]
  }
  env.logger.info('The pull request of differences was read', { event: 'drift.differences.pull_request', org_id: orgId, repository_id: repo.id, pr_number: read.prNumber, state: now?.state ?? 'gone', ...settled })
  return now?.state ?? 'pull_request_gone'
}

/** Once a day: the pull requests of all organisations whose end no webhook told. Answers how many are read again. */
export async function lookAtOpenPullRequests(env: DifferencesEnv): Promise<number> {
  const due = await dueWhereOn(LOOK_BATCH, env.enabled, (without, limit) => env.db.system(
    'drift.differences',
    (tx) => tx.named('drift.differences.open_pull_requests')<{ orgId: string; repositoryId: string; prNumber: number }>`
      select d.org_id as "orgId", d.pr_repository_id as "repositoryId", d.pr_number as "prNumber" from drift_differences d join spec_projects p on p.org_id = d.org_id and p.id = d.project_id
      where d.before_merge and d.state <> 'gone' and d.pr_repository_id is not null and d.pr_number is not null and p.archived_at is null and not ${readOnlyRow(tx)} and d.org_id <> all(${uuidList(tx, without)})
      group by d.org_id, d.pr_repository_id, d.pr_number order by min(d.since), d.pr_repository_id, d.pr_number limit ${limit}`,
    { name: 'drift.differences.open_pull_requests' },
  ))
  const day = new Date(env.now()).toISOString().slice(0, 10)
  for (const { orgId, ...read } of due) {
    await env.db.withOrg(orgId, (tx) => askToReadPullRequest(tx, read, `daily:${day}`), { name: 'drift.differences.look' })
  }
  return due.length
}

// ---- what the process starts ----

/** Follows what happens to pull requests (worker role). Returns what removes it. */
export function followPullRequestEnds(bus: GitEventBus, env: Pick<DifferencesEnv, 'db' | 'enabled'>): () => void {
  return bus.subscribe(DIFFERENCES_PULL_REQUEST_SUBSCRIBER, { events: ['pull_request', 'Merge Request Hook', ...HOST_PULL_REQUEST_EVENTS] }, async (e) => {
    await differencesOfDelivery(env, e)
  })
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export function registerPullRequestEnds(registry: JobRegistry, envOf: () => DifferencesEnv): void {
  if (registry.has(DIFFERENCES_PULL_REQUEST_JOB)) return
  registry.register(DIFFERENCES_PULL_REQUEST_JOB, {
    samplePayload: { repositoryId: '00000000-0000-4000-8000-000000000002', prNumber: 214 },
    maxAttempts: READ_ATTEMPTS,
    async handler({ repositoryId, prNumber }, ctx: JobContext) {
      if (!ctx.orgId || typeof repositoryId !== 'string' || !UUID.test(repositoryId) || typeof prNumber !== 'number' || !Number.isInteger(prNumber) || prNumber < 1) return
      await readPullRequestOfDifferences(envOf(), ctx.orgId, { repositoryId, prNumber })
    },
  })
  registry.register(DIFFERENCES_PULL_REQUESTS_LOOK_JOB, {
    samplePayload: {},
    schedule: { everySeconds: LOOK_EVERY_SECONDS },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const asked = await lookAtOpenPullRequests(envOf())
      ctx.log.info('Open pull requests with differences were looked at again', { event: 'drift.differences.looked', pull_requests: asked })
    },
  })
}

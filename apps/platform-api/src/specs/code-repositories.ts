/**
 * RPO-5.1: which of a project's repositories its agent reads for the person who asks, before they ask
 * (docs/cloud/code-index.md "Repositories opened on demand"): the ones the agent keeps checked out and how far their
 * index is, the ones it opens when a question needs one and how far those are, and the ones it does not read, with why.
 * HLP-4: with how many files are read, what was left out, and what a person can do when it did not work.
 *
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/code-repositories        specs.codeRepositories.get
 * POST /api/v1/orgs/:orgId/spec-projects/:projectId/code-repositories/read   specs.codeRepositories.read
 *
 * Every project role reads it (`specs.project.view`), since every role may ask the agent. The state is read from the
 * runner while the agent's workspace runs (the workspace is never started for it) and is the last one kept otherwise
 * (`cached`). When the organisation limits the agent to what the person can open on the Git host (BRN-4), the answer is
 * that person's: the others are `not_read`, and the state is that of the workspace their questions run on. Not audited
 * (a read); at most 60 a minute per person.
 *
 * Who may connect repositories (`specs.repositories.manage`) has them read now: the workspace starts as for a question,
 * and one that runs fetches the repository named once more. At most 6 a minute per person.
 */
import type { OrgTx } from '@nexgile/db'
import type { AgentChatCodeNotWhole, CODE_REPOSITORIES_ROUTES, CodeRepositories, CodeRepositoryNotReadReason, CodeRepositoryView, ReadCodeRepositoriesAnswer } from '@nexgile/platform-client'
import { leavesCodeOut } from '@nexgile/shared/codebase-index/repository-rules'
import { codeIndexEnvOf, type CodeIndexEnv } from '../code-index/env.ts'
import { callReading, freshReadingRows, openingStep, readingRows, type KeptReading, type ReadingRow } from '../code-index/reading.ts'
import { freshIndexRows } from '../code-index/status.ts'
import { answeredLeftOut, indexRows, workspaceState, type IndexRow } from '../code-index/store.ts'
import { WithStatus, type Handlers } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import type { RateLimitRule } from '../http/middleware/rate-limit.ts'
import { RunnerCallError } from '../modules/runners/call-runner.ts'
import { projectRunnerFacts } from './agent-jobs/dispatcher.ts'
import { narrowFacts, personScopeCheck } from './agent-jobs/person-scope.ts'
import { opensOnDemand } from './agent-jobs/project-repositories.ts'
import { allowedSpecsActions, findLiveProject } from './authz.ts'
import { startAgent } from './code-uses/machine.ts'
import { actorOf, projectResource } from './http.ts'
import { unreadColumns, type UnreadColumns } from './repo-sync/unread.ts'

const CODE_REPOSITORY_READS: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
const STARTS: RateLimitRule = { key: 'user', limit: 6, windowSeconds: 60 }
/** The runner takes the wish and answers at once: the fetch runs behind it. */
const AGAIN_TIMEOUT_MS = 5_000

type Named = Pick<CodeRepositoryView, 'repositoryId' | 'fullName' | 'branch'>

const EMPTY = {
  reason: null, step: null, percent: null, error: null, files: null, total: null, partly: false, leftOut: null, submodules: [], waits: null, commit: null, readAt: null, triedAt: null, bytes: null, openMs: null,
} satisfies Partial<CodeRepositoryView>

/** What the agent's workspace does now: it runs, it is on its way to that, or it sleeps until the next question. */
export type AgentMachine = 'running' | 'starting' | 'asleep'

/** A repository the agent keeps checked out. */
export function mainView(repo: Named, row: IndexRow | undefined, machine: AgentMachine): CodeRepositoryView {
  const s = row?.status ?? null
  const view = { ...repo, ...EMPTY, place: 'main' as const }
  const notYet = (waits: CodeRepositoryView['waits']): CodeRepositoryView => ({ ...view, state: 'not_indexed', waits })
  // the workspace takes a repository that was connected since with the next question
  if (!row || !s || s.state === 'idle') return notYet(row && machine !== 'asleep' ? 'turn' : 'question')
  // its default branch has no commit: nothing is wrong with a repository that is empty
  if (s.state === 'error' && !row.commit && s.lastError?.code === 'commit_not_found' && !s.checkoutError) return notYet('first_commit')
  const triedAt = s.lastError && s.lastError.at > 0 ? new Date(s.lastError.at).toISOString() : null
  if (s.state === 'error') return { ...view, state: 'failed', error: s.checkoutError ?? s.lastError?.code ?? 'index_failed', files: s.fileCount, triedAt }
  // the first index is whole once its commit is known: what was left out is counted then
  if (!row.commit) {
    if (machine === 'asleep') return notYet('question')
    return { ...view, state: 'indexing', files: s.progress?.done ?? s.fileCount, total: s.progress?.total ?? null }
  }
  const submodules = s.submodules.filter((m) => m.state !== 'read')
  return {
    ...view,
    // while it is brought to a newer commit, the code from before is read
    state: s.state === 'indexing' && machine !== 'asleep' ? 'indexing' : 'ready',
    error: s.lastError ? (s.checkoutError ?? s.lastError.code) : null,
    files: s.fileCount,
    total: s.fileTotal ?? s.fileCount,
    partly: s.truncated || submodules.length > 0 || (s.leftOut !== null && leavesCodeOut(s.fileCount, s.leftOut)),
    leftOut: answeredLeftOut(s.leftOut),
    submodules,
    commit: row.commit,
    readAt: s.updatedAt === null ? null : new Date(s.updatedAt).toISOString(),
    triedAt,
  }
}

/** What an answer that begins now says of a main repository (HLP-4); null when it is read whole, or there is nothing in it to read. */
export function notWholeView(row: IndexRow): AgentChatCodeNotWhole | null {
  const view = mainView({ repositoryId: row.repositoryId, fullName: row.fullName, branch: row.defaultBranch }, row, 'running')
  const s = row.status
  // an update that runs, or that failed, changes nothing: the code from before is read
  if (view.commit && s) return s.truncated ? { fullName: row.fullName, state: 'partly', files: s.fileCount, total: s.fileTotal } : null
  if (view.waits === 'first_commit') return null
  if (view.state === 'indexing') return { fullName: row.fullName, state: 'reading', files: view.files, total: view.total }
  return { fullName: row.fullName, state: view.state === 'failed' ? 'failed' : 'waiting', files: null, total: null }
}

/** The main repositories `repositoryIds` that are not read whole now, for the answer that begins. */
export async function codeNotWhole(env: Pick<CodeIndexEnv, 'db' | 'runnerCalls' | 'now' | 'logger'>, target: { orgId: string; workspaceId: string; userId: string }, repositoryIds: readonly string[]): Promise<AgentChatCodeNotWhole[]> {
  if (repositoryIds.length === 0) return []
  const kept = await env.db.withOrg(target.orgId, async (tx) => (await indexRows(tx, target.workspaceId)).filter((r) => !r.removed), { userId: target.userId, name: 'specs.code_repositories.not_whole' })
  const of = (rows: readonly IndexRow[]) => rows.filter((r) => repositoryIds.includes(r.repositoryId)).flatMap((r) => notWholeView(r) ?? [])
  // most answers begin with everything read: the runner is not asked then
  if (of(kept).length === 0) return []
  const { rows, cached } = await freshIndexRows(env, env.logger, target, { running: true, rows: kept })
  // of a runner that says nothing nobody knows it: the answer claims nothing
  return of(cached ? rows.filter((r) => r.status) : rows)
}

/** A repository the agent opens on demand. */
export function onDemandView(repo: Named, reading: KeptReading | null): CodeRepositoryView {
  if (!reading) return { ...repo, ...EMPTY, place: 'on_demand', state: 'on_demand' }
  const step = openingStep(reading.state)
  const state = reading.state === 'waiting' || reading.state === 'cloning' || reading.state === 'indexing' ? 'opening' : reading.state
  const total = reading.filesTotal ?? reading.files
  return {
    ...repo,
    ...EMPTY,
    place: 'on_demand',
    state,
    step,
    percent: step === 'cloning' ? reading.percent : null,
    error: reading.error,
    files: reading.files,
    total,
    partly: total !== null && reading.files !== null && total > reading.files,
    commit: reading.commit,
    bytes: reading.bytes,
    openMs: reading.ms,
  }
}

const notReadView = (repo: Named, reason: CodeRepositoryNotReadReason): CodeRepositoryView => ({ ...repo, ...EMPTY, place: 'not_read', state: 'not_read', reason })

/** The agent workspace that holds only the repositories of `accessKey` (BRN-4), if a question made it. */
export async function accessWorkspace(tx: OrgTx, projectId: string, accessKey: string): Promise<string | null> {
  const [row] = await tx.named('specs.code_repositories.access_workspace')<{ id: string }>`
    select id from workspaces where org_id = ${tx.orgId} and kind = 'specs_agent' and spec_project_id = ${projectId} and spec_access_key = ${accessKey}
      and desired_state <> 'deleted' and state <> 'deleted' order by created_at limit 1`
  return row?.id ?? null
}

export async function codeRepositories(deps: AppDeps, input: { orgId: string; projectId: string; userId: string }): Promise<CodeRepositories> {
  const { orgId, projectId, userId } = input
  // before the transaction: it may ask GitHub
  const scope = await personScopeCheck({ db: deps.db, git: deps.git })(input)
  const onDemand = opensOnDemand((key, who) => deps.flags.isEnabled(key, who), orgId)
  const seen = await deps.db.withOrg(
    orgId,
    async (tx) => {
      const facts = narrowFacts(await projectRunnerFacts(tx, projectId, onDemand), scope)
      const workspaceId = facts.accessKey ? await accessWorkspace(tx, projectId, facts.accessKey) : facts.workspaceId
      const ws = workspaceId ? await workspaceState(tx, workspaceId) : null
      const rows = ws && workspaceId ? (await indexRows(tx, workspaceId)).filter((r) => !r.removed) : []
      const reading: ReadingRow[] = ws && workspaceId ? await readingRows(tx, workspaceId) : []
      const connected = await tx.named('specs.code_repositories.connected')<Named & UnreadColumns>`
        select r.id as "repositoryId", r.full_name as "fullName", r.default_branch as branch, ${unreadColumns(tx)}
        from spec_project_repositories c join repositories r on r.id = c.git_repository_id and r.org_id = c.org_id
        where c.org_id = ${tx.orgId} and c.project_id = ${projectId} order by c.created_at, c.id`
      const project = await findLiveProject(tx, projectId)
      const mayRead = project !== null && (await allowedSpecsActions(tx, { userId }, project)).allowed.includes('repositories.manage')
      const machine: AgentMachine = !ws || ws.desiredState !== 'running' || ws.state === 'failed' ? 'asleep' : ws.state === 'running' ? 'running' : 'starting'
      return { facts, connected, workspaceId: ws ? workspaceId : null, running: ws?.state === 'running', machine, rows, reading, mayRead }
    },
    { userId, name: 'specs.code_repositories.read' },
  )
  let { rows, reading } = seen
  let cached = true
  if (seen.workspaceId) {
    const target = { orgId, workspaceId: seen.workspaceId, userId }
    // with the code index switched off the runner has nothing new to say about it
    const asks = seen.running && deps.flags.isEnabled('specs.code_index', { orgId })
    const [index, opened] = await Promise.all([
      asks ? freshIndexRows(codeIndexEnvOf(deps), deps.logger, target, { running: true, rows }) : { rows, cached: true },
      freshReadingRows({ db: deps.db, runnerCalls: deps.runnerCalls }, deps.logger, target, { running: seen.running, rows: reading }),
    ])
    rows = index.rows
    reading = opened.rows
    cached = index.cached || opened.cached
  }
  const main = new Set(seen.facts.repositoryIds)
  const later = new Set(seen.facts.readingIds)
  const hidden = new Map(seen.facts.notRead.map((n) => [n.id, n.reason]))
  return {
    cached,
    mayRead: seen.mayRead,
    repositories: seen.connected.map(({ unreadWhy, unreadSince: _since, ...repo }) => {
      if (unreadWhy === 'removed') return notReadView(repo, 'removed')
      const row = rows.find((r) => r.repositoryId === repo.repositoryId)
      // what was read before the access ended is still there to answer from; nothing else comes in, whoever asks
      if (unreadWhy !== null && !row?.commit) return notReadView(repo, unreadWhy)
      if (main.has(repo.repositoryId)) return mainView(repo, row, seen.machine)
      if (later.has(repo.repositoryId)) return onDemandView(repo, reading.find((r) => r.repositoryId === repo.repositoryId)?.reading ?? null)
      return notReadView(repo, hidden.get(repo.repositoryId) ?? 'turned_off')
    }),
  }
}

/** Has the agent read the project's code now, or fetch the repository `repositoryId` once more (HLP-4). */
async function readNow(deps: AppDeps, { orgId, projectId, userId, repositoryId }: { orgId: string; projectId: string; userId: string; repositoryId: string | undefined }): Promise<ReadCodeRepositoriesAnswer> {
  if (repositoryId) {
    const [repo] = await deps.db.withOrg(
      orgId,
      (tx) => tx.named('specs.code_repositories.connected_one')<UnreadColumns>`
        select ${unreadColumns(tx)} from spec_project_repositories c join repositories r on r.id = c.git_repository_id and r.org_id = c.org_id
        where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and r.id = ${repositoryId}`,
      { userId, name: 'specs.code_repositories.read_now' },
    )
    if (!repo) throw new ApiError('not_found', 'The repository is not connected to this project.')
    if (repo.unreadWhy === 'removed') throw new ApiError('conflict', 'The repository is no longer reachable.', { details: { reason: 'repository_removed' } })
    if (repo.unreadWhy !== null) throw new ApiError('conflict', 'The repository cannot be read now.', { details: { reason: 'repository_unread', why: repo.unreadWhy } })
  }
  const scope = await personScopeCheck({ db: deps.db, git: deps.git })({ orgId, projectId, userId })
  const started = await startAgent(deps, { orgId, projectId, userId, name: 'specs.code_repositories', scope })
  if (started.state === 'starting' || !repositoryId) return { state: started.state }
  try {
    await callReading(deps, { orgId, workspaceId: started.workspaceId }, 'codeReading:again', { repositoryId }, { userId }, AGAIN_TIMEOUT_MS)
  } catch (err) {
    if (!(err instanceof RunnerCallError)) throw err
    // a runner from before has no such channel: it fetches every repository again by itself, some minutes later
    deps.logger.info('The runner did not take the wish to read a repository again', { event: 'specs.code_repositories.again_not_taken', project_id: projectId, repository_id: repositoryId, reason: err.reason })
  }
  return { state: 'running' }
}

export function codeRepositoriesHandlers(deps: AppDeps): Handlers<typeof CODE_REPOSITORIES_ROUTES> {
  return {
    'specs.codeRepositories.get': {
      // the Git host and the runner are asked: the decision has its own transaction, and the rows their own
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: CODE_REPOSITORY_READS,
      audit: null,
      async handle(ctx, { params }) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return codeRepositories(deps, { orgId: params.orgId, projectId: params.projectId, userId: actorOf(ctx).userId! })
      },
    },

    'specs.codeRepositories.read': {
      // the Git host and the runner are asked: the decision has its own transaction, and the rows their own
      authz: { action: 'specs.repositories.manage', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: STARTS,
      audit: { none: 'the runners module writes workspace.created or workspace.started when something starts' },
      async handle(ctx, { params, body }) {
        return new WithStatus(202, await readNow(deps, { orgId: params.orgId, projectId: params.projectId, userId: actorOf(ctx).userId!, repositoryId: body.repositoryId }))
      },
    },
  }
}

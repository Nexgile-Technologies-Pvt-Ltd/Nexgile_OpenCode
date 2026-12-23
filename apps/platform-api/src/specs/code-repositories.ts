/**
 * RPO-5.1: which of a project's repositories its agent reads for the person who asks, before they ask
 * (docs/cloud/code-index.md "Repositories opened on demand"): the ones the agent keeps checked out and how far their
 * index is, the ones it opens when a question needs one and how far those are, and the ones it does not read, with why.
 *
 * GET /api/v1/orgs/:orgId/spec-projects/:projectId/code-repositories   specs.codeRepositories.get
 *
 * Every project role reads it (`specs.project.view`), since every role may ask the agent. The state is read from the
 * runner while the agent's workspace runs (the workspace is never started for it) and is the last one kept otherwise
 * (`cached`). When the organisation limits the agent to what the person can open on the Git host (BRN-4), the answer is
 * that person's: the others are `not_read`, and the state is that of the workspace their questions run on. Not audited
 * (a read); at most 60 a minute per person.
 */
import type { OrgTx } from '@nexgile/db'
import type { CODE_REPOSITORIES_ROUTES, CodeRepositories, CodeRepositoryNotReadReason, CodeRepositoryView } from '@nexgile/platform-client'
import { codeIndexEnvOf } from '../code-index/env.ts'
import { freshReadingRows, openingStep, readingRows, type KeptReading, type ReadingRow } from '../code-index/reading.ts'
import { freshIndexRows } from '../code-index/status.ts'
import { indexRows, workspaceState, type IndexRow } from '../code-index/store.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import type { RateLimitRule } from '../http/middleware/rate-limit.ts'
import { projectRunnerFacts } from './agent-jobs/dispatcher.ts'
import { narrowFacts, personScopeCheck } from './agent-jobs/person-scope.ts'
import { opensOnDemand } from './agent-jobs/project-repositories.ts'
import { actorOf, projectResource } from './http.ts'

const CODE_REPOSITORY_READS: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }

type Named = Pick<CodeRepositoryView, 'repositoryId' | 'fullName'>

const EMPTY = { reason: null, step: null, percent: null, error: null, files: null, commit: null, bytes: null, openMs: null }

/** A repository the agent keeps checked out. */
export function mainView(repo: Named, row: IndexRow | undefined): CodeRepositoryView {
  const s = row?.status ?? null
  const state = s?.state === 'ready' ? 'ready' : s?.state === 'indexing' ? 'indexing' : s?.state === 'error' ? 'failed' : 'not_indexed'
  return { ...repo, ...EMPTY, place: 'main', state, error: state === 'failed' ? (s?.lastError?.code ?? 'index_failed') : null, files: state === 'not_indexed' ? null : (s?.fileCount ?? 0), commit: row?.commit ?? null }
}

/** A repository the agent opens on demand. */
export function onDemandView(repo: Named, reading: KeptReading | null): CodeRepositoryView {
  if (!reading) return { ...repo, ...EMPTY, place: 'on_demand', state: 'on_demand' }
  const step = openingStep(reading.state)
  const state = reading.state === 'waiting' || reading.state === 'cloning' || reading.state === 'indexing' ? 'opening' : reading.state
  return { ...repo, ...EMPTY, place: 'on_demand', state, step, percent: step === 'cloning' ? reading.percent : null, error: reading.error, files: reading.files, commit: reading.commit, bytes: reading.bytes, openMs: reading.ms }
}

const notReadView = (repo: Named, reason: CodeRepositoryNotReadReason): CodeRepositoryView => ({ ...repo, ...EMPTY, place: 'not_read', state: 'not_read', reason })

/** The agent workspace that holds only the repositories of `accessKey` (BRN-4), if a question made it. */
async function accessWorkspace(tx: OrgTx, projectId: string, accessKey: string): Promise<string | null> {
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
      const connected = await tx.named('specs.code_repositories.connected')<Named & { removed: boolean }>`
        select r.id as "repositoryId", r.full_name as "fullName", r.removed_at is not null as removed
        from spec_project_repositories c join repositories r on r.id = c.git_repository_id and r.org_id = c.org_id
        where c.org_id = ${tx.orgId} and c.project_id = ${projectId} order by c.created_at, c.id`
      return { facts, connected, workspaceId: ws ? workspaceId : null, running: ws?.state === 'running', rows, reading }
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
    repositories: seen.connected.map(({ removed, ...repo }) => {
      if (removed) return notReadView(repo, 'removed')
      if (main.has(repo.repositoryId)) return mainView(repo, rows.find((r) => r.repositoryId === repo.repositoryId))
      if (later.has(repo.repositoryId)) return onDemandView(repo, reading.find((r) => r.repositoryId === repo.repositoryId)?.reading ?? null)
      return notReadView(repo, hidden.get(repo.repositoryId) ?? 'turned_off')
    }),
  }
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
  }
}

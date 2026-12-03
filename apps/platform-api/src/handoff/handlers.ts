/**
 * The cloud run routes (HND-02 steps 4 and 14) and the `work_item_run` resolver (a run's project).
 *
 * - `specs.cloudRuns.options` (`specs.project.view` on the item; 120 a minute): the person's workspaces (owner or editor)
 *   that hold a repository connected to the item's project, the default one (where the person ran last, else the one
 *   used last), the project's repositories, the budgets, the items it waits for that are not done and the active run.
 * - `specs.cloudRuns.create` (`specs.workItem.write` on the item; 20 an hour per person, the same number as
 *   `HND_CLOUD_RUNS_PER_PERSON_PER_HOUR`; `Idempotency-Key` under PLT-13's rule; OPS-16's `specs.run_in_cloud` gates
 *   it): `createCloudRun` in the route's transaction, answered 202 `{ run }`.
 * - `specs.cloudRuns.list` and `.get` (`specs.project.view`; 120 a minute).
 * - `specs.cloudRuns.stop` (`specs.project.view` to see it; the person who asked, the workspace's owner or a project
 *   Admin may stop it; 60 a minute): the run ends `stopped` in its own transaction, then the runner stops the thread.
 * Audit rows are the module's own (`work_item.cloud_run_*`, written with the change), so the routes say `audit: { none }`.
 */
import type { OrgTx } from '@nexgile/db'
import { WORKSPACE_STATES, type CloudRunOptions, type HANDOFF_ROUTES, type OrgRole, type WorkspaceRole, type WorkspaceState } from '@nexgile/platform-client'
import { defaultResourceGrants, orgScope, type ResourceGrantRegistry, type ResourceRef } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import type { RateLimitRule } from '../http/middleware/rate-limit.ts'
import { effectiveRole } from '../modules/runners/access.ts'
import { specsResolver } from '../specs/authz.ts'
import { actorOf, traceProject } from '../specs/http.ts'
import { dependenciesOf, itemResource, readItem, requireItem } from '../specs/work-items/records.ts'
import { uuidArray } from '../specs/work-items/rules.ts'
import { workItemsContext } from '../specs/work-items/routes.ts'
import { handoffEnvOf } from './env.ts'
import { configuredHandoffEnv, createCloudRun, observeFinished, stopCloudRun, stopRunnerThread, type HandoffEnv } from './service.ts'
import { activeRunOfItem, listRunsOfItem, readRun, runJson } from './store.ts'

/** Step 14's route rules. */
export const CLOUD_RUN_CREATES: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 3600 }
export const CLOUD_RUN_STOPS: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
export const CLOUD_RUN_READS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }

const OWN_AUDIT = 'the hand-off module writes its own audit rows (work_item.cloud_run_*) in the transaction of each change'

/** The `work_item_run` resolver: a run's project (runs go with their item and project). */
export function registerCloudRunResolver(registry: ResourceGrantRegistry = defaultResourceGrants): void {
  if (registry.get('work_item_run')) return
  registry.register(
    specsResolver('work_item_run', async (tx, id) => {
      const rows = await tx.named('handoff.authz.run')<{ projectId: string }>`select project_id as "projectId" from work_item_runs where id = ${id} and org_id = ${tx.orgId}`
      return rows[0] ? { projectId: rows[0].projectId } : null
    }),
  )
}

export const runResource = (i: { params: { orgId: string; runId: string } }): ResourceRef => ({ type: 'work_item_run', id: i.params.runId, orgId: i.params.orgId })

interface WorkspaceOption {
  id: string
  name: string
  state: string
  role: WorkspaceRole | null
  orgRole: OrgRole | null
  repositories: string[] | null
  lastRun: Date | null
  lastActive: Date | null
}

/** What the Run in cloud dialog offers `userId` for the item. */
export async function cloudRunOptions(tx: OrgTx, env: Pick<HandoffEnv, 'config'>, itemId: string, userId: string): Promise<CloudRunOptions> {
  const item = await readItem(tx, itemId)
  if (!item) throw new ApiError('not_found')
  const repos = await tx.named('handoff.options.repositories')<{ id: string; fullName: string; defaultBranch: string | null }>`
    select r.id, r.full_name as "fullName", r.default_branch as "defaultBranch"
    from spec_project_repositories c join repositories r on r.id = c.git_repository_id and r.org_id = c.org_id
    where c.org_id = ${tx.orgId} and c.project_id = ${item.projectId} and r.removed_at is null
    order by c.created_at, c.id limit 100`
  const repoIds = repos.map((r) => r.id)
  const rows =
    repoIds.length === 0
      ? []
      : await tx.named('handoff.options.workspaces')<WorkspaceOption>`
          select w.id, w.name, w.state, a.role, m.role as "orgRole", w.last_active_at as "lastActive",
            array(select wr.repository_id::text from workspace_repositories wr
                  where wr.org_id = w.org_id and wr.workspace_id = w.id and wr.repository_id = any(${uuidArray(repoIds)}::uuid[]) order by wr.position) as repositories,
            (select max(x.created_at) from work_item_runs x where x.org_id = w.org_id and x.workspace_id = w.id and x.requested_by = ${userId}) as "lastRun"
          from workspaces w
            join workspace_access a on a.workspace_id = w.id and a.user_id = ${userId}
            join memberships m on m.org_id = w.org_id and m.user_id = ${userId}
          where w.org_id = ${tx.orgId} and w.kind = 'interactive' and w.state not in ('deleted', 'deleting') and w.desired_state <> 'deleted'
          order by w.created_at, w.id limit 500`
  const usable = rows.filter((w) => {
    const role = effectiveRole(w.role, w.orgRole)
    return (role === 'owner' || role === 'editor') && (w.repositories?.length ?? 0) > 0
  })
  const ranked = [...usable].sort((a, b) => (b.lastRun?.getTime() ?? 0) - (a.lastRun?.getTime() ?? 0) || (b.lastActive?.getTime() ?? 0) - (a.lastActive?.getTime() ?? 0))
  const { waitsFor } = await dependenciesOf(tx, item.id)
  const active = await activeRunOfItem(tx, item.id)
  return {
    workspaces: usable.map((w) => ({
      id: w.id,
      name: w.name,
      state: ((WORKSPACE_STATES as readonly string[]).includes(w.state) ? w.state : 'pending') as WorkspaceState,
      repositories: w.repositories ?? [],
    })),
    defaultWorkspaceId: ranked[0]?.id ?? null,
    repositories: repos.map((r) => ({ id: r.id, fullName: r.fullName, defaultBranch: r.defaultBranch })),
    defaultBudgetUsd: env.config.defaultBudgetUsd,
    maxBudgetUsd: env.config.maxBudgetUsd,
    openPullRequestDefault: true,
    waitsForOpen: waitsFor.filter((d) => d.status !== 'done' && d.status !== 'canceled').map((d) => ({ key: d.key, title: d.title.slice(0, 500), status: d.status })),
    activeRunId: active?.id ?? null,
  }
}

export function handoffHandlers(deps: AppDeps): Handlers<typeof HANDOFF_ROUTES> {
  // main.ts configures the process's environment; an app built without it uses its own deps
  let own: HandoffEnv | null = null
  const envOf = (): HandoffEnv => configuredHandoffEnv() ?? (own ??= handoffEnvOf(deps))
  return {
    'specs.cloudRuns.options': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: itemResource },
      rateLimit: CLOUD_RUN_READS,
      audit: null,
      async handle(ctx, { params }) {
        const tx = orgScope(ctx).tx
        const loc = await requireItem(tx, params.key)
        traceProject(ctx, loc.projectId)
        return cloudRunOptions(tx, envOf(), loc.id, actorOf(ctx).userId)
      },
    },

    'specs.cloudRuns.create': {
      authz: { action: 'specs.workItem.write', orgFrom: 'params.orgId', resource: itemResource },
      rateLimit: CLOUD_RUN_CREATES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const actor = actorOf(ctx)
        const run = await createCloudRun(envOf(), orgScope(ctx).tx, {
          key: params.key,
          workspaceId: body.workspaceId,
          repositoryId: body.repositoryId,
          ...(body.baseBranch !== undefined ? { baseBranch: body.baseBranch } : {}),
          ...(body.budgetUsd !== undefined ? { budgetUsd: body.budgetUsd } : {}),
          ...(body.mode !== undefined ? { mode: body.mode } : {}),
          ...(body.openPullRequest !== undefined ? { openPullRequest: body.openPullRequest } : {}),
          ...(body.takeOver !== undefined ? { takeOver: body.takeOver } : {}),
          ...(body.force !== undefined ? { force: body.force } : {}),
          requestedBy: actor.userId,
          source: 'person',
          ...(actor.meta ? { meta: actor.meta } : {}),
          work: workItemsContext(deps, ctx),
        })
        traceProject(ctx, run.projectId)
        return { run: runJson(run) }
      },
    },

    'specs.cloudRuns.list': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: itemResource },
      rateLimit: CLOUD_RUN_READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const tx = orgScope(ctx).tx
        const loc = await requireItem(tx, params.key)
        traceProject(ctx, loc.projectId)
        const runs = await listRunsOfItem(tx, loc.id, query.limit)
        return { runs: runs.map(runJson) }
      },
    },

    'specs.cloudRuns.get': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: runResource },
      rateLimit: CLOUD_RUN_READS,
      audit: null,
      async handle(ctx, { params }) {
        const run = await readRun(orgScope(ctx).tx, params.runId)
        if (!run) throw new ApiError('not_found')
        traceProject(ctx, run.projectId)
        return { run: runJson(run) }
      },
    },

    'specs.cloudRuns.stop': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: runResource, transaction: 'authz-only' },
      rateLimit: CLOUD_RUN_STOPS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const env = envOf()
        const actor = actorOf(ctx)
        const { run, stopped } = await deps.db.withOrg(params.orgId, (tx) => stopCloudRun(env, tx, params.runId, { userId: actor.userId, ...(actor.meta ? { meta: actor.meta } : {}) }), {
          userId: actor.userId,
          name: 'handoff.runs.stop',
        })
        traceProject(ctx, run.projectId)
        if (stopped) {
          observeFinished(env, run)
          // The thread stops now (its own `stopped` event follows); a run that had no thread yet has nothing to stop.
          await stopRunnerThread(env, run)
        }
        return { run: runJson(run) }
      },
    },
  }
}

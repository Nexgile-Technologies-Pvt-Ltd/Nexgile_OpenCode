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
 * - `specs.cloudRuns.storyOptions` and `.createForStories`: the same for stories of a spec (stories.ts); a request makes a run
 *   for each story, all or none, and the person's hourly number counts each of them.
 * Audit rows are the module's own (`work_item.cloud_run_*`, written with the change), so the routes say `audit: { none }`.
 */
import type { OrgTx } from '@nexgile/db'
import { WORKSPACE_STATES, type CloudRunOptions, type HANDOFF_ROUTES, type WorkspaceState } from '@nexgile/platform-client'
import { handoffConfigOf } from '../agent-limits/limits.ts'
import { defaultResourceGrants, orgScope, type ResourceGrantRegistry, type ResourceRef } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import type { RateLimitRule } from '../http/middleware/rate-limit.ts'
import { openableWorkspaces } from '../modules/runners/store.ts'
import { specsResolver } from '../specs/authz.ts'
import { actorOf, specResource, traceProject } from '../specs/http.ts'
import { openRequestsOf } from '../specs/project-requests/links.ts'
import { keyOfRequest } from '../specs/project-requests/store.ts'
import { dependenciesOf, itemResource, readItem, requireItem } from '../specs/work-items/records.ts'
import { workItemsContext } from '../specs/work-items/routes.ts'
import { scopeOn } from '../specs/scope/flag.ts'
import { handoffEnvOf } from './env.ts'
import { budgetBounds, configuredHandoffEnv, createCloudRun, observeFinished, stopCloudRun, stopRunnerThread, type HandoffEnv } from './service.ts'
import { createStoryRuns, storyRunOptions } from './stories.ts'
import { activeRunOfItem, listRunsOfItem, readRun, runJson } from './store.ts'
import { mostRecentlyUsed, projectRepositories, runnableWorkspaces, usualRepository } from './workspaces.ts'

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

/** What the Run in cloud dialog offers `userId` for the item. */
export async function cloudRunOptions(tx: OrgTx, env: Pick<HandoffEnv, 'config'>, itemId: string, userId: string): Promise<CloudRunOptions> {
  const item = await readItem(tx, itemId)
  if (!item) throw new ApiError('not_found')
  const repos = await projectRepositories(tx, item.projectId)
  const repositoryIds = repos.map((r) => r.id)
  const usable = await runnableWorkspaces(tx, userId, repositoryIds)
  const { waitsFor } = await dependenciesOf(tx, item.id)
  const active = await activeRunOfItem(tx, item.id)
  return {
    workspaces: usable.map((w) => ({
      id: w.id,
      name: w.name,
      state: ((WORKSPACE_STATES as readonly string[]).includes(w.state) ? w.state : 'pending') as WorkspaceState,
      repositories: w.repositories,
    })),
    defaultWorkspaceId: mostRecentlyUsed(usable)?.id ?? null,
    repositories: repos.map((r) => ({ id: r.id, fullName: r.fullName, defaultBranch: r.defaultBranch })),
    defaultRepositoryId: await usualRepository(tx, item, repositoryIds),
    ...budgetBounds(await handoffConfigOf(tx, env.config)),
    openPullRequestDefault: true,
    waitsForOpen: [
      ...waitsFor.filter((d) => d.status !== 'done' && d.status !== 'canceled').map((d) => ({ key: d.key, title: d.title.slice(0, 500), status: d.status })),
      ...(await openRequestsOf(tx, item.id)).map((r) => ({ key: keyOfRequest(r), title: r.title.slice(0, 500), status: r.state })),
    ],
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
        const { tx, role } = orgScope(ctx)
        const run = await createCloudRun(envOf(), tx, {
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
        return { run: runJson(run, (await openableWorkspaces(tx, [run.workspaceId], actor.userId, role)).has(run.workspaceId)) }
      },
    },

    'specs.cloudRuns.storyOptions': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: specResource },
      rateLimit: CLOUD_RUN_READS,
      audit: null,
      async handle(ctx, { params }) {
        const { projectId, ...options } = await storyRunOptions(orgScope(ctx).tx, envOf(), params.specId, actorOf(ctx).userId)
        traceProject(ctx, projectId)
        return options
      },
    },

    'specs.cloudRuns.createForStories': {
      authz: { action: 'specs.workItem.write', orgFrom: 'params.orgId', resource: specResource },
      rateLimit: CLOUD_RUN_CREATES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const actor = actorOf(ctx)
        const { tx, role } = orgScope(ctx)
        const { baseBranch, budgetUsd, takeOver } = body
        const runs = await createStoryRuns(envOf(), tx, {
          specId: params.specId,
          stories: body.stories,
          scope: scopeOn(deps.flags, params.orgId, actor.userId),
          workspaceId: body.workspaceId,
          repositoryId: body.repositoryId,
          ...(baseBranch !== undefined ? { baseBranch } : {}),
          ...(budgetUsd !== undefined ? { budgetUsd } : {}),
          ...(takeOver !== undefined ? { takeOver } : {}),
          requestedBy: actor.userId,
          ...(actor.meta ? { meta: actor.meta } : {}),
          work: workItemsContext(deps, ctx),
        })
        traceProject(ctx, runs[0]!.projectId)
        const open = await openableWorkspaces(tx, [body.workspaceId], actor.userId, role)
        return { runs: runs.map((run) => runJson(run, open.has(run.workspaceId))) }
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
        const open = await openableWorkspaces(tx, runs.map((r) => r.workspaceId), actorOf(ctx).userId, orgScope(ctx).role)
        return { runs: runs.map((r) => runJson(r, open.has(r.workspaceId))) }
      },
    },

    'specs.cloudRuns.get': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: runResource },
      rateLimit: CLOUD_RUN_READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx, role } = orgScope(ctx)
        const run = await readRun(tx, params.runId)
        if (!run) throw new ApiError('not_found')
        traceProject(ctx, run.projectId)
        return { run: runJson(run, (await openableWorkspaces(tx, [run.workspaceId], actorOf(ctx).userId, role)).has(run.workspaceId)) }
      },
    },

    'specs.cloudRuns.stop': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: runResource, transaction: 'authz-only' },
      rateLimit: CLOUD_RUN_STOPS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const env = envOf()
        const actor = actorOf(ctx)
        const { run, stopped, mayOpen } = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const end = await stopCloudRun(env, tx, params.runId, { userId: actor.userId, ...(actor.meta ? { meta: actor.meta } : {}) })
            return { ...end, mayOpen: (await openableWorkspaces(tx, [end.run.workspaceId], actor.userId, ctx.org!.role)).has(end.run.workspaceId) }
          },
          { userId: actor.userId, name: 'handoff.runs.stop' },
        )
        traceProject(ctx, run.projectId)
        if (stopped) {
          observeFinished(env, run)
          // The thread stops now (its own `stopped` event follows); a run that had no thread yet has nothing to stop.
          await stopRunnerThread(env, run)
        }
        return { run: runJson(run, mayOpen) }
      },
    },
  }
}

/**
 * `startCloudTask` (HND-02 step 9) for SAG-04's automations: a work item, or a task given as a prompt, runs as a thread
 * in a cloud workspace of the person the automation runs as (`runAs`).
 *
 * - With `workItemId` it is step 4's `createCloudRun` with `source: 'automation'` (the item must be the project's; its
 *   checks and refusals apply: `item_closed`, `run_active`, `assigned_to_other`, `waits_for_open`). Without, it is
 *   `createCloudTaskRun`: a run with no item whose thread's task is `prompt` (the title is its first line).
 * - `permissionMode: 'safe'` runs the thread in mode `chat` (the built-in mode with the `read` and `mcp` groups only: no
 *   edit or command tools); `ask` and `allow-all` (the default) in mode `code`, under the project's thread approvals.
 * - `openPullRequest: false`: the thread opens no pull request (its task says so and the landing rules are left out).
 * - `enabledSourceSlugs`: the only sources the thread's session may use (`[]`: none); absent, the session's default.
 * - The workspace: `workspaceId`, else `runAs`'s most recently used workspace that holds one of the project's
 *   repositories (where they ran last, else the one active last). The repository is the workspace's first one that is
 *   connected to the project; for a work item, the one its work usually goes into (`usualRepository`) when a workspace holds
 *   it. `runAs` must have `workspace.connect` there as its owner or an editor (a viewer only
 *   reads): otherwise, or when they have no such workspace, it is refused with `run_as_no_access` (403).
 * - The kill switch `specs.run_in_cloud` (`feature_disabled`: SAG-04 then skips the run), the budget (`budget_invalid`)
 *   and the organisation's active runs and day's budget (`quota_exceeded`) apply as to a person's run; an automation has
 *   no hourly rate.
 * - `byLabel` (CWK-6): a person put a label on the item. Its run waits for a place like one that a person asked for, and an item
 *   that is somebody else's stays theirs.
 *
 * It commits in its own transaction of the organisation and returns the run's id; the dispatcher starts the thread, and
 * the run's status follows it as for any run (`specs.cloudRuns.get`). Refusals are `ApiError`s with PLT-01's codes.
 */
import type { ModelWord } from '@nexgile/platform-client'
import { CLOUD_TASK_PROMPT_MAX } from '@nexgile/shared/threads/work-items'
import { ApiError } from '../http/errors.ts'
import { findLiveProject } from '../specs/authz.ts'
import { readItem } from '../specs/work-items/records.ts'
import { createCloudRun, createCloudTaskRun, handoffEnv, type HandoffEnv } from './service.ts'
import { isUuid } from './store.ts'
import { archivedRepositories, mostRecentlyUsed, projectRepositories, repositoryArchived, runnableWorkspaces, usualRepository } from './workspaces.ts'

export type CloudTaskPermissionMode = 'safe' | 'ask' | 'allow-all'

export interface StartCloudTaskInput {
  orgId: string
  projectId: string
  /** The work item to run; without it, `prompt` is the task. */
  workItemId?: string
  /** The task when there is no work item (1 to `CLOUD_TASK_PROMPT_MAX` characters). */
  prompt?: string
  /** `safe`: read only (mode `chat`); `ask` and `allow-all` (the default): mode `code`. */
  permissionMode?: CloudTaskPermissionMode
  /** Default true. */
  openPullRequest?: boolean
  budgetUsd: number
  /** The person the automation runs as. */
  runAs: string
  workspaceId?: string
  automationRunId?: string
  enabledSourceSlugs?: string[]
  /** CWK-7: how hard it is. Absent: as the item says, and Recommended for a prompt. */
  model?: ModelWord
  /** CWK-6: a label on the item asked for it. */
  byLabel?: boolean
}

const PERMISSION_MODES: readonly CloudTaskPermissionMode[] = ['safe', 'ask', 'allow-all']

const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })

const noAccess = () => new ApiError('run_as_no_access', undefined)

/** The thread's mode for an automation's permission mode. */
export const cloudTaskMode = (mode: CloudTaskPermissionMode | undefined): 'chat' | 'code' => (mode === 'safe' ? 'chat' : 'code')

function check(input: StartCloudTaskInput): void {
  for (const k of ['orgId', 'projectId', 'runAs'] as const) if (!isUuid(input[k])) throw invalid(k, 'must be a UUID')
  for (const k of ['workItemId', 'workspaceId', 'automationRunId'] as const) if (input[k] !== undefined && !isUuid(input[k])) throw invalid(k, 'must be a UUID')
  if ((input.workItemId === undefined) === (input.prompt === undefined)) throw invalid('prompt', 'give either a work item or a prompt')
  if (input.prompt !== undefined && (typeof input.prompt !== 'string' || !input.prompt.trim() || input.prompt.trim().length > CLOUD_TASK_PROMPT_MAX)) {
    throw invalid('prompt', `must be 1 to ${CLOUD_TASK_PROMPT_MAX} characters`)
  }
  if (input.permissionMode !== undefined && !PERMISSION_MODES.includes(input.permissionMode)) throw invalid('permissionMode', `must be one of ${PERMISSION_MODES.join(', ')}`)
  if (input.openPullRequest !== undefined && typeof input.openPullRequest !== 'boolean') throw invalid('openPullRequest', 'must be a boolean')
  if (typeof input.budgetUsd !== 'number') throw invalid('budgetUsd', 'must be a number')
}

/** `startCloudTask` with a given environment (tests). */
export async function startCloudTaskWith(env: HandoffEnv, input: StartCloudTaskInput): Promise<{ runId: string }> {
  check(input)
  await env.rights.beforeWork({ orgId: input.orgId, userId: input.runAs }, { workspaceId: input.workspaceId, projectId: input.projectId })
  const run = await env.db.withOrg(
    input.orgId,
    async (tx) => {
      if (!env.flagEnabled('specs.run_in_cloud', { orgId: tx.orgId, userId: input.runAs })) {
        throw new ApiError('feature_disabled', undefined, { details: { flag: 'specs.run_in_cloud' } })
      }
      if (!(await findLiveProject(tx, input.projectId))) throw new ApiError('not_found')
      const item = input.workItemId ? await readItem(tx, input.workItemId) : null
      if (input.workItemId && item?.projectId !== input.projectId) throw new ApiError('not_found')
      const repositories = await projectRepositories(tx, input.projectId)
      if (input.workspaceId) {
        const known = await tx.named('handoff.start_task.workspace')<{ id: string }>`
          select id from workspaces where id = ${input.workspaceId} and org_id = ${tx.orgId} and kind = 'interactive'
            and state not in ('deleted', 'deleting') and desired_state <> 'deleted'`
        if (!known[0]) throw new ApiError('not_found')
      }
      if (repositories.length === 0) {
        const archived = await archivedRepositories(tx, input.projectId)
        if (archived.length > 0) throw repositoryArchived(archived)
      }
      const usable = await runnableWorkspaces(tx, input.runAs, repositories.map((r) => r.id), input.workspaceId)
      const usual = item && repositories.length > 1 ? await usualRepository(tx, item, repositories.map((r) => r.id)) : null
      const holding = usual ? usable.filter((w) => w.repositories.includes(usual)) : []
      const workspace = mostRecentlyUsed(holding.length > 0 ? holding : usable)
      if (!workspace) throw noAccess()
      const repositoryId = holding.length > 0 ? usual! : (workspace.repositories[0] as string)
      const common = {
        workspaceId: workspace.id,
        repositoryId,
        budgetUsd: input.budgetUsd,
        mode: cloudTaskMode(input.permissionMode),
        openPullRequest: input.openPullRequest ?? true,
        requestedBy: input.runAs,
        ...(input.automationRunId ? { automationRunId: input.automationRunId } : {}),
        ...(input.enabledSourceSlugs !== undefined ? { enabledSourceSlugs: input.enabledSourceSlugs } : {}),
        ...(input.model ? { model: input.model } : {}),
      }
      if (input.workItemId) return createCloudRun(env, tx, { ...common, key: input.workItemId, source: 'automation', ...(input.byLabel ? { byLabel: true } : {}) })
      return createCloudTaskRun(env, tx, { ...common, projectId: input.projectId, prompt: input.prompt as string })
    },
    { name: 'handoff.start_cloud_task' },
  )
  return { runId: run.id }
}

/** Starts an automation's cloud run (SAG-04): see the module's comment. */
export function startCloudTask(input: StartCloudTaskInput): Promise<{ runId: string }> {
  return startCloudTaskWith(handoffEnv(), input)
}

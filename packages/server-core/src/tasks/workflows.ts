/**
 * Workflows — the task.yaml runs as the Workflows view and `/workflow-run` see them.
 *
 * A workflow IS a task (tasks/<slug>/task.yaml) run by the Conductor (TaskRunner); this module adds
 * what the Workflows surfaces need on top: starting a run with user-typed params (validated and
 * converted to their declared types), the workspace's "Use workflows" switch, and read models of
 * workflows and runs folded from the run logs (they survive restarts).
 *
 * Every workflow run gets an orchestrator session bound to the workflow's slug (the same parent a
 * task tile has on the board): an idle one is reused, otherwise one is created. Its child sessions
 * are the run's steps. Runs verify against the orchestrator only when the spec has
 * `acceptance_criteria`.
 */
import {
  areWorkflowsEnabled,
  loadWorkspaceConfig,
} from '@nexgile/shared/workspaces'
import {
  listTaskSlugs,
  listRunIds,
  loadTaskSpec,
  readRunLog,
  readRunSpecSnapshot,
  readNodeOutput,
  summarizeRunLog,
  runMatchesQuery,
  isTerminalWorkflowStatus,
  listWorkflowRecipes,
  parseWorkflowRunCommand,
  resolveWorkflowParams,
  WORKFLOW_RUN_COMMAND,
  type TaskSpec,
} from '@nexgile/shared/tasks'
import type {
  TaskRunRequest,
  WorkflowListDto,
  WorkflowRunDetailDto,
  WorkflowRunSummaryDto,
  WorkflowSummaryDto,
  WorkflowParamDto,
  WorkflowStartResult,
} from '@nexgile/shared/protocol'
import type { ISessionManager } from '../handlers/session-manager-interface'
import type { RunSnapshot, TaskRunner } from './TaskRunner'
import { createTaskFromSpec } from './create-task'

/**
 * Recorded step replies are cut to this length in the step tree. A plan or a review report must be readable to its end
 * before somebody approves it, so only what no person reads through is cut, and the step says so (`outputCut`).
 */
const MAX_STEP_OUTPUT_CHARS = 50_000

export class WorkflowsDisabledError extends Error {
  constructor() {
    super('Workflows are turned off for this workspace (Settings → Workspace → Use workflows).')
  }
}

export interface WorkflowContext {
  runner: TaskRunner
  sessionManager: ISessionManager
  workspaceId: string
  workspaceRoot: string
}

function paramsOf(spec: TaskSpec | undefined): WorkflowParamDto[] {
  return (spec?.params ?? []).map((p) => ({
    name: p.name,
    ...(p.description ? { description: p.description } : {}),
    ...(p.type ? { type: p.type } : {}),
    ...(p.default !== undefined ? { default: p.default } : {}),
    ...(p.enum ? { enum: p.enum } : {}),
  }))
}

/** Fold one run's log (+ its spec snapshot) into the Workflows step tree. */
export function workflowRunDetail(ctx: Pick<WorkflowContext, 'runner' | 'workspaceRoot'>, slug: string, runId: string, withOutputs = true): WorkflowRunDetailDto | null {
  const log = readRunLog(ctx.workspaceRoot, slug, runId)
  if (log.length === 0) return null
  const spec = readRunSpecSnapshot(ctx.workspaceRoot, slug, runId) ?? loadTaskSpec(ctx.workspaceRoot, slug)?.spec ?? null
  const summary = summarizeRunLog(slug, runId, log, spec)
  const active = ctx.runner.isActive(slug, runId)
  // A non-final run the Conductor no longer holds (the app restarted) is interrupted: Resume rebuilds it.
  const status = !active && !isTerminalWorkflowStatus(summary.status) ? 'interrupted' : summary.status
  if (withOutputs) {
    for (const step of summary.steps) {
      const text = readNodeOutput(ctx.workspaceRoot, slug, runId, step.id)?.text
      if (text) {
        step.output = text.slice(0, MAX_STEP_OUTPUT_CHARS)
        if (text.length > MAX_STEP_OUTPUT_CHARS) step.outputCut = true
      }
    }
  }
  return { ...summary, status, active }
}

/** Every workflow of the workspace with its runs (newest first), filtered by a search query; plus the bundled recipes. */
export function listWorkflows(ctx: Pick<WorkflowContext, 'runner' | 'workspaceRoot'>, query = ''): WorkflowListDto {
  const workflows: WorkflowSummaryDto[] = []
  for (const slug of listTaskSlugs(ctx.workspaceRoot)) {
    const loaded = loadTaskSpec(ctx.workspaceRoot, slug)
    const spec = loaded?.spec
    const runs: WorkflowRunSummaryDto[] = []
    for (const runId of listRunIds(ctx.workspaceRoot, slug).reverse()) {
      const detail = workflowRunDetail(ctx, slug, runId, false)
      if (!detail) continue
      const { steps: _steps, ...summary } = detail
      runs.push(summary)
    }
    const title = spec?.title ?? slug
    const workflowMatches = runMatchesQuery({ slug, runId: '', workflowTitle: title, status: '', params: {} }, query)
    const matchingRuns = query.trim() ? runs.filter((r) => runMatchesQuery(r, query)) : runs
    // A search shows the workflows whose name matches (all their runs) and the runs that match.
    if (query.trim() && !workflowMatches && matchingRuns.length === 0) continue
    workflows.push({
      slug,
      title,
      goal: spec?.goal ?? '',
      valid: !!loaded?.valid,
      errors: (loaded?.errors ?? []).map((e) => `${e.path}: ${e.message}`),
      params: paramsOf(spec),
      runs: workflowMatches ? runs : matchingRuns,
    })
  }
  const installed = new Set(listTaskSlugs(ctx.workspaceRoot))
  const recipes = listWorkflowRecipes().map((r) => ({
    id: r.id,
    title: r.spec.title,
    goal: r.spec.goal,
    params: paramsOf(r.spec),
    installed: installed.has(r.id),
  }))
  return { enabled: areWorkflowsEnabled(ctx.workspaceRoot), workflows, recipes }
}

/** An idle top-level session already bound to the workflow (the board's task tile), or a new one. */
async function orchestratorFor(ctx: WorkflowContext, spec: TaskSpec): Promise<string> {
  const candidates = ctx.sessionManager
    .getSessions(ctx.workspaceId)
    .filter((s) => s.taskSlug === spec.id && !s.parentSessionId && !s.taskDraft && !s.isArchived)
    .sort((a, b) => (b.lastMessageAt ?? 0) - (a.lastMessageAt ?? 0))
  for (const session of candidates) {
    if (!ctx.runner.hasActiveRunOn(session.id) && !session.isProcessing) return session.id
  }
  const created = await createTaskFromSpec(ctx.sessionManager, ctx.workspaceId, ctx.workspaceRoot, spec, { save: false })
  return created.orchestratorSessionId
}

/**
 * Start a workflow run with user-supplied params. Throws (with a message meant for the user) when
 * workflows are off, the workflow is missing or invalid, or a param is missing / of the wrong type.
 */
export async function startWorkflow(
  ctx: WorkflowContext,
  slug: string,
  rawParams: Record<string, unknown> = {},
  /**
   * Started from a chat (`/workflow-run`): a workflow that names no `cwd` runs in the chat's
   * folder, and with no folder anywhere it is refused (`chatFolder: null`). Without this the run's
   * steps had no folder and went looking for a project on the computer to run "npm test" in.
   */
  from: { chatFolder?: string | null } = {},
): Promise<WorkflowStartResult & { title: string; folder?: string }> {
  if (!areWorkflowsEnabled(ctx.workspaceRoot)) throw new WorkflowsDisabledError()
  const loaded = loadTaskSpec(ctx.workspaceRoot, slug)
  if (!loaded) {
    const known = listTaskSlugs(ctx.workspaceRoot)
    throw new Error(`No workflow "${slug}" in this workspace${known.length ? ` (workflows: ${known.join(', ')})` : ''}.`)
  }
  if (!loaded.valid || !loaded.spec) {
    throw new Error(`Workflow "${slug}" is invalid: ${loaded.errors.map((e) => e.message).join('; ')}`)
  }
  const spec = loaded.spec
  const { params, errors } = resolveWorkflowParams(spec, rawParams)
  if (errors.length > 0) throw new Error(`Cannot start "${slug}": ${errors.join('; ')}`)
  const fromChat = from.chatFolder !== undefined
  const chatFolder = from.chatFolder ?? undefined
  if (fromChat && !spec.cwd && !chatFolder && !workspaceDefaultFolder(ctx.workspaceRoot)) {
    throw new Error(`Cannot start "${slug}" here: it names no folder to work in (no cwd in its task.yaml) and this chat has no project folder. Choose your project with the folder button under the message box, then run it again.`)
  }
  const orchestratorSessionId = await orchestratorFor(ctx, spec)
  // Children run where the orchestrator runs: a workflow without its own cwd follows the chat
  if (!spec.cwd && chatFolder && ctx.sessionManager.getSessionWorkingDirectory(orchestratorSessionId) !== chatFolder) {
    ctx.sessionManager.updateWorkingDirectory(orchestratorSessionId, chatFolder)
  }
  const snapshot = ctx.runner.run(slug, {
    orchestratorSessionId,
    params,
    verifyOnComplete: !!spec.acceptance_criteria,
  })
  const folder = spec.cwd ?? ctx.sessionManager.getSessionWorkingDirectory(orchestratorSessionId)
  return { slug, runId: snapshot.runId, orchestratorSessionId, title: spec.title, ...(folder ? { folder } : {}) }
}

/**
 * Run a task again from where its tile or its page is, with nothing typed: a workflow with params runs with those of
 * that session's last run. A param that has no value then is named, instead of a run whose prompts lack it.
 */
export function runTask(ctx: Pick<WorkflowContext, 'runner' | 'workspaceRoot'>, req: TaskRunRequest): RunSnapshot {
  const spec = loadTaskSpec(ctx.workspaceRoot, req.slug)?.spec
  const given = req.params ?? lastRunParams(ctx, req.slug, req.orchestratorSessionId)
  let params = given
  if (spec?.params?.length) {
    // The workflow may have been edited since that run: what it no longer takes is left out
    const names = new Set(spec.params.map(p => p.name))
    const resolved = resolveWorkflowParams(spec, req.params ?? Object.fromEntries(Object.entries(given ?? {}).filter(([name]) => names.has(name))))
    if (resolved.errors.length > 0) {
      throw new Error(`${resolved.errors.join('; ')}. Start "${spec.title}" in Workflows, where it can be filled in.`)
    }
    params = resolved.params
  }
  return ctx.runner.run(req.slug, { runId: req.runId, orchestratorSessionId: req.orchestratorSessionId, params })
}

function lastRunParams(ctx: Pick<WorkflowContext, 'runner' | 'workspaceRoot'>, slug: string, orchestratorSessionId?: string): Record<string, unknown> | undefined {
  if (!orchestratorSessionId) return undefined
  for (const runId of listRunIds(ctx.workspaceRoot, slug).reverse()) {
    const run = workflowRunDetail(ctx, slug, runId, false)
    if (run?.orchestratorSessionId === orchestratorSessionId) return run.params
  }
  return undefined
}

/** The workspace's default working folder (a new session without one of its own works there), if set */
function workspaceDefaultFolder(workspaceRoot: string): string | undefined {
  try {
    return loadWorkspaceConfig(workspaceRoot)?.defaults?.workingDirectory || undefined
  } catch {
    return undefined
  }
}

/** What `/workflow-run …` typed in a chat answers: the started run, or what went wrong. */
export async function runWorkflowCommand(
  ctx: WorkflowContext,
  message: string,
  /** The chat it was typed in: a workflow that names no folder runs in the chat's (none: refused) */
  chat: { folder?: string } = {},
): Promise<{ ok: boolean; message: string; runId?: string; slug?: string }> {
  if (!areWorkflowsEnabled(ctx.workspaceRoot)) return { ok: false, message: new WorkflowsDisabledError().message }
  const parsed = parseWorkflowRunCommand(message)
  if (!parsed.ok) return { ok: false, message: `${WORKFLOW_RUN_COMMAND}: ${parsed.error}` }
  try {
    const started = await startWorkflow(ctx, parsed.workflowId, parsed.params, { chatFolder: chat.folder ?? null })
    const shown = Object.entries(parsed.params).map(([k, v]) => `${k}="${v}"`).join(' ')
    return {
      ok: true,
      slug: started.slug,
      runId: started.runId,
      message: `Started workflow "${started.title}" (${started.slug}, run ${started.runId})${shown ? ` with ${shown}` : ''}${started.folder ? ` in ${started.folder}` : ''}. Follow its steps in Workflows.`,
    }
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) }
  }
}

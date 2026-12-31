/**
 * RPC handlers for the Tasks Conductor.
 *
 * Channels (all REMOTE_ELIGIBLE — tasks are workspace content):
 *   tasks:validate — lint/dry-run a task.yaml string (no side effects)
 *   tasks:create   — write task.yaml + create the orchestrator parent session
 *   tasks:run      — start a run (returns the run snapshot)
 *   tasks:pause | resume | stop — run control
 *   tasks:get      — spec + (optional) active run-state
 *   tasks:list     — task slugs with a task.yaml
 *
 * Background-task output and stop (the composer's task chips) are session channels in sessions.ts
 * (`sessions:getBackgroundTaskOutput`, `sessions:stopBackgroundTask`).
 */
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { ThinkingLevel } from '@nexgile/shared/agent/thinking-levels'
import type {
  TaskCreateRequest,
  TaskCreateResult,
  TaskGenerateRequest,
  TaskGenerateAck,
  TaskGenerateResult,
  TaskRunRequest,
  TaskValidationResultDto,
  TaskGetResult,
  TaskResultsDto,
  TaskResultNodeDto,
  WorkflowListDto,
  WorkflowRunDetailDto,
  WorkflowStartRequest,
  WorkflowStartResult,
} from '@nexgile/shared/protocol'
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import {
  parseTaskYaml,
  saveTaskSpec,
  loadTaskSpec,
  listTaskSlugs,
  buildGeneratorPrompt,
  buildRepairPrompt,
  listRunIds,
  readRunLog,
  readNodeOutput,
  readRunSpecSnapshot,
  installWorkflowRecipe,
  isSessionNode,
  nodeTitle,
  DEFAULT_REPAIR_ATTEMPTS,
  MAX_REPAIR_ATTEMPTS_CAP,
} from '@nexgile/shared/tasks'
import { createLogger } from '@nexgile/shared/utils'
import { pushTyped, type RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'
import { getTaskRunner } from './task-runners'
import type { ISessionManager } from '../session-manager-interface'
import { type TaskRunner, createTaskFromSpec, finishTaskOrchestrator, runTask, startWorkflow, runWorkflowCommand, listWorkflows, workflowRunDetail, WorkflowsDisabledError } from '../../tasks'
import { areWorkflowsEnabled } from '@nexgile/shared/workspaces'

const tasksLog = createLogger('tasks-generate')

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.tasks.VALIDATE,
  RPC_CHANNELS.tasks.CREATE,
  RPC_CHANNELS.tasks.GENERATE,
  RPC_CHANNELS.tasks.RUN,
  RPC_CHANNELS.tasks.PAUSE,
  RPC_CHANNELS.tasks.RESUME,
  RPC_CHANNELS.tasks.STOP,
  RPC_CHANNELS.tasks.GET,
  RPC_CHANNELS.tasks.LIST,
  RPC_CHANNELS.tasks.GET_RESULTS,
  RPC_CHANNELS.tasks.LIST_WORKFLOWS,
  RPC_CHANNELS.tasks.GET_WORKFLOW_RUN,
  RPC_CHANNELS.tasks.START_WORKFLOW,
  RPC_CHANNELS.tasks.DECIDE_APPROVAL,
  RPC_CHANNELS.tasks.INSTALL_RECIPE,
] as const

/** Map a shared ValidationResult (+ parsed spec) onto the wire DTO. */
function toValidationDto(result: ReturnType<typeof parseTaskYaml>): TaskValidationResultDto {
  const issue = (i: { path: string; message: string; severity: 'error' | 'warning'; suggestion?: string }) => ({
    path: i.path,
    message: i.message,
    severity: i.severity,
    ...(i.suggestion ? { suggestion: i.suggestion } : {}),
  })
  const sessionNodeCount = result.spec?.nodes.filter(isSessionNode).length ?? 0
  return {
    valid: result.valid,
    errors: result.errors.map(issue),
    warnings: result.warnings.map(issue),
    estimate: result.spec ? { nodeCount: result.spec.nodes.length, sessionNodeCount } : undefined,
  }
}

// An authoring turn fails when it shows no activity (text, thinking, tools) for this long, or
// when one attempt runs past the cap. A fixed 180 s limit cut off turns that were slow but
// still writing. The editor's fallback timer (TaskEditor GENERATE_CLIENT_TIMEOUT_MS) must stay
// above MAX_GENERATE_ATTEMPTS × GENERATE_ATTEMPT_MAX_MS.
export const GENERATE_IDLE_TIMEOUT_MS = 90_000
export const GENERATE_ATTEMPT_MAX_MS = 300_000

/** How often a turn that ended at its model's output limit is asked to go on. */
export const GO_ON_AT_MOST = 3
/** What it is asked: `cut` after a text that stops in the middle, `nothing` when thinking used up the whole answer. */
export const GO_ON_MESSAGE = {
  cut: 'Your answer was cut off, because it reached the longest length an answer may have. Go on exactly where it stops: repeat nothing, and say nothing about this.',
  nothing: 'Your answer ended before it said or did anything, because thinking used up the longest length an answer may have. Go on from where you are and think less: take the next step now, and write what is long in several smaller steps.',
} as const

/** A budget in money is used up (CTL-1): the turn did not begin, or it stopped. */
export class TurnEndedAtBudget extends Error {
  override name = 'TurnEndedAtBudget'
}

/** So many tool calls failed one after another that the turn was stopped (the error limit, PRV-04). */
export class TurnEndedAtMistakes extends Error {
  override name = 'TurnEndedAtMistakes'
}

/**
 * Send a turn and wait for its reply. Subscribes BEFORE sending, so a fast turn can't complete
 * before we listen. Fails a turn that shows no activity for `idleMs` and any turn running past
 * `maxMs`, and a stopped or failed turn at once. Resolves to that turn's reply only, never an
 * earlier one.
 *
 * Nobody watches such a turn, so nobody could ask for the rest of an answer that ended at the
 * model's output limit (`output_limit`): the session is asked to go on, up to `GO_ON_AT_MOST`
 * times in the same `maxMs` and while `mayGoOn` says so, and the reply is all of its parts.
 *
 * `leftMs`: a turn that got more time while it ran says how much of it is left when a wait ends; above 0 the turn is
 * waited for that much longer.
 *
 * `asksPerson`: whether the turn is held by a question to the person, such as a permission. That is no stall: while it is
 * open the turn is waited for, and after the answer it has the whole `maxMs` again.
 */
export function waitForTurnReply(
  sessions: Pick<ISessionManager, 'onSessionComplete' | 'onSessionActivity' | 'sendMessage'>,
  sessionId: string,
  send: () => Promise<void> | void,
  opts: { idleMs?: number; maxMs?: number; mayGoOn?: () => boolean; leftMs?: () => number; asksPerson?: () => boolean } = {},
): Promise<string> {
  const idleMs = opts.idleMs ?? GENERATE_IDLE_TIMEOUT_MS
  const maxMs = opts.maxMs ?? GENERATE_ATTEMPT_MAX_MS
  let said = ''
  let cutOff = false
  let wentOn = 0
  let asked = false
  return new Promise<string>((resolve, reject) => {
    let settled = false
    let idleTimer: ReturnType<typeof setTimeout> | undefined
    let capTimer: ReturnType<typeof setTimeout> | undefined
    const cleanups: Array<() => void> = []
    const finish = (fn: () => void) => {
      if (settled) return
      settled = true
      for (const cleanup of cleanups) cleanup()
      clearTimeout(idleTimer)
      clearTimeout(capTimer)
      fn()
    }
    /** Runs `then` after `ms`, or later while the turn says that it has time left. */
    const after = (ms: number, keep: (timer: ReturnType<typeof setTimeout>) => void, then: () => void) => {
      keep(setTimeout(() => {
        const left = opts.asksPerson?.() ? ms : opts.leftMs?.() ?? 0
        if (left > 0) after(left, keep, then)
        else then()
      }, ms))
    }
    const armIdleTimer = () => {
      clearTimeout(idleTimer)
      after(idleMs, (timer) => { idleTimer = timer }, () => finish(() => reject(new Error(`Task generation stalled (no progress for ${Math.round(idleMs / 1000)} s)`))))
    }
    const armCapTimer = () => {
      clearTimeout(capTimer)
      after(maxMs, (timer) => { capTimer = timer }, () => finish(() => reject(new Error('Task generation timed out'))))
    }
    const run = (turn: () => Promise<void> | void) => {
      void Promise.resolve()
        .then(turn)
        .catch((err: unknown) => finish(() => reject(err instanceof Error ? err : new Error(String(err)))))
    }
    cleanups.push(sessions.onSessionActivity(sessionId, (event) => {
      if (event?.type === 'typed_error' && event.error?.code === 'output_limit') cutOff = true
      const asks = opts.asksPerson?.() ?? false
      if (asked && !asks) armCapTimer()
      asked = asks
      armIdleTimer()
    }))
    cleanups.push(sessions.onSessionComplete((evt) => {
      if (evt.sessionId !== sessionId) return
      if (cutOff && evt.reason !== 'interrupted') {
        cutOff = false
        said += evt.finalText ?? ''
        if (wentOn < GO_ON_AT_MOST && opts.mayGoOn?.() !== false) {
          wentOn++
          armIdleTimer()
          run(() => sessions.sendMessage(sessionId, evt.finalText?.trim() ? GO_ON_MESSAGE.cut : GO_ON_MESSAGE.nothing, undefined, undefined, evt.finalText?.trim() ? undefined : { thinkingLevel: 'low' }))
          return
        }
        finish(() => said.trim() ? resolve(said) : reject(new Error('The answer reached the model\'s output limit before it said anything')))
        return
      }
      if (evt.reason !== 'complete') {
        finish(() => reject(evt.budgetEnd
          ? new TurnEndedAtBudget((evt.refused && evt.finalText) || evt.errorText || 'A budget for AI models is used up')
          : evt.mistakes ? new TurnEndedAtMistakes(`The authoring turn was stopped: ${evt.mistakes} tool calls in a row failed`)
          : new Error((evt.refused && evt.finalText) || (evt.reason === 'error' ? 'The authoring turn failed' : 'The authoring turn was stopped'))))
        return
      }
      finish(() => resolve(said + (evt.finalText ?? '')))
    }))
    armIdleTimer()
    armCapTimer()
    run(send)
  })
}

// Authoring a short YAML needs little thinking. Without this the turn ran at the workspace's
// default level (often max), thought for minutes before its first token and hit the timeout.
const GENERATE_THINKING_LEVEL: ThinkingLevel = 'medium'

// One initial generation plus up to one feedback-driven repair turn. Bounded so a model
// that keeps emitting invalid specs can't loop forever; the last attempt is returned as-is.
const MAX_GENERATE_ATTEMPTS = 2

/** Pull the YAML body out of an LLM reply (tolerate ```yaml fences or surrounding prose). */
function extractYaml(text: string): string {
  const fenced = text.match(/```(?:ya?ml)?\s*\n?([\s\S]*?)```/i)
  return (fenced ? fenced[1] : text).trim()
}

export function registerTasksHandlers(server: RpcServer, deps: HandlerDeps): void {

  function workspaceOrThrow(workspaceId: string) {
    const ws = getWorkspaceByNameOrId(workspaceId)
    if (!ws) throw new Error(`Workspace ${workspaceId} not found`)
    return ws
  }

  // One Conductor per workspace, shared with spec task runs (E5-7). Holds active runs in memory.
  function runnerFor(workspaceId: string): TaskRunner {
    workspaceOrThrow(workspaceId)
    return getTaskRunner(deps, workspaceId)
  }

  // tasks:validate — lint/dry-run; no side effects.
  server.handle(RPC_CHANNELS.tasks.VALIDATE, async (_ctx, _workspaceId: string, yaml: string): Promise<TaskValidationResultDto> => {
    return toValidationDto(parseTaskYaml(yaml))
  })

  // tasks:create — write task.yaml + create the orchestrator parent session.
  server.handle(RPC_CHANNELS.tasks.CREATE, async (_ctx, workspaceId: string, req: TaskCreateRequest): Promise<TaskCreateResult> => {
    const ws = workspaceOrThrow(workspaceId)
    const parsed = parseTaskYaml(req.yaml)
    const validation = toValidationDto(parsed)
    if (!parsed.valid || !parsed.spec) {
      return { slug: '', orchestratorSessionId: '', validation }
    }
    const spec = parsed.spec
    saveTaskSpec(ws.rootPath, spec)

    // Single choke point for ALL orchestrator paths (attach / adopt / fresh): apply the reserved
    // "Task" label (surfacing its resolved id so the renderer can navigate to the label filter)
    // and enable the spec's sources on the orchestrator session. Fail-soft — neither a label nor
    // a sources problem may fail task creation. The body lives in finishTaskOrchestrator
    // (../../tasks/create-task) so the create_task session tool shares it verbatim.
    const finish = async (orchestratorSessionId: string): Promise<TaskCreateResult> => {
      const setup = await finishTaskOrchestrator(deps.sessionManager, orchestratorSessionId, spec)
      return { slug: spec.id, orchestratorSessionId, validation, taskLabelId: setup.taskLabelId }
    }

    // Edit-mode bind: the user saved this spec onto an existing, visible tile (e.g. a quick-add
    // session). Bind that session to the slug. Unlike adoption this HARD-ERRORS on failure — it
    // must never fall through to createSession, which would leave a duplicate orchestrator tile.
    if (req.attachToExistingSession) {
      const bound = await deps.sessionManager.bindExistingSessionToTask(req.attachToExistingSession, spec.id, {
        name: spec.title,
        projectId: spec.project,
        ...(spec.cwd ? { workingDirectory: spec.cwd } : {}),
        ...(spec.defaults?.model ? { model: spec.defaults.model } : {}),
        ...(spec.defaults?.llmConnection ? { llmConnection: spec.defaults.llmConnection } : {}),
        ...(spec.defaults?.permissionMode ? { permissionMode: spec.defaults.permissionMode } : {}),
      })
      if (!bound) {
        throw new Error(
          `Cannot attach task "${spec.id}" to session ${req.attachToExistingSession}: ` +
            `session is missing, is a sub-session, or is already bound to a different task.`,
        )
      }
      return finish(req.attachToExistingSession)
    }

    // Adoption path: when the YAML was authored by a generate orchestrator, promote that hidden
    // draft in place instead of creating a second top-level session (#bug1). Falls back to a fresh
    // session if the draft is gone / already adopted / bound to another slug.
    if (req.orchestratorSessionId) {
      const adopted = await deps.sessionManager.adoptGeneratedTaskOrchestrator(req.orchestratorSessionId, spec.id, {
        name: spec.title,
        projectId: spec.project,
        ...(spec.cwd ? { workingDirectory: spec.cwd } : {}),
        ...(spec.defaults?.model ? { model: spec.defaults.model } : {}),
        // Reconcile the connection + permission mode from the saved spec (bind already does this) so an
        // orch model/mode changed after generation actually takes effect on the promoted orchestrator.
        ...(spec.defaults?.llmConnection ? { llmConnection: spec.defaults.llmConnection } : {}),
        ...(spec.defaults?.permissionMode ? { permissionMode: spec.defaults.permissionMode } : {}),
      })
      if (adopted) {
        return finish(req.orchestratorSessionId)
      }
    }

    // Fresh create — shared core with the create_task session tool. The spec was already saved
    // above (all three paths persist first), so skip the core's save. createSession announces the
    // orchestrator to the renderer by default, so its tile appears on the board immediately.
    const created = await createTaskFromSpec(deps.sessionManager, workspaceId, ws.rootPath, spec, { save: false })
    return { slug: created.slug, orchestratorSessionId: created.orchestratorSessionId, validation, taskLabelId: created.taskLabelId }
  })

  // tasks:generate — the persistent orchestrator session AUTHORS the task.yaml from a goal (#2).
  // It also remains the home for "ask the agent to revise it" (it holds the conversation).
  //
  // ASYNC: the orchestrator session is created synchronously (cheap) and its id is returned
  // immediately so the RPC never approaches the uniform client timeout. The authored spec is
  // streamed back via the `tasks:generated` push event keyed by orchestratorSessionId. The
  // session is a hidden taskDraft (off the board) until adopted by tasks:create; the editor
  // discards an unadopted draft on close, and because drafts are hidden a give-up-early client
  // never leaves a visible orphan tile.
  server.handle(RPC_CHANNELS.tasks.GENERATE, async (_ctx, workspaceId: string, req: TaskGenerateRequest): Promise<TaskGenerateAck> => {
    workspaceOrThrow(workspaceId) // validate the workspace exists; generate no longer writes task.yaml
    const orchestrator = await deps.sessionManager.createSession(workspaceId, {
      name: req.title?.trim() || 'New task',
      sessionStatus: 'todo',
      // Hidden until the authored spec is validated and adopted via tasks:create. Keeps the
      // generate-time session off the board so "Generate → Create & Run" can't mint a duplicate
      // top-level tile (#bug1). Promotion clears this flag in adoptGeneratedTaskOrchestrator.
      taskDraft: true,
      // Bind the draft to the project so it authors against the project's <project_context>.
      ...(req.projectId ? { projectId: req.projectId } : {}),
      // Seed the orchestrator with the cwd chosen in the composer so the authored spec and any
      // dispatched children inherit it. Omitted → project/workspace default working directory.
      ...(req.cwd ? { workingDirectory: req.cwd } : {}),
      ...(req.model ? { model: req.model } : {}),
      // Non-default (pi/*) models need their serving connection to resolve a backend — without it the
      // authoring turn completes instantly with no output, producing an invalid/empty spec.
      ...(req.llmConnection ? { llmConnection: req.llmConnection } : {}),
      // Task-level sources become the draft's enabled set (omitted → workspace default).
      ...(req.enabledSourceSlugs?.length ? { enabledSourceSlugs: req.enabledSourceSlugs } : {}),
      // Seed the visible task autonomy so authoring runs at the chosen mode, not the workspace default.
      ...(req.permissionMode ? { permissionMode: req.permissionMode } : {}),
    })
    const sessionId = orchestrator.id
    tasksLog.info('generate started', {
      workspaceId,
      sessionId,
      hasCwd: Boolean(req.cwd),
      model: req.model,
      projectId: req.projectId,
      hasConnection: Boolean(req.llmConnection),
      permissionMode: req.permissionMode,
      thinkingLevel: GENERATE_THINKING_LEVEL,
    })

    // The app waits for these answers: at the end of a budget the person hears it at once and asks again, and nothing goes on by itself (CTL-1)
    deps.sessionManager.setWork?.(sessionId, { kind: 'chat', goesOnBy: 'sender' })
    // The prompts are the app's: the task's chat, which its card opens, shows the person's goal once in their place
    const askOrchestrator = (prompt: string, shownAs?: string) =>
      waitForTurnReply(deps.sessionManager, sessionId, () =>
        deps.sessionManager.sendMessage(sessionId, prompt, undefined, undefined, {
          thinkingLevel: GENERATE_THINKING_LEVEL,
          hidden: true,
          ...(shownAs ? { shownAs } : {}),
          appReadsAnswer: true,
        }))

    // Run the generate→repair loop in the background and push the result when done. Awaiting
    // here would re-introduce the synchronous-RPC-over-WS timeout this async path exists to avoid.
    void (async () => {
      const startedAt = Date.now()
      try {
        // Generate, then auto-repair: the orchestrator still holds the conversation, so if the
        // authored spec fails validation (commonly a ${nodes.X.output} ref to an undeclared
        // node) hand the concrete errors back and re-validate. Bounded so a model that can't
        // self-correct can't loop forever — the last attempt's validation is returned as-is.
        let prompt = buildGeneratorPrompt(req.goal, req.title, req.acceptanceCriteria)
        let yaml = ''
        let parsed = parseTaskYaml(yaml)
        let attempts = 0
        for (let attempt = 0; attempt < MAX_GENERATE_ATTEMPTS; attempt++) {
          attempts = attempt + 1
          const finalText = await askOrchestrator(prompt, attempt === 0 ? req.goal : undefined)
          yaml = extractYaml(finalText)
          parsed = parseTaskYaml(yaml)
          if (parsed.valid) break
          prompt = buildRepairPrompt(parsed.errors)
        }
        const validation = toValidationDto(parsed)
        // Do NOT persist here. tasks:create is the only writer of the live task.yaml — writing
        // eagerly on generation would clobber an existing task before the user confirms the edit.
        // The authored spec is delivered below via tasks:generated and saved on save/create.
        tasksLog.info('generate finished', {
          sessionId,
          valid: parsed.valid,
          attempts,
          elapsedMs: Date.now() - startedAt,
          slug: parsed.spec?.id ?? '',
        })
        pushTyped(server, RPC_CHANNELS.tasks.GENERATED, { to: 'workspace', workspaceId }, workspaceId, {
          orchestratorSessionId: sessionId,
          slug: parsed.spec?.id ?? '',
          spec: parsed.spec,
          yaml,
          validation,
        })
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        tasksLog.error('generate failed', { sessionId, elapsedMs: Date.now() - startedAt, error: message })
        // Deliver the failure so the client can stop its spinner and surface a toast. The
        // orchestrator stays a hidden taskDraft (never shown on the board); the editor discards
        // it on close, so a failed generation leaves nothing for the user to clean up.
        pushTyped(server, RPC_CHANNELS.tasks.GENERATED, { to: 'workspace', workspaceId }, workspaceId, {
          orchestratorSessionId: sessionId,
          slug: '',
          yaml: '',
          validation: { valid: false, errors: [], warnings: [] },
          error: message,
        })
      } finally {
        deps.sessionManager.setWork?.(sessionId, { kind: 'chat' })
      }
    })()

    return { orchestratorSessionId: sessionId }
  })

  function workflowContext(workspaceId: string) {
    const ws = workspaceOrThrow(workspaceId)
    return { runner: runnerFor(workspaceId), sessionManager: deps.sessionManager, workspaceId: ws.id, workspaceRoot: ws.rootPath }
  }

  // `/workflow-run <id> key="value"` typed in a chat (or sent by an automation) starts a workflow
  // instead of reaching the model; SessionManager hands the message here and posts the answer.
  deps.sessionManager.setWorkflowCommandHandler?.(async ({ workspaceId, message, sessionId }) =>
    runWorkflowCommand(workflowContext(workspaceId), message, { folder: deps.sessionManager.getSessionWorkingDirectory(sessionId) }))

  // tasks:run — start a run. Refused while the workspace has "Use workflows" off.
  server.handle(RPC_CHANNELS.tasks.RUN, async (_ctx, workspaceId: string, req: TaskRunRequest) => {
    if (!areWorkflowsEnabled(workspaceOrThrow(workspaceId).rootPath)) throw new WorkflowsDisabledError()
    return runTask(workflowContext(workspaceId), req)
  })

  server.handle(RPC_CHANNELS.tasks.PAUSE, async (_ctx, workspaceId: string, slug: string, runId: string) => {
    runnerFor(workspaceId).pause(slug, runId)
  })

  server.handle(RPC_CHANNELS.tasks.RESUME, async (_ctx, workspaceId: string, slug: string, runId: string) => {
    if (!areWorkflowsEnabled(workspaceOrThrow(workspaceId).rootPath)) throw new WorkflowsDisabledError()
    runnerFor(workspaceId).resume(slug, runId)
  })

  server.handle(RPC_CHANNELS.tasks.STOP, async (_ctx, workspaceId: string, slug: string, runId: string) => {
    await runnerFor(workspaceId).stop(slug, runId)
  })

  // tasks:listWorkflows — the Workflows view: workflows, their runs (searchable), bundled recipes.
  server.handle(RPC_CHANNELS.tasks.LIST_WORKFLOWS, async (_ctx, workspaceId: string, query?: string): Promise<WorkflowListDto> => {
    return listWorkflows(workflowContext(workspaceId), query ?? '')
  })

  // tasks:getWorkflowRun — one run's step tree (nodes, map items, loop iterations, approvals).
  server.handle(RPC_CHANNELS.tasks.GET_WORKFLOW_RUN, async (_ctx, workspaceId: string, slug: string, runId: string): Promise<WorkflowRunDetailDto | null> => {
    return workflowRunDetail(workflowContext(workspaceId), slug, runId)
  })

  // tasks:startWorkflow — start a run with user-typed params (validated against the declared params).
  server.handle(RPC_CHANNELS.tasks.START_WORKFLOW, async (_ctx, workspaceId: string, req: WorkflowStartRequest): Promise<WorkflowStartResult> => {
    const { title: _title, ...started } = await startWorkflow(workflowContext(workspaceId), req.slug, req.params ?? {})
    return started
  })

  // tasks:decideApproval — Approve / Reject a waiting approval gate.
  server.handle(
    RPC_CHANNELS.tasks.DECIDE_APPROVAL,
    async (_ctx, workspaceId: string, slug: string, runId: string, nodeId: string, decision: 'approved' | 'rejected', note?: string) => {
      if (decision !== 'approved' && decision !== 'rejected') throw new Error(`Invalid decision "${String(decision)}"`)
      runnerFor(workspaceId).decide(slug, runId, nodeId, decision, note)
    },
  )

  // tasks:installRecipe — "Use recipe": copy a bundled recipe into tasks/<id>/task.yaml.
  server.handle(RPC_CHANNELS.tasks.INSTALL_RECIPE, async (_ctx, workspaceId: string, recipeId: string): Promise<{ slug: string }> => {
    const ws = workspaceOrThrow(workspaceId)
    if (!areWorkflowsEnabled(ws.rootPath)) throw new WorkflowsDisabledError()
    return { slug: installWorkflowRecipe(ws.rootPath, recipeId).id }
  })

  // tasks:get — spec + (optional) active run-state.
  server.handle(RPC_CHANNELS.tasks.GET, async (_ctx, workspaceId: string, slug: string, runId?: string): Promise<TaskGetResult> => {
    const ws = workspaceOrThrow(workspaceId)
    const loaded = loadTaskSpec(ws.rootPath, slug)
    if (!loaded) {
      return {
        slug,
        validation: { valid: false, errors: [{ path: 'root', message: `Task "${slug}" not found`, severity: 'error' }], warnings: [] },
        run: null,
      }
    }
    const run = runId ? runnerFor(workspaceId).getRunState(slug, runId) : null
    return { slug, validation: toValidationDto(loaded), spec: loaded.spec, run }
  })

  // tasks:list — slugs with a task.yaml.
  server.handle(RPC_CHANNELS.tasks.LIST, async (_ctx, workspaceId: string): Promise<string[]> => {
    return listTaskSlugs(workspaceOrThrow(workspaceId).rootPath)
  })

  // tasks:getResults — storage-backed read of a run's outcome (verdict + per-node output).
  // Reads the durable artifacts (run-log.jsonl, nodes/<id>.json, per-run spec.json snapshot), so it
  // works after restart and without an active in-memory run — unlike tasks:get's run snapshot.
  server.handle(RPC_CHANNELS.tasks.GET_RESULTS, async (_ctx, workspaceId: string, slug: string, runId?: string): Promise<TaskResultsDto> => {
    const root = workspaceOrThrow(workspaceId).rootPath
    const runIds = listRunIds(root, slug)
    const chosen = runId ?? runIds.at(-1) ?? null
    if (!chosen) return { slug, runId: null, runIds, nodes: [] }

    const log = readRunLog(root, slug, chosen)

    // Node titles come from the run-time spec snapshot (so historical runs aren't relabeled by a
    // later edit). Older runs predate snapshots → fall back to the run-log node ids.
    const snapshot = readRunSpecSnapshot(root, slug, chosen)
    const titleById = new Map<string, string>()
    if (snapshot) for (const n of snapshot.nodes) titleById.set(n.id, nodeTitle(n))

    // Fold the append-only log into the latest per-node state + session id, preserving first-seen
    // order. node-spawned/node-finished both carry sessionId; the last one wins.
    const byId = new Map<string, { id: string; state: string; sessionId?: string }>()
    const ensure = (id: string) => {
      let e = byId.get(id)
      if (!e) { e = { id, state: 'pending' }; byId.set(id, e) }
      return e
    }
    const verdicts: NonNullable<TaskResultsDto['verdicts']> = []
    // Recover the terminal run status from the run-log's lifecycle markers (last one wins).
    let runStatus: string | undefined
    for (const entry of log) {
      if (entry.kind === 'node-scheduled' || entry.kind === 'node-spawned') {
        const e = ensure(entry.nodeId)
        if (entry.kind === 'node-spawned') e.sessionId = entry.sessionId
      } else if (entry.kind === 'node-finished') {
        const e = ensure(entry.nodeId)
        e.state = entry.state
        if (entry.sessionId) e.sessionId = entry.sessionId
      } else if (entry.kind === 'verdict') {
        verdicts.push({
          result: entry.result,
          ...(entry.reason ? { reason: entry.reason } : {}),
          ...(entry.nodes?.length ? { nodes: entry.nodes } : {}),
          // Provenance: a decision-model verdict must stay distinguishable from a parsed VERDICT line.
          ...(entry.via ? { via: entry.via } : {}),
          ...(typeof entry.confidence === 'number' ? { confidence: entry.confidence } : {}),
        })
      } else if (entry.kind === 'run-completed') {
        runStatus = 'completed'
      } else if (entry.kind === 'run-failed') {
        runStatus = 'failed'
      } else if (entry.kind === 'run-stopped') {
        runStatus = 'stopped'
      } else if (entry.kind === 'run-verifying') {
        runStatus = 'verifying'
      }
    }

    const nodes: TaskResultNodeDto[] = [...byId.values()].map((e) => {
      const out = readNodeOutput(root, slug, chosen, e.id)
      return {
        id: e.id,
        title: titleById.get(e.id) ?? e.id,
        state: e.state,
        ...(e.sessionId ? { sessionId: e.sessionId } : {}),
        ...(out?.text ? { output: out.text } : {}),
      }
    })

    // Repair accounting: each FAIL verdict consumed one repair attempt; the cap is the per-run
    // snapshot's max_iterations clamped to the shared bound (default when omitted).
    const repairUsed = verdicts.filter((v) => v.result === 'fail').length
    const repairMax = Math.min(snapshot?.max_iterations ?? DEFAULT_REPAIR_ATTEMPTS, MAX_REPAIR_ATTEMPTS_CAP)

    return {
      slug,
      runId: chosen,
      runIds,
      verdict: verdicts.at(-1),
      verdicts,
      repair: { used: repairUsed, max: repairMax },
      ...(runStatus ? { runStatus } : {}),
      ...(snapshot?.acceptance_criteria ? { acceptanceCriteria: snapshot.acceptance_criteria } : {}),
      nodes,
    }
  })
}

/**
 * Run a spec's tasks.md on the Tasks Conductor (E5-7, KR-74/KR-75).
 *
 * `run()` turns the selected tasks into a Conductor graph (`buildSpecRunPlan`),
 * saves it as the workspace task `spec-<name>`, reuses (or creates) that task's
 * orchestrator session, and starts a run on the shared per-workspace
 * TaskRunner. Independent tasks run in parallel waves (depends_on +
 * max_parallel). While it runs, every run-log entry is mirrored into tasks.md:
 *
 *   selected → `[~]` queued · scheduled → `[-]` in progress · finished → `[x]`
 *   failed / cancelled / run stopped → back to `[ ]`
 *
 * The run ↔ tasks.md binding is persisted next to the run log
 * (`runs/<runId>/spec-run.json`), so a run resumed after a restart keeps
 * updating the right file.
 *
 * Pre/Post Task Execution hooks (E7-4, KR-87) fire around each task: before
 * its session starts (a dispatch gate on the runner; see spec-task-hooks.ts)
 * and after it finishes.
 */
import { existsSync, readFileSync, writeFileSync } from '@nexgile/shared/utils/guarded-fs'
import { dirname, join } from 'path'
import { atomicWriteFileSync, createLogger } from '@nexgile/shared/utils'
import { runDir, saveTaskSpec, type RunLogEntry } from '@nexgile/shared/tasks'
import {
  buildSpecRunPlan,
  clearTransientStatuses,
  parseTasksMd,
  setTaskStatuses,
  specRunSlug,
  type SpecTaskStatus,
  type SpecTaskStoppedEvent,
} from '@nexgile/shared/specs'
import type { TaskRunner, RunEvent, DispatchGateContext, DispatchGateResult } from '../tasks/TaskRunner'
import {
  addPreTaskHookContext,
  findSpecTaskHooks,
  runPostTaskHooks,
  runPreTaskHooks,
  type SpecTaskHookContext,
  type SpecTaskHookDeps,
} from './spec-task-hooks'
import { mustNotLeadOut, readProjectText } from '@nexgile/shared/agent/project-files'

const log = createLogger('spec-task-runner')

const BINDING_FILE = 'spec-run.json'

export interface SpecRunBinding {
  specName: string
  tasksMdPath: string
  /** Conductor node id → tasks.md task id. */
  nodeToTask: Record<string, string>
  /** Project the spec belongs to (its hook files). Older bindings: derived from tasksMdPath. */
  projectRoot?: string
}

/** The session operations the controller needs (SessionManager satisfies them). */
export interface SpecRunSessions {
  getSessions(workspaceId?: string): Array<{ id: string; taskSlug?: string; parentSessionId?: string; isArchived?: boolean }>
  createSession(
    workspaceId: string,
    options: {
      name?: string
      sessionStatus?: string
      taskSlug?: string
      workingDirectory?: string
      permissionMode?: 'safe' | 'ask' | 'allow-all'
      model?: string
      llmConnection?: string
    },
  ): Promise<{ id: string }>
  applyTaskLabel?(sessionId: string): Promise<{ labelId: string } | undefined>
}

export interface SpecRunRequest {
  specName: string
  /** Absolute spec folder. */
  specDir: string
  projectRoot: string
  /** One task (a parent runs its unfinished sub-tasks); omitted = Run all Tasks. */
  taskId?: string
  includeOptional?: boolean
  maxParallel?: number
  /** requirements.md (feature) or bugfix.md (bug). */
  firstDocFile?: string
}

export interface SpecRunStarted {
  slug: string
  runId: string
  orchestratorSessionId: string
  /** Task ids per parallel wave. */
  waves: string[][]
  taskIds: string[]
}

export interface SpecTaskRunControllerDeps {
  runner: TaskRunner
  sessions: SpecRunSessions
  workspaceId: string
  /** Workspace folder (where tasks/<slug>/ lives). */
  workspaceRoot: string
  /** tasks.md of a spec changed (push specs:changed so the UI re-reads it). */
  onTasksChanged?: (specName: string, tasksMdPath: string) => void
  genRunId?: () => string
  /** How Pre/Post Task Execution hooks reach the agent (follow-ups, new chats). */
  hooks?: SpecTaskHookDeps
  /** A Pre Task Execution hook stopped a task (push specs:taskStopped so the UI says why). */
  onTaskStopped?: (event: SpecTaskStoppedEvent) => void
}

function bindingPath(workspaceRoot: string, slug: string, runId: string): string {
  return join(runDir(workspaceRoot, slug, runId), BINDING_FILE)
}

export class SpecTaskRunController {
  private readonly bindings = new Map<string, SpecRunBinding>()
  /** Active run per spec slug. */
  private readonly active = new Map<string, string>()
  /** Runs that ended here: later entries of theirs (a stop's node cancellations) change nothing. */
  private readonly ended = new Set<string>()
  /** Attempts a Pre Task hook stopped (`slug:runId:nodeId`): no Post Task hooks for them. */
  private readonly hookBlocked = new Set<string>()
  /** Post Task hooks run one task at a time, in finish order. */
  private postHooks: Promise<void> = Promise.resolve()
  private readonly unsubscribe: () => void
  private readonly removeGate: () => void

  constructor(private readonly deps: SpecTaskRunControllerDeps) {
    this.unsubscribe = deps.runner.onRunEvent((evt) => this.onRunEvent(evt))
    this.removeGate = deps.runner.addDispatchGate((ctx) => this.beforeTask(ctx))
  }

  dispose(): void {
    this.unsubscribe()
    this.removeGate()
  }

  /** Settles once the Post Task hooks queued so far have run (tests). */
  whenHooksIdle(): Promise<void> {
    return this.postHooks
  }

  /** RUN-08: how many specs have a run active now. */
  activeRunCount(): number {
    return this.active.size
  }

  /** Run id of the spec's active run, if any. */
  activeRunId(specName: string): string | undefined {
    return this.active.get(specRunSlug(specName))
  }

  async run(req: SpecRunRequest): Promise<SpecRunStarted> {
    const tasksMdPath = join(req.specDir, 'tasks.md')
    if (!existsSync(tasksMdPath)) throw new Error(`Spec "${req.specName}" has no tasks.md yet.`)
    const slug = specRunSlug(req.specName)
    const running = this.active.get(slug)
    if (running) throw new Error(`Spec "${req.specName}" already has tasks running; stop them before starting another run.`)

    // A previous run that crashed may have left queued / in-progress markers behind.
    const original = readProjectText(tasksMdPath)
    const markdown = clearTransientStatuses(original)
    const parsed = parseTasksMd(markdown)
    const plan = buildSpecRunPlan({
      specName: req.specName,
      specDir: req.specDir,
      projectRoot: req.projectRoot,
      parsed,
      taskId: req.taskId,
      includeOptional: req.includeOptional,
      maxParallel: req.maxParallel,
      firstDocFile: req.firstDocFile,
    })
    saveTaskSpec(this.deps.workspaceRoot, plan.spec)
    const orchestratorSessionId = await this.orchestratorFor(slug, plan.spec.title, req.projectRoot)

    const runId = this.deps.genRunId ? this.deps.genRunId() : `run-${Date.now()}`
    const binding: SpecRunBinding = { specName: req.specName, tasksMdPath, nodeToTask: plan.nodeToTask, projectRoot: req.projectRoot }
    const key = `${slug}:${runId}`
    this.bindings.set(key, binding)
    this.active.set(slug, runId)

    // Queue every selected task before the run starts, so the file shows the whole run at once.
    const queued: Record<string, SpecTaskStatus> = {}
    for (const taskId of Object.values(plan.nodeToTask)) queued[taskId] = 'queued'
    this.writeTasks(binding, setTaskStatuses(markdown, queued))

    try {
      // Each task's session verifies its own work (its prompt asks for tests); the run ends when
      // the last task does, so tasks.md never shows a finished run as still holding the spec
      this.deps.runner.run(slug, { runId, orchestratorSessionId, verifyOnComplete: false })
    } catch (err) {
      this.bindings.delete(key)
      this.active.delete(slug)
      this.writeTasks(binding, clearTransientStatuses(readProjectText(tasksMdPath)))
      throw err
    }
    // The run directory exists once the run has started (run-started is logged synchronously).
    try {
      writeFileSync(bindingPath(this.deps.workspaceRoot, slug, runId), JSON.stringify(binding, null, 2))
    } catch (err) {
      log.warn('could not persist spec-run binding', { slug, runId, err })
    }
    return {
      slug,
      runId,
      orchestratorSessionId,
      waves: plan.waves,
      taskIds: Object.values(plan.nodeToTask),
    }
  }

  async stop(specName: string): Promise<boolean> {
    const slug = specRunSlug(specName)
    const runId = this.active.get(slug)
    if (!runId) return false
    await this.deps.runner.stop(slug, runId)
    return true
  }

  private async orchestratorFor(slug: string, title: string, projectRoot: string): Promise<string> {
    const existing = this.deps.sessions
      .getSessions(this.deps.workspaceId)
      .find((s) => s.taskSlug === slug && !s.parentSessionId && !s.isArchived)
    if (existing) return existing.id
    const created = await this.deps.sessions.createSession(this.deps.workspaceId, {
      name: title,
      sessionStatus: 'todo',
      taskSlug: slug,
      workingDirectory: projectRoot,
      permissionMode: 'allow-all',
    })
    await this.deps.sessions.applyTaskLabel?.(created.id).catch(() => undefined)
    return created.id
  }

  private bindingFor(slug: string, runId: string): SpecRunBinding | undefined {
    const key = `${slug}:${runId}`
    let b = this.bindings.get(key)
    if (b) return b
    if (!slug.startsWith('spec-') || this.ended.has(key)) return undefined
    // A run resumed after a restart: load the persisted binding.
    const path = bindingPath(this.deps.workspaceRoot, slug, runId)
    if (!existsSync(path)) return undefined
    try {
      b = JSON.parse(readFileSync(path, 'utf-8')) as SpecRunBinding
      this.bindings.set(key, b)
      this.active.set(slug, runId)
      return b
    } catch {
      return undefined
    }
  }

  /** Hook context for one task of a bound run. */
  private hookContext(binding: SpecRunBinding, taskId: string, extra: Partial<SpecTaskHookContext> = {}): SpecTaskHookContext {
    let taskTitle: string | undefined
    try {
      taskTitle = parseTasksMd(readProjectText(binding.tasksMdPath)).byId.get(taskId)?.title
    } catch {
      // the title is optional
    }
    return {
      specName: binding.specName,
      taskId,
      ...(taskTitle ? { taskTitle } : {}),
      // <projectRoot>/.nexgile/specs/<name>/tasks.md
      projectRoot: binding.projectRoot ?? dirname(dirname(dirname(dirname(binding.tasksMdPath)))),
      workspaceId: this.deps.workspaceId,
      workspaceRootPath: this.deps.workspaceRoot,
      ...extra,
    }
  }

  /** Pre Task Execution hooks, before a spec task's session starts. */
  private async beforeTask(gate: DispatchGateContext): Promise<DispatchGateResult | null> {
    const binding = this.bindingFor(gate.slug, gate.runId)
    const taskId = binding?.nodeToTask[gate.nodeId]
    if (!binding || !taskId) return null
    const ctx = this.hookContext(binding, taskId, { attempt: gate.attempt })
    if (findSpecTaskHooks('preTaskExecution', ctx).length === 0) return null
    const outcome = await runPreTaskHooks(ctx, this.deps.hooks, gate.signal)
    if (outcome.block) {
      this.hookBlocked.add(`${gate.slug}:${gate.runId}:${gate.nodeId}`)
      try {
        this.deps.onTaskStopped?.({ specName: ctx.specName, taskId, ...(ctx.taskTitle ? { taskTitle: ctx.taskTitle } : {}), reason: outcome.block })
      } catch {
        // telling the UI is best-effort
      }
      return { block: outcome.block }
    }
    return outcome.context.length ? { prompt: addPreTaskHookContext(gate.prompt, outcome.context) } : null
  }

  /** A task's step failed (stalled, errored, asked for input…): tell the UI which and why. */
  private reportFailed(binding: SpecRunBinding, taskId: string, reason: string | undefined): void {
    const ctx = this.hookContext(binding, taskId)
    try {
      this.deps.onTaskStopped?.({
        specName: binding.specName,
        taskId,
        ...(ctx.taskTitle ? { taskTitle: ctx.taskTitle } : {}),
        reason: reason || 'failed',
        kind: 'failed',
      })
    } catch {
      // telling the UI is best-effort
    }
  }

  /** Post Task Execution hooks, once a spec task finished (done or failed). */
  private afterTask(slug: string, runId: string, binding: SpecRunBinding, entry: RunLogEntry): void {
    if (entry.kind !== 'node-finished') return
    const taskId = binding.nodeToTask[entry.nodeId]
    if (!taskId) return
    const blockedKey = `${slug}:${runId}:${entry.nodeId}`
    if (this.hookBlocked.delete(blockedKey)) return
    if (entry.state !== 'done' && entry.state !== 'failed') return
    if (entry.state === 'failed') this.reportFailed(binding, taskId, entry.reason)
    const ctx = this.hookContext(binding, taskId, {
      status: entry.state,
      ...(entry.sessionId ? { sessionId: entry.sessionId } : {}),
      ...(entry.state === 'failed' && entry.reason ? { reason: entry.reason } : {}),
    })
    if (findSpecTaskHooks('postTaskExecution', ctx).length === 0) return
    this.postHooks = this.postHooks
      .then(() => runPostTaskHooks(ctx, this.deps.hooks))
      .catch((err) => log.warn('post task hooks failed', { slug, runId, taskId, err }))
  }

  private onRunEvent({ slug, runId, entry }: RunEvent): void {
    const binding = this.bindingFor(slug, runId)
    if (!binding) return
    this.afterTask(slug, runId, binding, entry)
    const update = statusUpdateFor(entry, binding)
    const ended = entry.kind === 'run-completed' || entry.kind === 'run-failed' || entry.kind === 'run-stopped'
    if (!update && !ended) return
    try {
      if (!existsSync(binding.tasksMdPath)) return
      let md = readProjectText(binding.tasksMdPath)
      if (update) md = setTaskStatuses(md, update)
      if (ended) {
        // Nothing of this run is still queued or running.
        const runTasks = new Set(Object.values(binding.nodeToTask))
        const parsed = parseTasksMd(md)
        const reset: Record<string, SpecTaskStatus> = {}
        for (const id of runTasks) {
          const t = parsed.byId.get(id)
          if (t && (t.status === 'queued' || t.status === 'in_progress')) reset[id] = 'not_started'
        }
        if (Object.keys(reset).length) md = setTaskStatuses(md, reset)
        if (this.active.get(slug) === runId) this.active.delete(slug)
        this.bindings.delete(`${slug}:${runId}`)
        this.ended.add(`${slug}:${runId}`)
      }
      this.writeTasks(binding, md)
    } catch (err) {
      log.warn('could not update tasks.md from run event', { slug, runId, kind: entry.kind, err })
    }
  }

  private writeTasks(binding: SpecRunBinding, md: string): void {
    const current = existsSync(binding.tasksMdPath) ? readProjectText(binding.tasksMdPath) : null
    if (current === md) return
    mustNotLeadOut(binding.tasksMdPath)
    atomicWriteFileSync(binding.tasksMdPath, md)
    this.deps.onTasksChanged?.(binding.specName, binding.tasksMdPath)
  }
}

/** tasks.md status changes implied by one run-log entry. */
export function statusUpdateFor(entry: RunLogEntry, binding: SpecRunBinding): Record<string, SpecTaskStatus> | null {
  if (entry.kind === 'node-scheduled' || entry.kind === 'node-retry') {
    const taskId = binding.nodeToTask[entry.nodeId]
    return taskId ? { [taskId]: 'in_progress' } : null
  }
  if (entry.kind === 'node-finished') {
    const taskId = binding.nodeToTask[entry.nodeId]
    if (!taskId) return null
    return { [taskId]: entry.state === 'done' ? 'done' : 'not_started' }
  }
  return null
}

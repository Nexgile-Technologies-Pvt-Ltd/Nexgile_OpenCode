/**
 * Pre/Post Task Execution hooks (E7-4, KR-87): hook files that fire around
 * each task of a spec run (Run Task / Run all Tasks).
 *
 * Pre Task Execution runs before the task's session starts, in hook order:
 * - a shell command that fails (non-zero exit, timeout) stops the task: it
 *   fails without a retry, with the hook's output as the reason, and its
 *   session never starts;
 * - a command's output, and an agent prompt, are added to the task's prompt
 *   (`<hook_output trigger="preTaskExecution">`).
 *
 * Post Task Execution runs after the task finishes (done or failed; not when
 * it was stopped, skipped or stopped by a Pre Task hook):
 * - an agent prompt goes to the task's session as a follow-up turn (or a new
 *   chat when the task has no session);
 * - a command runs; when it fails, its output goes to the task's session so
 *   the agent fixes what it reports.
 *
 * A hook's matcher is a list of spec name globs (empty: every spec). Commands
 * get NEXGILE_SPEC_NAME, NEXGILE_TASK_ID, NEXGILE_TASK_TITLE,
 * NEXGILE_TASK_ATTEMPT and, after the task, NEXGILE_TASK_STATUS (`done` /
 * `failed`). Every run goes to the workspace's hook run history.
 */
import {
  appendHookRunRecord,
  createAgentHookRunRecord,
  createShellHookRunRecord,
  findHooksForTrigger,
  runShellHookAction,
} from '@nexgile/shared/hooks'
import type { HookRunRecord, HookShellResult, HookTrigger, LoadedHook } from '@nexgile/shared/hooks/types'
import { createLogger } from '@nexgile/shared/utils'

const log = createLogger('spec-task-hooks')

/** Longest hook output kept in a prompt or a block reason. */
const MAX_OUTPUT_CHARS = 8_000

export type SpecTaskHookTrigger = Extract<HookTrigger, 'preTaskExecution' | 'postTaskExecution'>

export interface SpecTaskHookContext {
  specName: string
  taskId: string
  taskTitle?: string
  /** 1 for the first attempt. */
  attempt?: number
  projectRoot: string
  workspaceId?: string
  /** Workspace folder: the run history lives here. */
  workspaceRootPath: string
  /** The task's session (post: the one that ran it). */
  sessionId?: string
  /** Post Task Execution: how the task ended. */
  status?: 'done' | 'failed'
  /** Post Task Execution: why it failed. */
  reason?: string
}

export interface SpecTaskHookDeps {
  /** Send a hidden follow-up turn to the task's session. */
  sendFollowUp?(sessionId: string, text: string): Promise<void>
  /** Start a chat for an agent action when the task has no session. */
  startAgentSession?(input: { hook: LoadedHook; prompt: string; context: SpecTaskHookContext }): Promise<{ sessionId: string }>
  /** Injectable for tests. */
  runShell?: typeof runShellHookAction
}

export interface PreTaskHookOutcome {
  /** Why the task must not start (a command failed). */
  block?: string
  /** `<hook_output>` blocks for the task's prompt. */
  context: string[]
}

function cap(text: string): string {
  const trimmed = text.trim()
  return trimmed.length > MAX_OUTPUT_CHARS ? `${trimmed.slice(0, MAX_OUTPUT_CHARS)}\n…[cut]` : trimmed
}

function escapeAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function taskAttrs(trigger: SpecTaskHookTrigger, loaded: LoadedHook, ctx: SpecTaskHookContext): string {
  return `hook="${escapeAttr(loaded.hook.name)}" trigger="${trigger}" spec="${escapeAttr(ctx.specName)}" task="${escapeAttr(ctx.taskId)}"`
}

function hookOutputBlock(trigger: SpecTaskHookTrigger, loaded: LoadedHook, ctx: SpecTaskHookContext, text: string): string {
  return `<hook_output ${taskAttrs(trigger, loaded, ctx)}>\n${text.replace(/<\/hook_output>/g, '<\\/hook_output>')}\n</hook_output>`
}

function followUpBlock(trigger: SpecTaskHookTrigger, loaded: LoadedHook, ctx: SpecTaskHookContext, text: string): string {
  return `<hook_follow_up ${taskAttrs(trigger, loaded, ctx)}>\n${text}\n</hook_follow_up>`
}

/** NEXGILE_* variables describing the spec task. */
export function specTaskHookEnv(ctx: SpecTaskHookContext): Record<string, string> {
  return {
    NEXGILE_SPEC_NAME: ctx.specName,
    NEXGILE_TASK_ID: ctx.taskId,
    ...(ctx.taskTitle ? { NEXGILE_TASK_TITLE: ctx.taskTitle } : {}),
    ...(ctx.attempt ? { NEXGILE_TASK_ATTEMPT: String(ctx.attempt) } : {}),
    ...(ctx.status ? { NEXGILE_TASK_STATUS: ctx.status } : {}),
    ...(ctx.reason ? { NEXGILE_TASK_REASON: ctx.reason } : {}),
  }
}

/** The spec task as the JSON on a hook's stdin reads it (`specTask`). */
export function specTaskPayload(ctx: SpecTaskHookContext): Record<string, unknown> {
  return {
    specName: ctx.specName,
    taskId: ctx.taskId,
    ...(ctx.taskTitle ? { taskTitle: ctx.taskTitle } : {}),
    ...(ctx.attempt ? { attempt: ctx.attempt } : {}),
    ...(ctx.status ? { status: ctx.status } : {}),
    ...(ctx.reason ? { reason: ctx.reason } : {}),
  }
}

/** The enabled hooks a spec task fires for `trigger` (project hooks, then global). */
export function findSpecTaskHooks(trigger: SpecTaskHookTrigger, ctx: Pick<SpecTaskHookContext, 'projectRoot' | 'specName'>): LoadedHook[] {
  try {
    return findHooksForTrigger(ctx.projectRoot, trigger, { specName: ctx.specName })
  } catch (err) {
    log.warn('could not load hook files', { projectRoot: ctx.projectRoot, err })
    return []
  }
}

function record(ctx: SpecTaskHookContext, rec: HookRunRecord): void {
  try {
    appendHookRunRecord(ctx.workspaceRootPath, { ...rec, specName: ctx.specName, taskId: ctx.taskId })
  } catch (err) {
    log.warn('could not record a hook run', { hookId: rec.hookId, err })
  }
}

async function runShell(
  trigger: SpecTaskHookTrigger,
  loaded: LoadedHook,
  ctx: SpecTaskHookContext,
  deps: SpecTaskHookDeps,
  signal?: AbortSignal,
): Promise<{ result: HookShellResult; ok: boolean; output: string }> {
  const startedAt = Date.now()
  const run = deps.runShell ?? runShellHookAction
  let result: HookShellResult
  try {
    result = await run(loaded.hook, {
      projectRoot: ctx.projectRoot,
      hookId: loaded.id,
      scope: loaded.scope,
      trigger,
      ...(loaded.entry ? { entry: loaded.entry } : {}),
      fields: { specTask: specTaskPayload(ctx) },
      ...(ctx.sessionId ? { sessionId: ctx.sessionId } : {}),
      ...(ctx.workspaceId ? { workspaceId: ctx.workspaceId } : {}),
      workspaceRootPath: ctx.workspaceRootPath,
      extraEnv: specTaskHookEnv(ctx),
      ...(signal ? { signal } : {}),
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    result = { exitCode: null, stdout: '', stderr: message, timedOut: false, durationMs: Date.now() - startedAt, blocked: true }
  }
  const ok = result.exitCode === 0 && !result.timedOut
  record(ctx, {
    ...createShellHookRunRecord(loaded, result, { source: 'event', startedAt, trigger }),
    ...(ctx.sessionId ? { sessionId: ctx.sessionId } : {}),
  })
  const output = cap(ok
    ? result.stdout
    : [result.stderr, result.stdout].filter(s => s.trim()).join('\n')
      || (result.timedOut ? `Timed out after ${loaded.hook.timeout}s` : `Exited with code ${result.exitCode ?? 'none'}`))
  return { result, ok, output }
}

/**
 * Run the Pre Task Execution hooks of a spec task. Stops at the first command
 * that fails (`block`). Never throws.
 */
export async function runPreTaskHooks(
  ctx: SpecTaskHookContext,
  deps: SpecTaskHookDeps = {},
  signal?: AbortSignal,
): Promise<PreTaskHookOutcome> {
  const trigger = 'preTaskExecution' as const
  const context: string[] = []
  for (const loaded of findSpecTaskHooks(trigger, ctx)) {
    if (signal?.aborted) break
    const { action } = loaded.hook
    if (action.type === 'agent') {
      const prompt = action.prompt.trim()
      record(ctx, createAgentHookRunRecord(loaded, {}, { source: 'event', startedAt: Date.now(), trigger }))
      if (prompt) context.push(hookOutputBlock(trigger, loaded, ctx, prompt))
      continue
    }
    const { result, ok, output } = await runShell(trigger, loaded, ctx, deps, signal)
    if (!ok) {
      const why = result.timedOut ? 'timed out' : result.exitCode !== null ? `exit code ${result.exitCode}` : 'could not run'
      log.info(`task ${ctx.taskId} of spec "${ctx.specName}" stopped by hook "${loaded.hook.name}" (${why})`)
      return { block: `Stopped by the "${loaded.hook.name}" hook (Pre Task Execution, ${why})${output ? `: ${output}` : ''}`, context }
    }
    if (output) context.push(hookOutputBlock(trigger, loaded, ctx, output))
  }
  return { context }
}

/** The task prompt with the Pre Task hooks' blocks added. */
export function addPreTaskHookContext(prompt: string, context: readonly string[]): string {
  if (context.length === 0) return prompt
  return [prompt, '', 'Hooks that ran before this task added:', ...context].join('\n')
}

/**
 * Run the Post Task Execution hooks of a spec task, in order. Never throws.
 */
export async function runPostTaskHooks(ctx: SpecTaskHookContext, deps: SpecTaskHookDeps = {}): Promise<void> {
  const trigger = 'postTaskExecution' as const
  for (const loaded of findSpecTaskHooks(trigger, ctx)) {
    const { action } = loaded.hook
    if (action.type === 'agent') {
      const startedAt = Date.now()
      const prompt = action.prompt.trim()
      if (!prompt) continue
      try {
        let sessionId = ctx.sessionId
        if (sessionId && deps.sendFollowUp) {
          await deps.sendFollowUp(sessionId, followUpBlock(trigger, loaded, ctx, prompt))
        } else if (deps.startAgentSession) {
          const header = `Spec "${ctx.specName}", task ${ctx.taskId}${ctx.taskTitle ? ` (${ctx.taskTitle})` : ''} ${ctx.status === 'failed' ? `failed${ctx.reason ? `: ${ctx.reason}` : ''}` : 'is done'}.`
          sessionId = (await deps.startAgentSession({ hook: loaded, prompt: `${header}\n\n${prompt}`, context: ctx })).sessionId
        } else {
          throw new Error('No session to ask')
        }
        record(ctx, createAgentHookRunRecord(loaded, sessionId ? { sessionId } : {}, { source: 'event', startedAt, trigger }))
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err)
        record(ctx, createAgentHookRunRecord(loaded, { error }, { source: 'event', startedAt, trigger }))
      }
      continue
    }
    const { result, ok, output } = await runShell(trigger, loaded, ctx, deps)
    if (!ok && ctx.sessionId && deps.sendFollowUp) {
      const text = `The "${loaded.hook.name}" hook failed${result.exitCode !== null ? ` (exit code ${result.exitCode})` : ''} after this task. Fix the problem it reports:\n${output}`
      await deps.sendFollowUp(ctx.sessionId, followUpBlock(trigger, loaded, ctx, text)).catch((err) => {
        log.warn('could not send a hook follow-up', { sessionId: ctx.sessionId, err })
      })
    }
  }
}

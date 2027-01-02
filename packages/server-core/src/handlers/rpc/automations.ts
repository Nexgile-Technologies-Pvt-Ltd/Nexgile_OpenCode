import { noteBrokenFile } from '@nexgile/shared/utils/broken-files'
import { saveFileSync } from '@nexgile/shared/utils/files'
import { readFile } from '@nexgile/shared/utils/guarded-fs-promises'
import { join } from 'path'
import { RPC_CHANNELS, AUTOMATIONS_LOAD_ISSUES_KEY } from '@nexgile/shared/protocol'
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import { appendAutomationHistoryEntry } from '@nexgile/shared/automations/history-store'
import { AUTOMATION_HISTORY_MAX_RUNS_PER_MATCHER } from '@nexgile/shared/automations/constants'
import type { WebhookReplay } from '@nexgile/shared/automations'
import type { RpcServer } from '@nexgile/server-core/transport'
import type { RaisedLimits, TaskLimitsView } from '@nexgile/shared/automations/task-limits'
import { filterOfRenamedBranch, githubTriggerSchema } from '@nexgile/shared/threads/github-events'
import { sessionRuntimeHooks } from '../../sessions/session-manager/runtime'
import { pickSaved } from '@nexgile/shared/utils/same-saved'
import type { HandlerDeps } from '../handler-deps'
import { refuseIfChangedSince } from './changed-meanwhile'

// History file name — matches AUTOMATIONS_HISTORY_FILE from @nexgile/shared/automations/constants
const HISTORY_FILE = 'automations-history.jsonl'
interface HistoryEntry { id: string; ts: number; ok: boolean; sessionId?: string; threadId?: string; before?: import('@nexgile/shared/threads/scheduled-tasks').ScheduledRunThread; trigger?: string; start?: { id: string; kind: string; number: number; title?: string }; prompt?: string; error?: string; skipped?: string; webhook?: { method: string; url: string; statusCode: number; durationMs: number; attempts?: number; error?: string; responseBody?: string } }

// Per-workspace config mutex: serializes read-modify-write cycles on automations.json
// to prevent concurrent IPC calls from clobbering each other's changes.
const configMutexes = new Map<string, Promise<void>>()
function withConfigMutex<T>(workspaceRoot: string, fn: () => Promise<T>): Promise<T> {
  const prev = configMutexes.get(workspaceRoot) ?? Promise.resolve()
  const next = prev.then(fn, fn) // run fn regardless of previous result
  configMutexes.set(workspaceRoot, next.then(() => {}, () => {}))
  return next
}

/**
 * A task that also runs on a GitHub event reads the repository of its project's folder at GitHub. In a folder of
 * another Git host the event would never come, and nothing would say why (#1227): refused when it is saved.
 */
async function requireGitHubFolder(project: { config: { name: string; workingDirectory?: string } }): Promise<void> {
  const folder = (project.config.workingDirectory ?? '').trim()
  if (!folder || folder === 'none') return
  const { originOfFolder } = await import('./threads-background')
  const { otherHostName } = await import('../../services/pr-watch/remote-url')
  const { expandPath } = await import('@nexgile/shared/utils')
  const host = otherHostName(originOfFolder(expandPath(folder)) ?? '')
  if (host) throw new Error(`The repository of ${project.config.name} is on ${host}, so no GitHub event can start this task. Turn "Also run on a GitHub event" off.`)
}

// Shared helper: resolve workspace, read automations.json, validate matcher, mutate, write back
interface AutomationsConfigJson { automations?: Record<string, Record<string, unknown>[]>; [key: string]: unknown }
/** The automations of a workspace; none when it has no file (yet, or no longer: another window took the last one away). */
async function readAutomationsConfig<T extends { automations?: unknown } = AutomationsConfigJson>(configPath: string, none = {} as T): Promise<T> {
  let config: T
  try {
    config = JSON.parse(await readFile(configPath, 'utf-8')) as T
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return none
    noteBrokenFile(configPath)
    throw new Error(`automations.json could not be read, so nothing was changed in it: ${error instanceof Error ? error.message : String(error)}`)
  }
  // A list, a word or `null` is JSON too. A task that was added to a list was gone as soon as the file was written (#2305)
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    noteBrokenFile(configPath)
    throw new Error('automations.json holds no tasks that can be read, so nothing was changed in it.')
  }
  return config
}

/**
 * LST (#2305): tasks of these projects that start at a GitHub event of a branch which has another name now start at that one. Since when a
 * task listens stays, so an event that came meanwhile counts. Returns how many.
 */
export async function followRenamedBranchInTasks(workspaceRoot: string, projectIds: ReadonlySet<string>, { was, now }: { was: string; now: string }): Promise<number> {
  const { resolveAutomationsConfigPath } = await import('@nexgile/shared/automations/resolve-config-path')
  return withConfigMutex(workspaceRoot, async () => {
    const configPath = resolveAutomationsConfigPath(workspaceRoot)
    const config = await readAutomationsConfig(configPath)
    const tasks: unknown = config.automations?.SchedulerTick
    let n = 0
    for (const task of Array.isArray(tasks) ? (tasks as Array<Record<string, unknown> | null>) : []) {
      if (!task || typeof task.projectId !== 'string' || !projectIds.has(task.projectId)) continue
      const trigger = githubTriggerSchema.safeParse(task.githubTrigger)
      const filters = trigger.data?.filters.map(filter => filterOfRenamedBranch(filter, was, now) ?? filter)
      if (!filters || filters.every((filter, i) => filter === trigger.data!.filters[i])) continue
      task.githubTrigger = { ...trigger.data!, filters }
      n++
    }
    if (n > 0) saveFileSync(configPath, JSON.stringify(config, null, 2) + '\n')
    return n
  })
}

async function withAutomationMatcher(workspaceId: string, eventName: string, matcherIndex: number, mutate: (matchers: Record<string, unknown>[], index: number, config: AutomationsConfigJson, genId: () => string) => void) {
  const workspace = getWorkspaceByNameOrId(workspaceId)
  if (!workspace) throw new Error('Workspace not found')

  await withConfigMutex(workspace.rootPath, async () => {
    const { resolveAutomationsConfigPath, generateShortId } = await import('@nexgile/shared/automations/resolve-config-path')
    const configPath = resolveAutomationsConfigPath(workspace.rootPath)

    const config = await readAutomationsConfig(configPath)

    const eventMap = config.automations ?? {}
    const matchers = eventMap[eventName]
    if (!Array.isArray(matchers) || matcherIndex < 0 || matcherIndex >= matchers.length) {
      throw new Error(`Invalid automation reference: ${eventName}[${matcherIndex}]`)
    }

    mutate(matchers, matcherIndex, config, generateShortId)

    // Backfill missing IDs on all matchers before writing
    for (const eventMatchers of Object.values(eventMap)) {
      if (!Array.isArray(eventMatchers)) continue
      for (const m of eventMatchers as Record<string, unknown>[]) {
        if (m && typeof m === 'object' && !m.id) m.id = generateShortId()
      }
    }

    saveFileSync(configPath, JSON.stringify(config, null, 2) + '\n')
  })
}

/**
 * Read-modify-write automations.json under the workspace's config mutex (shared with the
 * automations handlers above, so a project archive or delete never races a toggle).
 * `mutate` gets the parsed file (an empty config when there is none) and says whether it
 * changed it; only then is the file written. A file that is not valid JSON is not touched.
 */
export async function updateAutomationsFile<T>(
  workspaceRoot: string,
  mutate: (config: AutomationsConfigJson) => { changed: boolean; result: T },
): Promise<T> {
  return withConfigMutex(workspaceRoot, async () => {
    const { resolveAutomationsConfigPath } = await import('@nexgile/shared/automations/resolve-config-path')
    const configPath = resolveAutomationsConfigPath(workspaceRoot)
    const config = await readAutomationsConfig<AutomationsConfigJson>(configPath, { version: 2, automations: {} })
    const { changed, result } = mutate(config)
    if (changed) saveFileSync(configPath, JSON.stringify(config, null, 2) + '\n')
    return result
  })
}

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.automations.GET,
  RPC_CHANNELS.automations.TEST,
  RPC_CHANNELS.automations.SET_ENABLED,
  RPC_CHANNELS.automations.DUPLICATE,
  RPC_CHANNELS.automations.DELETE,
  RPC_CHANNELS.automations.GET_HISTORY,
  RPC_CHANNELS.automations.GET_LAST_EXECUTED,
  RPC_CHANNELS.automations.REPLAY,
  RPC_CHANNELS.automations.CREATE_SCHEDULE,
  RPC_CHANNELS.automations.UPDATE_SCHEDULE,
  RPC_CHANNELS.automations.RUN_SCHEDULE_NOW,
  RPC_CHANNELS.automations.START_TASKS,
  RPC_CHANNELS.automations.CHECK_STARTS,
  RPC_CHANNELS.automations.GET_LIMITS,
  RPC_CHANNELS.automations.SET_LIMITS,
  RPC_CHANNELS.automations.RAISE_LIMITS,
] as const

const raisedValues = (raised: TaskLimitsView['raised']): RaisedLimits =>
  raised ? { ...(raised.perHour === undefined ? {} : { perHour: raised.perHour }), ...(raised.perDay === undefined ? {} : { perDay: raised.perDay }), ...(raised.monthUsd === undefined ? {} : { monthUsd: raised.monthUsd }) } : {}

/** What a failed webhook run of the history needs to be sent again; undefined for one that did not keep it. */
async function failedWebhookRun(workspaceRootPath: string, automationId: string, ts: number): Promise<WebhookReplay | undefined> {
  let content: string
  try {
    content = await readFile(join(workspaceRootPath, HISTORY_FILE), 'utf-8')
  } catch {
    return undefined
  }
  for (const line of content.split('\n')) {
    try {
      const entry = JSON.parse(line) as { id?: string; ts?: number; ok?: boolean; replay?: WebhookReplay }
      if (entry.id === automationId && entry.ts === ts && !entry.ok) return entry.replay
    } catch { /* skip malformed lines */ }
  }
  return undefined
}

export function registerAutomationsHandlers(server: RpcServer, deps: HandlerDeps): void {
  const log = deps.platform.logger

  // Get automations config for a workspace (read-only, resolves path server-side)
  server.handle(RPC_CHANNELS.automations.GET, async (_ctx, workspaceId: string) => {
    log.info(`AUTOMATIONS_GET: Loading automations for workspace: ${workspaceId}`)
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) {
      log.error(`AUTOMATIONS_GET: Workspace not found: ${workspaceId}`)
      return null
    }
    try {
      const { resolveAutomationsConfigPath } = await import('@nexgile/shared/automations/resolve-config-path')
      const configPath = resolveAutomationsConfigPath(workspace.rootPath)
      log.info(`AUTOMATIONS_GET: Reading config from: ${configPath}`)
      const content = await readFile(configPath, 'utf-8')
      let parsed: unknown
      try {
        parsed = JSON.parse(content)
      } catch (parseError) {
        // Show why on the Automations screen instead of an unexplained empty list.
        const message = parseError instanceof Error ? parseError.message : String(parseError)
        log.warn(`AUTOMATIONS_GET: ${configPath} is not valid JSON: ${message}`)
        noteBrokenFile(configPath)
        return { automations: {}, [AUTOMATIONS_LOAD_ISSUES_KEY]: [{ messages: [`automations.json is not valid JSON: ${message}`] }] }
      }
      // The raw config is what the screen lists; the same lenient load the runtime
      // uses says which entries won't run and why, so the two always agree.
      const { loadAutomationsConfigLenient } = await import('@nexgile/shared/automations')
      const { issues } = loadAutomationsConfigLenient(parsed)
      const raw = parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
        ? parsed as Record<string, unknown>
        : { automations: {} }
      const eventMap = raw.automations
      const eventCount = eventMap && typeof eventMap === 'object' ? Object.keys(eventMap).length : 0
      log.info(`AUTOMATIONS_GET: Loaded ${eventCount} event type(s) from ${configPath}${issues.length > 0 ? `, ${issues.length} will not run` : ''}`)
      return { ...raw, [AUTOMATIONS_LOAD_ISSUES_KEY]: issues }
    } catch (error) {
      if (error instanceof Error && 'code' in error && (error as NodeJS.ErrnoException).code === 'ENOENT') {
        log.info(`AUTOMATIONS_GET: No automations.json found for workspace ${workspaceId}`)
        return null // No automations configured yet
      }
      log.error(`AUTOMATIONS_GET: Error loading automations:`, error)
      throw error
    }
  })

  server.handle(RPC_CHANNELS.automations.TEST, async (_ctx, payload: import('@nexgile/shared/protocol').TestAutomationPayload) => {
    const workspace = getWorkspaceByNameOrId(payload.workspaceId)
    if (!workspace) throw new Error('Workspace not found')

    const results: import('@nexgile/shared/protocol').TestAutomationActionResult[] = []
    const { parsePromptReferences } = await import('@nexgile/shared/automations')
    const { executeWebhookRequest, createWebhookHistoryEntry, createPromptHistoryEntry, withPlaceholders } = await import('@nexgile/shared/automations/webhook-utils')
    const { buildWebhookEnv } = await import('@nexgile/shared/automations')

    for (const action of payload.actions) {
      const start = Date.now()

      if (action.type === 'webhook') {
        // No event happened, so the event's own values stay as written; the secrets and what is known are filled in.
        // Cast needed: protocol DTO uses loose `method?: string`, WebhookAction uses strict union
        const webhook = action as import('@nexgile/shared/automations').WebhookAction
        const env = buildWebhookEnv((payload.event ?? 'SchedulerTick') as import('@nexgile/shared/automations').AutomationEvent, { workspaceId: payload.workspaceId, timestamp: Date.now() })
        const result = await executeWebhookRequest(webhook, { env: withPlaceholders(webhook, env) })
        const method = action.method ?? 'POST'

        results.push({
          ...result,
          duration: Date.now() - start,
        })

        if (payload.automationId) {
          const entry = createWebhookHistoryEntry({
            matcherId: payload.automationId,
            ok: result.success,
            method,
            url: result.url,
            statusCode: result.statusCode,
            durationMs: result.durationMs ?? 0,
            error: result.error,
            responseBody: result.responseBody,
            replay: { action: payload.actions.indexOf(action), vars: {} },
          })
          try {
            await appendAutomationHistoryEntry(workspace.rootPath, entry)
          } catch (e) {
            log.warn('[Automations] Failed to write history:', e)
          }
        }
        continue
      }

      if (action.type === 'script') {
        // Execute the script through the same executor the ScriptHandler uses,
        // with a synthesized SchedulerTick env (tests simulate the cron path).
        // Timeout is clamped below the 30s RPC timeout so a slow script fails
        // the test visibly instead of tripping the transport (see #943).
        const { executeScriptAction, createScriptHistoryEntry, buildScriptEnv } = await import('@nexgile/shared/automations')
        const env = buildScriptEnv(
          'SchedulerTick',
          { workspaceId: payload.workspaceId, timestamp: Date.now() },
          { workspaceRootPath: workspace.rootPath, page: action.page },
        )
        const result = await executeScriptAction(
          {
            type: 'script',
            script: action.script,
            args: action.args,
            runtime: action.runtime,
            timeoutMs: Math.min(action.timeoutMs ?? 25_000, 25_000),
            page: action.page,
          },
          { workspaceRootPath: workspace.rootPath, env },
        )

        results.push({
          type: 'script',
          success: result.success,
          script: result.script,
          exitCode: result.exitCode,
          ...(result.stdout ? { stdout: result.stdout.slice(0, 2000) } : {}),
          ...(result.success || !result.stderr ? {} : { error: result.stderr.slice(0, 2000) }),
          duration: Date.now() - start,
        })

        if (payload.automationId) {
          const entry = createScriptHistoryEntry({ matcherId: payload.automationId, result })
          try {
            await appendAutomationHistoryEntry(workspace.rootPath, entry)
          } catch (e) {
            log.warn('[Automations] Failed to write history:', e)
          }
        }
        continue
      }

      // Prompt action
      // Parse @mentions from the prompt to resolve source/skill references
      const references = parsePromptReferences(action.prompt)
      // AUT-5: a test is a run like any other for the limits of the task
      const admission = payload.automationId ? (await deps.sessionManager.admitTaskTest?.(payload.workspaceId, payload.automationId)) ?? null : null
      if (admission && !admission.ok) {
        results.push({ type: 'prompt', success: false, stderr: admission.words, duration: Date.now() - start })
        continue
      }

      try {
        const { sessionId } = await deps.sessionManager.executePromptAutomation({
          workspaceId: payload.workspaceId,
          workspaceRootPath: workspace.rootPath,
          prompt: action.prompt,
          labels: payload.labels,
          permissionMode: payload.permissionMode,
          mentions: references.mentions,
          llmConnection: action.llmConnection,
          model: action.model,
          thinkingLevel: action.thinkingLevel,
          automationName: payload.automationName,
          projectId: payload.projectId,
          // Test = "did it launch + start producing output", not "did the whole
          // turn finish". Return once the session is created so a long run doesn't
          // trip the 30s RPC timeout (craft-agents-oss#943).
          waitForCompletion: false,
          ...(admission?.runUsd != null ? { costLimitUsd: admission.runUsd } : {}),
          onCreated: created => admission?.began({ sessionId: created }),
        })
        results.push({
          type: 'prompt',
          success: true,
          sessionId,
          duration: Date.now() - start,
        })

        // Write history entry for test runs
        if (payload.automationId) {
          const entry = createPromptHistoryEntry({ matcherId: payload.automationId, ok: true, sessionId, prompt: action.prompt })
          try {
            await appendAutomationHistoryEntry(workspace.rootPath, entry)
          } catch (e) {
            log.warn('[Automations] Failed to write history:', e)
          }
        }
      } catch (err: unknown) {
        admission?.release(true)
        results.push({
          type: 'prompt',
          success: false,
          stderr: (err as Error).message,
          duration: Date.now() - start,
        })

        // Write failed history entry
        if (payload.automationId) {
          const entry = createPromptHistoryEntry({ matcherId: payload.automationId, ok: false, error: (err as Error).message, prompt: action.prompt })
          try {
            await appendAutomationHistoryEntry(workspace.rootPath, entry)
          } catch (e) {
            log.warn('[Automations] Failed to write history:', e)
          }
        }
      }
    }

    return { actions: results } satisfies import('@nexgile/shared/protocol').TestAutomationResult
  })

  // Add a scheduled task that belongs to a project (issue #78): a SchedulerTick matcher with
  // `projectId`, whose prompt runs in a new session bound to that project. Without a projectId
  // (`/schedule` outside a project, COW-02) it is a workspace scheduled task.
  server.handle(RPC_CHANNELS.automations.CREATE_SCHEDULE, async (_ctx, input: import('@nexgile/shared/protocol').CreateProjectScheduleInput) => {
    const workspace = getWorkspaceByNameOrId(input?.workspaceId)
    if (!workspace) throw new Error('Workspace not found')
    const { buildScheduleMatcher, uniqueScheduleName } = await import('@nexgile/shared/automations/project-schedules')
    const { loadProjectById } = await import('@nexgile/shared/projects')
    const project = input.projectId !== undefined && input.projectId !== null
      ? (typeof input.projectId === 'string' ? loadProjectById(workspace.rootPath, input.projectId) : null)
      : undefined
    if (project === null) throw new Error('Project not found')
    if (project?.config.archivedAt) throw new Error('Unarchive the workstream to add scheduled tasks')
    if (project && input.githubTrigger) await requireGitHubFolder(project)

    return withConfigMutex(workspace.rootPath, async () => {
      const { resolveAutomationsConfigPath, generateShortId } = await import('@nexgile/shared/automations/resolve-config-path')
      const configPath = resolveAutomationsConfigPath(workspace.rootPath)
      // A missing file starts empty; a broken one is not overwritten
      const config = await readAutomationsConfig<AutomationsConfigJson>(configPath, { version: 2, automations: {} })
      const eventMap = (config.automations ??= {})
      const scheduled = (eventMap.SchedulerTick ??= [])
      // A name another task of the same project (or of the workspace) has gets "(2)", "(3)", …
      const projectId = project ? project.config.id : undefined
      const taken = scheduled
        .filter(m => m && (typeof m.projectId === 'string' && m.projectId ? m.projectId : undefined) === projectId)
        .map(m => (typeof m.name === 'string' ? m.name : ''))
        .filter(Boolean)
      const name = input.name?.trim() ? uniqueScheduleName(input.name, taken) : input.name
      const matcher = buildScheduleMatcher({
        name,
        prompt: input.prompt,
        cron: input.cron,
        timezone: input.timezone,
        ...(input.runAt ? { runAt: input.runAt } : {}),
        ...(input.noTimes ? { noTimes: true } : {}),
        ...(project ? { projectId: project.config.id } : {}),
        // THR-20: how each run goes and a GitHub event trigger belong to a project's task.
        ...(project && input.runMode ? { runMode: input.runMode } : {}),
        ...(project && input.githubTrigger ? { githubTrigger: input.githubTrigger } : {}),
        // A project's run is a thread, which has the project's own permission.
        ...(!project && input.permissionMode !== undefined ? { permissionMode: input.permissionMode } : {}),
      }, generateShortId(), Date.now())
      scheduled.push(matcher as unknown as Record<string, unknown>)
      saveFileSync(configPath, JSON.stringify(config, null, 2) + '\n')
      log.info(`[Automations] Added scheduled task ${matcher.id} to ${project ? `project ${project.config.slug}` : 'the workspace'}`)
      return { id: matcher.id, matcherIndex: scheduled.length - 1 }
    })
  })

  // PRJ-06 Edit: change a scheduled task's name, prompt and schedule in place (found by id,
  // so a list that moved since it was read edits the right task). Everything else stays.
  server.handle(RPC_CHANNELS.automations.UPDATE_SCHEDULE, async (_ctx, input: import('@nexgile/shared/protocol').UpdateProjectScheduleInput) => {
    const workspace = getWorkspaceByNameOrId(input?.workspaceId)
    if (!workspace) throw new Error('Workspace not found')
    if (typeof input.id !== 'string' || !input.id) throw new Error('Scheduled task not found')
    const { SCHEDULE_FIELDS, applyScheduleEdit, scheduleAsTyped, uniqueScheduleName } = await import('@nexgile/shared/automations/project-schedules')

    return withConfigMutex(workspace.rootPath, async () => {
      const { resolveAutomationsConfigPath } = await import('@nexgile/shared/automations/resolve-config-path')
      const configPath = resolveAutomationsConfigPath(workspace.rootPath)
      const config = await readAutomationsConfig(configPath)
      const scheduled = config.automations?.SchedulerTick
      const index = Array.isArray(scheduled) ? scheduled.findIndex(m => m?.id === input.id) : -1
      if (!Array.isArray(scheduled) || index < 0) throw new Error('Scheduled task not found')
      const existing = scheduled[index]
      if (input.basedOn) refuseIfChangedSince(pickSaved(scheduleAsTyped(existing), SCHEDULE_FIELDS), pickSaved(input.basedOn, SCHEDULE_FIELDS))
      const projectId = typeof existing.projectId === 'string' && existing.projectId ? existing.projectId : undefined
      const taken = scheduled
        .filter((m, i) => m && i !== index && (typeof m.projectId === 'string' && m.projectId ? m.projectId : undefined) === projectId)
        .map(m => (typeof m.name === 'string' ? m.name : ''))
        .filter(Boolean)
      if (projectId && input.githubTrigger) {
        const { loadProjectById } = await import('@nexgile/shared/projects')
        const project = loadProjectById(workspace.rootPath, projectId)
        if (project) await requireGitHubFolder(project)
      }
      const name = input.name?.trim() ? uniqueScheduleName(input.name, taken) : input.name
      scheduled[index] = applyScheduleEdit(existing, {
        name,
        prompt: input.prompt,
        cron: input.cron,
        timezone: input.timezone,
        ...(input.runAt ? { runAt: input.runAt } : {}),
        ...(input.noTimes ? { noTimes: true } : {}),
        ...(projectId && input.runMode ? { runMode: input.runMode } : {}),
        ...(projectId && input.githubTrigger !== undefined ? { githubTrigger: input.githubTrigger } : {}),
      }, Date.now())
      saveFileSync(configPath, JSON.stringify(config, null, 2) + '\n')
      log.info(`[Automations] Edited scheduled task ${input.id}`)
      return { id: input.id, matcherIndex: index }
    })
  })

  // THR-20 Run now: one run of a scheduled task at once, its next run left where it was. A
  // project's task starts a thread while Threads is on, else a session (PRJ-06).
  server.handle(RPC_CHANNELS.automations.RUN_SCHEDULE_NOW, async (_ctx, workspaceId: string, taskId: string) => {
    if (typeof taskId !== 'string' || !taskId) throw new Error('Scheduled task not found')
    if (!deps.sessionManager.runScheduledTask) throw new Error('This server runs no scheduled tasks')
    return deps.sessionManager.runScheduledTask({ workspaceId, taskId, trigger: 'run_now' })
  })

  // AUT-1: what the platform received from outside starts runs, in its order and each once.
  server.handle(RPC_CHANNELS.automations.START_TASKS, async (_ctx, workspaceId: string, starts: unknown) => {
    if (!deps.sessionManager.startTasks) throw new Error('This server runs no scheduled tasks')
    return deps.sessionManager.startTasks(workspaceId, starts)
  })

  // AUT-4: before that, scripts of the workspace may say which of it starts one.
  server.handle(RPC_CHANNELS.automations.CHECK_STARTS, async (_ctx, workspaceId: string, runs: unknown) => {
    if (!deps.sessionManager.checkStarts) throw new Error('This server runs no scheduled tasks')
    return deps.sessionManager.checkStarts(workspaceId, runs)
  })

  // AUT-5: what a task may use at most, and what it used. Only an owner of a cloud workspace changes it (`minRole`).
  server.handle(RPC_CHANNELS.automations.GET_LIMITS, async (_ctx, workspaceId: string, taskId: unknown) => {
    if (!deps.sessionManager.getTaskLimits) throw new Error('This server runs no scheduled tasks')
    return deps.sessionManager.getTaskLimits(workspaceId, taskId)
  })
  server.handle(RPC_CHANNELS.automations.SET_LIMITS, async (ctx, workspaceId: string, taskId: unknown, limits: unknown, from: unknown) => {
    if (!deps.sessionManager.setTaskLimits) throw new Error('This server runs no scheduled tasks')
    const view = await deps.sessionManager.setTaskLimits(workspaceId, taskId, limits, from)
    sessionRuntimeHooks.taskLimitsSet?.({ workspaceId, taskId: view.taskId, change: 'set', limits: view.limits, ...(ctx.principal ? { by: ctx.principal.sub } : {}) })
    return view
  })
  server.handle(RPC_CHANNELS.automations.RAISE_LIMITS, async (ctx, workspaceId: string, taskId: unknown, raised: unknown) => {
    if (!deps.sessionManager.raiseTaskLimits) throw new Error('This server runs no scheduled tasks')
    const view = await deps.sessionManager.raiseTaskLimits(workspaceId, taskId, raised, ctx.principal?.name)
    sessionRuntimeHooks.taskLimitsSet?.({ workspaceId, taskId: view.taskId, change: view.raised ? 'raised' : 'raise_ended', limits: { ...view.limits, ...raisedValues(view.raised) }, ...(ctx.principal ? { by: ctx.principal.sub } : {}) })
    return view
  })

  // Automation enabled state management (toggle enabled/disabled in automations.json)
  server.handle(RPC_CHANNELS.automations.SET_ENABLED, async (_ctx, workspaceId: string, eventName: string, matcherIndex: number, enabled: boolean) => {
    await withAutomationMatcher(workspaceId, eventName, matcherIndex, (matchers, idx) => {
      if (enabled) {
        delete matchers[idx].enabled
        // THR-20: a GitHub event trigger switched on again counts events from now, not from while it was off.
        if (matchers[idx].githubTrigger) matchers[idx].githubTriggerSince = new Date().toISOString()
      } else {
        matchers[idx].enabled = false
      }
    })
  })

  // Duplicate an automation matcher
  server.handle(RPC_CHANNELS.automations.DUPLICATE, async (_ctx, workspaceId: string, eventName: string, matcherIndex: number) => {
    await withAutomationMatcher(workspaceId, eventName, matcherIndex, (matchers, idx, _config, genId) => {
      const clone = JSON.parse(JSON.stringify(matchers[idx]))
      clone.id = genId()
      clone.name = clone.name ? `${clone.name} Copy` : 'Untitled Copy'
      matchers.splice(idx + 1, 0, clone)
    })
  })

  // Delete an automation matcher
  server.handle(RPC_CHANNELS.automations.DELETE, async (_ctx, workspaceId: string, eventName: string, matcherIndex: number) => {
    await withAutomationMatcher(workspaceId, eventName, matcherIndex, (matchers, idx, config) => {
      matchers.splice(idx, 1)
      if (matchers.length === 0) {
        const eventMap = config.automations
        if (eventMap) delete eventMap[eventName]
      }
    })
  })

  // Read execution history for a specific automation
  server.handle(RPC_CHANNELS.automations.GET_HISTORY, async (_ctx, workspaceId: string, automationId: string, limit = AUTOMATION_HISTORY_MAX_RUNS_PER_MATCHER) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error('Workspace not found')

    const clampedLimit = Math.max(1, Math.min(limit, AUTOMATION_HISTORY_MAX_RUNS_PER_MATCHER))
    const historyPath = join(workspace.rootPath, HISTORY_FILE)
    try {
      const content = await readFile(historyPath, 'utf-8')
      const lines = content.trim().split('\n').filter(Boolean)

      return lines
        .map(line => { try { return JSON.parse(line) } catch { return null } })
        .filter((e): e is HistoryEntry => e?.id === automationId)
        .slice(-clampedLimit)
        .reverse()
        // What Retry fills in stays here
        .map(({ replay: _, ...entry }: HistoryEntry & { replay?: WebhookReplay }) => entry as HistoryEntry)
    } catch {
      return [] // File doesn't exist yet
    }
  })

  // Retry a failed webhook: the run of `ts` in the history, filled in with what its event said.
  // Without one (an older app), or for a run from before its values were kept, every webhook of the automation goes out.
  server.handle(RPC_CHANNELS.automations.REPLAY, async (_ctx, workspaceId: string, automationId: string, eventName: string, ts?: number) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error('Workspace not found')

    const { resolveAutomationsConfigPath } = await import('@nexgile/shared/automations/resolve-config-path')
    const configPath = resolveAutomationsConfigPath(workspace.rootPath)
    const config = await readAutomationsConfig<{ automations?: Record<string, Array<{ id?: string; actions?: Array<{ type: string; [key: string]: unknown }> }>> }>(configPath)

    const matchers = config.automations?.[eventName] ?? []
    const matcher = matchers.find(m => m.id === automationId)
    if (!matcher) throw new Error('Automation not found')

    const { executeWebhookRequest, createWebhookHistoryEntry, withPlaceholders } = await import('@nexgile/shared/automations/webhook-utils')
    const { buildWebhookEnv } = await import('@nexgile/shared/automations')
    const failed = typeof ts === 'number' ? await failedWebhookRun(workspace.rootPath, automationId, ts) : undefined
    const all = (matcher.actions ?? []).map((action, index) => ({ action, index })).filter(({ action }) => action.type === 'webhook')
    const webhookActions = failed && all.some(({ index }) => index === failed.action) ? all.filter(({ index }) => index === failed.action) : all
    if (webhookActions.length === 0) {
      const hasScripts = (matcher.actions ?? []).some(a => a.type === 'script')
      throw new Error(hasScripts
        ? 'No webhook actions to replay — script actions re-run via "Run test"'
        : 'No webhook actions to replay')
    }

    const env = {
      ...buildWebhookEnv(eventName as import('@nexgile/shared/automations').AutomationEvent, { workspaceId, timestamp: Date.now() }),
      ...failed?.vars,
    }
    const results = await Promise.all(webhookActions.map(({ action }) => {
      const webhook = action as unknown as import('@nexgile/shared/automations').WebhookAction
      return executeWebhookRequest(webhook, { env: withPlaceholders(webhook, env) })
    }))

    // Write history entries for replay — use index to correctly attribute method per action
    for (let i = 0; i < results.length; i++) {
      const result = results[i]!
      const { action, index } = webhookActions[i]!
      const entry = createWebhookHistoryEntry({
        matcherId: automationId,
        ok: result.success,
        method: (action as { method?: string }).method,
        url: result.url,
        statusCode: result.statusCode,
        durationMs: result.durationMs ?? 0,
        error: result.error,
        responseBody: result.responseBody,
        replay: { action: index, vars: failed?.vars ?? {} },
      })
      try {
        await appendAutomationHistoryEntry(workspace.rootPath, entry)
      } catch (e) {
        log.warn('[Automations] Failed to write replay history:', e)
      }
    }

    return { results: results.map(r => ({ ...r, duration: r.durationMs ?? 0 })) }
  })

  // Return last execution timestamp for all automations
  server.handle(RPC_CHANNELS.automations.GET_LAST_EXECUTED, async (_ctx, workspaceId: string) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error('Workspace not found')

    const historyPath = join(workspace.rootPath, HISTORY_FILE)
    try {
      const content = await readFile(historyPath, 'utf-8')
      const result: Record<string, number> = {}
      for (const line of content.trim().split('\n')) {
        try {
          const entry = JSON.parse(line)
          // A run skipped by its semantic condition is not an execution.
          if (entry.id && entry.ts && !entry.skipped) result[entry.id] = entry.ts
        } catch { /* skip malformed lines */ }
      }
      return result
    } catch {
      return {}
    }
  })
}

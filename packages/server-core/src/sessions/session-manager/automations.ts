/**
 * Prompt automations: loop guard, conditions, ready-prompt runs and executePromptAutomation.
 *
 * Part of SessionManager, split out of SessionManager.ts (issue #90). Functions that take
 * `this: SessionManager` are the bodies of SessionManager methods; the class delegates to them.
 */

import type { ExecutePromptAutomationInput } from '@nexgile/server-core/handlers'
import { resolveSessionConnection } from '@nexgile/shared/agent/backend'
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import { loadWorkspaceSources } from '@nexgile/shared/sources'
import { loadAllSkills } from '@nexgile/shared/skills'
import { checkAutomationCondition } from '../../decisions/automation-condition'
import { ensureLabelsExist } from '@nexgile/shared/labels/crud'
import { createPromptHistoryEntry, appendAutomationHistoryEntry, summarizeSchedules, type PendingPrompt, type ScheduleSummary } from '@nexgile/shared/automations'
import { sessionLog } from './runtime'
import { MAX_AUTOMATION_CHAIN_DEPTH } from './constants'
import { costLimitRefusal } from './project-usage'
import type { SessionManager } from '../SessionManager'

/**
 * Automation loop guard. An automation never runs for an event about a session it created
 * itself: that session's own prompt (a semantic or regex label rule matching it, a label the
 * matcher puts on its sessions) would otherwise re-trigger it without end. Chains through
 * other automations stop at `MAX_AUTOMATION_CHAIN_DEPTH` sessions deep. Runs before the
 * semantic condition, so a loop costs no model call either.
 */
export function automationLoopGuard(this: SessionManager, pending: PendingPrompt): { run: true; depth: number } | { run: false; reason: string } {
  const payload = pending.eventPayload ?? {}
  const sessionId = typeof payload.sessionId === 'string' ? payload.sessionId : undefined
  const origin = sessionId ? this.sessions.get(sessionId)?.triggeredBy : undefined
  if (!origin) return { run: true, depth: 1 }
  // Sessions created before automation ids were recorded carry only the name.
  const sameAutomation = origin.automationId
    ? origin.automationId === pending.matcherId
    : !!origin.automationName && origin.automationName === pending.automationName
  if (sameAutomation) return { run: false, reason: 'the event is about a session this automation created (loop guard)' }
  const depth = (origin.depth ?? 1) + 1
  if (depth > MAX_AUTOMATION_CHAIN_DEPTH) {
    return { run: false, reason: `automation chain deeper than ${MAX_AUTOMATION_CHAIN_DEPTH} sessions (loop guard)` }
  }
  return { run: true, depth }
}

/**
 * Automation `semanticCondition` (decision model, toggle `automationConditions`). Without a
 * condition, or when the model is off, unavailable or fails, the prompt runs as it always did; a
 * "yes" probability below the condition's threshold (default 0.5) skips it. For session events the
 * question also sees the session's latest exchange (loaded first for sessions not opened yet).
 */
export async function shouldRunPromptAutomation(this: SessionManager, pending: PendingPrompt): Promise<{ run: boolean; reason?: string }> {
  if (!pending.semanticCondition) return { run: true }
  try {
    const payload = pending.eventPayload ?? {}
    const sessionId = typeof payload.sessionId === 'string' ? payload.sessionId : undefined
    const managed = sessionId ? this.sessions.get(sessionId) : undefined
    // Sessions changed from outside the app since launch have only their metadata in memory.
    if (managed) await this.ensureMessagesLoaded(managed)
    const lastContent = (role: 'user' | 'assistant') =>
      managed?.messages.findLast(message => message.role === role && !message.isIntermediate)?.content
    const verdict = await checkAutomationCondition(pending.semanticCondition, {
      event: pending.event ?? 'unknown',
      automationName: pending.automationName,
      payload,
      session: managed
        ? {
            name: managed.name,
            labels: managed.labels,
            status: managed.sessionStatus,
            lastUserMessage: lastContent('user'),
            lastAssistantMessage: lastContent('assistant'),
          }
        : undefined,
    }, { sessionId, matcherId: pending.matcherId, log: (line) => sessionLog.info(line) })
    if (!verdict || verdict.run) return { run: true }
    return { run: false, reason: `condition not met ("yes" probability ${verdict.probability.toFixed(2)})` }
  } catch (e) {
    sessionLog.warn('[Automations] Semantic condition check failed, running the automation:', e)
    return { run: true }
  }
}

/** Why a prompt of an archived project's automation is skipped (PRJ-04), or null to run it. */
async function archivedProjectSkipReason(workspaceRootPath: string, projectId: string | undefined): Promise<string | null> {
  if (!projectId) return null
  const { loadProjectById } = await import('@nexgile/shared/projects')
  const project = loadProjectById(workspaceRootPath, projectId)
  return project?.config.archivedAt ? 'project archived' : null
}

/**
 * Run the prompt actions an automation event produced. Each prompt starts as soon as its own
 * `semanticCondition` (decision model) is judged, so prompts without one never wait on another
 * matcher's check. A matcher is judged once per batch, so its prompt actions all run or are all
 * skipped. Every outcome is written to the automation history.
 */
export async function runReadyPrompts(this: SessionManager, workspaceId: string, workspaceRootPath: string, readyPrompts: PendingPrompt[]): Promise<void> {
  const conditionChecks = new Map<string, Promise<{ run: boolean; reason?: string }>>()
  const checkCondition = (pending: PendingPrompt) => {
    if (!pending.semanticCondition || !pending.matcherId) return this.shouldRunPromptAutomation(pending)
    let check = conditionChecks.get(pending.matcherId)
    if (!check) conditionChecks.set(pending.matcherId, check = this.shouldRunPromptAutomation(pending))
    return check
  }
  const writeHistory = (entry: Parameters<typeof createPromptHistoryEntry>[0]) =>
    appendAutomationHistoryEntry(workspaceRootPath, createPromptHistoryEntry(entry))
      .catch(e => sessionLog.warn('[Automations] Failed to write history:', e))

  await Promise.all(readyPrompts.map(async (pending, idx) => {
    const guard = this.automationLoopGuard(pending)
    if (!guard.run) {
      sessionLog.info(`[Automations] ${pending.automationName ?? 'Automation'} skipped: ${guard.reason}`)
      if (pending.matcherId) void writeHistory({ matcherId: pending.matcherId, ok: true, prompt: pending.prompt, skipped: guard.reason })
      return
    }
    const archived = await archivedProjectSkipReason(workspaceRootPath, pending.projectId)
    if (archived) {
      sessionLog.info(`[Automations] ${pending.automationName ?? 'Automation'} skipped: ${archived}`)
      if (pending.matcherId) void writeHistory({ matcherId: pending.matcherId, ok: true, prompt: pending.prompt, skipped: archived })
      return
    }
    // The project's spend reached its cost limit (PRJ-10): the run is skipped and says why.
    const overLimit = await costLimitRefusal(this.sessions.values(), { id: workspaceId, rootPath: workspaceRootPath }, pending.projectId)
    if (overLimit) {
      sessionLog.info(`[Automations] ${pending.automationName ?? 'Automation'} skipped: project cost limit reached`)
      if (pending.matcherId) void writeHistory({ matcherId: pending.matcherId, ok: true, prompt: pending.prompt, skipped: overLimit })
      return
    }
    const verdict = await checkCondition(pending)
    if (!verdict.run) {
      sessionLog.info(`[Automations] ${pending.automationName ?? 'Automation'} skipped: ${verdict.reason}`)
      if (pending.matcherId) void writeHistory({ matcherId: pending.matcherId, ok: true, prompt: pending.prompt, skipped: verdict.reason })
      return
    }

    // Execute the prompt automation by creating a new session; history gets the session ID.
    try {
      const { sessionId } = await this.executePromptAutomation({
        workspaceId,
        workspaceRootPath,
        prompt: pending.prompt,
        labels: pending.labels,
        projectId: pending.projectId,
        permissionMode: pending.permissionMode,
        mentions: pending.mentions,
        llmConnection: pending.llmConnection,
        model: pending.model,
        thinkingLevel: pending.thinkingLevel,
        automationName: pending.automationName,
        automationId: pending.matcherId,
        triggerEvent: pending.event,
        chainDepth: guard.depth,
      })
      if (pending.matcherId) void writeHistory({ matcherId: pending.matcherId, ok: true, sessionId, prompt: pending.prompt })
      sessionLog.info(`[Automations] Created session ${sessionId} from prompt action`)
    } catch (error) {
      if (pending.matcherId) void writeHistory({ matcherId: pending.matcherId, ok: false, prompt: pending.prompt, error: String(error) })
      sessionLog.error(`[Automations] Failed to execute prompt action ${idx + 1}:`, error)
    }
  }))
}

export function getWorkspaceAutomationSummary(this: SessionManager, workspaceId: string): { automationCount: number; schedulerRunning: boolean } {
  const workspace = getWorkspaceByNameOrId(workspaceId)
  if (!workspace) return { automationCount: 0, schedulerRunning: false }

  const automationSystem = this.automationSystems.get(workspace.rootPath)
  if (!automationSystem) return { automationCount: 0, schedulerRunning: false }

  const config = automationSystem.getConfig()
  let automationCount = 0
  if (config) {
    for (const matchers of Object.values(config.automations)) {
      automationCount += matchers?.length ?? 0
    }
  }

  return {
    automationCount,
    // SchedulerService is running if the system was created with enableScheduler
    schedulerRunning: !automationSystem.isDisposed(),
  }
}

/**
 * Scheduled (SchedulerTick) automations across every workspace with a running
 * automation system: how many are on and when the next one runs. Feeds the
 * tray / menu-bar status line (issue #77).
 */
export function getScheduleSummary(this: SessionManager): ScheduleSummary {
  const configs = [...this.automationSystems.values()]
    .filter(system => !system.isDisposed())
    .map(system => system.getConfig())
  return summarizeSchedules(configs)
}

/**
 * Execute a prompt automation by creating a new session and sending the prompt.
 *
 * The options-object form replaced the previous positional-args signature
 * once the param list outgrew readability — `thinkingLevel` was the trigger.
 * When `thinkingLevel` is omitted, `createSession` falls back to the
 * workspace default (then DEFAULT_THINKING_LEVEL).
 */
export async function executePromptAutomation(
  this: SessionManager,
  input: ExecutePromptAutomationInput,
): Promise<{ sessionId: string }> {
  const {
    workspaceId,
    workspaceRootPath,
    prompt,
    labels,
    projectId,
    permissionMode,
    mentions,
    llmConnection,
    model,
    thinkingLevel,
    automationName,
    automationId,
    triggerEvent,
    chainDepth,
    waitForCompletion,
    workingDirectory,
  } = input

  // Warn if llmConnection was specified but doesn't resolve
  if (llmConnection) {
    const connection = resolveSessionConnection(llmConnection)
    if (!connection) {
      sessionLog.warn(`[Automations] llmConnection "${llmConnection}" not found, using default`)
    }
  }

  // Resolve @mentions to source/skill slugs
  const resolved = mentions ? this.resolveAutomationMentions(workspaceRootPath, mentions) : undefined

  // Ensure labels exist in workspace config before assigning to session
  const resolvedLabels = labels?.length
    ? ensureLabelsExist(workspaceRootPath, labels)
    : labels

  // Use automation name if provided, otherwise fall back to prompt snippet
  const fallback = `Automation: ${prompt.slice(0, 50)}${prompt.length > 50 ? '...' : ''}`
  const sessionName = automationName || fallback

  // Create a new session for this automation
  // A project schedule whose project was deleted fails visibly (history shows why) instead
  // of running unbound in the workspace's default folder.
  if (projectId) {
    const { loadProjectById } = await import('@nexgile/shared/projects')
    const project = loadProjectById(workspaceRootPath, projectId)
    if (!project) {
      throw new Error(`The project this automation belongs to (${projectId}) no longer exists`)
    }
    // An archived project's scheduled tasks are paused (PRJ-04); one turned back on by hand
    // still does not run until the project is unarchived.
    if (project.config.archivedAt) {
      throw new Error(`The project this automation belongs to (${project.config.name}) is archived`)
    }
    // Its spend reached the cost limit (PRJ-10): Run now and other callers fail with why.
    const overLimit = await costLimitRefusal(this.sessions.values(), { id: workspaceId, rootPath: workspaceRootPath }, projectId)
    if (overLimit) throw new Error(overLimit)
  }

  const session = await this.createSession(workspaceId, {
    name: sessionName,
    labels: resolvedLabels,
    ...(projectId ? { projectId } : {}),
    permissionMode: permissionMode || 'safe',
    enabledSourceSlugs: resolved?.sourceSlugs,
    llmConnection,
    model,
    thinkingLevel,
    ...(workingDirectory ? { workingDirectory } : {}),
  })

  // Populate triggeredBy metadata so title generation is explicitly skipped
  // and the session is identifiable as automation-initiated after reload
  const managed = this.sessions.get(session.id)
  if (managed) {
    managed.triggeredBy = { automationName, automationId, event: triggerEvent, depth: chainDepth ?? 1, timestamp: Date.now() }
    this.persistSession(managed)
  }

  // (session_created is emitted by createSession above; triggeredBy is set synchronously
  // before the renderer's hydrate round-trip resolves, so it is observed.)

  // Send the prompt.
  // Test runs pass `waitForCompletion: false` so we return as soon as the
  // session exists and the prompt is dispatched — otherwise the RPC blocks
  // until the entire turn (including tool calls) finishes and trips the 30s
  // client timeout (craft-agents-oss#943). The session streams live either
  // way; a background failure surfaces in the session UI and is logged here.
  if (waitForCompletion === false) {
    void this.sendMessage(session.id, prompt, undefined, undefined, {
      skillSlugs: resolved?.skillSlugs,
    }).catch((err) => {
      sessionLog.error('[Automations] background sendMessage failed for test run', {
        sessionId: session.id,
        error: err instanceof Error ? err.message : String(err),
      })
    })
    return { sessionId: session.id }
  }

  await this.sendMessage(session.id, prompt, undefined, undefined, {
    skillSlugs: resolved?.skillSlugs,
  })

  return { sessionId: session.id }
}

/**
 * Resolve @mentions in automation prompts to source and skill slugs
 */
export function resolveAutomationMentions(this: SessionManager, workspaceRootPath: string, mentions: string[]): { sourceSlugs: string[]; skillSlugs: string[] } | undefined {
  const sources = loadWorkspaceSources(workspaceRootPath)
  const skills = loadAllSkills(workspaceRootPath)
  const sourceSlugs: string[] = []
  const skillSlugs: string[] = []

  for (const mention of mentions) {
    if (sources.some(s => s.config.slug === mention)) {
      sourceSlugs.push(mention)
    } else if (skills.some(s => s.slug === mention)) {
      skillSlugs.push(mention)
    } else {
      sessionLog.warn(`[Automations] Unknown mention: @${mention}`)
    }
  }

  return (sourceSlugs.length > 0 || skillSlugs.length > 0) ? { sourceSlugs, skillSlugs } : undefined
}

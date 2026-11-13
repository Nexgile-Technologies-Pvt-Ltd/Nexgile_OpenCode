/**
 * Agent Teams (the Coding Agent's `src/core/agent-teams`, TeamMessageTool, TeamTasksTool and the
 * team parts of Task / AttemptCompletionTool): the siblings one `new_parallel_tasks(team: true)`
 * call started message each other and share one task list while they run.
 *
 * - The registry (`@nexgile/shared/modes/agent-teams`) holds the teams, their mailboxes and lists,
 *   in memory, as in the Coding Agent (a team does not outlive the app: Coding Agent #124, the
 *   copy kept on disk, is not ported).
 * - `team_message` / `team_tasks` are session tools; this file answers them for one session and
 *   re-checks its membership at every call.
 * - Mail reaches a member at its next step: while it works, steered into its running turn
 *   (`sender: 'app'`, so it draws no bubble); while it waits for a reply or in attempt_completion,
 *   when that wait ends; otherwise with its next message (`takeTeamTurnContext`).
 * - Each of a member's turns carries the team's AGENT TEAM section and its "Agent Team" roster and
 *   list (the Coding Agent's system prompt section and `<environment_details>` block).
 *
 * The batch side (forming the team, results, the waker, the lead) is in `delegation.ts`.
 */

import {
  blockersOf,
  escapeTeamText,
  formatDeliveredTeamMessages,
  formatTeamEnvironmentSection,
  formatTeamSystemPromptSection,
  formatTeamTaskRow,
  MAX_TEAM_TASK_NOTE_LENGTH,
  TEAM_BROADCAST_RECIPIENT,
  TEAM_PERSON_SENDER,
  TEAM_REPLY_TIMEOUT_MS,
  teamMessageTexts,
  teamRegistry,
  teamTaskStatusLabel,
  teamTasksTexts,
  UNREAD_TEAM_MAIL_BEFORE_FINISH,
  type TeamMessage,
  type TeamResult,
  type TeamTask,
  type UnansweredStopRequest,
  type WaitOutcome,
} from '@nexgile/shared/modes/agent-teams'
import type { DelegationToolResult, TeamMessageInput, TeamTasksInput, TeamToolCallbacks } from '@nexgile/session-tools-core'
import { sessionLog } from './runtime'
import type { SessionManager } from '../SessionManager'

/** Both team tools are always on in this app (it has no setting that turns them off). */
const TOOLS = { messageToolAvailable: true, tasksToolAvailable: true } as const

const missing = (param: string) => `Missing value for required parameter '${param}'. Please retry with complete response.`

/** Sessions whose mail is held for now: they wait in team_message or attempt_completion, which hand it over. */
const held = new Map<string, number>()

/** Hold a session's mail while it waits; the returned function lets go. */
export function holdTeamMail(sessionId: string): () => void {
  held.set(sessionId, (held.get(sessionId) ?? 0) + 1)
  let released = false
  return () => {
    if (released) return
    released = true
    const left = (held.get(sessionId) ?? 1) - 1
    if (left > 0) held.set(sessionId, left)
    else held.delete(sessionId)
  }
}

/** Deliveries scheduled per recipient, so mail arriving together goes in one block. */
const scheduled = new Map<string, ReturnType<typeof setTimeout>>()

/** Mail requeued after a failed delivery: not delivered again by the event that requeue sends. */
let requeueing = false

const installed = new WeakSet<SessionManager>()

/** Listen for team mail once per SessionManager. */
export function installTeamMail(manager: SessionManager): void {
  if (installed.has(manager)) return
  installed.add(manager)
  teamRegistry.on('mail', (_teamId, taskIds) => {
    if (requeueing) return
    for (const taskId of taskIds) {
      if (!manager.sessions.has(taskId) || held.has(taskId)) continue
      scheduleDelivery(manager, taskId)
    }
  })
}

function scheduleDelivery(manager: SessionManager, taskId: string, delayMs = 50): void {
  if (scheduled.has(taskId)) return
  scheduled.set(taskId, setTimeout(() => {
    scheduled.delete(taskId)
    deliverTeamMail(manager, taskId)
  }, delayMs))
}

/** The member's own name on its team (its "self"), for the delivered block's `to`. */
function selfNameOf(taskId: string): string {
  return teamRegistry.membershipOf(taskId)?.self.name ?? teamRegistry.snapshotForMember(taskId)?.members.find(m => m.taskId === taskId)?.name ?? ''
}

/** The "Agent Team" roster and shared list, as the Coding Agent's `<environment_details>` carries it. */
function environmentBlock(taskId: string): string | undefined {
  const membership = teamRegistry.isRunningMember(taskId) ? teamRegistry.membershipOf(taskId) : undefined
  const team = membership ? teamRegistry.getTeam(membership.teamId) : undefined
  if (!team) return undefined
  const section = formatTeamEnvironmentSection(team, taskId, { tasksToolAvailable: TOOLS.tasksToolAvailable })
  return section ? `<environment_details>${section}</environment_details>` : undefined
}

/**
 * Hand a running member its unread mail now: steered into its running turn, or as a message that
 * starts one while it is idle (the way a background sub-agent's result reaches its chat).
 */
export function deliverTeamMail(manager: SessionManager, taskId: string): void {
  if (held.has(taskId) || !teamRegistry.isRunningMember(taskId) || teamRegistry.unreadCount(taskId) === 0) return
  const managed = manager.sessions.get(taskId)
  if (!managed) return
  // Idle between the turns of its run (its first message or a nudge is on its way): that turn
  // carries the mail (takeTeamTurnContext), so no turn is started for it here
  if (!managed.isProcessing && host?.hasPendingRun(taskId)) return
  const messages = teamRegistry.takeUnread(taskId)
  if (messages.length === 0) return
  // Into a running turn with the roster and list as they are now; a turn this starts carries
  // them anyway (takeTeamTurnContext)
  const parts = [formatDeliveredTeamMessages(messages, selfNameOf(taskId)), ...(managed.isProcessing ? [environmentBlock(taskId)] : [])]
  const text = parts.filter(Boolean).join('\n\n')
  if (managed.isProcessing) noteSteered(manager, taskId, messages)
  manager.sendMessage(taskId, text, undefined, undefined, { sender: 'app' }).catch((error) => {
    sessionLog.warn(`Agent team: could not hand teammate mail to ${taskId}; it reads it with its next message:`, error)
    clearSteered(taskId)
    requeue(taskId, messages)
  })
}

/**
 * Mail steered into a running turn that its model has not read yet: it reads it with the next
 * request, after this tool batch's results. The Coding Agent takes mail only when it builds that
 * request, so until then the mail still counts as arrived for a team_message wait.
 */
const steeredUnread = new Map<string, { messages: TeamMessage[]; dispose: () => void }>()

function noteSteered(manager: SessionManager, taskId: string, messages: readonly TeamMessage[]): void {
  const entry = steeredUnread.get(taskId)
  if (entry) {
    entry.messages.push(...messages)
    return
  }
  const dispose = manager.onSessionActivity(taskId, (event) => {
    if (event?.type === 'tool_result' || event?.type === 'complete') clearSteered(taskId)
  })
  steeredUnread.set(taskId, { messages: [...messages], dispose })
}

function clearSteered(taskId: string): void {
  const entry = steeredUnread.get(taskId)
  if (!entry) return
  steeredUnread.delete(taskId)
  entry.dispose()
}

/** Steered mail not read yet that ends a wait for `awaitFrom` (any sender when undefined). */
function steeredAnswer(taskId: string, awaitFrom: readonly string[] | undefined): boolean {
  const messages = steeredUnread.get(taskId)?.messages ?? []
  if (!awaitFrom || awaitFrom.length === 0) return messages.length > 0
  return messages.some(m => awaitFrom.includes(m.from) || m.from === TEAM_PERSON_SENDER)
}

function requeue(taskId: string, messages: TeamMessage[]): void {
  requeueing = true
  try {
    teamRegistry.requeueUnread(taskId, messages)
  } finally {
    requeueing = false
  }
}

/**
 * What a member's turn carries about its team: the AGENT TEAM section, the roster and list, and
 * the mail it has not read. Undefined for a session in no active team.
 */
export function takeTeamTurnContext(taskId: string): string | undefined {
  if (!teamRegistry.isRunningMember(taskId)) return undefined
  const membership = teamRegistry.membershipOf(taskId)
  if (!membership) return undefined
  const parts = [formatTeamSystemPromptSection(membership, TOOLS)]
  const env = environmentBlock(taskId)
  if (env) parts.push(env)
  const messages = teamRegistry.takeUnread(taskId)
  if (messages.length > 0) parts.push(formatDeliveredTeamMessages(messages, membership.self.name))
  return parts.join('\n\n')
}

/** attempt_completion of a running member with unread mail (Coding Agent `handOverUnreadTeamMail`). */
export function teamMailBeforeFinish(taskId: string): string | undefined {
  if (!teamRegistry.isRunningMember(taskId) || teamRegistry.unreadCount(taskId) === 0) return undefined
  const messages = teamRegistry.takeUnread(taskId)
  if (messages.length === 0) return undefined
  return `${UNREAD_TEAM_MAIL_BEFORE_FINISH}\n\n${formatDeliveredTeamMessages(messages, selfNameOf(taskId))}`
}

/** The lead has mail from its members (it ends the lead's wait in attempt_completion). */
export function hasTeamMail(taskId: string): boolean {
  return teamRegistry.isRunningMember(taskId) && teamRegistry.unreadCount(taskId) > 0
}

/** The lead's unread mail as one block, taken (Coding Agent `deliverPendingTeamMessages`). */
export function takeTeamMailBlock(taskId: string): string | undefined {
  if (!hasTeamMail(taskId)) return undefined
  const messages = teamRegistry.takeUnread(taskId)
  return messages.length > 0 ? formatDeliveredTeamMessages(messages, selfNameOf(taskId)) : undefined
}

/** Calls `listener` whenever mail reaches `taskId`; the returned function stops listening. */
export function onTeamMail(taskId: string, listener: () => void): () => void {
  const onMail = (_teamId: string, taskIds: string[]) => {
    if (taskIds.includes(taskId)) listener()
  }
  teamRegistry.on('mail', onMail)
  return () => { teamRegistry.off('mail', onMail) }
}

/**
 * An AbortSignal that fires when the session is stopped (its stop epoch moves) or deleted: a wait
 * in team_message ends with the turn, as the Coding Agent's `createTaskAbortSignal` does.
 */
function stopSignalOf(manager: SessionManager, sessionId: string): { signal: AbortSignal; dispose(): void } {
  const controller = new AbortController()
  const startEpoch = manager.sessions.get(sessionId)?.stopEpoch ?? 0
  const timer = setInterval(() => {
    const managed = manager.sessions.get(sessionId)
    if (!managed || (managed.stopEpoch ?? 0) !== startEpoch) controller.abort()
  }, 250)
  return { signal: controller.signal, dispose: () => clearInterval(timer) }
}

/** Why a session in no active team cannot message (Coding Agent `notInTeamReason`, #690). */
function notInTeamReason(taskId: string): string {
  const last = teamRegistry.snapshotForMember(taskId)
  if (!last || last.status === 'active') return teamMessageTexts.notInTeam
  const how = teamMessageTexts.endedHow[last.status]
  const led = last.members.some(member => member.taskId === taskId && member.lead === true)
  return led ? teamMessageTexts.teamEndedLead(how) : teamMessageTexts.teamEnded(how)
}

/** What delegation.ts, which runs the sub-tasks, tells this file. */
export interface TeamRunHost {
  /** A member the lead asked to stop did not answer in time (G-36): stop it, and tell the lead why. */
  stopUnanswered(manager: SessionManager, request: UnansweredStopRequest, why: string): void
  /** A sub-task's run is in flight: its next turn (its first message, a nudge) is coming anyway. */
  hasPendingRun(sessionId: string): boolean
}

let host: TeamRunHost | undefined

export function setTeamRunHost(value: TeamRunHost): void {
  host = value
}

/** `team_message` (Coding Agent TeamMessageTool). */
export async function teamMessage(manager: SessionManager, sessionId: string, params: TeamMessageInput): Promise<DelegationToolResult> {
  const membership = teamRegistry.membershipOf(sessionId)
  if (!membership) return { ok: false, error: notInTeamReason(sessionId) }
  const to = typeof params?.to === 'string' ? params.to.trim() : ''
  if (!to) return { ok: false, error: missing('to') }
  const text = typeof params?.message === 'string' ? params.message : ''
  if (!text.trim()) return { ok: false, error: missing('message') }
  // Only an explicit true blocks, and only an explicit true is a stop request (G-36)
  const waitForReply = params.wait_for_reply === true
  const stop = params.stop === true

  // Judged first, with nothing sent
  const planned = teamRegistry.checkMessage(sessionId, to, text, { stop })
  if (!planned.ok) return { ok: false, error: planned.error }

  const sent = stop
    ? teamRegistry.requestStop(sessionId, to, text, {
        onUnanswered: (request) => {
          const why = teamMessageTexts.stopUnanswered(request.messageId, request.reason.replace(/\s+/g, ' ').slice(0, 300))
          host?.stopUnanswered(manager, request, why)
        },
      })
    : teamRegistry.sendMessage(sessionId, to, text)
  if (!sent.ok) return { ok: false, error: sent.error }

  // Finished teammates this message brought back (G-37); never for a stop request
  const woken: readonly string[] = (sent as { woken?: readonly string[] }).woken ?? []
  const sentLine = stop
    ? teamMessageTexts.stopSent(sent.message.id, sent.message.to)
    : sent.message.to === TEAM_BROADCAST_RECIPIENT
      ? [
          teamMessageTexts.broadcast(sent.message.id, sent.recipients.map(name => `"${name}"`).join(', ')),
          ...(woken.length > 0 ? [teamMessageTexts.broadcastWoke(woken.map(name => `"${name}"`).join(', '))] : []),
        ].join(' ')
      : woken.length > 0
        ? teamMessageTexts.sentWoke(sent.message.id, sent.message.to)
        : teamMessageTexts.sent(sent.message.id, sent.message.to)

  if (!waitForReply) {
    return { ok: true, text: stop ? sentLine : `${sentLine} ${teamMessageTexts.deliveredAutomatically}` }
  }

  // Only the addressee's answer (or, for "all", any running recipient's) ends the wait. The wait
  // never takes mail out of the mailbox: it is handed over right after this result.
  // A reply already steered into this turn, which the model reads right after this result
  if (steeredAnswer(sessionId, sent.recipients)) return { ok: true, text: `${sentLine}\n\n${teamMessageTexts.replyArrived}` }
  const release = holdTeamMail(sessionId)
  const stopWatch = stopSignalOf(manager, sessionId)
  let outcome: WaitOutcome
  try {
    outcome = await teamRegistry.waitForMessage(sessionId, {
      timeoutMs: TEAM_REPLY_TIMEOUT_MS,
      signal: stopWatch.signal,
      awaitFrom: sent.recipients,
    })
  } finally {
    stopWatch.dispose()
    release()
  }
  if (outcome === 'aborted') return { ok: true, text: sentLine }

  const describe = (): string => {
    switch (outcome) {
      case 'message':
        return teamRegistry.unreadCount(sessionId) > 0 ? teamMessageTexts.replyArrived : teamMessageTexts.replyPending
      case 'timeout':
        return teamMessageTexts.waitTimedOut(TEAM_REPLY_TIMEOUT_MS)
      case 'no_teammates':
        return teamMessageTexts.noTeammates
      default:
        return teamMessageTexts.teamClosed
    }
  }
  const answer = `${sentLine}\n\n${describe()}`
  // What arrived goes in right after this turn's tool results (steered into the running turn)
  if (teamRegistry.unreadCount(sessionId) > 0) scheduleDelivery(manager, sessionId, 0)
  return { ok: true, text: answer }
}

const TEAM_TASK_OPERATIONS = ['list', 'add', 'claim', 'update'] as const
type TeamTaskOperation = (typeof TEAM_TASK_OPERATIONS)[number]

/** A string argument, or undefined for null, blank or the word "null" (Coding Agent `str`). */
function str(value: unknown): string | undefined {
  const trimmed = typeof value === 'string' ? value.trim() : ''
  return trimmed.length > 0 && trimmed !== 'null' ? trimmed : undefined
}

/** The table a team_tasks answer ends with (Coding Agent `formatTeamTaskTable`). */
export function formatTeamTaskTable(tasks: TeamTask[]): string {
  if (tasks.length === 0) return teamTasksTexts.empty
  return ['| id | task | owner | status |', '|----|------|-------|--------|', ...tasks.map(task => formatTeamTaskRow(task, tasks))].join('\n')
}

/** What a TeamTaskCreated / TeamTaskCompleted hook is given about an item (Coding Agent `hookItem`). */
function hookItem(taskId: string, item: TeamTask): Record<string, unknown> {
  return {
    teamId: teamRegistry.membershipOf(taskId)?.teamId,
    id: item.id,
    title: item.title,
    status: item.status,
    createdBy: item.createdBy,
    ...(item.owner ? { owner: item.owner } : {}),
    ...(item.note ? { note: item.note } : {}),
    ...(item.blockedBy ? { blockedBy: [...item.blockedBy] } : {}),
  }
}

/** A hook's refusal, as the model reads it (Coding Agent `formatResponse.hookDenied`). */
export function hookDenied(hookId: string | undefined, reason: string | undefined): string {
  return JSON.stringify({
    status: 'denied',
    source: 'hook',
    ...(hookId ? { hookId } : {}),
    message: 'This operation was blocked by a configured hook, not by the user.',
    reason,
  })
}

/**
 * Run the session's TeamTaskCreated / TeamTaskCompleted hooks on an item (Coding Agent
 * `runTeamTaskHooks`): blocked, with who and why, when one refused it.
 */
export async function runTeamTaskHooks(
  manager: SessionManager,
  sessionId: string,
  event: 'TeamTaskCreated' | 'TeamTaskCompleted',
  item: Record<string, unknown>,
): Promise<{ blocked: false } | { blocked: true; hookId?: string; reason?: string }> {
  const agent = manager.sessions.get(sessionId)?.agent
  if (!agent?.emitHookEvent) return { blocked: false }
  try {
    const outcome = await agent.emitHookEvent(event, { fields: { teamTask: item } })
    return outcome.blocked ? { blocked: true, ...(outcome.blockedBy ? { hookId: outcome.blockedBy } : {}), ...(outcome.reason ? { reason: outcome.reason } : {}) } : { blocked: false }
  } catch (error) {
    sessionLog.warn(`Agent team: the ${event} hooks of ${sessionId} failed:`, error)
    return { blocked: false }
  }
}

/** `team_tasks` (Coding Agent TeamTasksTool). */
export async function teamTasks(manager: SessionManager, sessionId: string, params: TeamTasksInput): Promise<DelegationToolResult> {
  if (!teamRegistry.isTeamMember(sessionId)) return { ok: false, error: teamTasksTexts.notInTeam }
  const operation = str(params?.operation)
  if (!operation) return { ok: false, error: missing('operation') }
  if (!(TEAM_TASK_OPERATIONS as readonly string[]).includes(operation)) return { ok: false, error: teamTasksTexts.unknownOperation(operation) }
  const op = operation as TeamTaskOperation
  const teamTaskId = str(params.task_id)
  const title = str(params.title)
  const status = str(params.status) as TeamTask['status'] | undefined
  const note = str(params.note)
  const blockedBy = blockersOf(params.blocked_by)

  if (op === 'list') {
    const listed = teamRegistry.listTasks(sessionId)
    if (!listed.ok) return { ok: false, error: listed.error }
    const leadWaits = teamRegistry.leadsActiveTeam(sessionId) ? `\n\n${teamTasksTexts.leadWaits}` : ''
    return {
      ok: true,
      text: (listed.tasks.length === 0
        ? formatTeamTaskTable(listed.tasks)
        : `${teamTasksTexts.listed(listed.tasks.length)}\n\n${formatTeamTaskTable(listed.tasks)}`) + leadWaits,
    }
  }

  const missingParam = op === 'add' ? (title ? undefined : 'title') : teamTaskId ? undefined : 'task_id'
  if (missingParam) return { ok: false, error: missing(missingParam) }

  const result = await write(manager, sessionId, op, { teamTaskId, title, status, note, blockedBy })
  if (!result.ok) return { ok: false, error: result.error }
  const changed = result.task
  return { ok: true, text: `${describeChange(op, changed)}\n\n${formatTeamTaskTable(result.tasks)}` }
}

async function write(
  manager: SessionManager,
  taskId: string,
  operation: Exclude<TeamTaskOperation, 'list'>,
  args: { teamTaskId?: string; title?: string; status?: TeamTask['status']; note?: string; blockedBy?: string[] },
): Promise<TeamResult<{ task: TeamTask; tasks: TeamTask[] }>> {
  switch (operation) {
    case 'add': {
      const drafted = teamRegistry.draftTask(taskId, args.title ?? '', args.note, args.blockedBy)
      if (!drafted.ok) return drafted
      // A TeamTaskCreated hook judges the item before it is added (G9)
      const verdict = await runTeamTaskHooks(manager, taskId, 'TeamTaskCreated', hookItem(taskId, drafted.task))
      if (verdict.blocked) {
        sessionLog.info(`Agent team: hook "${verdict.hookId ?? 'unknown'}" refused adding "${drafted.task.title}" to the team task list of ${taskId}: ${verdict.reason ?? 'no reason given'}`)
        return { ok: false, error: hookDenied(verdict.hookId, verdict.reason) }
      }
      return teamRegistry.commitTask(taskId, drafted.task)
    }
    case 'claim': {
      if (args.note && args.note.length > MAX_TEAM_TASK_NOTE_LENGTH) return { ok: false, error: `Notes are limited to ${MAX_TEAM_TASK_NOTE_LENGTH} characters.` }
      if (args.blockedBy !== undefined) return { ok: false, error: teamTasksTexts.blockedByWithClaim }
      const claimed = teamRegistry.claimTask(taskId, args.teamTaskId ?? '')
      if (!claimed.ok || !args.note) return claimed
      return teamRegistry.updateTask(taskId, claimed.task.id, { note: args.note })
    }
    case 'update': {
      const changes = { status: args.status, note: args.note, title: args.title, blockedBy: args.blockedBy }
      const preview = teamRegistry.previewUpdate(taskId, args.teamTaskId ?? '', changes)
      if (!preview.ok) return preview
      // A TeamTaskCompleted hook judges an item about to be completed (G9)
      if (preview.task.status === 'completed' && preview.before.status !== 'completed') {
        const verdict = await runTeamTaskHooks(manager, taskId, 'TeamTaskCompleted', { ...hookItem(taskId, preview.task), completedBy: preview.task.owner })
        if (verdict.blocked) {
          sessionLog.info(`Agent team: hook "${verdict.hookId ?? 'unknown'}" kept ${preview.before.id} "${preview.before.title}" of ${taskId} from being marked completed: ${verdict.reason ?? 'no reason given'}`)
          return { ok: false, error: hookDenied(verdict.hookId, verdict.reason) }
        }
      }
      return teamRegistry.updateTask(taskId, args.teamTaskId ?? '', changes)
    }
  }
}

function describeChange(operation: Exclude<TeamTaskOperation, 'list'>, changed: TeamTask): string {
  const title = escapeTeamText(changed.title)
  switch (operation) {
    case 'add':
      return changed.blockedBy?.length
        ? teamTasksTexts.addedBlocked(changed.id, title, changed.blockedBy.join(', '))
        : teamTasksTexts.added(changed.id, title)
    case 'claim':
      return teamTasksTexts.claimed(changed.id, title)
    case 'update':
      return teamTasksTexts.updated(changed.id, title, teamTaskStatusLabel(changed.status).toLowerCase())
  }
}

/** The team tools of one session, for its tool context. */
export function teamToolCallbacksFor(manager: SessionManager, sessionId: string): TeamToolCallbacks {
  installTeamMail(manager)
  return {
    message: (input) => teamMessage(manager, sessionId, input),
    tasks: (input) => teamTasks(manager, sessionId, input),
    mailBeforeFinish: () => teamMailBeforeFinish(sessionId),
  }
}

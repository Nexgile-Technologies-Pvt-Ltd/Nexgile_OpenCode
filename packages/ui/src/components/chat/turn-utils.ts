/**
 * turn-utils.ts
 *
 * Utilities for grouping messages by turn for TurnCard rendering.
 * Converts the flat Message[] array into grouped turns for email-like display.
 */

import type { Message, StoredMessage, MessageRole } from '@nexgile/core'
import { isParentTaskTool } from '@nexgile/shared/utils/toolNames'
import { ATTEMPT_COMPLETION_NUDGE } from '@nexgile/shared/modes/nudge'
import { senderNoticeText, storedToMessage } from '@nexgile/core'
import { isEmptyConflictMarkerResult, isEmptySearchResult } from '@nexgile/core/utils'

export { storedToMessage }
import type { ActivityItem, ActivityStatus, ActivityType, ResponseContent, TodoItem } from './TurnCard'
import { answeredQuestions } from './turn/answered-questions'
import i18n from 'i18next'

// Re-export ActivityItem for consumers
export type { ActivityItem }

// ============================================================================
// Helpers
// ============================================================================

/**
 * Strip error wrapper tags and prefixes from tool error messages.
 * The Claude Agent SDK wraps errors in tags like <error><tool_use_error>...</tool_use_error></error>
 * which aren't user-friendly. Additionally, errorResponse() and blockWithReason() prefix
 * messages with "[ERROR] " so the Codex model can detect failures (the OpenAI API has no
 * error signaling field). We strip that prefix here for clean UI display.
 */
function stripErrorTags(content: string | undefined): string | undefined {
  if (!content) return content
  return content
    .replace(/<\/?error>/gi, '')
    .replace(/<\/?tool_use_error>/gi, '')
    .replace(/^\[ERROR]\s*/i, '')
    .trim()
}

// ============================================================================
// Types
// ============================================================================

/** Represents one complete assistant turn */
export interface AssistantTurn {
  type: 'assistant'
  turnId: string
  activities: ActivityItem[]
  response?: ResponseContent
  intent?: string
  isStreaming: boolean
  isComplete: boolean
  timestamp: number
  /** Extracted from TodoWrite tool - latest todo state in this turn */
  todos?: TodoItem[]
}

/** Represents a user message */
export interface UserTurn {
  type: 'user'
  message: Message
  timestamp: number
}

/** Represents a system/info/error message that stands alone */
export interface SystemTurn {
  type: 'system'
  message: Message
  timestamp: number
}

/** Represents an auth request (credential input, OAuth flow) */
export interface AuthRequestTurn {
  type: 'auth-request'
  message: Message
  timestamp: number
}

export type Turn = AssistantTurn | UserTurn | SystemTurn | AuthRequestTurn

/**
 * Build a stable UI identity key for an assistant turn card.
 *
 * Why this exists:
 * - Backend turnId can be reused across visually split assistant cards
 *   (e.g., steer/interruption boundaries).
 * - Expansion state must be keyed by UI-card identity, not raw backend turnId.
 */
export function getAssistantTurnUiKey(turn: AssistantTurn, index: number): string {
  if (turn.response?.messageId) {
    return `assistant:msg:${turn.response.messageId}`
  }
  return `assistant:turn:${turn.turnId}:${turn.timestamp}:${index}`
}

// ============================================================================
// Turn Lifecycle Phase
// ============================================================================

/**
 * TurnPhase represents the current lifecycle state of an assistant turn.
 *
 * State Machine:
 * ┌─────────────────────────────────────────────────────────────────────────────┐
 * │  PENDING ──(tool_start)──► TOOL_ACTIVE ──(all_tools_done)──► AWAITING      │
 * │     │                          │                                  │        │
 * │     │ text_delta               │ text_delta                       │        │
 * │     ▼                          ▼                                  │        │
 * │  STREAMING ◄───────────── STREAMING (intermediate) ◄──────────────┘        │
 * │     │                          │                                           │
 * │     │ text_complete            │ text_complete + more work coming          │
 * │     ▼                          ▼                                           │
 * │  COMPLETE                   AWAITING                                       │
 * └─────────────────────────────────────────────────────────────────────────────┘
 *
 * Key insight: The "awaiting" phase is the GAP between tool completion and
 * the next action. This was previously invisible, causing the turn card to
 * "disappear" after a tool completed.
 */
export type TurnPhase =
  | 'pending'      // Turn created, waiting for first activity
  | 'tool_active'  // At least one tool is currently running
  | 'awaiting'     // All tools done, waiting for next action (THE GAP!)
  | 'streaming'    // Final response text is actively streaming
  | 'complete'     // Turn is finished

/**
 * Derives the current phase of a turn from its data.
 *
 * This is a pure function that examines turn state to determine phase.
 * The phase is derived (not tracked), making it testable and consistent.
 *
 * Priority order (first match wins):
 * 1. complete - turn.isComplete is true
 * 2. streaming - response exists and is streaming (final response)
 * 3. tool_active - any TOOL activity has status 'running'
 * 4. awaiting - has activities but no tools running (the gap!)
 * 5. pending - no activities yet
 *
 * Note: Only `type: 'tool'` activities count for tool_active phase.
 * Intermediate text (type: 'intermediate') and status activities (type: 'status')
 * with 'running' status do NOT trigger tool_active - they show "Thinking..." instead.
 */
export function deriveTurnPhase(turn: AssistantTurn): TurnPhase {
  // Complete takes precedence - turn is definitively done
  if (turn.isComplete) {
    return 'complete'
  }

  // Check if final response is streaming
  // Note: turn.response only exists for final responses, not intermediate text
  if (turn.response && turn.response.isStreaming) {
    return 'streaming'
  }

  // Check if any TOOL activities are currently running.
  // Only tool-type activities count - intermediate text and status activities
  // with 'running' status should show "Thinking...", not tool spinners.
  const hasRunningTools = turn.activities.some(a => a.type === 'tool' && a.status === 'running')
  if (hasRunningTools) {
    return 'tool_active'
  }

  // Has activities but none running = the "gap" state
  // This is the critical state that was previously not represented,
  // causing the UI to hide the turn card after tool completion.
  if (turn.activities.length > 0) {
    return 'awaiting'
  }

  // No activities yet - turn is pending first action
  return 'pending'
}

/**
 * Determines if the "Thinking..." indicator should be shown.
 *
 * The thinking indicator appears when the turn is active but there's
 * nothing visible to show the user (no running tools, no streaming response).
 * This covers both the initial pending state and the gap after tools complete.
 *
 * @param phase - The current turn phase
 * @param isBuffering - Whether response text is still being buffered
 */
export function shouldShowThinkingIndicator(phase: TurnPhase, isBuffering: boolean): boolean {
  // Show thinking indicator during:
  // - pending: waiting for first activity
  // - awaiting: gap between tool completion and next action
  // - streaming but buffering: text started but not ready to display
  return phase === 'pending' || phase === 'awaiting' || (phase === 'streaming' && isBuffering)
}

// ============================================================================
// Helper Functions
// ============================================================================

/** Convert tool status from message to ActivityStatus */
function getToolStatus(message: Message): ActivityStatus {
  // response_too_large is success (data was saved, just too large for inline display)
  if (message.errorCode === 'response_too_large') return 'completed'
  if (isEmptyConflictMarkerResult(message.toolName, message.toolInput, message.toolResult) || isEmptySearchResult(message.toolName, message.toolInput, message.toolResult)) return 'completed'
  if (message.isError) return 'error'
  // Backgrounded takes priority — tool_result arrives before task_backgrounded,
  // so toolResult is set but the task is still running in the background
  if (message.toolStatus === 'backgrounded') return 'backgrounded'
  // Check explicit toolStatus first (set by tool_result handler)
  if (message.toolStatus === 'completed') return 'completed'
  // Fallback: check if toolResult exists (handles empty string results)
  if (message.toolResult !== undefined) return 'completed'
  if (message.toolStatus === 'pending') return 'pending'
  return 'running'
}

/**
 * Convert message to ActivityItem with incremental depth calculation.
 * Depth is calculated immediately using existing activities, enabling
 * correct tree view rendering during streaming (not just on flush).
 *
 * @param message - The message to convert
 * @param existingActivities - Activities already in the turn (for depth lookup)
 */
const ATTEMPT_COMPLETION = /(?:^|__)attempt_completion$/

/**
 * The result of the turn's last accepted `attempt_completion` (a top-level call that did not
 * fail), or undefined. A sub-agent's own call (nested) is not the turn's answer.
 */
export function completedTaskResult(activities: readonly ActivityItem[]): { id: string; result: string } | undefined {
  for (let index = activities.length - 1; index >= 0; index--) {
    const activity = activities[index]!
    if (activity.type !== 'tool' || !ATTEMPT_COMPLETION.test(activity.toolName ?? '') || activity.parentId) continue
    if (activity.status !== 'completed' || activity.error) continue
    const result = (activity.toolInput as { result?: unknown } | undefined)?.result
    if (typeof result === 'string' && result.trim()) return { id: activity.id, result: result.trim() }
  }
  return undefined
}

/** What stands in place of the result of a step that a Stop or a crash ended (`groupMessagesByTurn`, app-ui's `handleInterrupted`). */
export const INTERRUPTED_RESULT = 'Interrupted'

/** Whether the step was cut off, by the person's Stop or because the app or the workspace stopped: not the same as failed. */
export function stepWasStopped(activity: Pick<ActivityItem, 'status' | 'error'>): boolean {
  return activity.status === 'error' && activity.error === INTERRUPTED_RESULT
}

/**
 * Whether the agent did or wrote anything in these activities. A step that failed or was cut off counts: a command that
 * a Stop or a crash ended may have changed something, so the chat keeps showing that it ran.
 */
export function turnDidSomething(activities: readonly ActivityItem[]): boolean {
  return activities.some(activity => activity.type === 'tool' || activity.type === 'plan' || (activity.type === 'intermediate' && !!activity.content?.trim()))
}

/** The artifact tools whose calls put a card under the reply (ART-21). */
const ARTIFACT_WRITE_TOOL = /(?:^|__)(create_artifact|update_artifact)$/

/** One card under a reply (ART-21): an artifact the turn made or changed, or one still being written. */
export type TurnArtifactCard =
  | {
      kind: 'ref'
      /** The tool activity that wrote it (stable key) */
      key: string
      id: string
      /** The version this turn produced */
      version: number
      action: 'created' | 'updated'
      type?: string
      name?: string
    }
  | {
      kind: 'writing'
      key: string
      /** The id an update names; absent on a create */
      id?: string
      type?: string
      name?: string
    }

/**
 * The cards a turn shows under its reply, in the order the calls ran (ART-21): one per artifact the
 * turn made or changed, at the last version the turn wrote (a create then two updates of the same
 * artifact is one card, "Version 3"), plus a "Writing…" card for each call still running. Failed
 * calls, reads and type-only guide calls (no result ref) show nothing; a delete leaves the card,
 * which then reads "Deleted" from the store.
 */
export function turnArtifactCards(activities: readonly ActivityItem[]): TurnArtifactCard[] {
  const cards: TurnArtifactCard[] = []
  const byId = new Map<string, number>()
  for (const activity of activities) {
    if (activity.type !== 'tool') continue
    const ref = activity.artifact
    if (ref) {
      // A delete keeps the card: the card itself says "Deleted", from the store
      if (ref.action === 'deleted') continue
      const at = byId.get(ref.id)
      const previous = at !== undefined ? cards[at] : undefined
      const card: TurnArtifactCard = {
        kind: 'ref',
        key: previous?.key ?? activity.id,
        id: ref.id,
        version: ref.version,
        action: previous?.kind === 'ref' && previous.action === 'created' ? 'created' : ref.action,
        ...(ref.type ?? previous?.type ? { type: ref.type ?? previous?.type } : {}),
        ...(ref.name ?? previous?.name ? { name: ref.name ?? previous?.name } : {}),
      }
      if (at !== undefined) cards[at] = card
      else {
        byId.set(ref.id, cards.length)
        cards.push(card)
      }
      continue
    }
    if (activity.status !== 'running' && activity.status !== 'pending') continue
    if (!ARTIFACT_WRITE_TOOL.test(activity.toolName ?? '')) continue
    const input = (activity.toolInput ?? {}) as { id?: unknown; type?: unknown; name?: unknown; content?: unknown; edits?: unknown }
    // create_artifact with only a type asks for the type's guide: nothing is being written
    const isCreate = /create_artifact$/.test(activity.toolName ?? '')
    if (isCreate && input.content === undefined) continue
    const id = typeof input.id === 'string' ? input.id : undefined
    if (id && byId.has(id)) continue
    cards.push({
      kind: 'writing',
      key: activity.id,
      ...(id ? { id } : {}),
      ...(typeof input.type === 'string' ? { type: input.type } : {}),
      ...(typeof input.name === 'string' ? { name: input.name } : {}),
    })
  }
  return cards
}

function messageToActivity(message: Message, existingActivities: ActivityItem[] = []): ActivityItem {
  const activity: ActivityItem = {
    id: message.id,
    type: 'tool' as ActivityType,
    status: getToolStatus(message),
    toolName: message.toolName,
    toolUseId: message.toolUseId,  // For parent-child matching
    toolInput: message.toolInput,
    content: message.toolResult || message.content,
    intent: message.toolIntent,
    displayName: message.toolDisplayName,  // LLM-generated human-friendly name
    ...(message.toolDiffStats ? { diffStats: message.toolDiffStats } : {}),
    ...(message.underRules ? { underRules: message.underRules } : {}),
    ...(message.artifact ? { artifact: message.artifact } : {}),
    toolDisplayMeta: message.toolDisplayMeta,  // Embedded metadata with base64 icon for viewer
    timestamp: message.timestamp,
    error: message.isError && !isEmptyConflictMarkerResult(message.toolName, message.toolInput, message.toolResult) && !isEmptySearchResult(message.toolName, message.toolInput, message.toolResult)
      ? stripErrorTags(message.toolResult || message.content) : undefined,
    // parentId: The toolUseId of the parent tool (e.g., Task subagent).
    // This is tracked by session manager's parentToolStack, NOT the SDK's
    // parent_tool_use_id which is for result-matching, not hierarchy.
    parentId: message.parentToolUseId,
    // Background task fields
    taskId: message.taskId,
    shellId: message.shellId,
    elapsedSeconds: message.elapsedSeconds,
    isBackground: message.isBackground,
  }

  // Calculate depth incrementally using existing activities
  // This enables correct tree view rendering during streaming
  if (activity.parentId) {
    const parent = existingActivities.find(a => a.toolUseId === activity.parentId)
    activity.depth = parent ? (parent.depth || 0) + 1 : 1
  } else {
    activity.depth = 0
  }

  return activity
}

/**
 * Calculate nesting depths for activities based on parent-child relationships.
 * Modifies activities in place, adding depth field (0 = root, 1 = child, etc.)
 *
 * Note: With incremental depth calculation in messageToActivity(), this function
 * serves as a safety net for edge cases (e.g., parent arrives after child) and
 * ensures all depths are correctly set when a turn is flushed.
 */
function calculateActivityDepths(activities: ActivityItem[]): void {
  // Build a map of toolUseId -> activity for fast parent lookup
  const toolIdToActivity = new Map<string, ActivityItem>()
  for (const activity of activities) {
    if (activity.toolUseId) {
      toolIdToActivity.set(activity.toolUseId, activity)
    }
  }

  // Calculate depth for each activity (recalculates to handle edge cases)
  for (const activity of activities) {
    let depth = 0
    let parentId = activity.parentId

    // Walk up the parent chain, max 10 levels to prevent infinite loops
    while (parentId && depth < 10) {
      depth++
      const parent = toolIdToActivity.get(parentId)
      parentId = parent?.parentId
    }

    activity.depth = depth
  }
}

// ============================================================================
// TodoWrite Extraction
// ============================================================================

/**
 * Extract todos from TodoWrite tool results in activities.
 * Returns the latest todo state (from the most recent TodoWrite call).
 */
function extractTodosFromActivities(activities: ActivityItem[]): TodoItem[] | undefined {
  // Find all TodoWrite tool results, get the latest one
  const todoWriteActivities = activities
    .filter(a => a.toolName === 'TodoWrite' && a.status === 'completed' && a.content)
    .sort((a, b) => b.timestamp - a.timestamp) // Most recent first

  const latestActivity = todoWriteActivities[0]
  if (!latestActivity) return undefined

  const latestResult = latestActivity.content
  if (!latestResult) return undefined

  try {
    // TodoWrite result is typically a success message, but the input contains the todos
    // We need to get the toolInput which has the todos array
    const input = latestActivity.toolInput
    if (input && Array.isArray(input.todos)) {
      return input.todos.map((todo: { content: string; status: string; activeForm?: string }) => ({
        content: todo.content,
        status: todo.status as 'pending' | 'in_progress' | 'completed',
        activeForm: todo.activeForm,
      }))
    }
  } catch {
    // Failed to parse, return undefined
  }

  return undefined
}

// ============================================================================
// Main Grouping Function
// ============================================================================

export interface GroupTurnsOptions {
  /**
   * Whether the session is still actively processing.
   *
   * When `false`, the open turn (if any has activities) is marked complete
   * before the final flush, so the existing "promote last intermediate text
   * to response" branch fires and the chat doesn't sit on "Thinking…" forever
   * when a turn ends on a tool call with no non-intermediate `text_complete`.
   *
   * Falls back to the last assistant text when the turn ends without a final message.
   */
  isSessionProcessing?: boolean
}

/** Senders whose messages to a session the chat never shows (see `Message.sender`). */
const HIDDEN_SENDERS: ReadonlySet<string> = new Set(['coordinator', 'thread', 'app'])

/** Tools that a person is asked for at their own computer (CLI-7) */
const COMPUTER_ASKS = /(?:^|_)computer_(?:run|write)$/

/** What the turn waits for at the person's own computer now, in words; undefined when it does not (CLI-7). */
export const waitsAtComputer = (activities: readonly ActivityItem[]): string | undefined =>
  activities.findLast(activity => activity.statusType === 'computer_waits' && activity.status === 'running')?.content

/**
 * Groups messages into turns for TurnCard rendering
 *
 * Rules:
 * - User messages flush and start fresh context
 * - Tool messages + intermediate assistant messages belong to current turn
 * - Final assistant message (non-streaming, non-intermediate) flushes the turn
 * - Error/status/info messages are standalone system turns
 *
 * Note: We intentionally ignore turnId for grouping. The SDK generates a new
 * turnId for each API message, but from a user perspective, all work between
 * a user message and the final response should be ONE turn. We use isIntermediate
 * as the signal: isIntermediate=true means more work coming, isIntermediate=false
 * means final response.
 */
export function groupMessagesByTurn(messages: Message[], options: GroupTurnsOptions = {}): Turn[] {
  const chronologicalMessages = [...messages].sort((a, b) => a.timestamp - b.timestamp)
  const messageById = new Map(messages.map(message => [message.id, message]))
  // A completion reminder continues the child's unfinished report. Only fold its earlier
  // response into the work log once the child actually submits an accepted completion.
  // Other hidden wake-ups and real user messages must retain their own turn boundaries.
  const remindedResponses = new Set<string>()
  let remindedResponse: Message | undefined
  for (let index = 0; index < chronologicalMessages.length; index++) {
    const message = chronologicalMessages[index]!
    if (message.role === 'user' || message.role === 'error' || message.role === 'info' || message.role === 'warning' || message.role === 'auth-request') {
      remindedResponse = undefined
      if (message.hidden && !message.shownAs && message.content === ATTEMPT_COMPLETION_NUDGE) {
        const previous = chronologicalMessages[index - 1]
        if (previous?.role === 'assistant' && !previous.parentToolUseId) remindedResponse = previous
      }
    } else if (remindedResponse && message.role === 'tool' && completedTaskResult([messageToActivity(message)])) {
      remindedResponses.add(remindedResponse.id)
      remindedResponse = undefined
    }
  }
  // Drop hidden messages before grouping. These are system-generated nudges that
  // must reach the model (they drive a turn) but must never render as a bubble —
  // e.g. the WS2 background-task-completion nudge that wakes an idle session. The
  // assistant response they trigger has its own turnId and still renders normally.
  // A hidden message with `shownAs` (a project thread's brief) shows as the person's words it was
  // started for. Messages a project's coordinator, another thread or the app sent a thread are the
  // model's to read, not the person's: the chat does not show them.
  const visibleMessages = chronologicalMessages.flatMap(m => {
    if (m.hidden) return m.shownAs?.trim() ? [{ ...m, hidden: undefined, content: m.shownAs }] : []
    return m.sender && HIDDEN_SENDERS.has(m.sender) ? [] : [remindedResponses.has(m.id) ? { ...m, isIntermediate: true } : m]
  })
  // Sort by timestamp for correct chronological order
  // This ensures correct turn grouping even if messages are added out of order during streaming
  const sortedMessages = visibleMessages
  // Keep one card per plan file, in its original position, with the latest review state.
  const plansByPath = new Map<string, { firstId: string; latest: Message }>()
  let latestPlanId: string | undefined
  for (const message of sortedMessages) {
    if (message.role !== 'plan') continue
    latestPlanId = message.id
    if (!message.planPath) continue
    const existing = plansByPath.get(message.planPath)
    plansByPath.set(message.planPath, { firstId: existing?.firstId ?? message.id, latest: message })
  }
  // The person wrote after the latest plan (Accept Plan sends "Plan approved, please execute.", or
  // they answered it in words): it waits on nothing any more, so it offers Accept Plan no longer.
  const latestPlanIndex = latestPlanId ? sortedMessages.findIndex(m => m.id === latestPlanId) : -1
  const latestPlanAnswered = latestPlanIndex >= 0 && sortedMessages.slice(latestPlanIndex + 1).some(m => m.role === 'user')

  const turns: Turn[] = []
  let currentTurn: AssistantTurn | null = null

  const flushCurrentTurn = (interrupted = false) => {
    if (currentTurn) {
      // Sort activities by timestamp to ensure correct chronological order
      // This is necessary because buffering can delay when messages are added
      // to the array, causing commentary to appear after tools that started later
      currentTurn.activities.sort((a, b) => a.timestamp - b.timestamp)

      // Calculate nesting depths for parent-child tool relationships
      calculateActivityDepths(currentTurn.activities)

      // Extract todos from TodoWrite tool results
      currentTurn.todos = extractTodosFromActivities(currentTurn.activities)

      // If interrupted, mark any running activities as error and todos as interrupted
      if (interrupted) {
        currentTurn.activities = currentTurn.activities.filter(activity => activity.statusType !== 'computer_waits').map(activity =>
          activity.status === 'running'
            // its content still says "Running Bash...", which stood in for a result
            ? { ...activity, status: 'error' as ActivityStatus, content: INTERRUPTED_RESULT, error: INTERRUPTED_RESULT }
            : activity
        )
        if (currentTurn.todos) {
          currentTurn.todos = currentTurn.todos.map(todo =>
            todo.status === 'in_progress'
              ? { ...todo, status: 'interrupted' as const }
              : todo
          )
        }
        currentTurn.isStreaming = false
        currentTurn.isComplete = true
      }

      // An accepted completion is the single answer. Preserve surrounding prose as work-log
      // notes instead of concatenating paraphrased summaries or silently discarding new details.
      const completion = completedTaskResult(currentTurn.activities)
      if (completion) {
        const completionIndex = currentTurn.activities.findIndex(activity => activity.id === completion.id)
        const before = currentTurn.activities[completionIndex - 1]
        if (before?.type === 'intermediate' && !before.parentId) {
          before.isCompletionNote = true
          before.messageId = before.id
          before.annotations = messageById.get(before.id)?.annotations
        }
        // Streaming text is initially classified as intermediate until text_complete arrives.
        // Keep those closing words in details too, so a second answer does not flash inline.
        for (const activity of currentTurn.activities.slice(completionIndex + 1)) {
          if (activity.type === 'intermediate' && !activity.parentId) {
            activity.isCompletionNote = true
            activity.messageId = activity.id
            activity.annotations = messageById.get(activity.id)?.annotations
          }
        }
        const after = currentTurn.response
        if (after?.text.trim() && after.messageId !== completion.id) {
          const source = after.messageId ? messageById.get(after.messageId) : undefined
          currentTurn.activities.push({
            id: after.messageId ?? `${completion.id}:closing-note`,
            messageId: after.messageId,
            type: 'intermediate',
            status: after.isStreaming ? 'running' : 'completed',
            content: after.text,
            annotations: after.annotations,
            timestamp: source?.timestamp ?? currentTurn.activities[completionIndex]!.timestamp,
            depth: 0,
            isCompletionNote: true,
          })
        }
        currentTurn.response = {
          text: completion.result,
          isStreaming: false,
          messageId: completion.id,
          annotations: messageById.get(completion.id)?.annotations,
          ...(messageById.get(completion.id)?.reactions?.length ? { reactions: messageById.get(completion.id)!.reactions } : {}),
          timestamp: currentTurn.activities[completionIndex]?.timestamp,
        }
      }

      // If no response but we have intermediate text, promote the last one to response
      // Don't do this for interrupted turns - respect user interruptions
      // Don't do this for turns with plans - the plan is the final output
      // Only promote when turn is complete (processing indicator hidden)
      const hasPlan = currentTurn.activities.some(a => a.type === 'plan')
      if (!interrupted && !hasPlan && !currentTurn.response && currentTurn.isComplete && currentTurn.activities.length > 0) {
        // Find the last intermediate text activity (reverse to get most recent)
        const lastTextActivity = [...currentTurn.activities]
          .reverse()
          .find(a => a.type === 'intermediate' && a.content)

        if (lastTextActivity?.content) {
          currentTurn.response = {
            text: lastTextActivity.content,
            isStreaming: false,
            messageId: lastTextActivity.id,
            timestamp: lastTextActivity.timestamp,
          }
        }
      }

      turns.push(currentTurn)
      currentTurn = null
    }
  }

  for (const message of sortedMessages) {
    // Auth-request messages are standalone turns (credential input, OAuth flows)
    if (message.role === 'auth-request') {
      // If there's a current turn, it's complete (something follows it)
      if (currentTurn) currentTurn.isComplete = true
      flushCurrentTurn()
      turns.push({
        type: 'auth-request',
        message,
        timestamp: message.timestamp,
      })
      continue
    }

    // User messages are their own turn
    if (message.role === 'user') {
      // If there's a current turn, it's complete (something follows it)
      if (currentTurn) currentTurn.isComplete = true
      flushCurrentTurn()
      // Words the app sent for someone else (GitHub's news to a thread): a notice of their first
      // paragraph, never the person's bubble. The model read all of them.
      if (message.sender) {
        turns.push({
          type: 'system',
          message: { ...message, role: 'info', infoLevel: 'info', content: senderNoticeText(message.content) },
          timestamp: message.timestamp,
        })
        continue
      }
      turns.push({
        type: 'user',
        message,
        timestamp: message.timestamp,
      })
      continue
    }

    // Status messages become activities within the current turn (don't break turn)
    if (message.role === 'status') {
      if (!currentTurn) {
        // Start a new turn for this status
        currentTurn = {
          type: 'assistant',
          turnId: message.id,
          activities: [],
          response: undefined,
          intent: undefined,
          isStreaming: true,
          isComplete: false,
          timestamp: message.timestamp,
        }
      }
      const statusActivity: ActivityItem = {
        id: message.id,
        type: 'status',
        status: 'running',
        content: message.content,
        timestamp: message.timestamp,
        statusType: message.statusType,
        depth: 0,
      }
      currentTurn.activities.push(statusActivity)
      continue
    }

    // A skill's or command's `!` commands (SKL-07): a row in the current turn, not a turn of its own
    if (message.role === 'info' && message.skillCommandsRan) {
      if (!currentTurn) {
        currentTurn = {
          type: 'assistant',
          turnId: message.id,
          activities: [],
          response: undefined,
          intent: undefined,
          isStreaming: true,
          isComplete: false,
          timestamp: message.timestamp,
        }
      }
      currentTurn.activities.push({
        id: message.id,
        type: 'status',
        status: 'completed',
        content: message.content,
        timestamp: message.timestamp,
        statusType: 'skill_commands',
        skillCommandsRan: message.skillCommandsRan,
        depth: 0,
      })
      continue
    }

    // A step waits for a yes at the person's own computer (CLI-7): a row of the turn, only as long as that step is under way
    if (message.role === 'info' && message.statusType === 'computer_waits') {
      if (currentTurn?.activities.some(activity => activity.status === 'running' && COMPUTER_ASKS.test(activity.toolName ?? ''))) {
        currentTurn.activities.push({ id: message.id, type: 'status', status: 'running', content: message.content, timestamp: message.timestamp, statusType: 'computer_waits', depth: 0 })
      }
      continue
    }
    if (message.role === 'info' && message.statusType === 'computer_answered') {
      const answered = currentTurn?.activities.findIndex(activity => activity.statusType === 'computer_waits') ?? -1
      if (answered >= 0) currentTurn!.activities.splice(answered, 1)
      continue
    }

    // A finished compaction. Its "Compacting…" line is turned into this message (status
    // lines are never saved), so it is shown on its own: inside a turn that is still going
    // (an automatic compaction mid-turn) as a finished step, between turns (/compact) as the
    // "Conversation compacted" divider, as Claude Code marks it. Never interrupts the turn.
    if (message.role === 'info' && message.statusType === 'compaction_complete') {
      if (currentTurn) {
        const statusIdx = currentTurn.activities.findIndex(
          a => a.type === 'status' && a.statusType === 'compacting'
        )
        const existingActivity = currentTurn.activities[statusIdx]
        if (statusIdx !== -1 && existingActivity) {
          currentTurn.activities[statusIdx] = {
            ...existingActivity,
            status: 'completed',
            content: message.content,
          }
        } else {
          currentTurn.activities.push({
            id: message.id,
            type: 'status',
            status: 'completed',
            content: message.content,
            timestamp: message.timestamp,
            statusType: 'compaction_complete',
            depth: 0,
          })
        }
        continue
      }
      turns.push({ type: 'system', message, timestamp: message.timestamp })
      continue
    }

    // Error/info/warning messages are standalone
    if (message.role === 'error' || message.role === 'info' || message.role === 'warning') {
      // Flush current turn first (mark as interrupted if info message)
      // An Agent Stop hook's confirm card comes after a finished turn (E7-5)
      // A skill suggestion's card too (SKL-08), and the end of a budget, unless it stopped a turn under way (CTL-1)
      const isInterruption = message.role === 'info' && !message.hookConfirm && !message.skillProposal && !message.gitAccount && !message.sourceSignIn && (!message.budgetEnd || !!message.budgetEnd.isCut)
      // For error/warning (not info), the previous turn is complete
      if (currentTurn && !isInterruption) currentTurn.isComplete = true
      flushCurrentTurn(isInterruption)
      turns.push({
        type: 'system',
        message,
        timestamp: message.timestamp,
      })
      continue
    }

    // Plan messages are added as activities to be time-sorted with tool calls
    // This ensures SubmitPlan tool appears before the plan content chronologically
    if (message.role === 'plan') {
      const revisions = message.planPath ? plansByPath.get(message.planPath) : undefined
      if (revisions && revisions.firstId !== message.id) {
        if (currentTurn) {
          currentTurn.isStreaming = false
          currentTurn.isComplete = true
          flushCurrentTurn()
        }
        continue
      }
      const plan = revisions?.latest ?? message
      if (!currentTurn) {
        // Edge case: plan without preceding activities
        currentTurn = {
          type: 'assistant',
          turnId: message.turnId || message.id,
          activities: [],
          response: undefined,
          intent: undefined,
          isStreaming: false,
          isComplete: false,
          timestamp: message.timestamp,
        }
      }
      // Add plan as an activity so it gets time-sorted with other activities
      currentTurn.activities.push({
        id: message.id,
        type: 'plan' as ActivityType,
        status: 'completed',
        content: plan.content,
        messageId: plan.id,
        annotations: plan.annotations,
        isLatestPlan: plan.id === latestPlanId,
        ...(plan.id === latestPlanId && latestPlanAnswered ? { planAnswered: true } : {}),
        displayName: 'Plan',
        ...(plan.planExit ? { planExit: true, planDecision: plan.planDecision, ...(plan.planReview ? { planReview: plan.planReview } : {}) } : {}),
        timestamp: message.timestamp,
      })
      currentTurn.isStreaming = false
      currentTurn.isComplete = true
      flushCurrentTurn()
      continue
    }

    // Tool messages belong to current assistant turn
    if (message.role === 'tool') {
      // Tool is complete if toolStatus is 'completed' OR toolResult exists (but NOT if backgrounded)
      const isToolComplete = (message.toolStatus === 'completed' || message.toolResult !== undefined) && message.toolStatus !== 'backgrounded'
      if (!currentTurn) {
        // Start a new turn
        currentTurn = {
          type: 'assistant',
          turnId: message.turnId || message.id,
          activities: [],
          response: undefined,
          intent: message.toolIntent,
          isStreaming: !isToolComplete,
          isComplete: false,
          timestamp: message.timestamp,
        }
      }
      // Always add to current turn (ignoring turnId differences)
      // Pass existing activities for incremental depth calculation
      currentTurn.activities.push(messageToActivity(message, currentTurn.activities))
      currentTurn.isStreaming = !isToolComplete
      continue
    }

    // Assistant messages are the response part of a turn
    if (message.role === 'assistant') {
      // Intermediate messages OR pending messages (don't know yet) are activities, not responses
      // Pending: streaming text where we don't yet know if it's intermediate - treat as intermediate
      // until text_complete arrives with the definitive isIntermediate flag
      if (message.isIntermediate || message.isPending) {
        if (!currentTurn) {
          // Start a new turn for this intermediate message
          currentTurn = {
            type: 'assistant',
            turnId: message.turnId || message.id,
            activities: [],
            response: undefined,
            intent: undefined,
            isStreaming: !!message.isPending,
            isComplete: false,
            timestamp: message.timestamp,
          }
        }
        // Always add to current turn as activity (ignoring turnId differences)
        // Pending messages show as 'running' until we know they're complete
        // Include parentId for intermediate messages to support nesting within subagents
        const intermediateActivity: ActivityItem = {
          id: message.id,
          type: 'intermediate',
          status: message.isPending ? 'running' : 'completed',
          content: message.content,
          timestamp: message.timestamp,
          parentId: message.parentToolUseId,
          ...(remindedResponses.has(message.id) ? { isCompletionNote: true, messageId: message.id, annotations: message.annotations } : {}),
        }
        // Calculate depth for intermediate messages too
        if (intermediateActivity.parentId) {
          const parent = currentTurn.activities.find(a => a.toolUseId === intermediateActivity.parentId)
          intermediateActivity.depth = parent ? (parent.depth || 0) + 1 : 1
        } else {
          intermediateActivity.depth = 0
        }
        currentTurn.activities.push(intermediateActivity)

        // Update turn streaming state based on this message
        // If message is no longer pending/streaming, update turn state accordingly
        if (!message.isPending && !message.isStreaming) {
          currentTurn.isStreaming = false
        }
        continue
      }

      // Non-intermediate assistant message = final response
      if (!currentTurn) {
        // This is a response-only turn (no tools)
        currentTurn = {
          type: 'assistant',
          turnId: message.turnId || message.id,
          activities: [],
          response: undefined,
          intent: undefined,
          isStreaming: !!message.isStreaming,
          isComplete: !message.isStreaming,
          timestamp: message.timestamp,
        }
      }

      // Set as response on current turn (ignoring turnId differences)
      currentTurn.response = {
        text: message.content,
        isStreaming: !!message.isStreaming,
        streamStartTime: message.isStreaming ? message.seenAt ?? message.timestamp : undefined,
        messageId: message.id,
        annotations: message.annotations,
        ...(message.reactions?.length ? { reactions: message.reactions } : {}),
        timestamp: message.timestamp,
      }
      currentTurn.isStreaming = !!message.isStreaming
      currentTurn.isComplete = !message.isStreaming

      // Flush when turn is complete (non-streaming = final response received)
      if (!message.isStreaming) {
        flushCurrentTurn()
      }
      continue
    }
  }

  // Session-complete fallback: use the last assistant text.
  // When the session has stopped processing and the open turn has activities but never received
  // a non-intermediate assistant final, mark it complete so the existing "promote last
  // intermediate to response" branch in flushCurrentTurn fires. Without this the chat sits on
  // "Thinking…" forever when a turn ends on a tool call.
  if (
    options.isSessionProcessing === false
    && currentTurn
    && (currentTurn as AssistantTurn).activities.length > 0
  ) {
    (currentTurn as AssistantTurn).isComplete = true
  }

  // Flush any remaining turn
  flushCurrentTurn()

  return turns
}

/**
 * Get the primary intent for a turn (first available intent from activities)
 */
export function getTurnIntent(turn: AssistantTurn): string | undefined {
  // First check explicit turn intent
  if (turn.intent) return turn.intent

  // Then look for activity intents
  for (const activity of turn.activities) {
    if (activity.intent) return activity.intent
  }

  return undefined
}

/**
 * Check if any activity in the turn is still running
 */
export function hasPendingActivities(turn: AssistantTurn): boolean {
  return turn.activities.some(a => a.status === 'running' || a.status === 'pending' || a.status === 'backgrounded')
}

/**
 * Check if any activity in the turn has an error
 */
export function hasErrorActivities(turn: AssistantTurn): boolean {
  return turn.activities.some(a => a.status === 'error')
}

/**
 * Get a summary of completed activities
 */
export function getActivitySummary(turn: AssistantTurn): string {
  const completed = turn.activities.filter(a => a.status === 'completed').length
  const running = turn.activities.filter(a => a.status === 'running').length
  const errors = turn.activities.filter(a => a.status === 'error').length

  const parts: string[] = []
  if (running > 0) parts.push(`${running} running`)
  if (completed > 0) parts.push(`${completed} completed`)
  if (errors > 0) parts.push(`${errors} failed`)

  return parts.join(', ') || i18n.t('turnCard.state.noActivities')
}

/**
 * Format an AssistantTurn as markdown for detailed viewing in Monaco
 * Shows full tool inputs, results, and response
 */
export function formatTurnAsMarkdown(turn: AssistantTurn): string {
  const lines: string[] = []

  // Header with intent if available
  if (turn.intent) {
    lines.push(`# ${turn.intent}`)
  } else {
    lines.push('# Turn Details')
  }
  lines.push('')

  // Summary
  const summary = getActivitySummary(turn)
  lines.push(`**Status:** ${turn.isComplete ? i18n.t('turnCard.state.complete') : i18n.t('turnCard.state.inProgress')} · ${summary}`)
  lines.push('')

  // Activities section
  if (turn.activities.length > 0) {
    lines.push('---')
    lines.push('')
    lines.push('## Activities')
    lines.push('')

    for (const activity of turn.activities) {
      if (activity.type === 'intermediate') {
        // Intermediate text (thinking/commentary)
        lines.push(`### 💭 Commentary`)
        lines.push('')
        if (activity.content) {
          lines.push(activity.content)
        }
        lines.push('')
      } else if (activity.toolName) {
        // Tool call
        const statusEmoji = activity.status === 'completed' ? '✅' :
                           activity.status === 'error' ? '❌' :
                           activity.status === 'running' ? '⏳' : '⏸️'

        lines.push(`### ${statusEmoji} ${activity.toolName}`)
        lines.push('')

        // Intent if available
        if (activity.intent) {
          lines.push(`> ${activity.intent}`)
          lines.push('')
        }

        // Input
        if (activity.toolInput && Object.keys(activity.toolInput).length > 0) {
          lines.push('**Input:**')
          lines.push('```json')
          lines.push(JSON.stringify(activity.toolInput, null, 2))
          lines.push('```')
          lines.push('')
        }

        // Result/Output
        if (activity.content) {
          lines.push('**Result:**')
          // Check if result looks like JSON
          const trimmed = activity.content.trim()
          if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
            try {
              const parsed = JSON.parse(trimmed)
              lines.push('```json')
              lines.push(JSON.stringify(parsed, null, 2))
              lines.push('```')
            } catch {
              // Not valid JSON, show as text
              lines.push('```')
              lines.push(activity.content)
              lines.push('```')
            }
          } else {
            lines.push('```')
            lines.push(activity.content)
            lines.push('```')
          }
          lines.push('')
        }

        // Error if present
        if (activity.error) {
          lines.push('**Error:**')
          lines.push('```')
          lines.push(activity.error)
          lines.push('```')
          lines.push('')
        }
      }
    }
  }

  // Response section
  if (turn.response?.text) {
    lines.push('---')
    lines.push('')
    lines.push('## Response')
    lines.push('')
    lines.push(turn.response.text)
  }

  return lines.join('\n')
}

/**
 * Format a single ActivityItem as markdown for detailed viewing in Monaco
 */
export function formatActivityAsMarkdown(activity: ActivityItem): string {
  const lines: string[] = []

  if (activity.type === 'intermediate') {
    // Commentary/thinking
    lines.push('# Commentary')
    lines.push('')
    if (activity.content) {
      lines.push(activity.content)
    }
    return lines.join('\n')
  }

  // Tool activity
  const statusEmoji = activity.status === 'completed' ? '✅' :
                     activity.status === 'error' ? '❌' :
                     activity.status === 'running' ? '⏳' : '⏸️'

  lines.push(`# ${statusEmoji} ${activity.toolName || 'Tool'}`)
  lines.push('')

  // Intent if available
  if (activity.intent) {
    lines.push(`> ${activity.intent}`)
    lines.push('')
  }

  // Input
  if (activity.toolInput && Object.keys(activity.toolInput).length > 0) {
    lines.push('## Input')
    lines.push('')
    lines.push('```json')
    lines.push(JSON.stringify(activity.toolInput, null, 2))
    lines.push('```')
    lines.push('')
  }

  // Result/Output
  if (activity.content) {
    lines.push('## Result')
    lines.push('')
    // Check if result looks like JSON
    const trimmed = activity.content.trim()
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed)
        lines.push('```json')
        lines.push(JSON.stringify(parsed, null, 2))
        lines.push('```')
      } catch {
        // Not valid JSON, show as text
        lines.push('```')
        lines.push(activity.content)
        lines.push('```')
      }
    } else {
      lines.push('```')
      lines.push(activity.content)
      lines.push('```')
    }
    lines.push('')
  }

  // Error if present
  if (activity.error) {
    lines.push('## Error')
    lines.push('')
    lines.push('```')
    lines.push(activity.error)
    lines.push('```')
  }

  return lines.join('\n')
}

// ============================================================================
// Last Turn/Message Utilities
// ============================================================================

/**
 * Get the last assistant turn from a list of turns.
 * Useful for determining the current/most recent assistant response.
 */
export function getLastAssistantTurn(turns: Turn[]): AssistantTurn | undefined {
  for (let i = turns.length - 1; i >= 0; i--) {
    const turn = turns[i]
    if (turn?.type === 'assistant') {
      return turn as AssistantTurn
    }
  }
  return undefined
}

/**
 * Get the timestamp of the last user message from turns.
 * Useful for calculating elapsed time since user sent their message.
 */
export function getLastUserMessageTime(turns: Turn[]): number | undefined {
  for (let i = turns.length - 1; i >= 0; i--) {
    const turn = turns[i]
    if (turn?.type === 'user') {
      return (turn as UserTurn).timestamp
    }
  }
  return undefined
}

/**
 * Check if the last assistant turn is still streaming/processing.
 */
export function isLastTurnStreaming(turns: Turn[]): boolean {
  const lastAssistant = getLastAssistantTurn(turns)
  return lastAssistant?.isStreaming ?? false
}


/** A part of a turn's work with its commentary shown: a run of steps, or the model's words between them. */
export type WorkPart =
  | { kind: 'steps'; key: string; activities: ActivityItem[] }
  | { kind: 'text'; key: string; activity: ActivityItem }
  /** A question the person answered: a card of its own, not a step (`answeredQuestions`) */
  | { kind: 'question'; key: string; activity: ActivityItem }

/**
 * A turn's activities (time-sorted, no plans) split at the model's own words between its steps, as
 * Claude shows them: each top-level commentary (an `intermediate` with text, not a subagent's) is
 * its own paragraph, with the steps before and after it in runs of their own. The commentary that
 * became the turn's answer (`responseMessageId`) is left out, since the answer shows it. Steps of
 * subagents stay in the run of their parent call.
 */
export function splitWorkByCommentary(activities: readonly ActivityItem[], responseMessageId?: string): WorkPart[] {
  const parts: WorkPart[] = []
  let run: ActivityItem[] = []
  const flush = () => {
    if (run.length === 0) return
    parts.push({ kind: 'steps', key: `steps:${run[0]!.id}`, activities: run })
    run = []
  }
  for (const activity of activities) {
    // An answered question shows where it was asked, as a card (as in Claude Code)
    if (answeredQuestions(activity)) {
      flush()
      parts.push({ kind: 'question', key: `question:${activity.id}`, activity })
      continue
    }
    const words = activity.type === 'intermediate' && !activity.parentId && !activity.isCompletionNote && !!activity.content?.trim()
    if (!words) {
      // An empty commentary is no step: while it streams the live line under the turn says
      // "Thinking…" (it used to be a "Thinking..." row inside the steps box as well)
      if (activity.type === 'intermediate' && !activity.parentId && !activity.content?.trim()) continue
      run.push(activity)
      continue
    }
    if (responseMessageId && activity.id === responseMessageId) continue
    flush()
    parts.push({ kind: 'text', key: `text:${activity.id}`, activity })
  }
  flush()
  return parts
}

/**
 * Pre-compute which activities are the last child at their depth level.
 * Returns a Set of activity IDs that are last children.
 * This is O(n) instead of O(n²) for checking during render.
 */
export function computeLastChildSet(activities: ActivityItem[]): Set<string> {
  // Track the last activity for each parentId
  const lastByParent = new Map<string | undefined, string>()

  for (const activity of activities) {
    if (activity.depth && activity.depth > 0) {
      // This activity has a parent - mark it as the (potentially) last child
      lastByParent.set(activity.parentId, activity.id)
    }
  }

  return new Set(lastByParent.values())
}

// ============================================================================
// Formatting Helpers
// ============================================================================

/**
 * Format duration in milliseconds to human-readable string.
 * @example formatDuration(1234) => "1.2s"
 * @example formatDuration(65000) => "1m 5s"
 * @example formatDuration(125000) => "2m+"
 */
export function formatDuration(ms: number): string {
  // Guard against invalid inputs
  if (!Number.isFinite(ms) || ms < 0) {
    return '--'
  }
  const seconds = ms / 1000
  if (seconds < 60) {
    return `${seconds.toFixed(1)}s`
  }
  const minutes = Math.floor(seconds / 60)
  const remainingSeconds = Math.round(seconds % 60)
  if (minutes >= 2) {
    return `${minutes}m+`
  }
  return `${minutes}m ${remainingSeconds}s`
}

/**
 * Format token count to human-readable string.
 * @example formatTokens(500) => "500"
 * @example formatTokens(1500) => "1.5k"
 * @example formatTokens(15000) => "15k"
 */
export function formatTokens(count: number): string {
  // Guard against invalid inputs
  if (!Number.isFinite(count) || count < 0) {
    return '0'
  }
  count = Math.floor(count) // Tokens are integers
  if (count < 1000) {
    return count.toString()
  }
  const k = count / 1000
  if (k < 10) {
    return `${k.toFixed(1)}k`
  }
  return `${Math.round(k)}k`
}

// ============================================================================
// Activity Grouping for Task Subagents
// ============================================================================

/**
 * Data extracted from TaskOutput tool result
 */
export interface TaskOutputData {
  durationMs?: number
  inputTokens?: number
  outputTokens?: number
}

/**
 * Represents a Task tool with its child activities grouped together
 */
export interface ActivityGroup {
  type: 'group'
  parent: ActivityItem
  children: ActivityItem[]
  /** Data from TaskOutput result (duration, tokens) */
  taskOutputData?: TaskOutputData
  /**
   * The subagent was launched in an earlier turn (a background agent still at work): `parent` is a
   * stand-in carrying its toolUseId and a status derived from the rows.
   */
  continued?: boolean
}

/**
 * Type guard to check if an item is an ActivityGroup
 */
export function isActivityGroup(item: ActivityItem | ActivityGroup): item is ActivityGroup {
  return 'type' in item && item.type === 'group' && 'parent' in item && 'children' in item
}

/**
 * Extract TaskOutput data from an activity's result content.
 * TaskOutput results are JSON with: result, usage, total_cost_usd, duration_ms
 */
function extractTaskOutputData(activity: ActivityItem): TaskOutputData | undefined {
  if (!activity.content) return undefined

  try {
    const parsed = JSON.parse(activity.content)
    const data: TaskOutputData = {}

    if (typeof parsed.duration_ms === 'number') {
      data.durationMs = parsed.duration_ms
    }

    if (parsed.usage) {
      if (typeof parsed.usage.input_tokens === 'number') {
        data.inputTokens = parsed.usage.input_tokens
      }
      if (typeof parsed.usage.output_tokens === 'number') {
        data.outputTokens = parsed.usage.output_tokens
      }
    }

    // Only return if we have some data
    if (data.durationMs !== undefined || data.inputTokens !== undefined || data.outputTokens !== undefined) {
      return data
    }
  } catch {
    // Not valid JSON or missing fields
  }

  return undefined
}

/**
 * Groups activities by the subagent (Task/Agent tool) that produced them.
 *
 * - Top-level items keep chronological order: standalone activities and one group per subagent.
 * - A group holds every descendant of its subagent (a nested subagent's rows too), oldest first,
 *   with depth made relative to the group (its direct children at 0, so the group's rail is the
 *   only indent).
 * - Rows whose subagent was launched in an earlier turn (a background agent still at work) form a
 *   `continued` group at the position of their first row, instead of interleaving with this turn's
 *   rows under an indent that points at nothing.
 * - TaskOutput activities are hidden; their data enriches the parent Task.
 *
 * @param activities - Flat list of activities sorted by timestamp
 * @returns Mixed array of standalone activities and activity groups
 */
export function groupActivitiesByParent(
  activities: ActivityItem[]
): (ActivityItem | ActivityGroup)[] {
  const byToolUseId = new Map<string, ActivityItem>()
  for (const activity of activities) {
    if (activity.toolUseId) byToolUseId.set(activity.toolUseId, activity)
  }

  // The group an activity belongs to: its topmost subagent ancestor in this turn, or the subagent
  // outside it (`missing:` key) that its chain leads to. Null for top-level activities.
  const groupKeyOf = (activity: ActivityItem): string | null => {
    let key: string | null = null
    let parentId = activity.parentId
    for (let guard = 0; parentId && guard < 10; guard++) {
      const parent = byToolUseId.get(parentId)
      if (!parent) return `missing:${parentId}`
      if (isParentTaskTool(parent.toolName ?? '')) key = parentId
      parentId = parent.parentId
    }
    return key
  }

  const descendantsByKey = new Map<string, ActivityItem[]>()
  const keyById = new Map<string, string>()
  for (const activity of activities) {
    if (activity.toolName === 'TaskOutput') continue
    const key = groupKeyOf(activity)
    if (!key) continue
    keyById.set(activity.id, key)
    const list = descendantsByKey.get(key) ?? []
    list.push(activity)
    descendantsByKey.set(key, list)
  }

  // Build a map of task_id (agent ID) -> TaskOutput data
  // TaskOutput.toolInput.task_id contains the agent ID returned when Task runs in background
  const taskOutputByAgentId = new Map<string, TaskOutputData>()
  for (const activity of activities) {
    if (activity.toolName === 'TaskOutput' && activity.status === 'completed') {
      const taskId = activity.toolInput?.task_id as string | undefined
      if (taskId) {
        const data = extractTaskOutputData(activity)
        if (data) {
          taskOutputByAgentId.set(taskId, data)
        }
      }
    }
  }

  // Build a map of Task toolUseId -> agent ID (extracted from Task result content)
  // When Task runs with run_in_background: true, the result contains "agentId: xyz"
  const taskToAgentId = new Map<string, string>()
  for (const activity of activities) {
    if (isParentTaskTool(activity.toolName ?? '') && (activity.status === 'completed' || activity.status === 'backgrounded') && activity.content) {
      const capturedAgentId = activity.content.match(/agentId:\s*([a-zA-Z0-9_-]+)/)?.[1]
      if (capturedAgentId && activity.toolUseId) {
        taskToAgentId.set(activity.toolUseId, capturedAgentId)
      }
    }
  }

  // Descendants with depth relative to the group: `baseDepth` is the depth of the group's own row.
  const groupChildren = (key: string, baseDepth: number): ActivityItem[] =>
    (descendantsByKey.get(key) ?? [])
      .slice()
      .sort((a, b) => a.timestamp - b.timestamp)
      .map(child => ({ ...child, depth: Math.max(0, (child.depth ?? 0) - baseDepth - 1) }))

  const result: (ActivityItem | ActivityGroup)[] = []
  const emittedContinued = new Set<string>()

  for (const activity of activities) {
    if (activity.toolName === 'TaskOutput') continue

    const key = keyById.get(activity.id)
    if (key) {
      // A row of a subagent launched in an earlier turn opens its `continued` group (once)
      if (key.startsWith('missing:') && !emittedContinued.has(key)) {
        emittedContinued.add(key)
        const children = groupChildren(key, 0)
        const status: ActivityItem['status'] = children.some(c => c.status === 'running' || c.status === 'pending')
          ? 'running'
          : children.some(c => c.status === 'error') ? 'error' : 'completed'
        result.push({
          type: 'group',
          parent: {
            id: `continued:${key.slice('missing:'.length)}`,
            type: 'tool',
            toolName: 'Agent',
            toolUseId: key.slice('missing:'.length),
            status,
            timestamp: activity.timestamp,
            depth: 0,
          },
          children,
          continued: true,
        })
      }
      continue
    }

    // Task/Agent tools become groups with every descendant
    if (isParentTaskTool(activity.toolName ?? '') && activity.toolUseId) {
      const agentId = taskToAgentId.get(activity.toolUseId)
      result.push({
        type: 'group',
        parent: activity,
        children: groupChildren(activity.toolUseId, activity.depth ?? 0),
        taskOutputData: agentId ? taskOutputByAgentId.get(agentId) : undefined,
      })
    } else {
      result.push(activity)
    }
  }

  return result
}

/**
 * Counts the total number of activities including those inside groups
 */
export function countTotalActivities(items: (ActivityItem | ActivityGroup)[]): number {
  let count = 0
  for (const item of items) {
    if (isActivityGroup(item)) {
      count += 1 + item.children.length // Parent + children
    } else {
      count += 1
    }
  }
  return count
}

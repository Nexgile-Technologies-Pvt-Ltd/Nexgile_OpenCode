/**
 * Handling of agent events for a session (processEvent).
 *
 * Part of SessionManager, split out of SessionManager.ts (issue #90). Functions that take
 * `this: SessionManager` are the bodies of SessionManager methods; the class delegates to them.
 */

import type { AgentEvent } from '@nexgile/shared/agent'
import { MODEL_REGISTRY } from '@nexgile/shared/config'
import {
  markCompactionComplete as markStoredCompactionComplete,
  clearPendingPlanExecution as clearStoredPendingPlanExecution,
  getSessionPath as getSessionStoragePath,
} from '@nexgile/shared/sessions'
import { loadAllSources } from '@nexgile/shared/sources'
import { isParentTaskTool } from '@nexgile/shared/utils/toolNames'
import { toolCallChangeStats } from '@nexgile/shared/review'
import { cloudConnectionError, redactBrowserPasswordFills, sharedConnectionError } from '@nexgile/shared/agent'
import { generateMessageId, isValidBrowserSessionName, normalizeBrowserSessionName } from '@nexgile/shared/protocol'
import { withoutRetractedMessages, type Message, type ToolDisplayMeta } from '@nexgile/core/types'
import { formatPathsToRelative, formatToolInputPaths } from '@nexgile/shared/utils'
import { noteLargeResultFileUse } from '../../decisions/large-results'
import { countOpenTurn, countTurnUsage, openTurnUsd } from './turn-usage-count'
import { noteStep } from '../../look-back/recorder'
import { stopTurnAtCostLimit } from './chat-cost-limit'
import { noteToolOutcome } from './model-settings'
import { onlyGivenEvent } from './data-words'
import { stepEnded } from './moves'
import { forgetWhatWasTold } from './standing-context'
import { isEmptySearchResult, isEmptyConflictMarkerResult } from '@nexgile/core/utils'
import { allowInvestigatorRecovery } from './investigator-recovery'
import { getAgentKeyBroker } from '@nexgile/shared/agent/key-broker'
import { isOrgConnectionSlug } from '@nexgile/shared/config/org-ai-connections'
import { shouldActivateBrowserOverlay } from '@nexgile/server-core/domain'
import { sessionLog } from './runtime'
import { PI_SDK_MESSAGE_ID_CACHE_LIMIT } from './constants'
import { savePiTurnAnchor, isClaudeMessageUuid, saveClaudeTurnAnchor } from './turn-anchors'
import { resolveToolDisplayMeta } from './tool-display-meta'
import type { ManagedSession } from './managed-session'
import { goOnWithOwnTurn } from './own-turns'
import { lastUserMessageContent, buildActivationRetryMessage, labelSystemNotice } from './turn-helpers'
import type { SessionManager } from '../SessionManager'
import { agentTelemetry, telemetryContext } from '../../telemetry'
import { isAutoModel } from '@nexgile/shared/agent/model-router'
import { sessionSecretMask, showsSecrets } from '@nexgile/shared/agent/secret-output'
import { keptUnderRules, messageRulesOf } from '@nexgile/shared/message-rules'
import { artifactRefFromDelete, artifactRefFromToolResult, referenceArtifactCardVersion } from '../../artifacts/tool-callbacks'

export async function processEvent(this: SessionManager, managed: ManagedSession, given: AgentEvent): Promise<void> {
  const sessionId = managed.id
  let event = given
  // CTL-13: before anything keeps it or hears of it
  if (event.type === 'tool_result' && event.result && messageRulesOf(sessionId)) {
    const { toolUseId } = event
    const input = managed.messages.find(m => m.toolUseId === toolUseId)?.toolInput
    event = { ...event, result: await keptUnderRules(sessionId, { tool: event.toolName ?? '', id: toolUseId, ...(input && { input }) }, event.result) }
  }
  // ACR-6: no number of the agent's own in a chat about data
  event = await onlyGivenEvent(managed, event)
  const workspaceId = managed.workspace.id
  this.notifySessionActivity(sessionId, event)
  // OpenTelemetry export of agent activity (#80): a no-op unless export is turned on
  agentTelemetry().observe(telemetryContext(managed), event)

  switch (event.type) {
    case 'text_delta':
      // Output that arrives after a Stop kept what was written: the person stopped it there, and a
      // late tail would show as a stray fragment under "Response interrupted"
      if (managed.stopRequested && managed.interruptedText) break
      managed.streamingText += event.text
      managed.streamingTurnId = event.turnId
      // Queue delta for batched sending (performance: reduces IPC from 50+/sec to ~20/sec)
      this.queueDelta(sessionId, workspaceId, event.text, event.turnId)
      break

    case 'text_discard':
      // Discard, NEVER flush, the failed attempt's batch before announcing
      // backoff. Otherwise a delayed failed token can arrive after retry start.
      this.discardDelta(sessionId, event.turnId)
      if (managed.streamingTurnId === event.turnId) {
        managed.streamingText = ''
        managed.streamingTurnId = undefined
      }
      this.sendEvent({ ...event, sessionId }, workspaceId)
      break

    case 'messages_retracted': {
      // A reply the backend took back (Claude: one the model's safeguards stopped, which a fallback
      // model answers instead). Unfinished text went with a text_discard just before.
      for (const turnId of event.turnIds) this.discardDelta(sessionId, turnId)
      if (managed.streamingTurnId && event.turnIds.includes(managed.streamingTurnId)) {
        managed.streamingText = ''
        managed.streamingTurnId = undefined
      }
      const kept = withoutRetractedMessages(managed.messages, event)
      if (kept.length !== managed.messages.length) {
        managed.messages = kept
        if (managed.lastFinalMessageId && !kept.some(m => m.id === managed.lastFinalMessageId)) {
          managed.lastFinalMessageId = kept.findLast(m => m.role === 'assistant' && !m.isIntermediate)?.id
        }
        this.persistSession(managed)
      }
      this.sendEvent({ type: 'messages_retracted', sessionId, turnIds: event.turnIds, toolUseIds: event.toolUseIds }, workspaceId)
      break
    }

    case 'model_refusal': {
      // The model's safeguards stopped a reply: say so where it happened, and when the backend goes
      // on with another model, make that the session's model (the model picker shows it, and picking
      // the old one again switches back)
      const notice: Message = {
        id: generateMessageId(),
        role: 'info',
        content: event.message,
        timestamp: this.monotonic(),
        infoLevel: 'warning',
      }
      managed.messages.push(notice)
      this.persistSession(managed)
      this.sendEvent({ type: 'info', sessionId, message: event.message, level: 'warning', timestamp: notice.timestamp }, workspaceId)
      // An "Auto" session stays on Auto: the next turn is routed again.
      if (event.fallbackModel && event.fallbackModel !== managed.model && !isAutoModel(managed.model)) {
        sessionLog.info(`Session ${sessionId}: the model's safeguards stopped a reply; continuing on ${event.fallbackModel}`)
        await this.updateSessionModel(sessionId, workspaceId, event.fallbackModel)
      }
      break
    }

    case 'retry':
      // Retry progress is transient; do not persist it as transcript history.
      this.sendEvent({ ...event, sessionId }, workspaceId)
      break

    case 'text_complete': {
      // The end of a reply a Stop already kept (cancelProcessing): the chat keeps what was shown when
      // the person stopped it, never a second copy of the same reply
      const kept = managed.interruptedText
      if (kept && managed.stopRequested && !event.parentToolUseId && (!kept.turnId || !event.turnId || kept.turnId === event.turnId)) {
        sessionLog.info(`Ignoring the end of a reply that was stopped and kept (session ${sessionId})`)
        break
      }
      // Flush any pending deltas before sending complete (ensures renderer has all content)
      this.flushDelta(sessionId, workspaceId)

      const assistantMessage: Message = {
        id: generateMessageId(),
        role: 'assistant',
        content: event.text,
        timestamp: this.monotonic(),
        isIntermediate: event.isIntermediate,
        turnId: event.turnId,
        parentToolUseId: event.parentToolUseId,
      }
      managed.messages.push(assistantMessage)
      managed.streamingText = ''
      managed.streamingTurnId = undefined

      // Update lastMessageRole and lastFinalMessageId for badge/unread display (only for final messages)
      if (!event.isIntermediate) {
        managed.lastMessageRole = 'assistant'
        managed.lastFinalMessageId = assistantMessage.id

        const sessionPath = getSessionStoragePath(managed.workspace.rootPath, sessionId)

        // Claude branch-cutoff support: persist message UUID + SDK session lineage in sidecar.
        // Used to guard resumeSessionAt so we only send anchors valid for the parent SDK session.
        if (event.turnId && managed.sdkSessionId && isClaudeMessageUuid(event.turnId)) {
          try {
            await saveClaudeTurnAnchor(sessionPath, assistantMessage.id, managed.sdkSessionId, event.turnId)
          } catch (error) {
            sessionLog.warn(`Failed to persist Claude turn anchor for session ${sessionId}:`, error)
          }
        }

        // Pi branch-cutoff support: remember the SDK message id → Craft
        // assistant message id mapping. The actual anchor arrives as a
        // separate `pi_turn_anchor` event one microtask later — the SDK
        // updates its leaf only AFTER firing message_end (see #782).
        if (event.sdkMessageId) {
          let cache = managed.piSdkMessageToCraftMessage
          if (!cache) {
            cache = new Map()
            managed.piSdkMessageToCraftMessage = cache
          }
          cache.set(event.sdkMessageId, assistantMessage.id)
          // Prune oldest entries when over the cap. Map preserves insertion
          // order, so the first key is the oldest.
          if (cache.size > PI_SDK_MESSAGE_ID_CACHE_LIMIT) {
            const oldest = cache.keys().next().value
            if (oldest !== undefined) cache.delete(oldest)
          }
        }
      }

      this.sendEvent({ type: 'text_complete', sessionId, text: event.text, isIntermediate: event.isIntermediate, turnId: event.turnId, parentToolUseId: event.parentToolUseId, timestamp: assistantMessage.timestamp, messageId: assistantMessage.id }, workspaceId)

      // Persist session after complete message to prevent data loss on quit
      this.persistSession(managed)
      break
    }

    case 'pi_turn_anchor': {
      // Follow-up to a `text_complete` from the Pi backend, carrying the
      // correct leaf id captured AFTER the SDK appended its assistant entry
      // (the synchronous `message_end` listener could not see it — #782).
      // Look up the Craft assistant message id by SDK message id and
      // persist the anchor to the sidecar.
      const cache = managed.piSdkMessageToCraftMessage
      const craftMessageId = cache?.get(event.sdkMessageId)
      if (!craftMessageId) {
        sessionLog.debug(`pi_turn_anchor for unknown sdkMessageId=${event.sdkMessageId}; ignoring`)
        break
      }
      const sessionPath = getSessionStoragePath(managed.workspace.rootPath, sessionId)
      try {
        await savePiTurnAnchor(sessionPath, craftMessageId, event.sdkTurnAnchor)
      } catch (error) {
        sessionLog.warn(`Failed to persist Pi turn anchor for session ${sessionId}:`, error)
      }
      break
    }

    case 'tool_start': {
      this.noteSuggestionUse(managed, { toolName: event.toolName, input: event.input })
      noteLargeResultFileUse(managed.id, event.input)
      // Format tool input paths to relative for better readability
      const formattedToolInput = formatToolInputPaths(event.input, managed.workingDirectory)

      // Resolve call_llm model for TurnCard badge display.
      // Resolve call_llm model short names to full IDs for display.
      // Note: Pi sessions override the model in PiEventAdapter (call_llm always uses miniModel).
      if (event.toolName === 'mcp__session__call_llm' && formattedToolInput?.model) {
        const shortName = String(formattedToolInput.model)
        const modelDef = MODEL_REGISTRY.find(m => m.id === shortName)
          || MODEL_REGISTRY.find(m => m.shortName.toLowerCase() === shortName.toLowerCase())
          || MODEL_REGISTRY.find(m => m.name.toLowerCase() === shortName.toLowerCase())
        if (modelDef) {
          formattedToolInput.model = modelDef.id
        }
      }

      // Resolve tool display metadata (icon, displayName) for skills/sources
      // Only resolve when we have input (second event for SDK dual-event pattern),
      // or for a source's tool, whose name says enough: many take no input at all
      const workspaceRootPath = managed.workspace.rootPath
      let toolDisplayMeta: ToolDisplayMeta | undefined
      if ((formattedToolInput && Object.keys(formattedToolInput).length > 0) || event.toolName.startsWith('mcp__')) {
        const allSources = loadAllSources(workspaceRootPath)
        toolDisplayMeta = await resolveToolDisplayMeta(event.toolName, formattedToolInput, workspaceRootPath, allSources)
      }

      // Check if a message with this toolUseId already exists FIRST
      // SDK sends two events per tool: first from stream_event (empty input),
      // second from assistant message (complete input)
      const existingStartMsg = managed.messages.find(m => m.toolUseId === event.toolUseId)
      const isDuplicateEvent = !!existingStartMsg

      // Use parentToolUseId directly from the event — CraftAgent resolves this
      // from SDK's parent_tool_use_id (authoritative, handles parallel Tasks correctly).
      // No stack or map needed; the event carries the correct parent from the start.
      const parentToolUseId = event.parentToolUseId

      // Track if we need to send an event to the renderer
      // Send on: first occurrence OR when we have new input data to update
      let shouldSendEvent = !isDuplicateEvent

      if (existingStartMsg) {
        // Update existing message with complete input (second event has full input)
        if (formattedToolInput && Object.keys(formattedToolInput).length > 0) {
          const hadInputBefore = existingStartMsg.toolInput && Object.keys(existingStartMsg.toolInput).length > 0
          existingStartMsg.toolInput = formattedToolInput
          // Send update event if we're adding input that wasn't there before
          if (!hadInputBefore) {
            shouldSendEvent = true
          }
        }
        // Also set parent if not already set
        if (parentToolUseId && !existingStartMsg.parentToolUseId) {
          existingStartMsg.parentToolUseId = parentToolUseId
        }
        // Set toolDisplayMeta if not already set (has base64 icon for viewer)
        if (toolDisplayMeta && !existingStartMsg.toolDisplayMeta) {
          existingStartMsg.toolDisplayMeta = toolDisplayMeta
        }
        // Update toolIntent if not already set (second event has intent from complete input)
        if (event.intent && !existingStartMsg.toolIntent) {
          existingStartMsg.toolIntent = event.intent
        }
        // Update toolDisplayName if not already set
        if (event.displayName && !existingStartMsg.toolDisplayName) {
          existingStartMsg.toolDisplayName = event.displayName
        }
      } else {
        // Add tool message immediately (will be updated on tool_result)
        // This ensures tool calls are persisted even if they don't complete
        const toolStartMessage: Message = {
          id: generateMessageId(),
          role: 'tool',
          content: `Running ${event.toolName}...`,
          timestamp: this.monotonic(),
          toolName: event.toolName,
          toolUseId: event.toolUseId,
          toolInput: formattedToolInput,
          toolStatus: 'executing',
          toolIntent: event.intent,
          toolDisplayName: event.displayName,
          toolDisplayMeta,  // Includes base64 icon for viewer compatibility
          turnId: event.turnId,
          parentToolUseId,
        }
        managed.messages.push(toolStartMessage)
      }

      // Activate browser agent control overlay on actionable browser tool starts.
      // Skip browser_tool help/release commands to avoid pointless overlay flashes.
      const shouldActivateOverlay = shouldActivateBrowserOverlay(
        event.toolName,
        formattedToolInput,
      )

      // External browsers own their UI. Creating a built-in pane here would
      // display an unrelated blank tab while the command runs in Chrome.
      const overlayBpm = this.browserPaneFnsOverride?.(sessionId)
        ? null
        : this.getBrowserPaneManagerForSession(sessionId)
      // The browser session the call names (BRW-02); a name the tool will refuse opens nothing
      const rawBrowserSession = (formattedToolInput as { session?: unknown } | undefined)?.session
      const browserSession = normalizeBrowserSessionName(typeof rawBrowserSession === 'string' ? rawBrowserSession : undefined)
      if (overlayBpm && shouldActivateOverlay && isValidBrowserSessionName(browserSession)) {
        // Ensure first browser action in a turn gets an instance before overlay activation.
        overlayBpm.getOrCreateForSession(sessionId, { workspaceId, browserSession })

        const resolvedDisplayName = toolDisplayMeta?.displayName
          ?? event.displayName
          ?? event.toolName
        overlayBpm.setAgentControl(
          sessionId,
          { displayName: resolvedDisplayName, intent: event.intent },
          { workspaceId, browserSession },
        )
      }

      // Send event to renderer on first occurrence OR when input data is updated
      if (shouldSendEvent) {
        const timestamp = existingStartMsg?.timestamp ?? this.monotonic()
        this.sendEvent({
          type: 'tool_start',
          sessionId,
          toolName: event.toolName,
          toolUseId: event.toolUseId,
          toolInput: formattedToolInput ?? {},
          toolIntent: event.intent,
          toolDisplayName: event.displayName,
          toolDisplayMeta,  // Includes base64 icon for viewer compatibility
          turnId: event.turnId,
          parentToolUseId,
          timestamp,
        }, workspaceId)
      }
      break
    }

    case 'tool_result': {
      // toolName comes directly from CraftAgent (resolved via ToolIndex)
      const toolName = event.toolName || 'unknown'

      // Format absolute paths to relative paths for better readability
      // The values of secrets by their names: also in a failed command's output, which the Claude engine cannot replace
      const toolInput = managed.messages.find(m => m.toolUseId === event.toolUseId)?.toolInput
      const mask = event.result && !showsSecrets(toolName, toolInput, managed.workingDirectory ?? '/') ? sessionSecretMask(managed.envOverrides) : null
      const result = mask ? mask(event.result) : event.result
      const rawFormattedResult = result ? formatPathsToRelative(result, managed.workingDirectory) : ''

      // Safety net: prevent massive tool results from bloating session JSONL (protects all backends)
      const MAX_PERSISTED_RESULT_CHARS = 200_000 // ~50K tokens
      const formattedResult = rawFormattedResult.length > MAX_PERSISTED_RESULT_CHARS
        ? rawFormattedResult.slice(0, MAX_PERSISTED_RESULT_CHARS) +
          `\n\n[Truncated for storage: ${rawFormattedResult.length.toLocaleString()} chars total]`
        : rawFormattedResult

      // Some backends omit explicit isError but still prefix with [ERROR].
      const emptySearch = isEmptySearchResult(toolName, toolInput, formattedResult)
        || isEmptyConflictMarkerResult(toolName, toolInput, formattedResult)
      const inferredError = !emptySearch && (event.isError === true || /^\s*(\[ERROR\]|Error:|error:)/.test(formattedResult))

      // Update existing tool message (created on tool_start) instead of creating new one
      const existingToolMsg = managed.messages.find(m => m.toolUseId === event.toolUseId)
      // Track if already completed to avoid sending duplicate events
      const wasAlreadyComplete = existingToolMsg?.toolStatus === 'completed'

      sessionLog.info(`RESULT MATCH: toolUseId=${event.toolUseId}, found=${!!existingToolMsg}, toolName=${existingToolMsg?.toolName || toolName}, wasComplete=${wasAlreadyComplete}`)

      // parentToolUseId comes from CraftAgent (SDK-authoritative) or existing message
      const parentToolUseId = existingToolMsg?.parentToolUseId || event.parentToolUseId

      // A browser_tool fill's input still holds the typed value; once the result says the
      // field was a password, keep the value out of the transcript (stored, shown, shared).
      const redactedToolInput = existingToolMsg
        ? redactBrowserPasswordFills(existingToolMsg.toolName || toolName, existingToolMsg.toolInput, event.result)
        : undefined

      // A Write (or MultiEdit) that changed an existing file: the lines it really added and removed,
      // from the file's baseline (the transcript otherwise counts every written line as added)
      const toolDiffStats = existingToolMsg && !inferredError && !wasAlreadyComplete
        ? await toolCallChangeStats(getSessionStoragePath(managed.workspace.rootPath, sessionId), event.toolUseId, existingToolMsg.toolName || toolName, existingToolMsg.toolInput).catch(() => null)
        : null

      // CTL-13: which rule held something of it back
      const underRules = messageRulesOf(sessionId)?.said(sessionId, event.toolUseId) ?? undefined

      // ART-13: what an artifact tool wrote, from its result (never the model's text), for the chat card
      const artifactRef = wasAlreadyComplete
        ? undefined
        : artifactRefFromToolResult(existingToolMsg?.toolName || toolName, event.result ?? '', inferredError)
          ?? artifactRefFromDelete(existingToolMsg?.toolName || toolName, existingToolMsg?.toolInput, inferredError)
          ?? undefined

      if (existingToolMsg) {
        if (artifactRef) {
          existingToolMsg.artifact = artifactRef
          // ART-21: the chat card shows this version; pruning must keep it
          void referenceArtifactCardVersion(managed.workspace.rootPath, sessionId, existingToolMsg.id, artifactRef)
        }
        // Keep lightweight status text in `content` and store full payload in `toolResult` only.
        existingToolMsg.toolResult = formattedResult
        existingToolMsg.toolStatus = inferredError ? 'error' : 'completed'
        existingToolMsg.isError = inferredError
        if (!wasAlreadyComplete) noteStep(managed, existingToolMsg, openTurnUsd(managed))
        if (toolDiffStats) existingToolMsg.toolDiffStats = toolDiffStats
        if (underRules) existingToolMsg.underRules = underRules
        if (redactedToolInput) existingToolMsg.toolInput = redactedToolInput
        // If message doesn't have parent set, use event's parentToolUseId
        if (!existingToolMsg.parentToolUseId && event.parentToolUseId) {
          existingToolMsg.parentToolUseId = event.parentToolUseId
        }
      } else {
        // No matching tool_start found — create message from result.
        // This is normal for background subagent child tools where tool_result arrives
        // without a prior tool_start. If tool_start arrives later, findToolMessage will
        // locate this message by toolUseId and update it with input/intent/displayMeta.
        sessionLog.info(`RESULT WITHOUT START: toolUseId=${event.toolUseId}, toolName=${toolName} (creating message from result)`)
        const fallbackWorkspaceRootPath = managed.workspace.rootPath
        const fallbackSources = loadAllSources(fallbackWorkspaceRootPath)
        const fallbackToolDisplayMeta = await resolveToolDisplayMeta(toolName, undefined, fallbackWorkspaceRootPath, fallbackSources)

        const toolMessage: Message = {
          id: generateMessageId(),
          role: 'tool',
          content: '',
          timestamp: this.monotonic(),
          toolName: toolName,
          toolUseId: event.toolUseId,
          toolResult: formattedResult,
          toolStatus: inferredError ? 'error' : 'completed',
          toolDisplayMeta: fallbackToolDisplayMeta,
          parentToolUseId,
          isError: inferredError,
          ...(artifactRef ? { artifact: artifactRef } : {}),
          ...(underRules ? { underRules } : {}),
        }
        managed.messages.push(toolMessage)
      }

      // Send event to renderer if: (a) first completion, (b) result content changed
      // (e.g., safety net auto-completed with empty result, then real result arrived later),
      // or (c) the input was redacted, so the renderer replaces its copy from tool_start
      const resultChanged = wasAlreadyComplete && formattedResult && existingToolMsg?.toolResult !== formattedResult
      if (!wasAlreadyComplete || resultChanged || redactedToolInput) {
        // Use existing tool message timestamp, or fallback message timestamp for ordering
        const toolResultTimestamp = existingToolMsg?.timestamp ?? (managed.messages.find(m => m.toolUseId === event.toolUseId)?.timestamp)
        this.sendEvent({
          type: 'tool_result',
          sessionId,
          toolUseId: event.toolUseId,
          toolName: toolName,
          result: formattedResult,
          turnId: event.turnId,
          parentToolUseId,
          isError: inferredError,
          timestamp: toolResultTimestamp,
          ...(redactedToolInput ? { toolInput: redactedToolInput } : {}),
          ...(toolDiffStats ? { toolDiffStats } : {}),
          ...(artifactRef ? { artifact: artifactRef } : {}),
          ...(underRules ? { underRules } : {}),
        }, workspaceId)
      }

      // Safety net: when a parent Task completes, mark all its still-pending child tools as completed.
      // This handles the case where child tool_result events never arrive (e.g., subagent internal tools
      // whose results aren't surfaced through the parent stream).
      if (isParentTaskTool(toolName) || toolName === 'TaskOutput') {
        const pendingChildren = managed.messages.filter(
          m => m.parentToolUseId === event.toolUseId
            && m.toolStatus !== 'completed'
            && m.toolStatus !== 'error'
        )
        for (const child of pendingChildren) {
          child.toolStatus = 'completed'
          child.toolResult = child.toolResult || ''
          sessionLog.info(`CHILD AUTO-COMPLETED: toolUseId=${child.toolUseId}, toolName=${child.toolName} (parent ${toolName} completed)`)
          this.sendEvent({
            type: 'tool_result',
            sessionId,
            toolUseId: child.toolUseId!,
            toolName: child.toolName || 'unknown',
            result: child.toolResult || '',
            turnId: child.turnId,
            parentToolUseId: event.toolUseId,
          }, workspaceId)
        }
      }

      // Persist session after tool completes to prevent data loss on quit
      this.persistSession(managed)

      // The profile's error limit (PRV-04): the main agent's own calls, each counted once
      if (!wasAlreadyComplete && !parentToolUseId) {
        const turn = managed.messages.findLast(m => m.role === 'user')?.id ?? ''
        const recover = inferredError && allowInvestigatorRecovery(managed, managed.modeSlug, turn, toolName, formattedResult)
        if (!recover) await noteToolOutcome.call(this, managed, inferredError)
        await stepEnded.call(this, managed)
      }
      break
    }

    case 'status':
      // A stopped turn already shows "Response interrupted"; a late backend status (e.g. the
      // agent's own "Interrupted") would only leave a stray streaming row behind.
      if (managed?.stopRequested) break
      this.sendEvent({
        type: 'status',
        sessionId,
        message: event.message,
        statusType: event.statusType ?? (event.message.includes('Compacting') ? 'compacting' : undefined)
      }, workspaceId)
      break

    case 'info': {
      const isCompactionComplete = event.message.startsWith('Compacted')
      const isManualCompactionComplete = isCompactionComplete && event.compactionTrigger === 'manual'
      const infoTimestamp = this.monotonic()

      // Persist compaction messages so they survive reload. Only a manual
      // command-correlated success marks Accept & Compact ready; automatic
      // compaction and SDK false-success command results must not execute a plan.
      if (isCompactionComplete) {
        const compactionMessage: Message = {
          id: generateMessageId(),
          role: 'info',
          content: event.message,
          timestamp: infoTimestamp,
          statusType: 'compaction_complete',
        }
        managed.messages.push(compactionMessage)
        // The compaction may have dropped what the agent was told once: the next turn says it again
        forgetWhatWasTold(managed)

        if (isManualCompactionComplete) {
          if (managed.pendingPlanExecution) managed.pendingPlanExecution.awaitingCompaction = false
          await markStoredCompactionComplete(managed.workspace.rootPath, sessionId)
          sessionLog.info(`Session ${sessionId}: manual compaction complete, marked pending plan ready`)
        }
      }

      // A /goal line (set, verdict, paused, cleared) is saved with the chat, as Claude Code keeps
      // each verdict in its transcript, so it is still there after a reload
      if (event.goal) {
        managed.messages.push({
          id: generateMessageId(),
          role: 'info',
          content: event.message,
          timestamp: infoTimestamp,
          infoLevel: event.goal,
        })
      }

      // A hooks.json message (a broken hook's warning, a hook's refusal) is saved with the chat
      // at its level, so it is still there after a reload (hooks findings 13, 15)
      if (event.hookLevel && !event.goal && !isCompactionComplete) {
        managed.messages.push({
          id: generateMessageId(),
          role: 'info',
          content: event.message,
          timestamp: infoTimestamp,
          infoLevel: event.hookLevel,
        })
      }

      this.sendEvent({
        type: 'info',
        sessionId,
        message: event.message,
        statusType: isCompactionComplete ? 'compaction_complete' : undefined,
        timestamp: infoTimestamp,
        ...(event.goal ? { level: event.goal, goalEvent: true } : event.hookLevel ? { level: event.hookLevel } : {}),
      }, workspaceId)
      break
    }

    case 'error': {
      // Skip errors after handoff (plan submission, auth request) — the SDK may emit
      // an error from the interrupted query after we've already stopped processing.
      if (!managed.isProcessing) {
        sessionLog.info('Skipping error event after handoff/stop:', event.message)
        break
      }

      // Skip abort errors - these are expected when force-aborting via Query.close()
      if (event.message.includes('aborted') || event.message.includes('AbortError')) {
        sessionLog.info('Skipping abort error event (expected during interrupt)')
        break
      }

      // Defensive: detect auth-expiry text in plain errors that weren't classified
      // as typed_error (e.g. Pi SDK error path or future provider changes).
      const lowerErr = event.message.toLowerCase()
      const isPlainAuthError =
        lowerErr.includes('token is expired') ||
        lowerErr.includes('authentication token is expired') ||
        lowerErr.includes('please try signing in again') ||
        (lowerErr.includes('401') && (lowerErr.includes('unauthorized') || lowerErr.includes('auth')))

      if (isPlainAuthError && this.attemptAuthRetry(sessionId, managed, workspaceId)) {
        break
      }

      // AgentEvent uses `message` not `error`
      const errorMessage: Message = {
        id: generateMessageId(),
        role: 'error',
        content: event.message,
        timestamp: this.monotonic()
      }
      managed.messages.push(errorMessage)
      this.sendEvent({ type: 'error', sessionId, error: event.message, timestamp: errorMessage.timestamp }, workspaceId)
      break
    }

    case 'typed_error':
      // Skip errors after handoff (plan submission, auth request)
      if (!managed.isProcessing) {
        sessionLog.info('Skipping typed_error event after handoff/stop:', event.error.message || event.error.title)
        break
      }

      // Skip abort errors - these are expected when force-aborting via Query.close()
      const typedErrorMsg = event.error.message || event.error.title || ''
      if (typedErrorMsg.includes('aborted') || typedErrorMsg.includes('AbortError')) {
        sessionLog.info('Skipping typed abort error event (expected during interrupt)')
        break
      }
      // Typed errors have structured information - send both formats for compatibility
      sessionLog.info('typed_error:', JSON.stringify(event.error, null, 2))

      // Check for auth errors that can be retried by refreshing the token
      // The SDK subprocess caches the token at startup, so if it expires mid-session,
      // we get invalid_api_key errors. We can fix this by:
      // 1. Resetting the summarization client cache
      // 2. Destroying the agent (new agent's postInit() refreshes the token)
      // 3. Retrying the message
      const isAuthError = event.error.code === 'invalid_api_key' ||
        event.error.code === 'expired_oauth_token'

      if (isAuthError && this.attemptAuthRetry(sessionId, managed, workspaceId, event.error.code)) {
        // Don't add error message or send to renderer - we're handling it via retry
        break
      }

      // A connection the organisation shares is not the person's to repair: the card says whose it is
      const ownedError = isOrgConnectionSlug(managed.llmConnection) ? sharedConnectionError(event.error) : event.error
      const shownError = getAgentKeyBroker() ? cloudConnectionError(ownedError) : ownedError

      // Build rich error message with all diagnostic fields for persistence and UI display
      const typedErrorMessage: Message = {
        id: generateMessageId(),
        role: 'error',
        // Combine title and message for content display (handles undefined gracefully)
        content: [shownError.title, shownError.message].filter(Boolean).join(': ') || 'An error occurred',
        timestamp: this.monotonic(),
        // Rich error fields for diagnostics and retry functionality
        errorCode: shownError.code,
        errorTitle: shownError.title,
        errorDetails: shownError.details,
        errorOriginal: shownError.originalError,
        errorCanRetry: shownError.canRetry,
      }
      managed.messages.push(typedErrorMessage)
      // Send typed_error event with full structure for renderer to handle
      this.sendEvent({
        type: 'typed_error',
        sessionId,
        error: {
          code: shownError.code,
          title: shownError.title,
          message: shownError.message,
          actions: shownError.actions,
          canRetry: shownError.canRetry,
          details: shownError.details,
          originalError: shownError.originalError,
        },
        timestamp: typedErrorMessage.timestamp,
      }, workspaceId)
      break

    case 'task_backgrounded':
      // Record in the running-task registry so a cross-subprocess "status?"
      // query can enumerate live tasks (WS3). The renderer still shows the
      // chip via its own atom; this is the main-process source of truth.
      if (managed) {
        managed.backgroundTaskRegistry.set(event.taskId, {
          taskId: event.taskId,
          toolUseId: event.toolUseId,
          intent: event.intent,
          startTime: Date.now(),
          status: 'running',
          turnId: event.turnId,
          kind: event.kind === 'workflow' ? 'workflow' : event.kind === 'task' ? 'task' : 'agent',
          // Workflow launches carry a wf_ id + a live sub-agent completion count.
          ...(event.workflowId ? { workflowId: event.workflowId } : {}),
          ...(event.kind === 'workflow' ? { agentsCompleted: 0 } : {}),
        })
        sessionLog.info(`[bg-lifecycle] task backgrounded`, {
          sessionId,
          taskId: event.taskId,
          intent: event.intent,
          turnId: event.turnId,
        })
      }
      // Forward background task event directly to renderer
      this.sendEvent({
        ...event,
        sessionId,
      }, workspaceId)
      break

    case 'workflow_agent_completed':
      // One sub-agent of a running Workflow finished (SubagentStop, attributed
      // by wf_ id). Bump the owning workflow chip's completed count so the user
      // sees live fan-out progress. Lightweight: registry counter + renderer
      // forward, no persistence (this can fire dozens of times per workflow).
      if (managed) {
        for (const info of managed.backgroundTaskRegistry.values()) {
          if (info.workflowId && info.workflowId === event.workflowId) {
            info.agentsCompleted = (info.agentsCompleted ?? 0) + 1
            break
          }
        }
      }
      this.sendEvent({
        ...event,
        sessionId,
      }, workspaceId)
      break

    case 'task_activity': {
      // What a running background task is doing (the chip card's live line). Only tasks with a chip
      // (registered launches) are forwarded: a foreground subagent reports progress too.
      const info = managed?.backgroundTaskRegistry.get(event.taskId)
      if (!info || info.untracked) break
      info.lastProgressAt = Date.now()
      this.sendEvent({
        ...event,
        sessionId,
      }, workspaceId)
      break
    }

    case 'task_progress':
      // Update elapsed/last-progress on the registry entry (best-effort — the
      // async-by-default path may not emit progress; the renderer derives
      // elapsed from startTime as a fallback).
      if (managed) {
        // task_progress is keyed by toolUseId, not taskId — find the entry.
        for (const info of managed.backgroundTaskRegistry.values()) {
          if (info.toolUseId && info.toolUseId === event.toolUseId) {
            info.elapsedSeconds = event.elapsedSeconds
            info.lastProgressAt = Date.now()
            break
          }
        }
      }
      // Forward background task event directly to renderer
      this.sendEvent({
        ...event,
        sessionId,
      }, workspaceId)
      break

    case 'task_completed': {
      // Capture whether we'd already recorded a terminal result for this task
      // BEFORE mutating state below, so the idle auto-surface (further down)
      // fires at most once even if a duplicate terminal notification arrives.
      // A Workflow's completion notification may key on either the returned
      // Task ID (the registry key) or the wf_ run id, so fall back to a
      // workflowId match before giving up.
      const priorEntry = managed
        ? (managed.backgroundTaskRegistry.get(event.taskId)
          ?? [...managed.backgroundTaskRegistry.values()].find(t => t.workflowId === event.taskId))
        : undefined
      // A command or an agent that its tool call waited for was never in the background: the call's result
      // told its end. Above all, one that a Stop ended must not wake the chat that was just stopped.
      if (!priorEntry && event.inForeground) break
      // Only the session's own tasks may wake it below: one registered at launch and still
      // running, or (launch unseen) one whose starting tool call was the agent's own. A
      // completion for anything else (a subagent's task) is recorded, never surfaced.
      const launchedHereAndRunning = priorEntry
        ? priorEntry.status === 'running' && !priorEntry.untracked
        : event.launchedHere === true

      // Store the output file for the chip's card (getBackgroundTaskOutput) and the wake-up nudge
      if (managed) {
        managed.backgroundTaskOutputs.set(event.taskId, {
          outputFile: event.outputFile || '',
          summary: event.summary || '',
          status: event.status,
          completedAt: Date.now(),
        })

        // Resolve the running-task registry entry to its terminal status so a
        // later "status?" query reflects reality instead of a stale "running".
        // Match by taskId, or by workflowId (a workflow may complete under its
        // wf_ run id rather than the returned Task ID).
        const running = managed.backgroundTaskRegistry.get(event.taskId)
          ?? [...managed.backgroundTaskRegistry.values()].find(t => t.workflowId === event.taskId)
        if (running) {
          running.status = event.status
          running.completedAt = Date.now()
        } else {
          // Terminal notification for a task whose launch this session never registered: a
          // subagent's own background task (untracked), or the agent's own task whose launch went
          // unseen. Record it so status queries stay truthful, without inventing a start time.
          const now = Date.now()
          managed.backgroundTaskRegistry.set(event.taskId, {
            taskId: event.taskId,
            ...(event.toolUseId ? { toolUseId: event.toolUseId } : {}),
            startTime: now,
            status: event.status,
            completedAt: now,
            ...(event.launchedHere ? { startUnknown: true } : { untracked: true }),
          })
        }
        sessionLog.info(`[bg-lifecycle] task completed`, {
          sessionId,
          taskId: event.taskId,
          status: event.status,
        })

        this.evictStaleBackgroundTasks(managed)
      }
      // Forward to renderer for UI update
      this.sendEvent({
        ...event,
        sessionId,
      }, workspaceId)

      // WS2 keep-alive: when a background agent finishes while the session is
      // IDLE, nobody is consuming its result — the main agent already ended its
      // turn, so the completion only updates the registry/chip and the findings
      // never make it back into the conversation ("the agent never returned the
      // result"). Wake the session with a system-generated follow-up so the agent
      // reads the output and presents it. During an active turn (isProcessing)
      // the terminal notification reaches the agent through the live stream, so
      // we skip then. Gated on keep-alive because only that mode delivers this
      // event between turns; guarded against duplicate notifications.
      // A stop the user asked for from the chip is not news to report back: it wakes nothing. A task
      // step still wakes, since its run waits for the turn that follows its background work.
      const stoppedByUser = event.status === 'stopped' && !!priorEntry?.stopRequestedAt && !managed?.taskRunId
      if (managed && this.keepBackgroundTasksAlive && !managed.isProcessing && launchedHereAndRunning && !stoppedByUser) {
        const taskIntent = priorEntry?.intent
        const outputFile = event.outputFile || managed.backgroundTaskOutputs.get(event.taskId)?.outputFile
        const label = taskIntent ? `"${taskIntent}"` : `task ${event.taskId}`
        const kind = priorEntry?.kind
        const what = kind === 'shell' ? 'background command' : kind === 'task' ? 'background task' : 'background agent'
        const nudge = kind === 'shell' || kind === 'task'
          ? (event.status === 'completed'
            ? [
                `[background-task-completed] The ${what} you started (${label}) has finished.`,
                outputFile ? `Its output is saved at: ${outputFile}` : '',
                `Read that output and report the result to the user now. Do NOT start it again.`,
              ].filter(Boolean).join('\n')
            : [
                `[background-task-${event.status}] The ${what} you started (${label}) ended with status "${event.status}".`,
                outputFile ? `Any partial output is at: ${outputFile}.` : '',
                `Briefly let the user know it did not complete successfully.`,
              ].filter(Boolean).join('\n'))
          : event.status === 'completed'
          // An agent's output file is its whole transcript (JSONL): reading it floods the context, and
          // the SDK's task notification already carries the result.
          ? [
              `[background-task-completed] The background agent you launched (${label}) has finished.`,
              `Its result is in the task notification. Present it to the user now, inline. Do NOT spawn another background agent.`,
              outputFile ? `Its output file (${outputFile}) is the agent's full transcript: do not read it whole; if the notification lacks something, read only its end.` : '',
            ].filter(Boolean).join('\n')
          : [
              `[background-task-${event.status}] The background agent you launched (${label}) ended with status "${event.status}".`,
              outputFile ? `Any partial output is at: ${outputFile}.` : '',
              `Briefly let the user know it did not complete successfully. Do NOT spawn another background agent.`,
            ].filter(Boolean).join('\n')
        sessionLog.info(`[bg-lifecycle] surfacing completed background task to idle session`, {
          sessionId,
          taskId: event.taskId,
          status: event.status,
        })
        // Ride the normal turn machinery (resume + persistence). `hidden: true`
        // keeps the nudge out of the transcript — the agent's response (the
        // presented result) renders as a normal assistant turn.
        // It rides in as a user message, so say plainly that nobody typed it: agents took
        // these for the user speaking, mid-task (found 2026-10-11).
        // The Claude program answers its own notice by itself: that answer is shown, and nothing asked once more
        if (managed.agent?.setOwnTurnSink) {
          goOnWithOwnTurn.call(this, managed, nudge)
          break
        }
        const framed = labelSystemNotice(nudge)
        void this.sendMessage(sessionId, framed, [], [], { hidden: true }).catch((err) => {
          sessionLog.error(`[bg-lifecycle] failed to surface completed task ${event.taskId}:`, err)
        })
      }
      break
    }

    case 'shell_backgrounded':
      // Track the agent's background command like a background agent (its shell id is the task
      // id its completion notification carries): real start time and intent in status queries,
      // and its completion can wake an idle session.
      if (managed) {
        const known = managed.backgroundTaskRegistry.get(event.shellId)
        const intent = event.intent ?? event.command?.slice(0, 120)
        if (known) {
          // It already finished (fast command): keep the terminal status, fill in what we know.
          // It is the agent's own after all, but its real start time was not seen.
          known.kind = 'shell'
          known.toolUseId ??= event.toolUseId
          known.intent ??= intent
          if (known.untracked) {
            known.untracked = false
            known.startUnknown = true
          }
        } else {
          managed.backgroundTaskRegistry.set(event.shellId, {
            taskId: event.shellId,
            toolUseId: event.toolUseId,
            ...(intent ? { intent } : {}),
            startTime: Date.now(),
            status: 'running',
            turnId: event.turnId,
            kind: 'shell',
          })
        }
      }
      // Forward to renderer
      this.sendEvent({
        ...event,
        sessionId,
      }, workspaceId)
      break

    case 'source_activated': {
      // A source was auto-activated mid-turn. The server schedules a re-send of the
      // original message with a "[<slug> activated]" suffix so headless deployments
      // (WebUI, docker server) chain activations the same way the renderer used to.
      // The renderer still receives the event to render activation feedback, but no
      // longer fires its own auto_retry (see processor.ts).
      sessionLog.info(`Source "${event.sourceSlug}" activated for session ${sessionId}, scheduling auto-retry`)

      this.sendEvent({
        type: 'source_activated',
        sessionId,
        sourceSlug: event.sourceSlug,
        originalMessage: event.originalMessage,
      }, workspaceId)

      if (!managed) break
      this.noteSuggestionUse(managed, { activatedSource: event.sourceSlug })

      // The captured original message can be empty — an empty/attachment-only turn,
      // or a per-turn capture that raced turn teardown. Fall back to the last
      // persisted user message so an activation that ended the turn still
      // continues; skip only when there is genuinely nothing to resend (preserves
      // the "no bogus empty resend" intent). See bugfix/session-continuation.
      const capturedMessage = event.originalMessage ?? ''
      const resendMessage = capturedMessage.trim()
        ? capturedMessage
        : lastUserMessageContent(managed.messages)
      if (!resendMessage.trim()) {
        sessionLog.warn(`Source "${event.sourceSlug}" activated for session ${sessionId}, but no message to resend (empty capture, no prior user message); skipping auto-retry`)
        break
      }

      const { plain: messageWithSuffix, retry: retryMessage } = buildActivationRetryMessage(resendMessage, managed.turnSteers ?? [], event.sourceSlug)
      const messageCountAtSchedule = managed.messages.length

      // Stash the retry payload so a duplicate sendMessage from a legacy renderer
      // (mixed-version rollout: new server + v0.9.5 Electron client) gets deduped.
      // 2s window covers WS latency tail on flaky mobile / proxy links.
      managed.autoRetryPending = {
        content: messageWithSuffix,
        deadlineMs: Date.now() + 2000,
        committed: false,
      }

      if (managed.autoRetryTimer) clearTimeout(managed.autoRetryTimer)
      managed.autoRetryTimer = setTimeout(() => {
        const current = this.sessions.get(sessionId)
        if (!current) return
        current.autoRetryTimer = undefined

        // If a user follow-up arrived in the 100ms window, skip — they preempted us.
        if (current.messages.length > messageCountAtSchedule) {
          sessionLog.info(`Auto-retry skipped for ${sessionId}: follow-up message arrived first`)
          current.autoRetryPending = undefined
          return
        }

        // Note: do NOT clear autoRetryPending here — sendMessage() needs to see it
        // so a legacy renderer's duplicate RPC arriving ~50ms later gets dropped.
        // The pending slot is cleared by the deadline check in sendMessage, by the
        // next matching sendMessage that drops as a duplicate, or by session deletion.
        // Hidden: the user already sees their message and the activation; the retry only
        // restarts the turn with the new tools (and runs no per-message decision points).
        current.pendingActivationResend = retryMessage
        this.sendMessage(sessionId, retryMessage, undefined, undefined, { hidden: true }).catch(err => {
          if (current.pendingActivationResend === retryMessage) current.pendingActivationResend = undefined
          sessionLog.error(`Auto-retry sendMessage failed for ${sessionId}:`, err)
        })
      }, 100)
      break
    }

    case 'context_usage': {
      if (!managed.tokenUsage) {
        managed.tokenUsage = {
          inputTokens: 0,
          outputTokens: 0,
          totalTokens: 0,
          contextTokens: 0,
          costUsd: 0,
        }
      }
      managed.tokenUsage.contextUsage = event.contextUsage
      this.sendEvent({
        type: 'usage_update',
        sessionId: managed.id,
        tokenUsage: {
          inputTokens: managed.tokenUsage.inputTokens,
          contextWindow: managed.tokenUsage.contextWindow,
          contextUsage: event.contextUsage,
        },
      }, workspaceId)
      this.persistSession(managed)
      break
    }

    case 'prompt_suggestion': {
      // The Claude engine's guess at the next message, after the turn: for the reply it follows
      const replyId = this.getLastFinalAssistantMessageId(managed.messages)
      if (replyId) this.offerPromptSuggestion(managed, event.suggestion, replyId)
      break
    }

    case 'compaction_failed':
      delete managed.pendingPlanExecution
      await clearStoredPendingPlanExecution(managed.workspace.rootPath, sessionId)
      sessionLog.info(`Session ${sessionId}: compaction failed, cleared pending plan execution`)
      break

    case 'complete':
      // Complete event from CraftAgent - accumulate usage from this turn
      // Actual 'complete' sent to renderer comes from the finally block in sendMessage
      if (event.usage) await countTurnUsage(this, managed, event.usage)
      else await countOpenTurn(this, managed)
      break

    case 'usage_update':
      // Real-time usage update for context display during processing
      // Update managed session's tokenUsage with latest context size
      if (event.usage) {
        if (!managed.tokenUsage) {
          managed.tokenUsage = {
            inputTokens: 0,
            outputTokens: 0,
            totalTokens: 0,
            contextTokens: 0,
            costUsd: 0,
          }
        }
        // Update only inputTokens (current context size) - other fields accumulate on complete
        managed.tokenUsage.inputTokens = event.usage.inputTokens
        if (event.turn) managed.openTurnUsage = event.turn
        void stopTurnAtCostLimit.call(this, managed)
        if (event.usage.contextWindow) {
          managed.tokenUsage.contextWindow = event.usage.contextWindow
        }

        // Send to renderer for immediate UI update
        this.sendEvent({
          type: 'usage_update',
          sessionId: managed.id,
          tokenUsage: {
            inputTokens: event.usage.inputTokens,
            contextWindow: event.usage.contextWindow,
            contextUsage: managed.tokenUsage.contextUsage,
          },
        }, workspaceId)
      }
      break

    case 'steer_undelivered':
      this.recoverUndeliveredSteer(managed, event)
      break

    // An Agent Stop hook asks before it runs (E7-5): a card after the turn
    case 'hook_confirm': {
      const confirmMessage: Message = {
        id: `hookconfirm-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        role: 'info',
        content: event.request.message,
        timestamp: this.monotonic(),
        hookConfirm: { ...event.request, status: 'pending' },
      }
      managed.messages.push(confirmMessage)
      this.sendEvent({ type: 'hook_confirm', sessionId, message: confirmMessage }, workspaceId)
      sessionLog.info(`Session ${sessionId}: Agent Stop hook "${event.request.hookName}" asks before running`)
      break
    }

    // Note: working_directory_changed is user-initiated only (via updateWorkingDirectory),
    // the agent no longer has a change_working_directory tool
  }
}

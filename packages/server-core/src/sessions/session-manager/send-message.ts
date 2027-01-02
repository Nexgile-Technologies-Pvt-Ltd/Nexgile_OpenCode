/**
 * Sending user messages to a session.
 *
 * Part of SessionManager, split out of SessionManager.ts (issue #90). Functions that take
 * `this: SessionManager` are the bodies of SessionManager methods; the class delegates to them.
 */

import { connectEditorServers } from './editor-servers'
import { leftOutNote } from './data-words'
import { takeBackgroundInbox } from './delegation'
import { takeTeamTurnContext } from './agent-teams'
import { type ChatOptions, AbortReason } from '@nexgile/shared/agent'
import { resolveSessionConnection, resolveBackendContext } from '@nexgile/shared/agent/backend'
import { forChat } from '@nexgile/shared/rule-sets/in-force'
import { resolveMidStreamBehavior } from '@nexgile/shared/config'
import { loadWorkspaceConfig } from '@nexgile/shared/workspaces'
import {
  clearPendingPlanExecution as clearStoredPendingPlanExecution,
  getSessionPath as getSessionStoragePath,
  getSessionPlansPath,
  sessionPersistenceQueue,
} from '@nexgile/shared/sessions'
import { loadAllSources, getSourcesBySlugs, isSourceUsable, type LoadedSource } from '@nexgile/shared/sources'
import { toolMetadataStore, getLastApiError } from '@nexgile/shared/interceptor'
import { type FileAttachment, type SendMessageOptions, generateMessageId } from '@nexgile/shared/protocol'
import type { Message, StoredAttachment } from '@nexgile/core/types'
import { perf } from '@nexgile/shared/utils'
import { someoneWaits } from '@nexgile/shared/utils/give-way'
import { getWorkspaceAllowedDirs, judgeOfPlaces } from '@nexgile/server-core/handlers'
import { readAllowedAttachment } from '../../handlers/allowed-files'
import { loadSkillBySlug } from '@nexgile/shared/skills'
import { planPluginTurn, type PluginTurnPlan } from '@nexgile/shared/plugins'
import { evaluateAutoLabels } from '@nexgile/shared/labels/auto'
import { listLabels } from '@nexgile/shared/labels/storage'
import { getAgentSwitchNotice } from '@nexgile/shared/agents/prompt'
import { currentSessionBrowserContext, getSessionModeSwitchNotice } from '@nexgile/shared/modes/session-prompt'
import { filterAttachmentsForModelInput } from '../runtime-config'
import { sanitizeForTitle, startOfTitle, withBadgeLabels } from '@nexgile/server-core/domain'
import { sessionLog, sessionRuntimeHooks } from './runtime'
import { buildServersFromSources, refreshExpiredCredentials, sourcesForSession } from './source-servers'
import type { AgentInstance, ManagedSession } from './managed-session'
import type { AdmittedMessage, MessageAdmission } from '../../handlers/session-manager-interface'
import {
  claimAutoRetryPending,
  endWithoutComplete,
  labelSystemNotice,
  resolveMidStreamDeliveryOutcome,
  shouldAttemptMidStreamSteer,
  canSteerTextPayload,
  outsideNoteOf,
  steerMetadata,
  type AdmissionSlot,
} from './turn-helpers'
import { applyTurnIntent, detectTurnIntent } from './turn-intent'
import { answerPlanWithReply } from './plan-execution'
import type { SessionManager } from '../SessionManager'
import { agentTelemetry, telemetryContext } from '../../telemetry'
import { isWorkflowRunCommand } from '@nexgile/shared/tasks'
import { handleWorkflowRunMessage } from './workflow-command'
import { budgetEndBefore, refuseAtBudget, sendWithUnread } from './budget-end'
import { costLimitRefusal, translated } from './project-usage'
import { ABOUT_SIGNS, messageRulesOf } from '@nexgile/shared/message-rules'
import { askAboutMessages, dropGivenFiles, isGivenTo, lookAtMessage, sayRefused, saysUnderRules } from './message-rules'
import { chatCostRefusal } from './chat-cost-limit'
import { missedMessagesNote, noteGiven, noteHeard, noteJoined, showsHeard, unfinishedTurnReminder } from './unfinished-turn'
import { bringBackThreadFolder } from './thread-folder'
import { listCustomAgentCommandIds, parseCustomAgentCommand } from '@nexgile/shared/custom-agents'
import { resolveNexgileProjectRoot } from '@nexgile/shared/nexgile-project'
import { parseComputerUseCommandArgs, parseSlashCommandText, resolveBuiltinSlashCommand, type BuiltinSlashResolution } from '@nexgile/shared/slash-commands'
import { parseMcpPromptCommand } from '@nexgile/shared/slash-commands/mcp-prompts'
import { planCommandFileMessage, type CommandShellPlan } from '@nexgile/shared/slash-commands/commands'
import { commandProjectRoot, mcpPromptFailureMessage, resolveCommandFileMessage, runMcpPrompt } from './slash-command-files'
import { loadEffectiveSteeringFiles } from '@nexgile/shared/steering'
import { sourcesOnForSession, sourceSlugsOnForSession, skillCheckForSession } from './project-tools'
import { resolve } from 'path'
import { openArtifactTurnNote } from '@nexgile/shared/artifacts/open-artifact'
import { parseReplyRef, replyTurnNote } from '@nexgile/shared/sessions/reply-to'
import { releaseSelectionGuardUnless } from '../../artifacts/selection-guards'
import { artifactQuickstartTurnNote } from '@nexgile/shared/artifacts/quickstart-note'
import { expandPromptCommand, promptCommandWithoutFolder } from './prompt-commands'
import { personReactionsTurnNote, wantsAgentReactionTo } from './reactions'
import { beginTurnCloud, turnCloudNote } from './cloud-sign-in'
import { beginTurnSecrets, turnSecretsNote } from './own-secrets'
import { beginTurnGit, turnGitNote } from './person-git'
import { printedAnswerNote } from './printed-answer'
import { beginTurnShell } from './shell-env'
import { filesOf, withContent } from './stored-files'
import { sourceTurnOf, turnSignInsNote } from './own-sign-ins'
import { noteSteerAuthor, noteTurnAuthors } from './turn-authors'
import { showError, showWarning } from './turn-errors'
import { actsForOf, noteMessagePersons } from './turn-persons'
import { FAR_SESSION_TAKES_NOTHING } from './far-sessions'

/**
 * A person's reply to an earlier message: the checked reference stored on their message (never on
 * a hidden or app message). A reply to a message the conversation no longer has (a Restore took it
 * away after the person chose Reply) is dropped: the note would tell the model of words it never
 * said in this conversation.
 */
function replyToOf(managed: ManagedSession, options?: SendMessageOptions): { replyTo?: Message['replyTo'] } {
  if (options?.hidden || options?.sender) return {}
  const replyTo = parseReplyRef(options?.replyTo)
  if (!replyTo) return {}
  if (!managed.messages.some(m => m.id === replyTo.messageId)) {
    sessionLog.info(`Reply in ${managed.id}: ${replyTo.messageId} is no longer in the conversation; sent as a plain message`)
    return {}
  }
  return { replyTo }
}

/**
 * End a message's turn before it reaches the model, with an error row saying why (a project at its
 * cost limit, a command that cannot run in this chat). The message itself stays in the transcript.
 * Whoever waits for the turn in this process (a project's coordinator, a thread, a task step) hears that it ended, and why.
 */
async function refuseTurn(this: SessionManager, managed: ManagedSession, content: string, errorTitle: string, errorCode?: string): Promise<void> {
  const errorMessage: Message = {
    id: generateMessageId(),
    role: 'error',
    content,
    timestamp: this.monotonic(),
    errorTitle,
    ...(errorCode ? { errorCode } : {}),
    errorCanRetry: false,
  }
  managed.messages.push(errorMessage)
  managed.unheard = undefined
  this.persistSession(managed)
  await this.flushSession(managed.id)
  this.sendEvent({ type: 'error', sessionId: managed.id, error: content, title: errorTitle }, managed.workspace.id)
  this.sendEvent({ type: 'complete', sessionId: managed.id }, managed.workspace.id)
  this.emitSessionComplete({ sessionId: managed.id, workspaceId: managed.workspace.id, reason: 'error', finalText: content, refused: true, tokenUsage: managed.tokenUsage })
}

/** `/agent-id …` naming a user or workspace agent of the session's project, or null. */
function parseSessionAgentCommand(managed: { workspace: { rootPath: string }; workingDirectory?: string }, message: string): { agentId: string; rest: string } | null {
  try {
    const projectRoot = resolveNexgileProjectRoot({ workspaceRootPath: managed.workspace.rootPath, workingDirectory: managed.workingDirectory })
    return parseCustomAgentCommand(message, listCustomAgentCommandIds({ projectRoot }))
  } catch {
    return null
  }
}

/**
 * Send a message to a session. For an idle session this returns only after the whole turn;
 * callers that must not wait for the turn use `admitMessage`.
 *
 * Sends to one session are admitted one at a time: each runs from entry until its message is
 * queued, steered, or its turn has claimed the session (`isProcessing` + a new
 * `processingGeneration`). Agent setup and the turn itself run after admission. Without it, two
 * sends to an idle session both passed the busy check (reached after awaits) and both started a
 * turn, the later one superseding the earlier. When the turn before queued messages ends, their
 * replay is due at once (reserveQueueReplay): a message sent before the replay starts its turn is
 * queued behind them, not run ahead of them.
 */
export async function sendMessage(
  this: SessionManager,
  sessionId: string,
  message: string,
  attachments?: FileAttachment[],
  storedAttachments?: StoredAttachment[],
  options?: SendMessageOptions,
  existingMessageId?: string,
  _isAuthRetry?: boolean,
  onAck?: (messageId: string, outcome: MessageAdmission) => void,
  rpcContext?: { callerClientId?: string },
): Promise<void> {
  const slot = this.reserveAdmission(sessionId)
  const managed = this.sessions.get(sessionId)
  // Until the model has the message, the index of the code rests: both would share one processor in a cloud workspace
  const heard = someoneWaits()
  // One that joins a turn under way changes nothing for the message before it
  if (managed && !(managed.modelAwaited && managed.isProcessing)) managed.modelAwaited = heard
  try {
    await this.sendInSlot(slot, endAdmission =>
      this.sendAdmittedMessage(endAdmission, sessionId, message, attachments, storedAttachments, options, existingMessageId, _isAuthRetry, onAck, rpcContext))
  } finally {
    heard()
    if (managed?.modelAwaited === heard) managed.modelAwaited = undefined
  }
}

/**
 * Hand a message to a session without waiting for its turn (see ISessionManager.admitMessage).
 * A failure in a turn it started, its setup included, ends that turn inside sendMessage. Anything
 * still thrown after admission is reported here, and the turn ended if the session still runs it.
 */
export function admitMessage(
  this: SessionManager,
  sessionId: string,
  message: string,
  attachments?: FileAttachment[],
  storedAttachments?: StoredAttachment[],
  options?: SendMessageOptions,
): Promise<AdmittedMessage> {
  return new Promise<AdmittedMessage>((resolve, reject) => {
    let admitted: { outcome: MessageAdmission; generation: number } | undefined
    const onAck = (messageId: string, outcome: MessageAdmission) => {
      if (admitted) return
      admitted = { outcome, generation: this.sessions.get(sessionId)?.processingGeneration ?? -1 }
      resolve({ messageId, outcome })
    }
    this.sendMessage(sessionId, message, attachments, storedAttachments, options, undefined, undefined, onAck)
      .then(() => {
        // e.g. a duplicate source-activation retry, dropped before it created a message
        if (!admitted) reject(new Error(`Message to session ${sessionId} was not admitted`))
      })
      .catch(err => {
        if (!admitted) {
          reject(err)
          return
        }
        const errorMessage = err instanceof Error ? err.message : String(err)
        sessionLog.error(`Admitted message failed for session ${sessionId}: ${errorMessage}`)
        const managed = this.sessions.get(sessionId)
        if (!managed) return
        showError.call(this, managed, errorMessage)
        if (admitted.outcome === 'started' && managed.isProcessing && managed.processingGeneration === admitted.generation) {
          this.onProcessingStopped(sessionId, 'error')
        }
      })
  })
}

/** Takes the session's next admission slot now, synchronously: a send reserved later waits for it. */
export function reserveAdmission(this: SessionManager, sessionId: string): AdmissionSlot {
  const ready = this.admissionTails.get(sessionId) ?? Promise.resolve()
  let release!: () => void
  const released = new Promise<void>(resolve => { release = resolve })
  // Settles only after the earlier slots too, so releasing a slot early can't let a later send
  // in ahead of them.
  const tail: Promise<void> = Promise.all([ready, released]).then(() => {
    if (this.admissionTails.get(sessionId) === tail) this.admissionTails.delete(sessionId)
  })
  this.admissionTails.set(sessionId, tail)
  return { ready, release }
}

/**
 * Marks a replay of the queue as due, synchronously: from now on a send to the idle session is
 * queued behind the queued messages (see sendAdmittedMessage) until the returned release runs,
 * when the replay has claimed the session or found nothing to replay. Release is idempotent.
 */
export function reserveQueueReplay(managed: ManagedSession): () => void {
  managed.pendingQueueReplays = (managed.pendingQueueReplays ?? 0) + 1
  let released = false
  return () => {
    if (released) return
    released = true
    managed.pendingQueueReplays = Math.max(0, (managed.pendingQueueReplays ?? 1) - 1)
  }
}

/** Runs a send in its slot once the slot is ready; the slot is released when the send ends, if not before. */
export async function sendInSlot(slot: AdmissionSlot, send: (endAdmission: () => void) => Promise<void>): Promise<void> {
  try {
    await slot.ready
    await send(slot.release)
  } finally {
    slot.release()
  }
}

/** Takes the message with this id out of the chat, with those that went to the agent as one with it: what they say together. */
function takeOutAgain(managed: ManagedSession, id: string): Message | undefined {
  const ids = managed.replayMergedIds?.get(id) ?? [id]
  managed.replayMergedIds?.delete(id)
  const taken = managed.messages.filter(m => ids.includes(m.id))
  managed.messages = managed.messages.filter(m => !ids.includes(m.id))
  return taken[0] && { ...taken[0], content: taken.map(m => m.content).join('\n\n') }
}

/** `sendMessage` once admitted; calls `endAdmission` as soon as the message is admitted. */
export async function sendAdmittedMessage(
  this: SessionManager,
  endAdmission: () => void,
  sessionId: string,
  message: string,
  attachments?: FileAttachment[],
  storedAttachments?: StoredAttachment[],
  options?: SendMessageOptions,
  existingMessageId?: string,
  _isAuthRetry?: boolean,
  onAck?: (messageId: string, outcome: MessageAdmission) => void,
  rpcContext?: { callerClientId?: string },
): Promise<void> {
  const managed = this.sessions.get(sessionId)
  if (!managed) {
    throw new Error(`Session ${sessionId} not found`)
  }
  // MCH-2: the chat is on the machine of its thread, which gets the message
  if (managed.farThread) {
    if (!this.farSender) throw new Error(FAR_SESSION_TAKES_NOTHING)
    const name = this.farSender(managed.farThread, { sessionId, message, attachments, storedAttachments, options })
    endAdmission()
    onAck?.(name, 'queued')
    return
  }
  this.setLastMessageClientId(sessionId, rpcContext?.callerClientId)
  await this.recoverMissingSessionConnection(sessionId)
  // ART-49: a message from the person other than an Ask to change ends the hold on a selected part
  if (!options?.hidden && !options?.sender && !existingMessageId && !_isAuthRetry) {
    releaseSelectionGuardUnless(sessionId, options?.artifactSelectionId)
  }
  // File hooks (E7-3): watch the project this session works in
  this.fileHookWatchers?.watchProjectRoot(managed.workspace.id, managed.workspace.rootPath, managed.workingDirectory)
  // Project MCP files (MCP-03) of the folder this session works in
  this.watchSessionProjectMcp(managed)

  // `/workflow-run <id> key="value"` starts a workflow instead of reaching the model.
  if (this.workflowCommandHandler && !options?.hidden && !existingMessageId && !_isAuthRetry && isWorkflowRunCommand(message)) {
    // A workflow runs as long as it takes: the next message does not wait for it
    endAdmission()
    await handleWorkflowRunMessage.call(this, managed, message.trim(), options, onAck)
    return
  }

  // `/agent-id [message]` (E9-7, KR-49): switch to that custom agent; the rest is the message for it
  if (!options?.hidden && !existingMessageId && !_isAuthRetry && /^\/[a-z0-9]/.test(message.trim())) {
    const agentCommand = parseSessionAgentCommand(managed, message)
    if (agentCommand) {
      this.setSessionAgent(sessionId, agentCommand.agentId)
      if (!agentCommand.rest && !attachments?.length) {
        sessionLog.info(`sendMessage: /${agentCommand.agentId} selected the agent; nothing to send`)
        return
      }
      message = agentCommand.rest || message
    }
  }

  // Source-activation auto-retry dedup (craft-agents-oss#804). When the server
  // has just scheduled or committed a "[<slug> activated]" retry, drop a matching
  // duplicate that arrives from a legacy renderer still running the client-side
  // auto_retry. The first matching caller wins (server timer or legacy RPC,
  // whichever arrives first), subsequent matching calls within the deadline drop.
  // The server's own retry may carry steered corrections, so a legacy renderer's plain copy no
  // longer equals it: it claims the slot directly (that copy is then dropped as a duplicate).
  const activationResend = managed.pendingActivationResend !== undefined && managed.pendingActivationResend === message
  if (activationResend) {
    managed.pendingActivationResend = undefined
    if (managed.autoRetryPending) managed.autoRetryPending.committed = true
  }
  if (!activationResend && claimAutoRetryPending(managed, message) === 'drop') {
    sessionLog.info(`sendMessage: dropped duplicate source-activation retry for ${sessionId}`)
    return
  }
  if (!activationResend && !_isAuthRetry) {
    managed.turnFromUser = !options?.hidden
    managed.turnReadByApp = options?.appReadsAnswer === true
  }
  // A message from the user hands back any browser session they took over (BRW-03): the agent's
  // waiting browser call goes on, and is told so. One that another member took stays theirs.
  if (!options?.hidden && !_isAuthRetry) {
    try {
      this.getBrowserPaneManagerForSession?.(sessionId)?.handBackBrowserForSession?.(sessionId, options?.sender ? undefined : options?.author?.id)
    } catch (error) {
      sessionLog.warn(`sendMessage: could not hand the browser back for ${sessionId}: ${error instanceof Error ? error.message : String(error)}`)
    }
    this.computerUseHost?.messageFrom?.(sessionId, options?.sender ? undefined : options?.author?.id)
    this.phoneToolHost?.messageFrom(sessionId, options?.sender ? undefined : options?.author?.id)
  }

  // Clear any pending plan execution state when a new user message is sent.
  // The explicit /compact turn immediately after "Accept & Compact" is the
  // one exception: that command is what transitions the pending record from
  // awaiting → ready. Any other message remains a safety valve that cancels it.
  const isCompactCommand = /^\/compact(\s|$)/i.test(message.trim())
  if (!isCompactCommand) {
    delete managed.pendingPlanExecution
    await clearStoredPendingPlanExecution(managed.workspace.rootPath, sessionId)
  }

  // Ensure messages are loaded before we try to add new ones
  await this.ensureMessagesLoaded(managed)
  const sentAs = options?.sentAs
  const already = sentAs && !existingMessageId && !_isAuthRetry ? managed.messages.find(m => m.sentAs === sentAs) : undefined
  if (already) {
    sessionLog.info(`sendMessage: ${sessionId} has ${sentAs} already`)
    endAdmission()
    onAck?.(already.id, already.isQueued ? 'queued' : 'steered')
    return
  }

  // CTL-13: the organisation's rules for what goes to a model. From here on the message is what they leave of it; one that was looked at before is not again.
  const messageId = existingMessageId ?? generateMessageId()
  const given = { message, attachments, storedAttachments, options }
  const looked = existingMessageId || _isAuthRetry || activationResend ? null : await lookAtMessage.call(this, managed, messageId, given, isGivenTo(options))
  if (looked) {
    ({ message, attachments, storedAttachments, options } = looked)
    if (looked.held) (managed.heldMessages ??= new Map()).set(messageId, looked.held)
    else dropGivenFiles(managed, given, looked)
  }

  // If currently processing, behavior depends on the connection's
  // `midStreamBehavior` (resolved via {@link resolveMidStreamBehavior},
  // `steer` unless somebody chose otherwise):
  //
  // - 'steer': try to deliver into the in-flight turn. Pi steers natively;
  //   Claude emulates via PreToolUse hook. While the agent isn't streaming
  //   the turn (its setup or end) the message is queued as in 'queue' (see
  //   shouldAttemptMidStreamSteer). If `redirect()` returns false anyway, the
  //   backend has already called forceAbort(Redirect) and we queue for replay.
  // - 'queue': hold the message untouched; the current turn keeps running
  //   to natural completion; replay as a new turn afterwards. NO call to
  //   `agent.redirect()`, NO forceAbort, NO interruption.
  //
  // Between turns, queued messages whose replay is due hold the session for them
  // (reserveQueueReplay): a message sent before the replay starts its turn is queued behind them,
  // with no turn to steer into. Not the replay itself, nor an auth retry of the running request.
  const behindQueuedMessages = !managed.isProcessing && !existingMessageId && !_isAuthRetry
    && (managed.pendingQueueReplays ?? 0) > 0
  if (managed.isProcessing || behindQueuedMessages) {
    if (existingMessageId && !_isAuthRetry) {
      // A replay checks for an idle session in its admission slot (processNextQueuedMessage), and
      // only a send holding the slot claims the session.
      throw new Error(`Replay of ${existingMessageId} found session ${sessionId} busy`)
    }
    // An auth retry may find that another message took the turn meanwhile: its own goes behind that one
    const again = existingMessageId ? takeOutAgain(managed, existingMessageId) : undefined
    const connection = resolveSessionConnection(managed.llmConnection, undefined)
    // Fallback to 'steer' when no connection is resolvable — preserves
    // today's exact behavior (call redirect, take whatever it returns).
    const configured = connection ? resolveMidStreamBehavior(connection) : 'steer'
    // Mid-turn messages (decision model, toggle `midTurnMessages`): a text message is recorded as
    // queued right away, like any queued message, and the model decides in the background whether
    // it corrects the running work and should be steered in (steerQueuedIfDecided). Recording
    // first keeps send order and leaves the queue the single source of truth.
    // One that a rule asks about waits for its own turn, which begins with the question
    // SHW-4: into a turn that answers a reader of the shared chat nothing is steered, since that turn may do less than whoever works here can ask for
    const waits = !!looked?.held || !!managed.turnReader
    const decideDelivery = !waits && canSteerTextPayload(attachments, storedAttachments, options) && this.decisionFeatureActive('midTurnMessages')
    const behavior = decideDelivery || waits ? 'queue' : configured

    // Create user message for UI
    const userMessage: Message = again ? { ...again, timestamp: this.monotonic() } : {
      id: messageId,
      role: 'user',
      content: message,
      timestamp: this.monotonic(),
      attachments: storedAttachments,
      badges: options?.badges,
      // Hidden system-generated messages reach the model but never render as a
      // transcript bubble (e.g. background-task-completion nudge).
      ...(options?.hidden ? { hidden: true } : {}),
      ...(options?.sender ? { sender: options.sender } : {}),
      ...(options?.hidden && options.shownAs ? { shownAs: options.shownAs } : {}),
      ...replyToOf(managed, options),
      ...(options?.author ? { author: options.author } : {}),
      ...(options?.outside ? { outside: options.outside } : {}),
      ...(options?.sentAs ? { sentAs: options.sentAs } : {}),
      ...saysUnderRules(looked),
    }
    managed.messages.push(userMessage)
    if (looked?.refusal) {
      sessionLog.info(`sendMessage: ${sessionId} refused, a rule for messages holds it back`)
      this.sendEvent({ type: 'user_message', sessionId, message: userMessage, status: 'accepted', optimisticMessageId: options?.optimisticMessageId }, managed.workspace.id)
      sayRefused.call(this, managed, looked.refusal)
      this.persistSession(managed)
      await this.flushSession(managed.id)
      endAdmission()
      onAck?.(userMessage.id, 'steered')
      return
    }
    noteMessagePersons(managed, userMessage, options)

    const agent = managed.agent
    // Redirect is text-only. Any semantic options/attachments use the normal
    // host queue, without aborting the current turn or dropping the payload.
    const textOnly = canSteerTextPayload(attachments, storedAttachments, options)
    // A manual compaction owns the turn: nothing consumes steers, so queue for
    // replay after `complete` instead of steering (OSS #1058). Not an interruption.
    const compactionInFlight = agent?.isCompactionInFlight?.() === true
    const attemptedSteer = !behindQueuedMessages && shouldAttemptMidStreamSteer(behavior, textOnly, agent)
    const steered = attemptedSteer && agent
      ? agent.redirect(message, steerMetadata(userMessage.id, options))
      : false
    const payload: ManagedSession['messageQueue'][number] = { message, attachments, storedAttachments, options, messageId: userMessage.id, optimisticMessageId: options?.optimisticMessageId }
    if (steered && agent?.takePendingSteers) {
      (managed.acceptedSteers ??= new Map()).set(userMessage.id, payload)
    }
    if (steered) {
      (managed.turnSteers ??= []).push(message)
      noteSteerAuthor(managed, options)
      this.personGitHost?.turnChanged(sessionId)
      this.ownSecretsHost?.turnChanged(sessionId)
      this.cloudSignInHost?.turnChanged(sessionId)
      // Part of the running turn, not a prompt: the turn's Undo stays with the prompt that started it
      userMessage.steered = true
      noteJoined(managed, userMessage.id)
    }
    sessionLog.info('mid-stream send', { sessionId, behavior, steered, textOnly, compactionInFlight, behindQueuedMessages, queueLengthBefore: managed.messageQueue.length })

    const delivery = resolveMidStreamDeliveryOutcome(attemptedSteer ? 'steer' : 'queue', steered)
    userMessage.isQueued = delivery.shouldQueue

    // Emit to UI — 'accepted' iff a steer succeeded; 'queued' otherwise
    // (covers both queue-direct and queue-after-abort paths).
    this.sendEvent({
      type: 'user_message',
      sessionId,
      message: userMessage,
      status: delivery.shouldQueue ? 'queued' : 'accepted',
      optimisticMessageId: options?.optimisticMessageId
    }, managed.workspace.id)
    // The agent's emoji reaction to the person's message (in the background). A steered message
    // goes into the running turn as it is, so it gets its reaction now; a queued one gets it when
    // its own turn's prompt has passed the hooks that may refuse it (#561, below).
    if (steered && !_isAuthRetry && !activationResend) void this.reactToPersonMessage(managed, userMessage, options?.optimisticMessageId)

    if (delivery.shouldQueue) {
      // Push for FIFO replay on next onProcessingStopped tick. Same shape
      // for both queue-direct (current turn still running) and
      // queue-after-abort (backend already aborted) — the replay path in
      // processNextQueuedMessage is identical.
      managed.messageQueue.push(payload)
      if (this.decisionFeatureActive('midTurnMessages')) payload.continuationCheck = this.markQueuedContinuation(managed, payload)
      if (decideDelivery) void this.steerQueuedIfDecided(managed, payload, userMessage, configured)
      // Only claim interruption when a steer attempt actually aborted the
      // in-flight turn. In 'queue' mode the current turn runs to natural
      // completion, so the replayed turn must NOT inject the "previous response
      // was interrupted" reminder (it would falsely tell the model its own
      // complete answer was cut off → confusion).
      if (delivery.wasInterrupted) managed.wasInterrupted = true
    }

    this.persistSession(managed)
    // Force a synchronous flush so the user message is genuinely on disk
    // before we tell the renderer "accepted" — `persistSession` only
    // enqueues with a 500ms debounce. (#616 reliability fix.)
    await this.flushSession(managed.id)
    endAdmission()
    onAck?.(userMessage.id, delivery.shouldQueue ? 'queued' : 'steered')
    return
  }

  // Add user message with stored attachments for persistence
  // Skip if existingMessageId is provided (message was already created when queued)
  let userMessage: Message
  if (existingMessageId) {
    // Find existing message (already added when queued)
    userMessage = managed.messages.find(m => m.id === existingMessageId)!
    if (!userMessage) {
      throw new Error(`Existing message ${existingMessageId} not found`)
    }
  } else {
    // Create new message
    userMessage = {
      id: messageId,
      role: 'user',
      content: message,
      timestamp: this.monotonic(),
      attachments: storedAttachments, // Include for persistence (has thumbnailBase64)
      badges: options?.badges,  // Include content badges (sources, skills with embedded icons)
      // Hidden system-generated messages reach the model but never render as a
      // transcript bubble (e.g. background-task-completion nudge).
      ...(options?.hidden ? { hidden: true } : {}),
      ...(options?.sender ? { sender: options.sender } : {}),
      ...(options?.hidden && options.shownAs ? { shownAs: options.shownAs } : {}),
      ...replyToOf(managed, options),
      ...(options?.author ? { author: options.author } : {}),
      ...(options?.outside ? { outside: options.outside } : {}),
      ...(options?.sentAs ? { sentAs: options.sentAs } : {}),
      ...saysUnderRules(looked),
    }
    managed.messages.push(userMessage)
    // With the message: the stop may come right after it is in the file
    if (!isCompactCommand) noteGiven(managed, [userMessage.id])
    noteMessagePersons(managed, userMessage, options)

    // Update lastMessageRole for badge display. Skip for hidden messages so the
    // session-list preview isn't briefly driven by an invisible system nudge.
    if (!options?.hidden) {
      managed.lastMessageRole = 'user'
    }

    // Persist + flush before announcing — the user message must be
    // genuinely on disk before we tell the renderer "accepted", and
    // `persistSession` is debounced (500ms). #616. The ack itself waits for the claim below.
    this.persistSession(managed)
    await this.flushSession(managed.id)

    // Emit user_message event so UI can confirm the optimistic message
    this.sendEvent({
      type: 'user_message',
      sessionId,
      message: userMessage,
      status: 'accepted',
      optimisticMessageId: options?.optimisticMessageId
    }, managed.workspace.id)

    // If this is the first user message and no title exists, set one immediately
    // AI generation will enhance it later, but we always have a title from the start
    // Automation sessions (triggeredBy set) already have a title and skip AI generation entirely
    const isFirstUserMessage = managed.messages.filter(m => m.role === 'user').length === 1
    // Smart titles: the first message was small talk; title this one if the name is still automatic.
    const titlesDeferredMessage = !isFirstUserMessage && !options?.hidden && managed.titleDeferred && managed.name === managed.autoTitle
    if ((isFirstUserMessage && !managed.name && !managed.triggeredBy) || titlesDeferredMessage) {
      managed.titleDeferred = false
      // Replace bracket mentions with their display labels (e.g. [skill:ws:commit] -> "Commit")
      // so titles show human-readable names instead of raw IDs
      const titleSource = withBadgeLabels(message, options?.badges)
      // Sanitize: strip any remaining bracket mentions, XML blocks, tags
      const sanitized = sanitizeForTitle(titleSource)
      const initialTitle = startOfTitle(sanitized)
      managed.name = initialTitle
      managed.autoTitle = initialTitle
      this.persistSession(managed)
      // Flush immediately so disk is authoritative before notifying renderer
      await this.flushSession(managed.id)
      this.sendEvent({
        type: 'title_generated',
        sessionId,
        title: initialTitle,
      }, managed.workspace.id)

      // Generate AI title asynchronously using agent's SDK
      // (waits briefly for agent creation if needed). No model hears of a message that a rule refuses: the next one names the chat
      if (looked?.refusal) managed.titleDeferred = true
      else void this.generateTitleUnlessSmallTalk(managed, message)
    }
  }

  if (looked?.refusal) {
    sessionLog.info(`sendMessage: ${sessionId} refused, a rule for messages holds it back`)
    endAdmission()
    onAck?.(userMessage.id, 'started')
    await refuseTurn.call(this, managed, looked.refusal, translated('chat.hidden.refusedTitle', 'Not sent to a model'), 'message_rules')
    return
  }

  // Evaluate auto-label rules against the user message (common path for both
  // fresh and queued messages). Regex rules run synchronously here; semantic
  // rules (decision model) run fire-and-forget so they never delay the turn,
  // and merge their matches when they arrive.
  // Hidden messages (auto-retries, system nudges) are not user-authored: they label nothing.
  if (!options?.hidden) {
    try {
      const labelTree = listLabels(managed.workspace.rootPath)
      this.applyAutoLabelMatches(managed, evaluateAutoLabels(message, labelTree, managed.labels ?? []), labelTree)
      void this.applySemanticAutoLabels(managed, message, labelTree)
    } catch (e) {
      sessionLog.warn(`Auto-label evaluation failed for session ${sessionId}:`, e)
    }
  }

  // Project cost limit (PRJ-10): once the project's spend reaches it, no new turn starts. A
  // turn already running finishes (its re-sends after a source activation or an auth retry
  // are part of it), and the message stays in the transcript with the reason after it.
  if (managed.projectId && !_isAuthRetry && !activationResend) {
    const refusal = await costLimitRefusal(this.sessions.values(), managed.workspace, managed.projectId)
    if (refusal) {
      sessionLog.info(`sendMessage: ${sessionId} refused, its project reached its cost limit`)
      // Taken in and answered at once: the caller's ack, and the next send can go
      endAdmission()
      onAck?.(userMessage.id, 'started')
      await refuseTurn.call(this, managed, refusal, translated('projectUsage.refusedTitle', 'Project cost limit reached'))
      return
    }
  }

  // The chat's own limit: the same, for a chat that somebody gave one
  if (!_isAuthRetry && !activationResend) {
    const refusal = chatCostRefusal(managed)
    if (refusal) {
      sessionLog.info(`sendMessage: ${sessionId} refused, it reached its own cost limit`)
      endAdmission()
      onAck?.(userMessage.id, 'started')
      await refuseTurn.call(this, managed, refusal, translated('chat.costLimit.refusedTitle', 'Limit reached'))
      return
    }
  }

  // A budget in money at its end (CTL-1): the turn waits for the next one
  if (!_isAuthRetry && !activationResend) {
    const sentIds = existingMessageId ? managed.replayMergedIds?.get(existingMessageId) ?? [existingMessageId] : [userMessage.id]
    const sent = managed.messages.filter(({ id }) => sentIds.includes(id))
    const end = await budgetEndBefore(managed, sent)
    if (!end && sendWithUnread(this, managed, userMessage, { message, attachments, storedAttachments, options, messageId: userMessage.id, optimisticMessageId: options?.optimisticMessageId })) {
      endAdmission()
      onAck?.(userMessage.id, 'started')
      return
    }
    if (end) {
      sessionLog.info(`sendMessage: ${sessionId} refused, a budget is used up`)
      endAdmission()
      onAck?.(userMessage.id, 'started')
      await refuseAtBudget.call(this, managed, sent, options, end)
      return
    }
  }

  // `/init`, `/review` and `/security-review` work on the chat's project: without a folder the
  // agent went looking for one elsewhere, so they say what to do instead (MSH-08)
  if (!options?.hidden && !_isAuthRetry && !activationResend && message.trim().startsWith('/')) {
    const projectRoot = resolveNexgileProjectRoot({ workspaceRootPath: managed.workspace.rootPath, workingDirectory: managed.workingDirectory })
    const refusal = promptCommandWithoutFolder(message, projectRoot !== resolve(managed.workspace.rootPath), name => !!resolveCommandFileMessage(managed, name))
    if (refusal) {
      sessionLog.info(`sendMessage: ${sessionId} refused ${message.trim().split(/\s/)[0]}, the chat has no project folder`)
      // Taken in and answered at once: the caller's ack, and the next send can go
      endAdmission()
      onAck?.(userMessage.id, 'started')
      await refuseTurn.call(this, managed, refusal, translated('chat.promptCommand.noFolderTitle', 'No project folder'))
      return
    }
  }

  // `/computer-use <task>` (slash-commands/computer-use-command.ts) turns computer use on for this chat
  // before its turn builds the tool list, or says why it cannot work here (this computer, or a mode
  // that runs no commands); `/computer-use off` turns it off for the chat. Settings stay as they are.
  if (!options?.hidden && !_isAuthRetry && !activationResend && parseSlashCommandText(message)?.name.toLowerCase() === 'computer-use') {
    const command = parseComputerUseCommandArgs(parseSlashCommandText(message)!.args)
    const refusal = command.off ? null : await this.computerUseCommandRefusal(managed)
    if (refusal) {
      sessionLog.info(`sendMessage: ${sessionId} refused /computer-use: ${refusal.text}`)
      // Taken in and answered at once: the caller's ack, and the next send can go
      endAdmission()
      onAck?.(userMessage.id, 'started')
      await refuseTurn.call(this, managed, refusal.text, refusal.title)
      return
    }
    await this.setComputerUseForChat(managed, !command.off)
  }

  managed.lastMessageAt = Date.now()
  if (existingMessageId && !isCompactCommand) noteGiven(managed, managed.replayMergedIds?.get(existingMessageId) ?? [existingMessageId])
  this.setProcessing(managed, true)
  managed.streamingText = ''
  managed.streamingTurnId = undefined
  managed.interruptedText = undefined
  managed.processingGeneration++
  // A Stop from now on (not a stale stopRequested flag) keeps this turn from starting.
  const turnStopEpoch = managed.stopEpoch ?? 0
  // The turn has claimed the session: a later send now sees it busy and is queued or steered.
  // Acking only here means a caller resolved by the ack never finds the session idle.
  endAdmission()
  onAck?.(userMessage.id, 'started')
  managed.turnStartFinalMessageId = this.getLastFinalAssistantMessageId(managed.messages)
  // A new turn: an auto-retry of this one already carries the earlier turn's steers.
  managed.turnSteers = []
  // Checkpoint for this prompt (KR-107/108): edit tools snapshot files into it before they run.
  await this.beginTurnCheckpoint(managed, userMessage, !!options?.hidden)

  // Reset auth retry flag for this new message (allows one retry per message)
  // IMPORTANT: Skip reset if this is an auth retry call - the flag is already true
  // and resetting it would allow infinite retry loops
  // Note: authRetryInProgress is NOT reset here - it's managed by the retry logic
  if (!_isAuthRetry) {
    managed.authRetryAttempted = false
  }

  const replayedIds = existingMessageId ? managed.replayMergedIds?.get(existingMessageId) : undefined
  if (existingMessageId) managed.replayMergedIds?.delete(existingMessageId)
  const sentMessageIds = replayedIds ?? [userMessage.id]
  // CTL-13: what a rule asks about in these messages goes on as it was given, or it stays hidden
  if (!_isAuthRetry && !activationResend) ({ message, attachments, storedAttachments, options } = await askAboutMessages.call(this, managed, sentMessageIds, { message, attachments, storedAttachments, options }, () => (managed.stopEpoch ?? 0) !== turnStopEpoch))

  // One that waited while the runner started again comes from its chat, which only keeps how its files are shown
  attachments ??= filesOf(storedAttachments)

  // Store message/attachments for potential retry after auth refresh
  // (SDK subprocess caches token at startup, so if it expires mid-session,
  // we need to recreate the agent and retry the message)
  managed.lastSentMessage = message
  managed.lastSentAttachments = attachments
  managed.lastSentStoredAttachments = storedAttachments
  managed.lastSentOptions = options
  managed.lastSentMessageIds = sentMessageIds
  // A retry goes on with the same request, whoever wrote it
  if (!_isAuthRetry && !activationResend) noteTurnAuthors(managed, sentMessageIds, options)

  // Capture the generation to detect if a new request supersedes this one.
  // This prevents the finally block from clobbering state when a follow-up message arrives.
  const myGeneration = managed.processingGeneration

  // Custom slash commands (MSH-10): a command file's `/name` runs its expanded body (after
  // switching to its `mode`); `/mcp__<source>__<prompt>` runs an MCP prompt once the agent and its
  // sources are up (below). Built-in commands keep their names; command files win over skills.
  let commandFileMessage: string | undefined
  // SKL-07: the command's `!` commands, run once the agent is set up (their output takes their place)
  let commandShellPlan: CommandShellPlan | undefined
  let mcpPromptRequest: ReturnType<typeof parseMcpPromptCommand> = null
  if (!options?.hidden && !isCompactCommand && message.trim().startsWith('/')) {
    mcpPromptRequest = parseMcpPromptCommand(message)
    const parsed = mcpPromptRequest ? null : parseSlashCommandText(message)
    const commandFile = parsed ? resolveCommandFileMessage(managed, parsed.name) : null
    if (commandFile && parsed) {
      if (commandFile.mode) {
        try {
          // The mode's profile (MSH-04) is in place before the agent is set up for this message
          await this.setSessionMode(sessionId, commandFile.mode)
        } catch (e) {
          sessionLog.warn(`/${commandFile.name}: cannot switch to mode "${commandFile.mode}":`, e)
        }
      }
      const planned = planCommandFileMessage(commandFile, parsed.args, { projectRoot: commandProjectRoot(managed.workspace.rootPath, managed.workingDirectory) })
      commandFileMessage = planned.message
      commandShellPlan = planned.plan
      sessionLog.info(`sendMessage: /${commandFile.name} (command file ${commandFile.displayPath})`)
    }
  }
  const customSlash = !!commandFileMessage || !!mcpPromptRequest

  // Installed plugins (#62): `/plugin:command` runs the command's prompt, `/skill` mentions the
  // skill, and plugins whose keyword the message mentions activate for this turn.
  let pluginPlan: PluginTurnPlan | null = null
  if (!options?.hidden && !isCompactCommand) {
    try {
      pluginPlan = forChat(managed.id, () => planPluginTurn(managed.workspace.rootPath, message, managed.workingDirectory, { isSkillAllowed: skillCheckForSession(managed), resolveInvocation: !customSlash }))
      if (pluginPlan.activated.length > 0) {
        sessionLog.info(`Plugins active for this turn: ${pluginPlan.activated.map(a => a.keyword ? `${a.pluginName} ("${a.keyword}")` : a.pluginName).join(', ')}`)
      }
    } catch (e) {
      sessionLog.warn(`Failed to plan plugins for session ${sessionId}:`, e)
    }
  }
  // `/steering-name` adds that steering file to the turn; `/context-gatherer` and
  // `/general-task-execution` hand the request to a sub-agent (E8-6). Plugin commands and skills
  // win, but none can take a reserved name (`/review`, `/btw`…).
  let builtinSlash: BuiltinSlashResolution | null = null
  let builtinAgentMessage: string | undefined
  if (!options?.hidden && !isCompactCommand && !customSlash && !pluginPlan?.invocation && message.trim().startsWith('/')) {
    try {
      const projectRoot = resolveNexgileProjectRoot({ workspaceRootPath: managed.workspace.rootPath, workingDirectory: managed.workingDirectory })
      builtinSlash = resolveBuiltinSlashCommand(message, loadEffectiveSteeringFiles({ projectRoot }).map(file => file.name))
      if (builtinSlash) sessionLog.info(`sendMessage: /${builtinSlash.kind === 'steering' ? builtinSlash.name : builtinSlash.kind === 'prompt' ? builtinSlash.command : builtinSlash.command.id} (${builtinSlash.kind})`)
      // `/init`, `/review`, `/security-review`, `/create-skill` (MSH-08) and `/batch` (MSH-09): the
      // command's prompt, plus where skills and plans go and the change set `/review` reads
      if (builtinSlash?.kind === 'prompt') {
        builtinAgentMessage = await expandPromptCommand(builtinSlash.command, builtinSlash.args, {
          sessionId: managed.id,
          projectRoot,
          hasProjectFolder: projectRoot !== resolve(managed.workspace.rootPath),
          plansDir: getSessionPlansPath(managed.workspace.rootPath, managed.id),
          permissionMode: managed.permissionMode,
        })
      } else {
        builtinAgentMessage = builtinSlash?.agentMessage
      }
    } catch (e) {
      sessionLog.warn(`Failed to resolve a / command for session ${sessionId}:`, e)
    }
  }
  // Project tools (PRJ-08): skills switched off for the session's project are not run
  const isSkillOn = skillCheckForSession(managed)
  const turnSkillSlugs = [...(options?.skillSlugs ?? []), ...(pluginPlan?.skillSlugs ?? [])].filter(isSkillOn)

  // Pre-enable sources required by invoked skills (Issue #249) and by active plugins (#62).
  // This eliminates the two-turn penalty where the agent discovers missing sources at runtime.
  // Uses targeted loadSkillBySlug() instead of loadAllSkills() to avoid O(N) filesystem scans.
  if (turnSkillSlugs.length || pluginPlan?.sourceSlugs.length) {
    try {
      const workspaceRoot = managed.workspace.rootPath

      const requiredSources = new Set<string>(pluginPlan?.sourceSlugs ?? [])
      for (const slug of turnSkillSlugs) {
        const skill = forChat(managed.id, () => loadSkillBySlug(workspaceRoot, slug, managed.workingDirectory))
        if (skill?.metadata.requiredSources) {
          for (const src of skill.metadata.requiredSources) {
            requiredSources.add(src)
          }
        }
      }

      if (requiredSources.size > 0) {
        const currentSlugs = new Set(managed.enabledSourceSlugs || [])
        const toEnable: string[] = []
        const skipped: string[] = []
        // Not sources switched off for the session's project (PRJ-08)
        const candidateSlugs = sourceSlugsOnForSession(managed, Array.from(requiredSources))
        const loadedSources = sourcesForSession(managed, getSourcesBySlugs(workspaceRoot, candidateSlugs))
        const usableSources = new Set(
          loadedSources
            .filter(isSourceUsable)
            .map(source => source.config.slug)
        )

        for (const srcSlug of candidateSlugs) {
          if (currentSlugs.has(srcSlug)) continue
          if (usableSources.has(srcSlug)) {
            toEnable.push(srcSlug)
          } else {
            skipped.push(srcSlug)
          }
        }

        if (skipped.length > 0) {
          sessionLog.warn(`Skill requires sources that are not usable (missing or unauthenticated): ${skipped.join(', ')}`)
        }

        if (toEnable.length > 0) {
          managed.enabledSourceSlugs = [...(managed.enabledSourceSlugs || []), ...toEnable]
          sessionLog.info(`Pre-enabled sources for skill invocation: ${toEnable.join(', ')}`)
          this.persistSession(managed)
          this.sendEvent({
            type: 'sources_changed',
            sessionId,
            enabledSourceSlugs: managed.enabledSourceSlugs,
          }, managed.workspace.id)
        }
      }
    } catch (e) {
      sessionLog.warn(`Failed to pre-enable skill sources for session ${sessionId}:`, e)
    }
  }

  // Decision-model checks for this turn run while the agent is set up below.
  const preTurnDecisions = this.startPreTurnDecisions(managed, message, options, { activationResend, authRetry: _isAuthRetry, attachments })
  // Smart intent detection: a question is answered without changes (applied when the turn starts).
  const turnIntent = detectTurnIntent(managed, message, options, { retry: activationResend || _isAuthRetry })
  // "Auto" model choice: rate the turn and pick the model meanwhile too (null when the session has a fixed model).
  const autoModelRoute = this.startAutoModelRoute(managed, message, options, { activationResend, authRetry: _isAuthRetry, attachments }, preTurnDecisions)

  // Start perf span for entire sendMessage flow
  const sendSpan = perf.span('session.sendMessage', { sessionId })

  const workspaceRootPath = managed.workspace.rootPath

  try {
    // A failure here (a backend that can't start, a source build) ends the turn like any turn
    // error below: otherwise the session stayed processing and its queued messages never ran.
    await bringBackThreadFolder(managed)
    const agent = await this.setUpTurnAgent(managed, sendSpan)
    // `/mcp__<source>__<prompt> args` (MSH-10): the pool is connected now
    let mcpPromptMessage: string | undefined
    if (mcpPromptRequest) {
      const result = await runMcpPrompt(managed, mcpPromptRequest.sourceSlug, mcpPromptRequest.promptName, mcpPromptRequest.args)
      mcpPromptMessage = result.ok ? result.message : mcpPromptFailureMessage(mcpPromptRequest.sourceSlug, mcpPromptRequest.promptName, result.error)
      sessionLog.info(`sendMessage: MCP prompt ${mcpPromptRequest.sourceSlug}/${mcpPromptRequest.promptName}${result.ok ? '' : ` failed: ${result.error}`}`)
    }

    sessionLog.info('Starting chat for session:', sessionId)
    sessionLog.info('Workspace:', JSON.stringify(managed.workspace, null, 2))
    // The length only: a log line never holds the person's words (RUN-12's content policy, also for the desktop's log)
    sessionLog.info('Message:', `${message.length} characters`)
    sessionLog.info('Agent model:', agent.getModel())
    sessionLog.info('process.cwd():', process.cwd())

    // Process the message through the agent
    sessionLog.info('Calling agent.chat()...')
    if (attachments?.length) {
      sessionLog.info('Attachments:', attachments.length)
    }

    // Skills mentioned via @mentions are resolved by the UI layer (extractBadges
    // in mentions.ts), which injects fully-qualified names in the rawText.
    // No transformation needed here.

    // Ensure main process reads tool metadata from the correct session directory.
    // This must be set before each chat() call since multiple sessions share the process.
    const chatSessionDir = getSessionStoragePath(workspaceRootPath, sessionId)
    toolMetadataStore.setSessionDir(chatSessionDir)

    // Transient guidance for this turn (interruption notice, decision-model suggestion) travels
    // as `turnContext`: the model sees it after the message, in <system-reminder> tags, but it
    // is not part of the stored message nor of the resend after a source activation.
    const turnContext: string[] = []
    // The profile's error limit (PRV-04) counts failed tool calls of this request only
    managed.consecutiveToolErrors = 0
    managed.turnMistakes = undefined
    // A /compact turn takes no turn context, so the notice waits for the next real turn.
    if (managed.wasInterrupted && !isCompactCommand) {
      turnContext.push('<system-reminder>The previous assistant response was interrupted by the user and may be incomplete. Do not repeat or continue the interrupted response unless asked. Focus on the new message above.</system-reminder>')
      managed.wasInterrupted = false
    }
    if (managed.turnCutOff && !isCompactCommand) {
      turnContext.push(`<system-reminder>${unfinishedTurnReminder(managed.turnCutOff)}</system-reminder>`)
      managed.turnCutOff = undefined
    }
    const missedNote = isCompactCommand ? null : missedMessagesNote(managed, sentMessageIds)
    if (missedNote) turnContext.push(missedNote)
    const notShown = isCompactCommand ? null : leftOutNote(managed)
    if (notShown) turnContext.push(notShown)
    if (!isCompactCommand) {
      // The agent changed mid-conversation: its instructions travel with this turn (the system
      // prompt is pinned per session)
      if (managed.pendingAgentSwitch) {
        turnContext.push(getAgentSwitchNotice(managed.agentId, { workspaceRootPath, workingDirectory: managed.workingDirectory }))
        managed.pendingAgentSwitch = false
      }
      // The mode changed mid-conversation (MSH-01): its role and instructions travel with this turn
      if (managed.pendingModeSwitch) {
        turnContext.push(getSessionModeSwitchNotice(managed.modeSlug, {
          workspaceRootPath,
          workingDirectory: managed.workingDirectory,
          // The mode's "Check UI changes in the browser" section (BRW-15)
          browser: currentSessionBrowserContext(managed.codingMode ? 'coding' : undefined, managed.agent?.modelSeesImages?.() ?? true),
        }))
        managed.pendingModeSwitch = false
      }
      // Spec agent: the first message is the spec request (creates the spec folder)
      const specRequest = this.prepareSpecRequest(managed, message, options)
      if (specRequest) turnContext.push(specRequest)
      // A reply typed while a plan_exit plan waits answers it: keep planning (Coding Agent free text)
      const planReply = answerPlanWithReply.call(this, managed, options)
      if (planReply) turnContext.push(planReply)
    }

    const messageBackendContext = forChat(managed.id, () => resolveBackendContext({
      sessionConnectionSlug: managed.llmConnection,
      workspaceDefaultConnectionSlug: loadWorkspaceConfig(workspaceRootPath)?.defaults?.defaultLlmConnection,
      managedModel: managed.model,
    }))
    // Auto: the turn runs on the model picked for it (the agent's model is set just before chat).
    const modelRoute = autoModelRoute ? await autoModelRoute : null
    if (modelRoute) messageBackendContext.resolvedModel = modelRoute.model
    const modelInputAttachments = filterAttachmentsForModelInput(
      await withContent(attachments),
      messageBackendContext.connection,
      messageBackendContext.resolvedModel,
    )
    if (modelInputAttachments.omittedImages.length > 0) {
      const omittedNames = modelInputAttachments.omittedImages.map(a => a.name).join(', ')
      sessionLog.info(`Omitting ${modelInputAttachments.omittedImages.length} image attachment(s) from model input for ${messageBackendContext.resolvedModel}: ${omittedNames}`)
      showWarning.call(this, managed, `Image attachment${modelInputAttachments.omittedImages.length === 1 ? '' : 's'} not sent because image input is disabled for ${messageBackendContext.resolvedModel}.`)
    }

    const { thinkingOverride, suggestionHint } = preTurnDecisions ? await preTurnDecisions : { thinkingOverride: null, suggestionHint: null }
    // Stopped, superseded or deleted while the agent was set up or the pre-turn checks ran: do not
    // start the turn.
    const stoppedMeanwhile = (managed.stopEpoch ?? 0) !== turnStopEpoch
    const superseded = managed.processingGeneration !== myGeneration
    const deleted = this.sessions.get(sessionId) !== managed
    if (stoppedMeanwhile || superseded || deleted) {
      sessionLog.info(`Turn for session ${sessionId} not started: ${deleted ? 'deleted' : superseded ? 'superseded' : 'stopped'} before it began`)
      sendSpan.mark('chat.not_started')
      if (deleted) return  // the finally block below cleans up
      sendSpan.end()
      if (!superseded) this.onProcessingStopped(sessionId, 'interrupted')
      return
    }
    if (suggestionHint) turnContext.push(suggestionHint)
    // Background sub-task results that reached this chat while it was stopped (Coding Agent G3)
    const backgroundInbox = isCompactCommand ? undefined : takeBackgroundInbox(managed.id)
    if (backgroundInbox) turnContext.push(backgroundInbox)
    // An Agent Team's member: its AGENT TEAM section, the roster and shared list, and its unread mail
    const teamContext = isCompactCommand ? undefined : takeTeamTurnContext(managed.id)
    if (teamContext) turnContext.push(teamContext)
    const intentReminder = isCompactCommand ? null : applyTurnIntent(this, managed, userMessage, turnIntent, options?.optimisticMessageId)
    if (intentReminder) turnContext.push(intentReminder)
    const turnNote = isCompactCommand ? '' : options?.turnNote?.trim()
    if (turnNote) turnContext.push(turnNote)
    if (!isCompactCommand && messageRulesOf(sessionId)?.hides(sessionId)) turnContext.push(ABOUT_SIGNS)
    const outsideNote = outsideNoteOf(options)
    if (outsideNote) turnContext.push(`<system-reminder>${outsideNote}</system-reminder>`)
    // The person's emoji reactions since their previous message: feedback for the agent
    const reactionsNote = isCompactCommand ? null : personReactionsTurnNote(managed, userMessage)
    if (reactionsNote) turnContext.push(reactionsNote)
    // A reply to an earlier message: which message (or part) the person answers
    const replyNote = isCompactCommand ? null : replyTurnNote(userMessage.replyTo, { followUps: /^\*\*Follow-ups\*\*$/m.test(userMessage.content) })
    if (replyNote) turnContext.push(replyNote)
    // The artifact open beside the chat (ART-22): "make this shorter" applies to it
    const openArtifactNote = isCompactCommand ? null : openArtifactTurnNote(options?.openArtifact)
    if (openArtifactNote) turnContext.push(openArtifactNote)
    // A "Make something new" tile's Start (ART-29): read the type's guide, then make one
    const quickstartNote = isCompactCommand ? null : artifactQuickstartTurnNote(options?.artifactType, { template: options?.artifactTemplate, style: options?.artifactStyle })
    if (quickstartNote) turnContext.push(quickstartNote)
    if (modelRoute) this.applyTurnModelRoute(managed, agent, userMessage, modelRoute, options?.optimisticMessageId)
    if (pluginPlan) turnContext.push(...pluginPlan.buildContext(managed.enabledSourceSlugs ?? []))
    // A /compact turn takes no context: text around it would become compaction instructions (a
    // task's spec then goes with the next turn).
    const sessionContext = isCompactCommand ? null : this.takeTaskSessionContext(managed, _isAuthRetry)
    const specsNote = isCompactCommand ? null : await this.takeCoworkSpecsNote(managed, _isAuthRetry)
    if (specsNote) turnContext.push(specsNote)
    const printedNote = isCompactCommand ? null : printedAnswerNote(managed)
    if (printedNote) turnContext.push(printedNote)
    const gitNote = isCompactCommand ? null : turnGitNote(managed)
    if (gitNote) turnContext.push(gitNote)
    const cloudNote = isCompactCommand ? null : turnCloudNote(managed)
    if (cloudNote) turnContext.push(cloudNote)
    const secretsNote = isCompactCommand ? null : turnSecretsNote(managed)
    if (secretsNote) turnContext.push(secretsNote)
    const signInsNote = isCompactCommand ? null : turnSignInsNote(managed)
    if (signInsNote) turnContext.push(signInsNote)
    // The first page of the repository's wiki, once in a chat (WIS-3)
    const wikiNote = isCompactCommand ? null : await this.takeRepositoryWikiNote(managed, _isAuthRetry)
    if (wikiNote) turnContext.push(wikiNote)
    // The agent's emoji reaction to the person's messages this turn takes (in the background), once
    // its prompt has passed the hooks that may refuse it: a prompt a hook refused reaches no model,
    // not even the one picking the emoji (#561). Not again for a resend of the same turn.
    const reactTo = _isAuthRetry || activationResend || isCompactCommand
      ? []
      : sentMessageIds.map(id => managed.messages.find(m => m.id === id)).filter((m): m is Message => !!m && wantsAgentReactionTo(managed, m))
    const onPromptAccepted = reactTo.length > 0
      ? () => {
          for (const m of reactTo) void this.reactToPersonMessage(managed, m, m === userMessage ? options?.optimisticMessageId : undefined)
        }
      : undefined
    // From here on a stop keeps the message from nobody
    const heard = (said: boolean) => {
      managed.modelAwaited?.()
      if (managed.processingGeneration === myGeneration && noteHeard(managed, said)) this.persistSession(managed)
    }
    const chatOptions: ChatOptions = {
      ...(thinkingOverride ? { thinkingOverride } : {}),
      ...(sessionContext ? { sessionContext } : {}),
      ...(turnContext.length > 0 && !isCompactCommand ? { turnContext: turnContext.join('\n\n') } : {}),
      ...(onPromptAccepted ? { onPromptAccepted } : {}),
      ...(isCompactCommand ? {} : { onPromptHeard: () => heard(true) }),
      ...(options?.goesOnWithOwnTurn ? { goesOnWithOwnTurn: true } : {}),
    }

    if (commandShellPlan && agent.expandCommandShell) {
      try {
        commandFileMessage = await agent.expandCommandShell(commandShellPlan)
      } catch (e) {
        sessionLog.warn('sendMessage: the command file\'s commands could not run:', e)
      }
    }

    sendSpan.mark('chat.starting')
    agentTelemetry().turnStarted(telemetryContext(managed), message, { attachments: attachments?.length ?? 0, hidden: options?.hidden })
    const chatIterator = agent.chat(commandFileMessage ?? mcpPromptMessage ?? pluginPlan?.agentMessage ?? builtinAgentMessage ?? message, modelInputAttachments.attachments, Object.keys(chatOptions).length > 0 ? chatOptions : undefined)
    sessionLog.info('Got chat iterator, starting iteration...')

    for await (const event of chatIterator) {
      // Handoff may start a new turn before the old SDK iterator settles.
      // Pending steers were transferred synchronously at the handoff boundary;
      // trailing old events must not complete or mutate the replacement turn.
      if (managed.processingGeneration !== myGeneration) {
        sendSpan.mark('chat.superseded')
        sendSpan.end()
        return
      }
      if (showsHeard(event)) heard(false)
      // Log events (skip noisy text_delta)
      if (event.type !== 'text_delta') {
        if (event.type === 'tool_start') {
          sessionLog.info(`tool_start: ${event.toolName} (${event.toolUseId})`)
        } else if (event.type === 'tool_result') {
          sessionLog.info(`tool_result: ${event.toolUseId} isError=${event.isError}`)
        } else {
          sessionLog.info('Got event:', event.type)
        }
      }

      // Process the event first
      await this.processEvent(managed, event)
      // The same while the event was worked through: counting the cost of a refused attempt takes a moment, and the
      // second attempt has the chat by then. This one must not end it: the outcome of the second would be thrown away.
      if (managed.processingGeneration !== myGeneration) {
        sendSpan.mark('chat.superseded')
        sendSpan.end()
        return
      }

      // Fallback: Capture SDK session ID if the onSdkSessionIdUpdate callback didn't fire.
      // Primary capture happens in getOrCreateAgent() via onSdkSessionIdUpdate callback,
      // which immediately flushes to disk. This fallback handles edge cases where the
      // callback might not fire (e.g., SDK version mismatch, callback not supported).
      if (!managed.sdkSessionId) {
        const sdkId = agent.getSessionId()
        if (sdkId) {
          managed.sdkSessionId = sdkId
          sessionLog.info(`Captured SDK session ID via fallback: ${sdkId}`)
          // Also flush here since we're in fallback mode
          this.persistSession(managed)
          sessionPersistenceQueue.flush(managed.id)
        }
      }

      // Handle complete event - SDK always sends this (even after interrupt)
      // This is the central place where processing ends
      if (event.type === 'complete') {
        // Skip normal completion handling if auth retry is in progress
        // The retry will handle its own completion
        if (managed.authRetryInProgress) {
          sessionLog.info('Chat completed but auth retry is in progress, skipping normal completion handling')
          sendSpan.mark('chat.complete.auth_retry_pending')
          sendSpan.end()
          return  // Exit function - retry will handle completion
        }

        // Auth/plan handoff paths already stopped processing and emitted a complete
        // event to the renderer. Ignore the backend's trailing complete to avoid
        // double cleanup and duplicate UI completion events.
        if (!managed.isProcessing) {
          sessionLog.info('Chat completed after explicit handoff/stop; skipping normal completion handling')
          sendSpan.mark('chat.complete.already_stopped')
          sendSpan.end()
          return
        }

        sessionLog.info('Chat completed via complete event')

        // Check if we got an assistant response in this turn
        // If not, the SDK may have hit context limits or other issues
        const lastAssistantMsg = [...managed.messages].reverse().find(m =>
          m.role === 'assistant' && !m.isIntermediate
        )
        const lastUserMsg = [...managed.messages].reverse().find(m => m.role === 'user')

        // If the last user message is newer than any assistant response, we got no reply
        // This can happen due to context overflow or API issues
        if (lastUserMsg && (!lastAssistantMsg || lastUserMsg.timestamp > lastAssistantMsg.timestamp)) {
          sessionLog.warn(`Session ${sessionId} completed without assistant response - possible context overflow or API issue`)

          // Check if there's a captured API error that explains the silent failure.
          // Pass explicit session path to avoid reading from the wrong session
          // (_sessionDir singleton can be clobbered by concurrent sessions).
          const sessionErrorPath = getSessionStoragePath(managed.workspace.rootPath, managed.id)
          const apiError = getLastApiError(sessionErrorPath)

          if (apiError && apiError.status === 400) {
            const isImageError = apiError.message?.includes('image exceeds')

            const errorMessage: Message = {
              id: generateMessageId(),
              role: 'error',
              content: isImageError
                ? `Image Too Large: ${apiError.message}`
                : `Request Error: ${apiError.message}`,
              timestamp: this.monotonic(),
              errorCode: isImageError ? 'image_too_large' : 'invalid_request',
              errorTitle: isImageError ? 'Image Too Large' : 'Invalid Request',
              errorDetails: isImageError
                ? ['An image in the conversation exceeds the 5 MB API limit.',
                   'This session cannot recover — the image is embedded in the history.',
                   'Please start a new session to continue.']
                : [apiError.message],
              errorCanRetry: false,
            }
            managed.messages.push(errorMessage)
            this.sendEvent({
              type: 'typed_error',
              sessionId,
              error: {
                code: isImageError ? 'image_too_large' as const : 'invalid_request' as const,
                title: errorMessage.errorTitle!,
                message: apiError.message,
                actions: [],
                canRetry: false,
                details: errorMessage.errorDetails,
              },
            }, managed.workspace.id)
          }
        }

        sendSpan.mark('chat.complete')
        sendSpan.end()
        // The backend also ends a turn the user stopped with `complete`. Reporting that as a
        // completion marked a stopped task step done with no output (found 2026-10-11).
        const stoppedDuringTurn = (managed.stopEpoch ?? 0) !== turnStopEpoch
        // ART-62 (#304): a turn that ended on an error (the provider failed after its retries, or
        // answered nothing) with no reply after the person's message failed: the project's
        // coordinator says so with Retry, a thread reports Failed and tries again, instead of a
        // silent "finished" with nothing in it.
        const noReply = !!lastUserMsg && (!lastAssistantMsg || lastUserMsg.timestamp > lastAssistantMsg.timestamp)
        const endedOnError = noReply && managed.messages.some(m => m.role === 'error' && m.timestamp > lastUserMsg!.timestamp)
        this.onProcessingStopped(sessionId, stoppedDuringTurn ? 'interrupted' : endedOnError ? 'error' : 'complete')
        return  // Exit function, skip finally block (onProcessingStopped handles cleanup)
      }

      // NOTE: We no longer break early on !isProcessing or stopRequested.
      // After soft interrupt (forceAbort), the backend sets turnComplete=true which causes
      // the generator to yield remaining queued events and then complete naturally.
      // This ensures we don't lose in-flight messages.
    }

    if (managed.processingGeneration !== myGeneration) {
      sendSpan.mark('chat.superseded')
      sendSpan.end()
      return
    }
    // Loop exited - either via complete event (normal) or generator ended after soft interrupt
    if (!managed.isProcessing) {
      sessionLog.info('Chat loop exited after explicit handoff/stop')
      sendSpan.mark('chat.exit.already_stopped')
      sendSpan.end()
    } else if (managed.stopRequested) {
      sessionLog.info('Chat loop completed after stop request - events drained successfully')
      this.onProcessingStopped(sessionId, 'interrupted')
    } else {
      sessionLog.info('Chat loop exited unexpectedly')
    }
  } catch (error) {
    if (managed.processingGeneration !== myGeneration) {
      sendSpan.mark('chat.superseded')
      sendSpan.end()
      return
    }
    // Check if this is an abort error (expected when interrupted)
    const isAbortError = error instanceof Error && (
      error.name === 'AbortError' ||
      error.message === 'Request was aborted.' ||
      error.message.includes('aborted')
    )

    if (isAbortError) {
      // Extract abort reason if available (safety net for unexpected abort propagation)
      const reason = (error as DOMException).cause as AbortReason | undefined

      sessionLog.info(`Chat aborted (reason: ${reason || 'unknown'})`)
      sendSpan.mark('chat.aborted')
      sendSpan.setMetadata('abort_reason', reason || 'unknown')
      sendSpan.end()

      // UI handoff paths (plan submission, auth request) handle their own cleanup
      // by setting isProcessing = false directly. All other abort reasons route
      // through onProcessingStopped for queue draining.
      if (reason === AbortReason.UserStop || reason === AbortReason.Redirect || reason === undefined) {
        this.onProcessingStopped(sessionId, 'interrupted')
      }
    } else {
      sessionLog.error('Error in chat:', error)
      sessionLog.error('Error message:', error instanceof Error ? error.message : String(error))
      sessionLog.error('Error stack:', error instanceof Error ? error.stack : 'No stack')

      // Report chat/SDK errors via runtime hooks (Electron can forward to Sentry)
      sessionRuntimeHooks.captureException(error, { errorSource: 'chat', sessionId })

      sendSpan.mark('chat.error')
      sendSpan.setMetadata('error', error instanceof Error ? error.message : String(error))
      sendSpan.end()
      showError.call(this, managed, error instanceof Error ? error.message : 'Unknown error')
      // Handle error via centralized handler
      this.onProcessingStopped(sessionId, 'error')
    }
  } finally {
    // Only handle cleanup for unexpected exits (loop break without complete event)
    // Normal completion returns early after calling onProcessingStopped
    // Errors are handled in catch block. An attempt whose credentials were refused ends nothing either: the second one
    // follows at once, and whoever waits for the turn (a project chat, a task's step) gets that one's outcome.
    if (managed.isProcessing && managed.processingGeneration === myGeneration && !managed.authRetryInProgress) {
      sessionLog.info('Finally block cleanup - unexpected exit')
      sendSpan.mark('chat.unexpected_exit')
      sendSpan.end()
      this.onProcessingStopped(sessionId, endWithoutComplete(managed.messages, (managed.stopEpoch ?? 0) !== turnStopEpoch))
    }
    // Some backends clear their busy flag only when their chat iterator closes, after
    // onProcessingStopped has started. Retry recovery here so the picker is repaired
    // even when that earlier attempt had to defer until SDK teardown completed.
    if (!managed.isProcessing && managed.processingGeneration === myGeneration) {
      try {
        await this.recoverMissingSessionConnection(sessionId)
      } catch (error) {
        sessionLog.warn(`Could not recover connection after SDK teardown for ${sessionId}:`, error)
      }
    }
  }
}

/**
 * `send_agent_message` from the `sender` session: hands the message to the target session and
 * reports how it was admitted, without waiting for the target's turn (see admitMessage).
 */
export async function deliverAgentMessage(
  this: SessionManager,
  sender: ManagedSession,
  sessionId: string,
  message: string,
  attachments?: Array<{ path: string; name?: string }>,
): Promise<{ delivery: MessageAdmission }> {
  // Build FileAttachment[] from paths (same pattern as spawn_session)
  let fileAttachments: FileAttachment[] | undefined
  if (attachments?.length) {
    const builtAttachments: FileAttachment[] = []
    for (const a of attachments) {
      try {
        const extraDirs = getWorkspaceAllowedDirs(sender.workspace.id)
        const attachment = await readAllowedAttachment(a.path, extraDirs, judgeOfPlaces)
        if (attachment) {
          if (a.name) attachment.name = a.name
          builtAttachments.push(attachment)
        }
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error)
        sessionLog.warn(`send_agent_message: blocked attachment path ${a.path}: ${msg}`)
      }
    }
    if (builtAttachments.length > 0) fileAttachments = builtAttachments
  }

  // Resolves once the target has admitted the message (started a turn for it, or queued or
  // steered it into the running one), never after the target's turn: the sender's own turn
  // must not wait for it (craft-agents-oss#1132). An unknown session rejects, which
  // propagates to the tool handler's catch.
  const { outcome } = await this.admitMessage(sessionId, message, fileAttachments, undefined, { actsFor: actsForOf(sender) })
  return { delivery: outcome }
}

/** Gets or makes a turn's agent, with fresh tokens for the enabled sources, which it also returns. */
async function agentOfTurn(this: SessionManager, managed: ManagedSession, sendSpan: ReturnType<typeof perf.span>): Promise<{ agent: AgentInstance; sources: LoadedSource[] }> {
  const sessionId = managed.id
  const workspaceRootPath = managed.workspace.rootPath
  // Project tools (PRJ-08): a source switched off for the session's project since it was
  // turned on is turned off before the turn, and the agent is not told it exists.
  if (managed.enabledSourceSlugs?.length) {
    const onSlugs = sourceSlugsOnForSession(managed, managed.enabledSourceSlugs)
    if (onSlugs.length !== managed.enabledSourceSlugs.length) {
      sessionLog.info(`Turned off sources switched off for the project: ${managed.enabledSourceSlugs.filter(s => !onSlugs.includes(s)).join(', ')}`)
      managed.enabledSourceSlugs = onSlugs
      this.persistSession(managed)
      this.sendEvent({ type: 'sources_changed', sessionId, enabledSourceSlugs: onSlugs }, managed.workspace.id)
    }
  }
  const enabledSlugs = managed.enabledSourceSlugs ?? []
  const hasSources = enabledSlugs.length > 0

  // Load enabled sources up-front so we can refresh tokens BEFORE getOrCreateAgent
  // runs its internal cold-session build. Otherwise that build sees stale tokens
  // and emits AUTH_REQUIRED, causing a brief "needs_auth" UI flicker before the
  // post-build refresh restores state (#710).
  const sources: LoadedSource[] = hasSources
    ? sourcesForSession(managed, getSourcesBySlugs(workspaceRootPath, enabledSlugs))
    : []

  if (hasSources && managed.tokenRefreshManager) {
    const refreshResult = await refreshExpiredCredentials(sources, managed.tokenRefreshManager)
    if (refreshResult.failedSources.length > 0) {
      sessionLog.warn('[OAuth] Some sources failed token refresh:', refreshResult.failedSources.map(f => f.slug))
    }
    if (refreshResult.refreshedCount > 0) {
      sendSpan.mark('oauth.refreshed')
    }
  }

  await beginTurnGit.call(this, managed)
  await beginTurnSecrets.call(this, managed)
  await beginTurnCloud.call(this, managed)
  await beginTurnShell.call(this, managed)

  // Get or create the agent (lazy loading). Its internal cold-session build
  // now sees fresh tokens (or correctly-needs_auth failed sources, since
  // ensureFreshToken mirrors the disk write to source.config in-memory).
  // Whether the workspace's repository has a wiki (WIS-3) is known before the agent gets its tools: one of them reads it
  await Promise.all([this.lookForRepositoryWiki(managed), this.lookForDatabases(managed), this.lookForMapQuestions(managed), this.lookForComputers(managed)])
  const agent = await this.getOrCreateAgent(managed)
  sendSpan.mark('agent.ready')
  return { agent, sources }
}

/** `ISessionManager.warmAgent`. */
export async function warmAgent(this: SessionManager, sessionId: string): Promise<void> {
  const managed = this.sessions.get(sessionId)
  if (!managed || managed.agent || managed.isProcessing) return
  const told = (error: unknown) => sessionLog.info(`The agent of session ${sessionId} did not start ahead of its first message: ${error instanceof Error ? error.message : String(error)}`)
  const span = perf.span('session.warmAgent', { sessionId })
  try {
    const { agent } = await agentOfTurn.call(this, managed, span)
    void agent.startAhead?.().catch(told)
  } catch (error) {
    told(error)
  } finally {
    span.end()
  }
}

/**
 * Sets up a turn's agent: fresh tokens for the enabled sources, every source for context, and the
 * enabled sources' servers. Waits for a handoff summary the first turn carries.
 */
export async function setUpTurnAgent(this: SessionManager, managed: ManagedSession, sendSpan: ReturnType<typeof perf.span>): Promise<AgentInstance> {
  const sessionId = managed.id
  const workspaceRootPath = managed.workspace.rootPath
  const { agent, sources } = await agentOfTurn.call(this, managed, sendSpan)
  const enabledSlugs = managed.enabledSourceSlugs ?? []
  const hasSources = enabledSlugs.length > 0

  // Always set all sources for context (even if none are enabled), including built-ins
  const allSources = sourcesOnForSession(managed, loadAllSources(workspaceRootPath))
  agent.setAllSources(allSources)
  sendSpan.mark('sources.loaded')

  // Apply source servers if any are enabled
  if (hasSources) {
    const sessionPath = getSessionStoragePath(workspaceRootPath, sessionId)
    // Single fresh build — tokens already refreshed above.
    const { mcpServers, apiServers, errors } = await buildServersFromSources(sources, sessionPath, managed.tokenRefreshManager, agent.getSummarizeCallback(), sourceTurnOf.call(this, managed, true))
    if (errors.length > 0) {
      sessionLog.warn(`Source build errors:`, errors)
    }

    const mcpCount = Object.keys(mcpServers).length
    const apiCount = Object.keys(apiServers).length
    if (mcpCount > 0 || apiCount > 0 || enabledSlugs.length > 0) {
      const usableSources = sources.filter(isSourceUsable)
      const intendedSlugs = usableSources.map(s => s.config.slug)
      await agent.setSourceServers(mcpServers, apiServers, intendedSlugs)
      sessionLog.info(`Applied ${mcpCount} MCP + ${apiCount} API sources to session ${sessionId} (${allSources.length} total)`)
    }
    sendSpan.mark('servers.applied')
  }
  // The specs of a Cowork workspace's repositories, for the person this turn works for (CWK-1)
  await this.connectCoworkSpecs(managed)
  // Those that the person entered in the editor that they use the chat from (CLI-3)
  await connectEditorServers.call(this, managed)

  // Continued from another session: the summary this first turn carries may still be generating
  // (the agent above was set up meanwhile)
  if (managed.pendingHandoffSummary) await this.waitForHandoffSummary(managed)
  return agent
}

/**
 * Start a turn in an idle session with an app-generated notice: hidden (never a transcript bubble)
 * and labelled as sent by Craft Agents, not the user — the same path background-task completions
 * use. Returns false, sending nothing, when the session is missing or busy, so the caller can retry.
 */
export function wakeIdleSessionWithNotice(this: SessionManager, sessionId: string, text: string): boolean {
  const managed = this.sessions.get(sessionId)
  if (!managed || managed.isProcessing) return false
  void this.sendMessage(sessionId, labelSystemNotice(text), [], [], { hidden: true }).catch((err) => {
    sessionLog.error(`Session ${sessionId}: failed to start a system-notice turn:`, err)
  })
  return true
}

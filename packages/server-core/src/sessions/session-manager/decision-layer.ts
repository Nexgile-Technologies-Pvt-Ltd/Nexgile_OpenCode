/**
 * Decision-layer hooks: auto labels, turn outcome, smart titles, mid-turn delivery, suggestions and pre-turn decisions.
 *
 * Part of SessionManager, split out of SessionManager.ts (issue #90). Functions that take
 * `this: SessionManager` are the bodies of SessionManager methods; the class delegates to them.
 */

import { loadAllSources } from '@nexgile/shared/sources'
import type { FileAttachment, SendMessageOptions } from '@nexgile/shared/protocol'
import type { Message } from '@nexgile/core/types'
import { loadAllSkills } from '@nexgile/shared/skills'
import { type ThinkingLevel, DEFAULT_THINKING_LEVEL } from '@nexgile/shared/agent/thinking-levels'
import { autoLabelMatchToEntry, newAutoLabelEntries, type AutoLabelMatch } from '@nexgile/shared/labels/auto'
import { evaluateSemanticLabelsForMessage } from '../../decisions/semantic-labels'
import { classifyTurnOutcome, TURN_OUTCOME_ATTENTION_STATUS } from '../../decisions/turn-outcome'
import { isSmallTalk, titleNoLongerFits, TITLE_DRIFT_RECENT_MESSAGES } from '../../decisions/smart-titles'
import { pickTurnThinkingLevel, recordThinkingFollowUp } from '../../decisions/adaptive-thinking'
import { decideMidTurnDelivery, isContinuation } from '../../decisions/mid-turn-messages'
import {
  candidatesUsedBy,
  collectSuggestionCandidates,
  formatSuggestionHint,
  pickSuggestion,
  suggestionFollowUp,
  wantsSuggestion,
} from '../../decisions/suggestions'
import { isDecisionFeatureActive, type DecisionLayerFeature } from '@nexgile/shared/decisions'
import { LabelEntrySet, foldsValueCase, type LabelConfig } from '@nexgile/shared/labels'
import { loadStatusConfig } from '@nexgile/shared/statuses/storage'
import { sessionLog } from './runtime'
import type { ManagedSession } from './managed-session'
import { noteSteerAuthor } from './turn-authors'
import { noteJoined } from './unfinished-turn'
import { isInQueuedContinuation, canSteerTextPayload, outsideNoteOf, steerMetadata } from './turn-helpers'
import type { SessionManager } from '../SessionManager'

/**
 * Merge auto-label matches into the session's labels (valued entries as `id::value`,
 * plain ones as the bare id), persist and broadcast when anything changed. Labels the
 * session already has by meaning are skipped (`newAutoLabelEntries`), so case variants
 * and legacy `bug::bug` entries never pile up or fire LabelAdd again.
 */
export function applyAutoLabelMatches(this: SessionManager, managed: ManagedSession, matches: AutoLabelMatch[], labelTree: LabelConfig[]): void {
  if (matches.length === 0) return
  const existingLabels = managed.labels ?? []
  const newEntries = newAutoLabelEntries(existingLabels, matches, labelTree)
  if (newEntries.length === 0) return
  managed.labels = [...existingLabels, ...newEntries]
  this.persistSession(managed)
  this.sendEvent({
    type: 'labels_changed',
    sessionId: managed.id,
    labels: managed.labels,
  }, managed.workspace.id)
}

/**
 * Semantic auto-label rules (decision model). Off the turn's critical path: the
 * first await yields so even the settings read happens after the caller has
 * moved on. A session deleted while we waited is left alone, and a label the
 * user removed during the round trip is not re-added. Never throws.
 */
export async function applySemanticAutoLabels(this: SessionManager, managed: ManagedSession, message: string, labelTree: LabelConfig[]): Promise<void> {
  const labelsAtDispatch = [...(managed.labels ?? [])]
  try {
    await Promise.resolve()
    const matches = await evaluateSemanticLabelsForMessage(message, labelTree, {
      sessionId: managed.id,
      existingEntries: labelsAtDispatch,
      log: (line) => sessionLog.info(line),
    })
    if (matches.length === 0) return
    if (this.sessions.get(managed.id) !== managed) return
    // Present at dispatch → either still present (dedupe) or removed by the user since (respect it).
    const atDispatch = new LabelEntrySet(labelsAtDispatch, foldsValueCase(labelTree))
    const fresh = matches.filter(m => !atDispatch.has(autoLabelMatchToEntry(m)))
    this.applyAutoLabelMatches(managed, fresh, labelTree)
  } catch (e) {
    sessionLog.warn(`Semantic auto-label evaluation failed for session ${managed.id}:`, e)
  }
}

/**
 * Turn outcome (decision model, toggle `turnOutcome`): when a completed turn ends with
 * the agent asking the user something or giving up, move an open session to Needs
 * Review. Off the completion path; never throws, never touches a closed session, and
 * the answer is dropped if a new turn started meanwhile.
 */
export async function applyTurnOutcome(this: SessionManager, managed: ManagedSession, finalMessageId: string): Promise<void> {
  try {
    await Promise.resolve()
    const index = managed.messages.findIndex(m => m.id === finalMessageId)
    const reply = index === -1 ? undefined : managed.messages[index]?.content
    if (!reply) return
    let request: string | undefined
    for (let i = index - 1; i >= 0 && request === undefined; i--) {
      if (managed.messages[i]?.role === 'user') request = managed.messages[i]?.content
    }

    const result = await classifyTurnOutcome({ request, reply }, {
      sessionId: managed.id,
      log: (line) => sessionLog.info(line),
    })
    if (!result || result.outcome === 'finished') return
    // Dropped when a newer turn started or already finished meanwhile: it answers for that turn.
    if (this.sessions.get(managed.id) !== managed || managed.isProcessing) return
    if (this.getLastFinalAssistantMessageId(managed.messages) !== finalMessageId) return

    const statuses = loadStatusConfig(managed.workspace.rootPath).statuses
    const target = statuses.find(status => status.id === TURN_OUTCOME_ATTENTION_STATUS && status.category === 'open')
    const current = statuses.find(status => status.id === managed.sessionStatus)
    if (!target || managed.sessionStatus === target.id || current?.category === 'closed') return
    sessionLog.info(`Turn outcome ${result.outcome} (confidence ${result.confidence.toFixed(2)}): session ${managed.id} → ${target.id}`)
    await this.setSessionStatus(managed.id, target.id)
  } catch (e) {
    sessionLog.warn(`Turn outcome check failed for session ${managed.id}:`, e)
  }
}

/**
 * Smart titles (decision model, toggle `smartTitles`): a first message that is only small
 * talk gets no AI title; the next request is titled instead (see sendMessage).
 */
export async function generateTitleUnlessSmallTalk(this: SessionManager, managed: ManagedSession, message: string): Promise<void> {
  try {
    if (await isSmallTalk(message, { sessionId: managed.id, log: (line) => sessionLog.info(line) })) {
      managed.titleDeferred = true
      sessionLog.info(`[smart-titles] Small talk in session ${managed.id}: waiting for a request to title`)
      return
    }
  } catch (e) {
    sessionLog.warn(`[smart-titles] Small-talk check failed for session ${managed.id}:`, e)
  }
  await this.generateTitle(managed, message)
}

/**
 * Smart titles: every few user messages, refresh an automatic title that no longer
 * describes the conversation. Titles the user set are never touched.
 */
export async function refreshTitleIfDrifted(this: SessionManager, managed: ManagedSession): Promise<void> {
  try {
    if (!managed.name || managed.name !== managed.autoTitle || managed.titleDeferred) return
    // Auto-retries and nudges are hidden: they are not new user messages.
    const userMessages = managed.messages.filter(m => m.role === 'user' && !m.hidden).map(m => m.content)
    const checkedAt = managed.titleCheckedAtUserCount ?? 1
    if (userMessages.length < TITLE_DRIFT_RECENT_MESSAGES || userMessages.length - checkedAt < TITLE_DRIFT_RECENT_MESSAGES) return
    managed.titleCheckedAtUserCount = userMessages.length
    const drifted = await titleNoLongerFits(managed.name, userMessages, { sessionId: managed.id, log: (line) => sessionLog.info(line) })
    if (!drifted || managed.name !== managed.autoTitle || managed.isProcessing || this.sessions.get(managed.id) !== managed) return
    sessionLog.info(`[smart-titles] Title of session ${managed.id} no longer fits, refreshing`)
    await this.refreshTitle(managed.id, { onlyIfName: managed.name })
  } catch (e) {
    sessionLog.warn(`[smart-titles] Title drift check failed for session ${managed.id}:`, e)
  }
}

/**
 * Mid-turn messages: steer or queue, as judged against the request the running turn is
 * working on (the latest user message that is not waiting in the queue). `null` keeps the
 * connection's configured behaviour.
 */
export async function decideSessionMidTurnDelivery(this: SessionManager, managed: ManagedSession, message: string, configured: 'steer' | 'queue'): Promise<'steer' | 'queue' | null> {
  try {
    const runningRequest = managed.messages.findLast(m => m.role === 'user' && !m.isQueued && !m.hidden)?.content
    const delivery = await decideMidTurnDelivery({ runningRequest, newMessage: message, configured }, {
      sessionId: managed.id,
      log: (line) => sessionLog.info(line),
    })
    if (delivery) sessionLog.info(`[mid-turn] Session ${managed.id}: ${delivery} (decision model)`)
    return delivery
  } catch (e) {
    sessionLog.warn(`[mid-turn] Delivery check failed for session ${managed.id}:`, e)
    return null
  }
}

/**
 * Mid-turn messages: judge in the background whether a newly queued plain-text message
 * continues the plain-text message queued just before it; if the answer arrives before the
 * replay, both are replayed as one turn (see processNextQueuedMessage). Otherwise nothing changes.
 */
export async function markQueuedContinuation(this: SessionManager, managed: ManagedSession, payload: ManagedSession['messageQueue'][number]): Promise<void> {
  try {
    const index = managed.messageQueue.indexOf(payload)
    const previous = index > 0 ? managed.messageQueue[index - 1] : undefined
    if (!previous || !canSteerTextPayload(previous.attachments, previous.storedAttachments, previous.options)) return
    if (!canSteerTextPayload(payload.attachments, payload.storedAttachments, payload.options)) return
    // DOR-1: a turn is told once where its words came from, so words from outside go only with others from the same place
    if (outsideNoteOf(previous.options) !== outsideNoteOf(payload.options)) return
    const same = await isContinuation(previous.message, payload.message, { sessionId: managed.id, log: (line) => sessionLog.info(line) })
    // Both must still be waiting, in the same order, when the answer arrives.
    const now = managed.messageQueue.indexOf(payload)
    if (same && now > 0 && managed.messageQueue[now - 1] === previous) payload.mergeWith = previous
  } catch (e) {
    sessionLog.warn(`[mid-turn] Continuation check failed for session ${managed.id}:`, e)
  }
}

/**
 * Mid-turn messages: a text message sent during a turn was recorded as queued. If the model
 * says it corrects the running work (or has no answer and the connection steers by default),
 * move it into the turn as a steer, but only while it is still waiting in the queue, the same
 * turn is running and the backend can take a steer without its abort fallback. Otherwise it stays
 * queued and replays after the turn, exactly as a queued message always did.
 *
 * Half of a continued message is never steered: its continuation check is awaited, and a message
 * that continues a queued one (or is continued by one) replays with it. Steering only
 * "call it X" out of "when you create the event later," / "call it X" delivered the second
 * half on its own, and without "later" it read as "create the event now".
 */
export async function steerQueuedIfDecided(
  this: SessionManager,
  managed: ManagedSession,
  payload: ManagedSession['messageQueue'][number],
  userMessage: Message,
  configured: 'steer' | 'queue',
): Promise<void> {
  try {
    const generation = managed.processingGeneration
    const [decided] = await Promise.all([
      this.decideMidTurnDelivery(managed, payload.message, configured),
      payload.continuationCheck,
    ])
    if ((decided ?? configured) !== 'steer') return
    if (isInQueuedContinuation(managed.messageQueue, payload)) {
      sessionLog.info('[mid-turn] Not steering part of a continued message; it replays with the rest', { sessionId: managed.id, messageId: payload.messageId })
      return
    }
    const index = managed.messageQueue.indexOf(payload)
    const agent = managed.agent
    if (index === -1 || this.sessions.get(managed.id) !== managed || !managed.isProcessing
      || managed.processingGeneration !== generation || !agent?.canSteerNow?.()) return
    managed.messageQueue.splice(index, 1)
    if (!agent.redirect(payload.message, steerMetadata(payload.messageId, payload.options))) {
      managed.messageQueue.splice(index, 0, payload)  // canSteerNow promised otherwise; keep it queued
      return
    }
    if (agent.takePendingSteers && payload.messageId) (managed.acceptedSteers ??= new Map()).set(payload.messageId, payload)
    ;(managed.turnSteers ??= []).push(payload.message)
    noteSteerAuthor(managed, payload.options)
    this.personGitHost?.turnChanged(managed.id)
    this.ownSecretsHost?.turnChanged(managed.id)
    this.cloudSignInHost?.turnChanged(managed.id)
    userMessage.isQueued = false
    userMessage.steered = true
    noteJoined(managed, userMessage.id)
    sessionLog.info('mid-stream send steered after decision', { sessionId: managed.id, messageId: payload.messageId })
    this.sendEvent({
      type: 'user_message',
      sessionId: managed.id,
      message: userMessage,
      status: 'accepted',
      optimisticMessageId: payload.optimisticMessageId,
    }, managed.workspace.id)
    this.persistSession(managed)
    // Steered in, it has no turn of its own to react after (see sendMessage): its reaction now
    void this.reactToPersonMessage(managed, userMessage, payload.optimisticMessageId)
  } catch (e) {
    sessionLog.warn(`[mid-turn] Steering a queued message failed for session ${managed.id}:`, e)
  }
}

/** Suggestions follow-up: note the candidates a tool call or a source activation used. */
export function noteSuggestionUse(this: SessionManager, managed: ManagedSession, call: Parameters<typeof candidatesUsedBy>[1]): void {
  const tracked = managed.suggestionTrace
  if (!tracked) return
  for (const key of candidatesUsedBy(tracked.trace.candidates, call)) tracked.used.add(key)
}

/** Suggestions follow-up: record whether the request used the pick. Once per request. */
export function finishSuggestionTrace(this: SessionManager, managed: ManagedSession): void {
  const tracked = managed.suggestionTrace
  if (!tracked) return
  managed.suggestionTrace = undefined
  suggestionFollowUp(tracked.trace, tracked.used)
}

/** Synchronous toggle check for the decision points run here (a seam for tests). */
export function decisionFeatureActive(this: SessionManager, feature: DecisionLayerFeature): boolean {
  return isDecisionFeatureActive(feature)
}

/**
 * Decisions taken before a turn starts (toggles `adaptiveThinking` and `suggestions`). Started
 * before agent setup so the calls overlap it; each part is `null` when off, unsure or failed.
 */
export function startPreTurnDecisions(
  this: SessionManager,
  managed: ManagedSession,
  message: string,
  options?: SendMessageOptions,
  turn: { activationResend?: boolean; authRetry?: boolean; attachments?: FileAttachment[] } = {},
): Promise<{ thinkingOverride: ThinkingLevel | null; suggestionHint: string | null }> | null {
  // An auto-retry continues the same request: keep its thinking level, ask nothing again. An
  // auth retry re-sends the attempt the provider rejected, so it keeps that attempt's hint too.
  if (turn.activationResend || turn.authRetry) {
    const thinkingOverride = managed.turnThinkingOverride ?? null
    const suggestionHint = turn.authRetry ? managed.turnSuggestionHint ?? null : null
    return thinkingOverride || suggestionHint ? Promise.resolve({ thinkingOverride, suggestionHint }) : null
  }
  managed.turnThinkingOverride = null
  managed.turnSuggestionHint = null
  this.finishSuggestionTrace(managed)
  // Valid only while the last reply answers that turn: any other message in between drops it.
  const previousThinking = managed.thinkingTrace
  managed.thinkingTrace = undefined
  const log = (line: string) => sessionLog.info(line)
  const interactive = !managed.hidden && managed.systemPromptPreset !== 'mini'
  // A caller-chosen level for this turn wins and is kept for its retries (see the branch above).
  const explicitThinking = options?.thinkingLevel ?? null
  // Slash commands are instructions to the app, and hidden messages (background-task nudges) are
  // the app's own: neither is a request to rate, so they run at the session level.
  const rateThinking = !explicitThinking && interactive && !options?.hidden && !message.trim().startsWith('/') && this.decisionFeatureActive('adaptiveThinking')
  const suggest = interactive && !managed.taskRunId && !managed.taskSlug
    && this.decisionFeatureActive('suggestions') && wantsSuggestion(message, options)
  // Nothing to ask: the caller skips the await entirely.
  if (!rateThinking && !suggest) {
    if (!explicitThinking) return null
    managed.turnThinkingOverride = explicitThinking
    return Promise.resolve({ thinkingOverride: explicitThinking, suggestionHint: null })
  }

  // Adaptive thinking: a lower level for a simple turn, never above the session's. It reads the
  // message with the end of the previous reply and the attachments' names (never their content).
  const thinking = rateThinking
    ? pickTurnThinkingLevel({
        message,
        previousReply: managed.messages.findLast(m => m.role === 'assistant' && !m.isIntermediate)?.content,
        attachments: turn.attachments?.map(a => `${a.name} (${a.type}, ${Math.max(1, Math.round(a.size / 1024))} KB)`),
      }, managed.thinkingLevel ?? DEFAULT_THINKING_LEVEL, { sessionId: managed.id, log })
        .then(({ level, result }) => {
          if (previousThinking) recordThinkingFollowUp(previousThinking, result)
          if (result) managed.thinkingTrace = result
          if (level) sessionLog.info(`[adaptive-thinking] Session ${managed.id}: thinking ${level} for this turn`)
          return level
        })
        .catch((e) => {
          sessionLog.warn(`[adaptive-thinking] Check failed for session ${managed.id}:`, e)
          return null
        })
    : Promise.resolve(explicitThinking)

  // Suggestions: point the agent at a skill or usable inactive source the message plainly needs.
  const suggestion = suggest
    ? (async () => {
        const workspaceRoot = managed.workspace.rootPath
        const candidates = collectSuggestionCandidates({
          skills: loadAllSkills(workspaceRoot, managed.workingDirectory),
          sources: loadAllSources(workspaceRoot),
          activeSourceSlugs: managed.enabledSourceSlugs ?? [],
        })
        const { hint, trace } = await pickSuggestion(message, candidates, { sessionId: managed.id, log })
        // Kept until the request is over, to record whether the agent used the pick anyway.
        if (trace) managed.suggestionTrace = { trace, used: new Set() }
        if (!hint) return null
        sessionLog.info(`[suggestions] Session ${managed.id}: suggesting ${hint.kind} "${hint.slug}"`)
        return formatSuggestionHint(hint)
      })().catch((e) => {
        sessionLog.warn(`[suggestions] Check failed for session ${managed.id}:`, e)
        return null
      })
    : Promise.resolve(null)

  return Promise.all([thinking, suggestion]).then(([thinkingOverride, suggestionHint]) => {
    managed.turnThinkingOverride = thinkingOverride
    managed.turnSuggestionHint = suggestionHint
    return { thinkingOverride, suggestionHint }
  })
}

/**
 * `/btw` side questions (MSH-19): a side thread per chat, answered by one tool-less model call
 * on the chat's connection and model, from a text copy of the conversation.
 *
 * - Nothing is written to the chat: not its messages, its token count or its session file.
 * - The answer streams to the renderer as `btw_update` events.
 * - Stop ends the answer ("Side answer stopped."); a call is stopped after 120 s and an answer
 *   at 100,000 characters; errors are redacted and cut to 500 characters.
 * - The last 20 exchanges are saved under the config folder, keyed by a hash of the root chat's
 *   id (subtasks share their root chat's side thread). Clear deletes that file.
 * - What the calls cost is saved next to it and shown in the chat's usage as "/btw side questions".
 *
 * Part of SessionManager. Functions that take `this: SessionManager` are the bodies of
 * SessionManager methods; the class delegates to them.
 */

import { createHash } from 'crypto'
import { existsSync, mkdirSync, readFileSync, rmSync } from 'fs'
import { saveFileSync } from '@nexgile/shared/utils/files'
import { join } from 'path'
import { resolveConfigDir } from '@nexgile/shared/config/paths'
import {
  BTW_ANSWER_MAX,
  BTW_SYSTEM_PROMPT,
  BTW_TIMEOUT_MS,
  addBtwUsage,
  buildBtwPrompt,
  buildBtwTranscript,
  cleanBtwError,
  normalizeBtwHistory,
  normalizeBtwUsage,
  trimBtwHistory,
  type BtwExchange,
  type BtwUsage,
} from '@nexgile/shared/slash-commands/btw'
import type { BtwHistory, SessionUsageBreakdown } from '@nexgile/shared/protocol'
import { acquireSessionMiniAgent } from './mini-completion'
import { messageRulesOf } from '@nexgile/shared/message-rules'
import { lookAtWords } from '../../message-rules/words'
import { sessionLog } from './runtime'
import type { ManagedSession } from './managed-session'
import type { SessionManager } from '../SessionManager'

/** How often a streaming answer is pushed to the renderer */
const STREAM_PUSH_MS = 60

/** The timeout, which tests may shorten with NEXGILE_BTW_TIMEOUT_MS */
export function btwTimeoutMs(env: NodeJS.ProcessEnv = process.env): number {
  const override = Number(env.NEXGILE_BTW_TIMEOUT_MS)
  return Number.isFinite(override) && override > 0 ? override : BTW_TIMEOUT_MS
}

/** Side questions being answered, by exchange id */
const active = new Map<string, { stop(): void; sessionId: string }>()

/** The chat whose side thread a session uses: its root (a subtask uses its parent's, and so on) */
export function btwRootSessionId(manager: Pick<SessionManager, 'sessions'>, managed: ManagedSession): string {
  let current = managed
  for (let depth = 0; depth < 20 && current.parentSessionId; depth++) {
    const parent = manager.sessions.get(current.parentSessionId)
    if (!parent) return current.parentSessionId
    current = parent
  }
  return current.id
}

function btwDir(): string {
  return join(resolveConfigDir(), 'btw')
}

function threadKey(rootSessionId: string): string {
  return createHash('sha256').update(rootSessionId).digest('hex').slice(0, 32)
}

export function btwHistoryPath(rootSessionId: string): string {
  return join(btwDir(), `${threadKey(rootSessionId)}.json`)
}

export function btwUsagePath(rootSessionId: string): string {
  return join(btwDir(), `${threadKey(rootSessionId)}.usage.json`)
}

function readJson(path: string): unknown {
  try {
    return existsSync(path) ? JSON.parse(readFileSync(path, 'utf-8')) : null
  } catch {
    return null
  }
}

function writeJson(path: string, value: unknown): void {
  mkdirSync(btwDir(), { recursive: true })
  saveFileSync(path, JSON.stringify(value, null, 2))
}

export function readBtwHistory(rootSessionId: string): BtwExchange[] {
  return normalizeBtwHistory(readJson(btwHistoryPath(rootSessionId)))
}

export function readBtwUsage(rootSessionId: string): BtwUsage {
  return normalizeBtwUsage(readJson(btwUsagePath(rootSessionId)))
}

/** Add or replace one finished exchange in the saved history (keeps the last 20). */
function saveExchange(rootSessionId: string, exchange: BtwExchange): void {
  const history = readBtwHistory(rootSessionId).filter(e => e.id !== exchange.id)
  writeJson(btwHistoryPath(rootSessionId), { version: 1, exchanges: trimBtwHistory([...history, exchange]) })
}

function emit(manager: SessionManager, managed: ManagedSession, exchange: BtwExchange, usage?: BtwUsage): void {
  manager.sendEvent({ type: 'btw_update', sessionId: managed.id, exchange: { ...exchange }, ...(usage ? { usage } : {}) }, managed.workspace.id)
}

/** Answer a side question. Resolves with the finished exchange (done, stopped or error). */
export async function askBtw(this: SessionManager, managed: ManagedSession, question: string, exchangeId: string): Promise<BtwExchange> {
  let text = question.trim()
  if (!text) throw new Error('Type a question after /btw')
  const rootId = btwRootSessionId(this, managed)
  const exchange: BtwExchange = { id: exchangeId, question: text, answer: '', status: 'pending', askedAt: Date.now() }

  const controller = new AbortController()
  let reason: 'stopped' | 'timeout' | 'cap' | null = null
  const stopWith = (why: 'stopped' | 'timeout' | 'cap') => {
    if (reason) return
    reason = why
    controller.abort()
  }
  active.set(exchangeId, { stop: () => stopWith('stopped'), sessionId: managed.id })
  const timeoutMs = btwTimeoutMs()
  const timer = setTimeout(() => stopWith('timeout'), timeoutMs)
  // CTL-13: before the side thread shows or keeps it. Nobody is asked here: what a rule asks about is hidden
  let refusal: string | undefined
  if (messageRulesOf(managed.id)) {
    try {
      text = (await lookAtWords([text], { chat: managed.id })).texts[0]!
    } catch (error) {
      text = '[left out]'
      refusal = error instanceof Error ? error.message : String(error)
    }
    exchange.question = text
  }
  emit(this, managed, exchange)

  let pushTimer: ReturnType<typeof setTimeout> | null = null
  const schedulePush = () => {
    if (pushTimer) return
    pushTimer = setTimeout(() => {
      pushTimer = null
      if (exchange.status === 'pending') emit(this, managed, exchange)
    }, STREAM_PUSH_MS)
  }

  let usage: BtwUsage | undefined
  let release: (() => void) | undefined
  try {
    if (refusal) throw new Error(refusal)
    if (!managed.messagesLoaded) await this.ensureMessagesLoaded(managed)
    // A copy: the conversation is read once and never changed
    const transcript = buildBtwTranscript([...managed.messages])
    const earlier = readBtwHistory(rootId).filter(e => e.status === 'done')
    const mini = await acquireSessionMiniAgent(managed, 'btw')
    if (!mini) throw new Error('No model connection is set up for this chat')
    release = mini.release
    if (reason) throw new Error('stopped')
    const model = managed.model ?? mini.agent.getModel?.()
    const result = await mini.agent.queryLlm({
      prompt: buildBtwPrompt(transcript, text, earlier, { contextWindow: managed.tokenUsage?.contextWindow }),
      systemPrompt: BTW_SYSTEM_PROMPT,
      ...(model ? { model } : {}),
    }, {
      signal: controller.signal,
      onTextDelta: (delta) => {
        if (reason) return
        exchange.answer += delta
        if (exchange.answer.length >= BTW_ANSWER_MAX) {
          exchange.answer = exchange.answer.slice(0, BTW_ANSWER_MAX)
          exchange.truncated = true
          stopWith('cap')
          return
        }
        schedulePush()
      },
    })
    // A backend that did not stream gives the whole answer at the end
    const full = result.text.trim() || exchange.answer.trim()
    exchange.answer = full.length > BTW_ANSWER_MAX ? full.slice(0, BTW_ANSWER_MAX) : full
    if (full.length > BTW_ANSWER_MAX) exchange.truncated = true
    exchange.status = 'done'
    if (result.model) exchange.model = result.model
    usage = addBtwUsage(readBtwUsage(rootId), result)
    writeJson(btwUsagePath(rootId), usage)
  } catch (error) {
    if (reason === 'stopped') {
      exchange.status = 'stopped'
    } else if (reason === 'cap') {
      exchange.status = 'done'
      exchange.truncated = true
    } else if (reason === 'timeout') {
      exchange.status = 'error'
      exchange.error = `The side question timed out after ${Math.round(timeoutMs / 1000)} s.`
    } else {
      exchange.status = 'error'
      exchange.error = cleanBtwError(error instanceof Error ? error.message : String(error))
    }
  } finally {
    clearTimeout(timer)
    if (pushTimer) clearTimeout(pushTimer)
    active.delete(exchangeId)
    release?.()
  }
  exchange.answeredAt = Date.now()
  try {
    saveExchange(rootId, exchange)
  } catch (error) {
    sessionLog.warn(`[btw] Could not save the side thread of ${managed.id}: ${error instanceof Error ? error.message : String(error)}`)
  }
  sessionLog.info(`[btw] Session ${managed.id}: side question ${exchange.status}`)
  emit(this, managed, exchange, usage)
  return { ...exchange }
}

/**
 * Start answering a side question without waiting for the answer: returns the pending exchange at
 * once, and the answer streams, and ends (done, stopped or error), as `btw_update` events.
 *
 * The `btwAsk` request uses this. An answer may take up to {@link btwTimeoutMs} (120 s), longer
 * than a request may stay open (30 s on the client, 60 s on the server), so a request that waited
 * for it showed "Request timeout" at 30 s, dropped the Stop button and hid the text streamed so far,
 * while the answer went on in the background.
 */
export function startBtw(this: SessionManager, managed: ManagedSession, question: string, exchangeId: string): BtwExchange {
  const text = question.trim()
  if (!text) throw new Error('Type a question after /btw')
  const askedAt = Date.now()
  // askBtw registers the exchange for Stop before its first await, so Stop works at once
  void askBtw.call(this, managed, text, exchangeId).catch(error => {
    sessionLog.warn(`[btw] Side question in ${managed.id} failed: ${error instanceof Error ? error.message : String(error)}`)
  })
  return { id: exchangeId, question: text, answer: '', status: 'pending', askedAt }
}

/** Stop a side answer that is still streaming. */
export function stopBtw(sessionId: string, exchangeId: string): void {
  const entry = active.get(exchangeId)
  if (entry && entry.sessionId === sessionId) entry.stop()
}

export function btwHistory(this: SessionManager, managed: ManagedSession): BtwHistory {
  const rootId = btwRootSessionId(this, managed)
  return { exchanges: readBtwHistory(rootId), usage: readBtwUsage(rootId) }
}

/** Clear side history: deletes the saved exchanges (what they cost stays in the chat's usage). */
export function clearBtw(this: SessionManager, managed: ManagedSession): void {
  rmSync(btwHistoryPath(btwRootSessionId(this, managed)), { force: true })
}

/** The chat's usage: the chat itself, and its side questions once there were any. */
export function sessionUsage(this: SessionManager, managed: ManagedSession): SessionUsageBreakdown {
  const chat = managed.tokenUsage
  const btw = readBtwUsage(btwRootSessionId(this, managed))
  return {
    rows: [
      { id: 'chat', inputTokens: chat?.inputTokens ?? 0, outputTokens: chat?.outputTokens ?? 0, costUsd: chat?.costUsd ?? 0 },
      ...(btw.calls > 0 ? [{ id: 'btw' as const, inputTokens: btw.inputTokens, outputTokens: btw.outputTokens, costUsd: btw.costUsd, calls: btw.calls }] : []),
    ],
  }
}

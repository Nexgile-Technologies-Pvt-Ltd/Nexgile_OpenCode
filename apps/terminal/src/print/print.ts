/**
 * `nexgile -p`: one task without a screen. The answer goes to the output, everything else to the error output, and the number that the
 * program ends with says what happened. Nobody can be asked: what needs a person is refused, never waited for.
 */
import type { PermissionRequest } from '@nexgile/core/types'
import type { SessionEvent } from '@nexgile/shared/protocol'
import { isCostLimitReached } from '@nexgile/shared/projects/usage'
import { describeStep } from '@nexgile/ui/chat/work-log-summary'
import type { ActivityItem } from '@nexgile/ui/chat/turn-utils'
import { Chat, type Ask } from '../chat/chat'
import type { EngineConnection } from '../engine/connection'
import { EXIT, type ExitCode, FailedError } from '../exit-codes'
import { clean } from '../screen/text'
import type { Given } from './input'

export type Outcome = 'done' | 'failed' | 'limit' | 'refused' | 'stopped'

/** One line of `--json`. New fields may come; what stands here keeps its name and its meaning. */
export type PrintedLine =
  | { type: 'start'; chat: string; folder: string; model: string | null; mode: string | null }
  | { type: 'tool'; id: string; tool: string; title: string; input: unknown; in?: string }
  | { type: 'tool_end'; id: string; ok: boolean; output: string }
  | { type: 'text'; text: string; in?: string }
  | { type: 'refused'; what: string; why: string }
  | { type: 'error'; message: string }
  | { type: 'waiting'; message: string }
  | { type: 'end'; outcome: Outcome; code: number; text: string; steps: number; refused: number; cost_usd: number; tokens: { input: number; output: number }; chat: string }

export interface PrintOptions {
  engine: EngineConnection
  chatId: string
  given: Given
  isJson: boolean
  /** A line for the program that reads */
  out(line: string): void
  /** Words for the person who looks on; null where nobody does */
  note: ((text: string) => void) | null
  /** Ends the run: Ctrl+C, or the reader of the output is gone */
  signal: AbortSignal
}

const OUTPUT_KEPT = 20_000
const COUNTED_WITHIN_MS = 3000

export async function print(options: PrintOptions): Promise<ExitCode> {
  const { engine, chatId, given, isJson, note, signal } = options
  const say = (line: PrintedLine) => { if (isJson) options.out(JSON.stringify(line)) }
  /** Each answer of the model is one step; it can use several tools */
  const steps = new Set<string>()
  let limitWords = ''
  let refused = 0
  let ending: 'limit' | 'stopped' | null = null
  let failure: string | null = null
  /** The chat is read again, from an engine that may be another one: what its end means is known only after that */
  let isReading = false
  const answered = new Set<string>()
  const { promise: over, resolve: end } = Promise.withResolvers<void>()
  /** The turn said its last word, with what it used */
  const { promise: counted, resolve: isCounted } = Promise.withResolvers<void>()

  const chat = await Chat.open(engine, chatId, {
    change: () => { for (const ask of chat?.asks ?? []) if (!answered.has(ask.id)) { answered.add(ask.id); void refuse(ask).catch(() => {}) } },
    end: () => { if (isReading) return; end() },
    event: (event) => take(event),
  })
  if (!chat) throw new Error('The chat is gone.')
  const before = new Set(chat.session.messages.map((message) => message.id))
  const answerOf = (of: Chat) => of.session.messages.findLast((message) => !before.has(message.id) && ((message.role === 'assistant' && !message.isIntermediate) || message.role === 'plan'))?.content ?? ''

  function stop(): void {
    if (ending) return
    ending = 'stopped'
    void chat!.stop().catch(() => end())
  }

  /** Nobody is here. The agent hears that, and goes on another way or says what is missing. */
  async function refuse(ask: Ask): Promise<void> {
    const tell = (what: string, why: string) => {
      refused++
      say({ type: 'refused', what, why })
      note?.(`Not allowed, because nobody could be asked: ${what}`)
    }
    switch (ask.kind) {
      case 'permission':
        tell(whatOf(ask.request), 'needs an approval')
        return chat!.allow(ask.id, false)
      case 'question': return chat!.answer(ask.id, { action: 'answer', text: 'Nobody is here to answer. Decide yourself where that is safe; otherwise stop and say what you need to know.' })
      case 'form':
        tell(clean(ask.request.message), 'needs an answer')
        return chat!.answerForm(ask.id, 'decline')
      case 'sign-in':
        tell(clean(ask.message.authSourceName ?? ask.message.authSourceSlug ?? 'a source'), 'needs a sign-in')
        return chat!.answerSignIn(ask.id, { type: 'credential', cancelled: true })
      case 'hook': await chat!.command({ type: 'respondHookConfirm', messageId: ask.id, value: null }); return
      // A plan is the answer of this run
      case 'plan':
    }
  }

  function take(event: SessionEvent): void {
    if ('turnId' in event && event.turnId && !('parentToolUseId' in event && event.parentToolUseId)) steps.add(event.turnId)
    switch (event.type) {
      case 'tool_start': {
        const title = clean(describeStep({ id: event.toolUseId, type: 'tool', status: 'running', toolName: event.toolName, toolInput: event.toolInput, intent: event.toolIntent, displayName: event.toolDisplayName, timestamp: 0 } as ActivityItem).text)
        say({ type: 'tool', id: event.toolUseId, tool: event.toolName, title, input: event.toolInput, ...(event.parentToolUseId ? { in: event.parentToolUseId } : {}) })
        note?.(`▸ ${title}`)
        return
      }
      case 'tool_result':
        return say({ type: 'tool_end', id: event.toolUseId, ok: event.isError !== true, output: event.result.length > OUTPUT_KEPT ? `${event.result.slice(0, OUTPUT_KEPT)}…` : event.result })
      case 'text_complete':
        if (event.text.trim()) say({ type: 'text', text: event.text, ...(event.parentToolUseId ? { in: event.parentToolUseId } : {}) })
        return
      case 'error':
        failure = event.error
        return say({ type: 'error', message: event.error })
      case 'typed_error':
        failure = [event.error.title, event.error.message].filter(Boolean).join(': ')
        return say({ type: 'error', message: failure })
      // The model did not answer and is asked again: without a word this looks as if nothing happened, for half a minute
      case 'retry':
        if (event.phase !== 'backoff') return
        note?.(clean(event.message))
        return say({ type: 'waiting', message: event.message })
      // It tried again and went on
      case 'text_delta':
        failure = null
        return
      case 'info':
        if (!event.limit) return
        ending = 'limit'
        limitWords = event.message
        return
      case 'complete': return isCounted()
      case 'interrupted': ending ??= 'stopped'
    }
  }
  const cost = () => chat?.session.tokenUsage?.costUsd ?? 0

  const onAbort = () => stop()
  signal.addEventListener('abort', onAbort, { once: true })
  if (signal.aborted) onAbort()
  engine.onLost(() => {
    if (!engine.lastProblem) return
    failure ??= engine.lastProblem instanceof Error ? engine.lastProblem.message : String(engine.lastProblem)
    end()
  })
  // Another engine answers now: the turn that ran in the one before did not go on
  engine.onBack(() => {
    isReading = true
    void chat.load(true).catch((error: unknown) => { failure ??= error instanceof Error ? error.message : String(error) }).then(() => {
      isReading = false
      if (chat.isWorking) return
      // Only the line to it may have been cut, and the work came to its end meanwhile
      if (!answerOf(chat)) failure ??= 'The engine ended in the middle of the work.'
      end()
    })
  })
  say({ type: 'start', chat: chatId, folder: chat.session.workingDirectory ?? '', model: chat.session.model ?? null, mode: chat.session.permissionMode ?? null })
  if (given.file) {
    const stored = await engine.api.storeAttachment(chatId, given.file)
    await chat.send(given.text, {}, undefined, { attachments: [{ ...given.file, storedPath: stored.storedPath }], stored: [stored] })
  } else await chat.send(given.text)
  if (chat.problem) { failure = chat.problem; end() }
  await over
  // A turn that is stopped ends first, and what it used is counted after that. An engine that is gone will not say it any more
  if (ending) {
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([counted, new Promise<void>((done) => { timer = setTimeout(done, COUNTED_WITHIN_MS) })])
    clearTimeout(timer)
  }
  signal.removeEventListener('abort', onAbort)

  const text = answerOf(chat)
  // A chat that had reached its limit before does not even begin
  const limit = ending === 'limit' || (!!failure && isCostLimitReached(cost(), chat.session.costLimitUsd ?? undefined))
  const outcome: Outcome = limit ? 'limit' : ending === 'stopped' ? 'stopped' : failure ? 'failed' : refused ? 'refused' : 'done'
  const code: ExitCode = { limit: EXIT.limit, stopped: EXIT.interrupted, failed: EXIT.failed, refused: EXIT.refused, done: EXIT.done }[outcome]
  const usage = chat.session.tokenUsage
  if (isJson) say({ type: 'end', outcome, code, text, steps: steps.size, refused, cost_usd: cost(), tokens: { input: usage?.inputTokens ?? 0, output: usage?.outputTokens ?? 0 }, chat: chatId })
  else if (text) options.out(text)
  if (limit) options.note?.(limitWords || clean(failure ?? 'A limit is reached.'))
  chat.close()
  if (failure && !limit && !isJson) throw new FailedError(clean(failure))
  return code
}

function whatOf(request: PermissionRequest): string {
  return clean(request.command ?? request.description ?? request.toolName).split('\n')[0]!.slice(0, 300)
}

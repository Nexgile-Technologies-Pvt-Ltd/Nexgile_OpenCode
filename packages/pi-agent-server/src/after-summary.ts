import { randomUUID } from 'node:crypto'
import type { ContextEvent, ExtensionAPI, InlineExtension } from '@earendil-works/pi-coding-agent'
import type { PiAfterSummaryRequest } from '../../shared/src/agent/backend/pi/protocol.ts'
import { afterSummaryCharacters } from '../../shared/src/agent/core/after-summary.ts'

/**
 * What holds for the work, said again right after Pi shortened the chat by itself.
 *
 * The host puts the folder's rules, the list of skills and the like into a message once, and again with the next message
 * after a summary took its place. A run that goes on by itself for hours gets no next message: from its first summary on
 * it knew of them only what the model that wrote the summary had thought of use for the step at hand. So the host is asked
 * before the summary is written, and its words go into the chat right behind it.
 */

export const AFTER_SUMMARY_EXTENSION_NAME = 'nexgile-after-summary'
/** The kind of the message in Pi's journal. The host's own list of the chat does not have it. */
export const AFTER_SUMMARY_MESSAGE = 'nexgile-after-summary'
/** The host reads a few files for its answer. Without one the summary is written as before. */
export const AFTER_SUMMARY_WAIT_MS = 10_000

/** What the request for the summary says about it, so that the same is not in the chat twice. */
export const SAID_AGAIN_RULE = `# What the assistant is told again
Right after this summary the app itself tells the assistant again, word for word: the rules of the folder (\`<steering_context>\`), the list of its skills, the state of its session, and, where it works for a project, its task with the rules for it. Do not copy those. Write only what came of them: what was decided, and which of their points are done.
That is not true of what a person said in this chat: keep each rule, wish and decision of a person as exactly as before.`

const isSaidAgain = (message: ContextEvent['messages'][number]): boolean => message.role === 'custom' && message.customType === AFTER_SUMMARY_MESSAGE

export interface AfterSummary {
  extension: InlineExtension
  /** Whether the summary that is being written is followed by the host's words. */
  isFollowed(): boolean
  /** Whether they stand in the chat now, asked once for each shortening. */
  takeSaid(): boolean
  handleResponse(requestId: string, text: string | null): void
}

export function createAfterSummary({ send, windowOf, append, waitMs = AFTER_SUMMARY_WAIT_MS }: {
  send: (request: PiAfterSummaryRequest) => void
  /** The tokens that the chat may take. */
  windowOf: () => number
  /** Writes the words at the end of the chat, where the next request to the model finds them. */
  append: (text: string) => void
  waitMs?: number
}): AfterSummary {
  const pending = new Map<string, (text: string | null) => void>()
  let text: string | null = null
  let isSaid = false

  const ask = (signal: AbortSignal): Promise<string | null> => new Promise(resolve => {
    const requestId = `pi-after-summary-${randomUUID()}`
    const settle = (answer: string | null) => {
      clearTimeout(timer)
      signal.removeEventListener('abort', stopped)
      pending.delete(requestId)
      resolve(answer?.trim() ? answer : null)
    }
    const stopped = () => settle(null)
    const timer = setTimeout(stopped, waitMs)
    if (signal.aborted) return settle(null)
    signal.addEventListener('abort', stopped, { once: true })
    pending.set(requestId, settle)
    send({ type: 'after_summary_request', requestId, maxChars: afterSummaryCharacters(windowOf()) })
  })

  const factory = (pi: ExtensionAPI): void => {
    pi.on('session_before_compact', async event => {
      text = null
      isSaid = false
      // After /compact the person writes next, and their message brings it all along
      if (event.reason !== 'manual') text = await ask(event.signal)
      return undefined
    })
    pi.on('session_compact', () => {
      if (text === null) return
      append(text)
      text = null
      isSaid = true
    })
    pi.on('session_compact_failed', () => { text = null })
    // Two shortenings close together: the newest messages, kept word for word, begin with the words behind the last one
    pi.on('context', ({ messages }) => {
      const last = messages.findLastIndex(isSaidAgain)
      return { messages: messages.filter((message, at) => at === last || !isSaidAgain(message)) }
    })
  }

  return {
    extension: { name: AFTER_SUMMARY_EXTENSION_NAME, factory, hidden: true },
    isFollowed: () => text !== null,
    takeSaid: () => {
      const said = isSaid
      isSaid = false
      return said
    },
    handleResponse: (requestId, answer) => pending.get(requestId)?.(answer),
  }
}

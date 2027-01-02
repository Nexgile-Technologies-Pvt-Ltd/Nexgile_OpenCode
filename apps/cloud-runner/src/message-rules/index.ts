/**
 * CTL-13 (#2393): the rules of the organisation for what goes to a model, held in this workspace (docs/cloud/message-rules.md).
 *
 *   `../rules` (which of them count for a chat) → `gate.ts` (every request, in the key proxy) → `checker.ts`, `worker.ts` (looks at texts, on a thread)
 *                                                              `asks.ts` (a model about a subject, and an own service: through the platform)  ↗
 *   `in-chats.ts` (before a text is kept, for the chats, `@nexgile/shared/message-rules`)       ↗  `book.ts` (what is written down, what was let through)
 *   `agent-records.ts` (what an agent writes down for itself, when it rests) → `gate.ts`
 *   `while-typing.ts` (suggestions in the code editor, which belong to no chat) → `checker.ts`
 *
 * What was found goes to the platform as events, which wait in the runner's outbox while it is away.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { MESSAGE_RULE_LIMITS } from '@nexgile/platform-client/schemas/message-rules'
import type { RunnerEventEntry } from '../events-outbox.ts'
import { type MessageRulesHere, NOT_KNOWN_YET } from '../rules/index.ts'
import { isWorkstreamChat, type MessageRulesInForce } from '@nexgile/shared/message-rules'
import { AgentRecords } from './agent-records.ts'
import { MessageBook } from './book.ts'
import { type AsksOthers, MessageChecker } from './checker.ts'
import { type HitHere, MessageGate } from './gate.ts'
import { MessageRulesInChats } from './in-chats.ts'
import { MessageRulesWhileTyping } from './while-typing.ts'

export { createAsks } from './asks.ts'
export const MESSAGE_BOOK_FILE = 'message-rules.json'

export interface MessageRulesOptions {
  configDir: string
  /** `work`: what it comes from beside that. */
  rulesOf: (sessionId: string | null, work?: readonly string[]) => MessageRulesHere | typeof NOT_KNOWN_YET | null
  /** The chat that an agent works for; null: nobody can say. */
  sessionOf: (agent: string) => string | null
  /** Whose suggestions an agent asks for while they type; null: it asks for something else, or nobody can say. */
  typistOf?: (agent: string) => string | null
  /** Whether an agent works for the chat now. */
  isBusy: (sessionId: string) => boolean
  /** Whoever a chat works for now. */
  personOf: (sessionId: string) => string | null
  asks?: AsksOthers
  emit: (events: RunnerEventEntry[]) => void
  log: (fields: Record<string, unknown>, level?: 'info' | 'warn' | 'error') => void
  /** How long an agent rests before what it wrote is looked at. */
  restMs?: number
}

export interface MessageRules {
  /** Whether anything is looked for in this workspace. */
  isOn: () => boolean
  look: MessageGate['look']
  /** For the chats; null: nothing is looked for in this one. */
  ofChat: (sessionId: string, work?: readonly string[]) => MessageRulesInForce | null
  /** For suggestions while somebody types; null: nothing is looked for. */
  whileTyping: () => MessageRulesWhileTyping | null
  /** Looks at what the agents wrote before the runner ended. */
  start: () => void
  forget: (sessionId: string) => void
  stop: () => void
}

export function createMessageRules(o: MessageRulesOptions): MessageRules {
  const file = join(o.configDir, MESSAGE_BOOK_FILE)
  const hits = (all: HitHere[]): void => {
    const at = new Date().toISOString()
    o.emit(all.map(({ id, sessionId: chat, person: writer, ...data }) => {
      const sessionId = chat !== null && isWorkstreamChat(chat) ? null : chat
      const person = writer ?? (sessionId === null ? null : o.personOf(sessionId))
      return { id, type: 'message_rule.hit', at, ...(sessionId !== null && { sessionId }), ...(person !== null && { userId: person }), data }
    }))
  }
  // A workspace without rules has none of it, not even the file
  let made: { gate: MessageGate; book: MessageBook; checker: MessageChecker; records: AgentRecords; chats: MessageRulesInChats; typing: MessageRulesWhileTyping } | null = null
  const begin = () => {
    if (made) return made
    const book = new MessageBook(file, (fields) => o.log(fields, 'warn'))
    book.takeOwed(hits)
    const checker = new MessageChecker({ secret: book.secret, log: o.log, ...(o.asks && { asks: o.asks }) })
    const gate = new MessageGate({ sessionOf: o.sessionOf, ...(o.typistOf && { typistOf: o.typistOf }), rulesOf: o.rulesOf, checker, book, hits, excerpt: MESSAGE_RULE_LIMITS.excerpt })
    const records = new AgentRecords({ book, clean: (texts, sessionId, signal) => gate.clean(texts, sessionId, signal), isBusy: o.isBusy, log: o.log, ...(o.restMs !== undefined && { restMs: o.restMs }) })
    const chats = new MessageRulesInChats({ rulesOf: o.rulesOf, personOf: o.personOf, checker, book, gate, records, hits })
    return (made = { book, checker, gate, records, chats, typing: new MessageRulesWhileTyping({ rulesOf: () => o.rulesOf(null), checker, hits }) })
  }
  const isOn = () => o.rulesOf(null) !== null
  return {
    isOn,
    look: async (request, signal) => (isOn() ? begin().gate.look(request, signal) : null),
    ofChat: (sessionId, work) => (o.rulesOf(sessionId, work) === null ? null : begin().chats),
    whileTyping: () => (isOn() ? begin().typing : null),
    start: () => { if (isOn() && existsSync(file)) begin() },
    forget: (sessionId) => {
      if (!made && !existsSync(file)) return
      const { book, gate, chats } = begin()
      book.forget(sessionId)
      gate.forget(sessionId)
      chats.forget(sessionId)
    },
    stop: () => {
      made?.records.close()
      made?.book.stop()
      made?.checker.close()
      made = null
    },
  }
}

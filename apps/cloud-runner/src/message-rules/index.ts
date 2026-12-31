/**
 * CTL-13 (#2393): the rules of the organisation for what goes to a model, held in this workspace (docs/cloud/message-rules.md).
 *
 *   `../rules` (which of them count for a chat) → `gate.ts` (every request, in the key proxy) → `checker.ts`, `worker.ts` (looks at texts, on a thread)
 *                                                                                               `book.ts` (what is written down, what was let through)
 *
 * What was found goes to the platform as events, which wait in the runner's outbox while it is away.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { MESSAGE_RULE_LIMITS } from '@nexgile/platform-client'
import type { RunnerEventEntry } from '../events-outbox.ts'
import { type MessageRulesHere, NOT_KNOWN_YET } from '../rules/index.ts'
import { MessageBook } from './book.ts'
import { MessageChecker } from './checker.ts'
import { type HitHere, MessageGate } from './gate.ts'

export const MESSAGE_BOOK_FILE = 'message-rules.json'

export interface MessageRulesOptions {
  configDir: string
  rulesOf: (sessionId: string | null) => MessageRulesHere | typeof NOT_KNOWN_YET | null
  /** The chat that an agent works for; null: nobody can say. */
  sessionOf: (agent: string) => string | null
  /** Whoever a chat works for now. */
  personOf: (sessionId: string) => string | null
  emit: (events: RunnerEventEntry[]) => void
  log: (fields: Record<string, unknown>, level?: 'info' | 'warn' | 'error') => void
}

export interface MessageRules {
  /** Whether anything is looked for in this workspace. */
  isOn: () => boolean
  look: MessageGate['look']
  forget: (sessionId: string) => void
  stop: () => void
}

export function createMessageRules(o: MessageRulesOptions): MessageRules {
  const file = join(o.configDir, MESSAGE_BOOK_FILE)
  const hits = (all: HitHere[]): void => {
    const at = new Date().toISOString()
    o.emit(all.map(({ id, sessionId, ...data }) => {
      const person = sessionId === null ? null : o.personOf(sessionId)
      return { id, type: 'message_rule.hit', at, ...(sessionId !== null && { sessionId }), ...(person !== null && { userId: person }), data }
    }))
  }
  // A workspace without rules has none of it, not even the file
  let made: { gate: MessageGate; book: MessageBook; checker: MessageChecker } | null = null
  const begin = () => {
    if (made) return made
    const book = new MessageBook(file, (fields) => o.log(fields, 'warn'))
    const checker = new MessageChecker({ secret: book.secret, log: o.log })
    return (made = { book, checker, gate: new MessageGate({ sessionOf: o.sessionOf, rulesOf: o.rulesOf, checker, book, hits, excerpt: MESSAGE_RULE_LIMITS.excerpt }) })
  }
  const isOn = () => o.rulesOf(null) !== null
  return {
    isOn,
    look: async (request, signal) => (isOn() ? begin().gate.look(request, signal) : null),
    forget: (sessionId) => { if (made || existsSync(file)) begin().book.forget(sessionId) },
    stop: () => {
      made?.book.stop()
      made?.checker.close()
      made = null
    },
  }
}

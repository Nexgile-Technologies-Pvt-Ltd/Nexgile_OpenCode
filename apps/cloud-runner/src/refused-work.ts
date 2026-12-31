/**
 * What administrators read of an agent, or of somebody at a terminal, that was kept from something in this workspace (LST-3,
 * docs/cloud/rule-sets.md "Who tried it"): the runner event `work.refused`, from which the platform writes the audit row
 * `workspace.work_refused`.
 *
 * An agent that is refused often tries again, and one page can ask for a hundred addresses. So the same thing is told once an hour for
 * a chat and its person, and a chat tells at most `MOST_AN_HOUR` things in an hour; what has no chat counts together. What is told holds the kind of the rule and, for an
 * address, its host: never a command, a name of a file or a text.
 */
import { isWorkstreamChat } from '@nexgile/shared/message-rules'
import type { RefusedWork } from '@nexgile/shared/rule-sets/refused-work'
import { OTHER_COMMANDS, sessionOfShell } from '@nexgile/shared/sandbox'
import type { RunnerEventEntry } from './events-outbox.ts'

export const MOST_AN_HOUR = 20
const HOUR_MS = 3_600_000

export interface RefusedWorkOptions {
  /** False while the platform did not say who may do what: that is no answer about anybody. */
  areRightsKnown: () => boolean
  /** The chat to which an agent belongs that another one started; null: it is a chat itself, or none. */
  chatOf: (sessionId: string) => string | null
  /** Whoever a chat works for now, the one who is asked first in front. */
  askersOf: (sessionId: string) => string[]
  /** Whoever the workspace belongs to, for whom works what nobody asked for. */
  owner: () => string | undefined
  /** Who sits at the terminals of a chat now. */
  peopleAt: (sessionId: string) => string[]
  emit: (events: RunnerEventEntry[]) => void
  now?: () => number
}

/** A merge that the workspace's own way to the Git server refused: `id` is a chat, the shell of one, or the name for commands of none (`session-git.ts`). */
export function refusedMerge(id: string, [person]: readonly string[]): RefusedWork {
  const shell = sessionOfShell(id)
  return { by: 'right', what: 'merge', sessionId: id === OTHER_COMMANDS ? undefined : shell ?? id, from: person ? [`person:${person}`] : [], isTyped: shell !== undefined }
}

/** The listener for `onRefusedWork`. */
export function tellRefusedWork({ areRightsKnown, chatOf, askersOf, owner, peopleAt, emit, now = Date.now }: RefusedWorkOptions): (refused: RefusedWork) => void {
  /** When each thing was last told, by the chat it was in. */
  const told = new Map<string, Map<string, number>>()
  const personOf = ({ from, isTyped }: RefusedWork, sessionId: string | undefined): string | undefined => {
    const named = from?.find((one) => one.startsWith('person:'))?.slice('person:'.length)
    if (named) return named
    if (isTyped) {
      const there = sessionId ? peopleAt(sessionId) : []
      // nobody knows which of several people typed it
      return there.length === 1 ? there[0] : undefined
    }
    return (sessionId ? askersOf(sessionId)[0] : undefined) ?? owner()
  }
  return (refused) => {
    const { by, what, host, isTyped } = refused
    if (by === 'right' && !areRightsKnown()) return
    const sessionId = refused.sessionId && (chatOf(refused.sessionId) ?? refused.sessionId)
    const at = now()
    const person = personOf(refused, sessionId)
    for (const [chat, things] of told) {
      for (const [thing, when] of things) if (at - when >= HOUR_MS) things.delete(thing)
      if (things.size === 0) told.delete(chat)
    }
    const chat = sessionId ?? ''
    const things = told.get(chat) ?? new Map<string, number>()
    const thing = JSON.stringify([by, what, host, person, isTyped === true])
    if (things.has(thing) || things.size >= MOST_AN_HOUR) return
    told.set(chat, things.set(thing, at))
    emit([{
      id: crypto.randomUUID(),
      type: 'work.refused',
      at: new Date(at).toISOString(),
      // a workstream's own chat is no session that the platform knows
      ...(sessionId && !isWorkstreamChat(sessionId) && { sessionId }),
      ...(person && { userId: person }),
      data: { by, what, ...(host && { host: host.toLowerCase().slice(0, 253) }), ...(isTyped && { typed: true as const }) },
    }])
  }
}

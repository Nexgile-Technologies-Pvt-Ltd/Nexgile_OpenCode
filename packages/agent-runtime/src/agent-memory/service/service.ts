/**
 * What a memory service of another company has to do for the memory of an area (#2083). Whoever adds one writes this interface once over its HTTP
 * interface, and a line in `kinds.ts`; everything else is here: what may leave, what is sent when, the proof, the way back and the page.
 * docs/agents/memory.md, "How a second service is made", says how.
 *
 * It keeps a text exactly as it is given. One that makes something else out of it, or cannot delete, does not pass the trial (`trial.ts`).
 */

/** An entry of the memory, as it is sent. */
export interface OutsideEntry {
  /** Names it in this Runtime. The service gives it back with the entry, so an entry whose answer was lost is found again, and never sent twice. */
  key: string
  version: number
  text: string
  /** Of whom it is. One name for all agents. */
  about: string
  /** Which memory of which agent, for a question about this one alone. */
  memory: string
  package: string
  agent: string
  at: Date
  /** From then on nobody reads it any more. */
  until: Date
}

/** An entry, as the service shows it. */
export interface StandingEntry {
  /** Its id in the service. */
  id: string
  /** Null: this Runtime has not written it. */
  key: string | null
  text: string
  /** It has the entry and does not show its text yet: it is still reading it (`coming`), or could not (`failed`). `text` says nothing then. Left out: this is its text. */
  still?: 'coming' | 'failed'
}

/** All entries of an area, those about somebody, or those of one memory about them. */
export interface Within {
  space: string
  about?: string
  memory?: string
}

export interface MemoryService {
  /** Rejects when the key does not hold. */
  check(signal: AbortSignal): Promise<void>
  /** Gives the id. The text is kept as it is, and nothing is made out of it. */
  write(space: string, entry: OutsideEntry, signal: AbortSignal): Promise<string>
  /** Null: there is none with this id. */
  read(space: string, id: string, signal: AbortSignal): Promise<StandingEntry | null>
  /** False: there is none with this id. */
  correct(space: string, id: string, entry: OutsideEntry, signal: AbortSignal): Promise<boolean>
  /** What is not there needs no deletion. It may take a moment in the service: whoever calls asks again. */
  delete(space: string, ids: readonly string[], signal: AbortSignal): Promise<void>
  /**
   * A page. `after`: what the page before has said of the next one; null is the first one. Left out: it has no list. Then the Runtime asks for each entry
   * by its id, does not see what somebody else has added, and needs `standing` and `idOf`.
   */
  list?(within: Within, after: string | null, signal: AbortSignal): Promise<{ entries: StandingEntry[]; next: string | null }>
  /** The id of an entry whose answer was lost, by its key. One that keeps an entry with the same key once can write it again for that. Null: it is not there. Left out: the Runtime looks through the list. */
  idOf?(space: string, entry: OutsideEntry, signal: AbortSignal): Promise<string | null>
  /** Deletes everything about somebody at once, also what others have added. Asked only when nothing about them is to stay, and with the same proof as `delete`. */
  forget?(space: string, about: string, signal: AbortSignal): Promise<void>
  /** Which of these entries of one memory stand there now. Only for a service that cannot list the entries of one memory, or nothing at all. */
  standing?(within: Within, ids: readonly string[], signal: AbortSignal): Promise<StandingEntry[]>
  /** Nothing of this area is there any more: what the service keeps for its place goes too. Only for one that counts places. */
  close?(space: string, signal: AbortSignal): Promise<void>
  /** Those that a question is about, the best one first, with how much they say the same, up to 1. `Within.about` is always there when the kind finds in one person alone (`kinds.ts`). Left out: it cannot find, and the Runtime compares by itself. */
  find?(within: Within, question: string, most: number, signal: AbortSignal): Promise<Array<{ id: string; likeness: number }>>
}

/**
 * `away`: no answer, not in time, or one that says that something is broken there. `busy`: it asks for patience. `key`: it does not take the key.
 * `refused`: it does not take this request, and would not take it later either.
 */
export type ServiceTrouble = 'away' | 'busy' | 'key' | 'refused'

/** No message holds a text of an entry, a subject or the key. */
export class ServiceProblem extends Error {
  constructor(
    readonly code: ServiceTrouble,
    message: string,
    /** So long the service wants to be left alone. */
    readonly waitMs: number | null = null,
  ) {
    super(message)
    this.name = 'ServiceProblem'
  }
}
/** Its quota is used up: it takes nothing new, and deletes all the same. */
export class NoRoomThere extends ServiceProblem {}

const KEY = /^(memory-[A-Za-z0-9-]{1,80})\/(\d{1,9})$/
export const keyOfEntry = ({ memory, number }: { memory: string; number: number }): string => `${memory}/${number}`
/** Null: no entry of this Runtime has this key. */
export function entryOfKey(key: string | null): { memory: string; number: number } | null {
  const [, memory, number] = KEY.exec(key ?? '') ?? []
  return memory === undefined || number === undefined ? null : { memory, number: Number(number) }
}

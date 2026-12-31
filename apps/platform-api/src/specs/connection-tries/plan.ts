/**
 * SWI-2 (#2272): what the try of a connection with a real account is made of. Each connection has its steps as data beside its own code
 * (`knowledge/meetings/try.ts` and so on), so that whoever changes one changes the other; `plans.ts` has them all. The words of a step are in
 * the strings file: `specs.tries.step.<system or family>.<step>`.
 *
 * A step checks itself where it can: it looks at the connection, at the other system through it, or at what arrived since the try began, and
 * answers with numbers and a word of ours. **It never answers with a name, an address, a secret or a text**, neither to the page nor to a log.
 * What no program can see is a question to the person (`check` absent).
 */
import type { ConnectionTryCost, TryPlace, TrySeen, TryWrong } from '@nexgile/platform-client'
import type { OrgTx, Tx } from '@nexgile/db'
import type { AppDeps } from '../../http/deps.ts'
import type { ConnectionCaller } from '../../knowledge/connections/service.ts'

export interface TryAt {
  orgId: string
  caller: ConnectionCaller
  /** When the try began: what was there before proves nothing. */
  began: Date
  now: Date
  deps: Pick<AppDeps, 'config' | 'flags' | 'knowledgeConnections' | 'knowledgeTranscriber'>
  /** Reads in the organisation, for the platform. Nothing of what is read there leaves a step but a number. */
  read<T>(name: string, work: (tx: OrgTx) => Promise<T>): Promise<T>
}

/** What one look saw. */
export type Look =
  | { state: 'passed'; seen: TrySeen[] }
  /** `waiting`: nothing is wrong, it is not there yet. */
  | { state: 'waiting' | 'failed'; wrong: TryWrong; seen: TrySeen[] }

export const passed = (seen: Readonly<Record<string, number>> = {}): Look => ({ state: 'passed', seen: seenOf(seen) })
export const waiting = (wrong: TryWrong, seen: Readonly<Record<string, number>> = {}): Look => ({ state: 'waiting', wrong, seen: seenOf(seen) })
export const failed = (wrong: TryWrong, seen: Readonly<Record<string, number>> = {}): Look => ({ state: 'failed', wrong, seen: seenOf(seen) })
/** How long something took, as a person says it: seconds below two minutes, then whole minutes. */
export const lasted = (word: 'after' | 'took' | 'sound', seconds: number): Record<string, number> => (seconds < 120 ? { [`${word}_seconds`]: Math.round(seconds) } : { [`${word}_minutes`]: Math.round(seconds / 60) })
/** What is nothing is not said. */
const seenOf = (seen: Readonly<Record<string, number>>): TrySeen[] => Object.entries(seen).flatMap(([what, n]) => (n > 0 ? [{ what, n: Math.round(n * 10) / 10 }] : []))

export interface TryStep {
  id: string
  /** Absent: a question to the person. */
  check?(at: TryAt): Promise<Look>
}

/** What came since it was switched on, in one organisation or, without one, in all. */
export interface TryNumbers {
  arrived: number
  failed: number
  slow: number
}

export interface TryPlan {
  place: TryPlace
  /** How long a person needs who does it for the first time, from the reports in #1104. */
  minutes: number
  cost: ConnectionTryCost
  /** What is needed before one begins: words of the strings file, `specs.tries.need.<word>`. */
  needs: readonly string[]
  steps: readonly TryStep[]
  numbers(tx: Tx, orgId: string | null, since: Date): Promise<TryNumbers>
}

/** A number of the database is a string where it is large. */
export const numbersOf = (row: Partial<Record<keyof TryNumbers, number | string | null>> | undefined): TryNumbers => ({ arrived: Number(row?.arrived ?? 0), failed: Number(row?.failed ?? 0), slow: Number(row?.slow ?? 0) })

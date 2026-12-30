/** The two ways in which an index of our own lies in a store of the company: part by part (`own-parts.ts`), and as whole files (`own-files.ts`). `own-writer.ts` says when each thing is done, and these say how. */
import type { Clock } from '../contracts/index.ts'
import type { OwnIndexRow, PartKey, Store, ToRemove, ToWrite, Written } from '../store/index.ts'
import type { OwnIndexPlace } from './own-index.ts'

/** One request: less than the time for which a program holds an index, so that none of its requests is on its way when another one goes on. */
export const REQUEST_MS = 30_000

export interface OwnAt {
  areaId: string
  place: OwnIndexPlace
  row: OwnIndexRow
}

export interface OwnWay {
  /** Gives the id that the store has for it. Null: it is known there by our name. */
  make(at: OwnAt, signal: AbortSignal): Promise<string | null>
  drop(at: OwnAt, signal: AbortSignal): Promise<void>
  /** Now and then: takes out what is over there and nobody here knows, and has written again what is gone. */
  compare?(at: OwnAt, signal: AbortSignal): Promise<void>
  /** False: somebody wants that nothing more is done. */
  write(at: OwnAt, documents: readonly ToWrite[], signal: AbortSignal): Promise<boolean>
  remove(at: OwnAt, gone: readonly ToRemove[], signal: AbortSignal): Promise<boolean>
  /** Whether a search finds something. `takesLong`: that it does not yet is usual there. */
  finds(at: OwnAt, one: { vector: Float32Array; version: number; words: string }, signal: AbortSignal): Promise<{ is: boolean; takesLong: boolean }>
}

/** What both of them need of the program that writes. */
export interface OwnTools {
  store: Store
  clock: Clock
  /** False: somebody has pressed Stop, or takes this index away. */
  mayGoOn(at: OwnAt, signal: AbortSignal): Promise<boolean>
  /** So long the next request to this place has to wait. Zero: it goes now, and is counted. */
  waitFor(place: OwnIndexPlace, perMinute: number | undefined): number
  /** The texts of these parts and the names of their documents, as the rules of the area let them leave. One that may not is not among them. */
  textsOf(areaId: string, keys: readonly PartKey[]): Promise<Map<string, { text: string; title: string }>>
  /** Written down only as long as this program holds the index. */
  areWritten(at: OwnAt, documents: readonly Written[]): Promise<void>
  areRemoved(at: OwnAt, documents: ReadonlyArray<{ document: string }>): Promise<void>
}

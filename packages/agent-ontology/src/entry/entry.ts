import type { ApprovedSchema, EntryState, Source, Validity } from '@nexgile/agent-spec/schema'
import type { z } from 'zod'
import type { EntryKind } from '../kinds.ts'
import type { OpenPoint } from './open.ts'

export type Approved = z.infer<typeof ApprovedSchema>

/**
 * What an entry says: every field of its file except `state` and `approved`, which the program writes.
 *
 * The fields of a kind (the fields of an object, the call of an action) are not named here, because a draft may still miss some of them.
 * Whether an entry is complete is asked with its schema of `@nexgile/agent-spec/schema` before somebody approves it.
 */
export interface EntryFields {
  title: string
  description?: string
  /** Where it comes from. Without it, an entry cannot be tested or approved. */
  source?: Source | Source[]
  owner?: string
  valid?: Validity
  [field: string]: unknown
}

export interface EntryContent extends EntryFields {
  id: string
}

/** Who does something. A program is never a person, whatever name it gives itself. */
export type Actor =
  | { kind: 'person'; id: `person:${string}`; /** The roles this person has now: `role:finance-head`. */ roles: readonly string[] }
  | { kind: 'program'; name: string }

/** A content that somebody approved, with the approval. */
export interface ApprovedVersion {
  content: EntryContent
  approved: Approved
}

/** What a machine found for an entry that a person changed or approved. It waits beside the entry until a person takes it or not. */
export interface Proposal {
  content: EntryContent
  /** The digest of `content`, to name the proposal and to see it only once. */
  digest: string
  at: string
  /** What the machine could not know about it. */
  open?: OpenPoint[]
  /** It says all of the entry (by-name.ts): an owner, days or an answer of somebody that are not in it are gone when it is taken. */
  whole?: true
}

/** One entry of the business map. */
export interface MapEntry {
  kind: EntryKind
  content: EntryContent
  state: EntryState
  /** Of a variant: its rule is about money, although the variant itself may not say so. */
  ofMoney?: true
  /** Who approved `content`. There only in the state `approved`, and kept in `outdated` to show what was approved before. */
  approved?: Approved
  /** The approved content that stays in use while `content` is a newer draft of it. */
  inUse?: ApprovedVersion
  /** Who wrote `content` last: a person's words are never overwritten by a machine. */
  writtenBy: Actor
  writtenAt: string
  /** What a machine guessed or could not know about `content`. Gone when a person answers it or approves the entry. */
  open?: OpenPoint[]
  /** What the automatic checks said about `content`. */
  checks?: CheckReport
  /** Why it is outdated. */
  outdated?: { at: string; by: Actor; reason: string }
  /** The place in the source that a machine found it at. It joins a new find with this entry. */
  origin?: string
  /** What the machine found last, as text. The same find again is no news. */
  lastFound?: string
  /** The sentences of papers that were offered last for an entry of a person, as a digest: what somebody turned down does not come back. */
  offered?: string
  proposals?: Proposal[]
  /** The digests of the whole contents (`Proposal.whole`) that somebody turned down, the last ones: a program that sends its files again each night does not ask again. */
  turnedDown?: string[]
}

export interface CheckResult {
  name: string
  /** `not_run` is not a pass. */
  outcome: 'passed' | 'failed' | 'not_run'
  note?: string
}

export interface CheckReport {
  at: string
  by: Actor
  digest: string
  results: CheckResult[]
}

/** What is left of an entry that a person took out: its id, which nothing else may get, and what a machine found there again. */
export interface RemovedEntry {
  kind: EntryKind
  id: string
  title: string
  at: string
  by: Actor
  origin?: string
  lastFound?: string
  /** A machine found it again, with this content. It stays removed. */
  foundAgain?: { at: string; content: EntryContent }
}

export interface BusinessMap {
  entries: MapEntry[]
  removed: RemovedEntry[]
}

export const EMPTY_MAP: BusinessMap = { entries: [], removed: [] }

/** The name of an entry in a map: ids are used once for each kind, as the folders of a package. */
export const entryKey = (kind: EntryKind, id: string): string => `${kind}/${id}`
export const keyOf = (entry: { kind: EntryKind; content: { id: string } }): string => entryKey(entry.kind, entry.content.id)

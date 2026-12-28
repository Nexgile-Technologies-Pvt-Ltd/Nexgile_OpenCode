/**
 * What HTTP alone cannot say: a file that is made first and filled afterwards, a number that has to be looked up, a question in a language of
 * the system. A description names such a function in `code` or `prepare`, and it lies in `./<system>.ts`. Whoever calls it gives it a way to ask
 * the system: the function never sees the secret, and cannot ask anybody else. A request that changes something is sent once, as in every action.
 */
import type { Json, JsonObject } from '../json.ts'
import type { AppRequest, RunName } from '../schema/index.ts'
import type { KindName, RecordKind } from './fields.ts'
import * as freshdesk from './freshdesk.ts'
import * as hubspot from './hubspot.ts'
import * as intercom from './intercom.ts'
import * as zendesk from './zendesk.ts'

export { fieldNameOf } from '../names.ts'
export * from './fields.ts'

export interface AskedAnswer {
  /** Undefined: there was nothing in it. */
  value: Json | undefined
  /** The header `ETag`. */
  version: string | null
}

export interface FunctionParts {
  /** The input of the action, with the signs of the system in place of our words (`codes`). */
  input: JsonObject
  run: Partial<Record<RunName, string | null>>
  /** For a system whose search is behind: soon after a call, "not found" does not say that it is not there. */
  now(): Date
  /** One request, written as in a description. `${input.…}` is the input of the action, or `values` when they are given. */
  ask(request: AppRequest, values?: JsonObject): Promise<AskedAnswer>
  /** The fields of the company that the package wants back, by our names for them. It gets no others. */
  own: readonly string[]
  /** Which fields a kind of record has here, as this account sees them. It is kept for a day. `names`: asked again when one of them is not there. */
  fields(kind: string, names?: readonly string[]): Promise<RecordKind>
  /** What whoever reads the answer has to know: "The account may not see the field …". Never a value. */
  note(words: string): void
}

/** Gives the answer as if one request had given it: `answer` of the description says what becomes of it. */
export type AppFunction = (parts: FunctionParts) => Promise<Json>

/**
 * Makes `${made.…}` for the request from the input. A `BadInput` says what is wrong with the input before anything is changed. It may ask, and
 * only to read.
 */
export type Prepare = (parts: FunctionParts) => JsonObject | Promise<JsonObject>

/** How a system says which fields its records have in this company. */
export interface FieldReader {
  /** The kinds of records, when the description does not list them. */
  kinds?(parts: Pick<FunctionParts, 'ask'>): Promise<KindName[]>
  /** One kind with its fields. Null: there is no such kind, or the account may not see it. */
  of(kind: string, parts: Pick<FunctionParts, 'ask'>): Promise<RecordKind | null>
}

/** By the id of the system and the name in `code`. */
export type AppFunctions = Readonly<Record<string, Readonly<Record<string, AppFunction>>>>
/** By the id of the system and the name in `prepare`. */
export type AppPrepares = Readonly<Record<string, Readonly<Record<string, Prepare>>>>
/** By the id of the system, for those with `fields_of`. */
export type FieldReaders = Readonly<Record<string, FieldReader>>

export const FUNCTIONS: AppFunctions = { freshdesk: freshdesk.RUN, hubspot: hubspot.RUN, intercom: intercom.RUN }
export const PREPARES: AppPrepares = { freshdesk: freshdesk.PREPARE, hubspot: hubspot.PREPARE, intercom: intercom.PREPARE, zendesk: zendesk.PREPARE }
export const FIELD_READERS: FieldReaders = { freshdesk: freshdesk.FIELDS, hubspot: hubspot.FIELDS, intercom: intercom.FIELDS, zendesk: zendesk.FIELDS }

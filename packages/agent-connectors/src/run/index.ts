/**
 * What HTTP alone cannot say: a file that is made first and filled afterwards, a number that has to be looked up. A description names such a
 * function in `code`, and it lies in `./<system>.ts`. Whoever calls it gives it a way to ask the system: the function never sees the secret, and
 * cannot ask anybody else. A request that changes something is sent once, as in every action.
 */
import type { Json, JsonObject } from '../json.ts'
import type { AppRequest, RunName } from '../schema/index.ts'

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
  /** One request, written as in a description. `${input.…}` is the input of the action, or `values` when they are given. */
  ask(request: AppRequest, values?: JsonObject): Promise<AskedAnswer>
}

/** Gives the answer as if one request had given it: `answer` of the description says what becomes of it. */
export type AppFunction = (parts: FunctionParts) => Promise<Json>

/** By the id of the system and the name in `code`. */
export type AppFunctions = Readonly<Record<string, Readonly<Record<string, AppFunction>>>>

export const FUNCTIONS: AppFunctions = {}

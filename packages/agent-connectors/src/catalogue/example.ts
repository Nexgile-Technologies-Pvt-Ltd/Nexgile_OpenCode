/** What a page shows of an action with made-up data: what goes in, what the system gets, and what comes back. The tests of the system play the same. */
import type { Json } from '@nexgile/agent-spec/schema'
import type { ActionExample, Examples } from '../schema/index.ts'

export interface ShownExample {
  input: Record<string, Json>
  /** Null: what happened over there began it, and nobody asked. */
  sent: { method: string; path: string; body?: ActionExample['answer'] } | null
  output: Json
}
export interface ShownExamples {
  actions: Record<string, ShownExample>
  starts: Record<string, ShownExample>
}

/** The first example of each: it is the usual one. */
export function shownExamples({ actions, starts = {} }: Examples): ShownExamples {
  const first = <T, S>(all: Record<string, T[]>, made: (one: T) => S): Record<string, S> => Object.fromEntries(Object.entries(all).map(([id, [one]]) => [id, made(one!)]))
  return {
    actions: first(actions, ({ input, request: { method, path, query, body }, output }): ShownExample => ({ input, sent: { method, path: path + queryOf(query), ...(body !== undefined && { body }) }, output })),
    starts: first(starts, ({ input, output }): ShownExample => ({ input, sent: null, output })),
  }
}

/** For a person to read, so nothing is written as `%20`. */
function queryOf(query: Record<string, string | string[]> = {}): string {
  const pairs = Object.entries(query).flatMap(([name, value]) => [value].flat().map((one) => `${name}=${one}`))
  return pairs.length === 0 ? '' : `?${pairs.join('&')}`
}

/**
 * Up to 200 records in one request, each with a result of its own: one that is refused does not stop the others.
 * https://developer.salesforce.com/docs/atlas.en-us.api_rest.meta/api_rest/resources_composite_sobjects_collections.htm
 */
import { BadInput, NotAllowed, NotDone } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import type { FunctionParts } from '../index.ts'
import { idOf, listOf } from './records.ts'

export const MOST_AT_ONCE = 200

export interface Result { id: string | null; isDone: boolean; code: string; why: string }
interface SaveResult { id?: string | null; success: boolean; errors?: Array<{ statusCode: string; message: string }> }

/** Somebody else is writing the same record or the one that it belongs to. It is over in a moment. */
const IS_BUSY = 'UNABLE_TO_LOCK_ROW'
const WAITS = [500, 1_500] as const

/** `isSafe`: doing it twice is as doing it once, so it goes again by itself when no answer comes. */
export async function many({ ask, wait }: Pick<FunctionParts, 'ask' | 'wait'>, method: 'POST' | 'PATCH' | 'DELETE', all: ReadonlyArray<string | JsonObject>, isSafe = method !== 'POST'): Promise<Result[]> {
  if (all.length === 0) return []
  const send = async (some: ReadonlyArray<string | JsonObject>): Promise<Result[]> => {
    const how = { ...(isSafe && { mayRepeat: true as const }), hasDone: (value: Json | undefined) => !Array.isArray(value) || value.length === 0 || value.some((one) => (one as unknown as SaveResult).success !== false) }
    const { value } = method === 'DELETE'
      ? await ask({ method, path: '/composite/sobjects', query: { ids: '${input.ids}', allOrNone: 'false' } }, { ids: some.join(',') }, how)
      : await ask({ method, path: '/composite/sobjects', body: { allOrNone: false, records: '${input.records}' } }, { records: [...some] as Json[] }, how)
    const results = value as unknown as SaveResult[]
    if (!Array.isArray(results) || results.length !== some.length) throw new TypeError('not one result for each record')
    return results.map(({ id, success, errors = [] }) => ({ id: id ?? null, isDone: success === true, code: errors[0]?.statusCode ?? '', why: errors[0]?.message ?? '' }))
  }
  const done = await send(all)
  for (const ms of WAITS) {
    const busy = done.flatMap(({ code }, at) => (code === IS_BUSY ? [at] : []))
    if (busy.length === 0) break
    await wait(ms)
    const again = await send(busy.map((at) => all[at]!))
    for (const [index, at] of busy.entries()) done[at] = again[index]!
  }
  return done
}

/** Nothing of it was done, so the whole action is refused, with the first reason. */
export function noneDone(results: readonly Result[]): void {
  const [first] = results
  if (!first || results.some(({ isDone }) => isDone)) return
  throw first.code.startsWith('INSUFFICIENT_ACCESS') ? new NotAllowed(first.why) : new NotDone(first.why || 'Salesforce refused every one of them, and does not say why.')
}

/** A list of numbers of the input, each once. */
export function idsIn(value: Json | undefined, what: string): string[] {
  const all = listOf<Json>(value).map((one) => idOf(one, what))
  if (all.length === 0) throw new BadInput(`"${what}" is empty.`)
  const once = [...new Map(all.map((id) => [id.slice(0, 15), id])).values()]
  if (once.length > MOST_AT_ONCE) throw new BadInput(`"${what}" has more than ${MOST_AT_ONCE} numbers. Do it in parts.`)
  return once
}

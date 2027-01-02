/** How the functions of the office suites ask, and what they read of an input. */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput, NotYet } from '../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../json.ts'
import type { AppRequest } from '../schema/index.ts'
import { isText } from './common.ts'
import type { AskedAnswer, AskHow, FunctionParts } from './index.ts'

export type Asks = Pick<FunctionParts, 'ask'>
export type Query = Record<string, string | number | boolean | readonly string[] | null | undefined>

/** One question. What stands in `query` and in `at` are values, whatever signs they have in them. */
export async function got(parts: Asks, path: string, { at, values = {}, query = {}, how }: { at?: string; values?: JsonObject; query?: Query; how?: AskHow } = {}): Promise<Json> {
  const asked = valuesFor(query)
  const { value } = await parts.ask({ method: 'GET', ...(at !== undefined && { at }), path, query: asked.places }, { ...values, ...asked.values }, how)
  return value!
}

/** One request with a body, which is a value too. */
export function sent(parts: Pick<FunctionParts, 'ask'>, method: AppRequest['method'], path: string, { at, values = {}, query = {}, body, how }: { at?: string; values?: JsonObject; query?: Query; body?: Json; how?: AskHow } = {}): Promise<AskedAnswer> {
  const asked = valuesFor(query)
  return parts.ask({ method, ...(at !== undefined && { at }), path, query: asked.places, ...(body !== undefined && { body: '${input.body}' }) }, { ...values, ...asked.values, ...(body !== undefined && { body }) }, how)
}
/** What stands behind "?", with its values by their places: a name can have signs in it that no reference takes, such as `$filter`. */
export function valuesFor(query: Query): { places: Record<string, Json>; values: JsonObject } {
  const asked = Object.entries(query).flatMap(([name, value]): Array<[string, Json]> => (value === undefined || value === null ? [] : [[name, value as Json]]))
  return { places: Object.fromEntries(asked.map(([name], index) => [name, `\${input.query_${index}}`])), values: Object.fromEntries(asked.map(([, value], index) => [`query_${index}`, value])) }
}

/** The same for each of them, a few at a time and in their order. */
export async function each<One, Made>(all: readonly One[], work: (one: One) => Promise<Made>, atOnce = 5): Promise<Made[]> {
  const made: Made[] = []
  for (let at = 0; at < all.length; at += atOnce) made.push(...(await Promise.all(all.slice(at, at + atOnce).map(work))))
  return made
}

/** The code with which the system itself has said no. Null after another failure: then nobody knows whether it was done. */
export const refusalIn = (error: unknown): string | null => (error instanceof Error && (error as { kind?: unknown }).kind === 'refused' ? String((error as { code?: unknown }).code) : null)

/** Nobody knows whether it has arrived: no answer came, or one that says nothing. */
const mayHaveArrived = (error: unknown): boolean => error instanceof Error && ['not_known', 'unusable'].includes(String((error as { kind?: unknown }).kind))

/**
 * For a request that `prepares` something which stands there for everybody already, such as a quote without its lines. When its answer is lost, this same try goes on with it, because
 * the next one would know nothing of it and make a second one. The function has written down before how to find it.
 */
export async function preparedOnce<Of>(asked: Promise<Of>, notSeen: string): Promise<Of> {
  try {
    return await asked
  } catch (error) {
    throw mayHaveArrived(error) ? new NotYet(notSeen) : error
  }
}

/** A long answer, which came as a file because other answers are shorter. */
export function jsonIn({ file }: Pick<AskedAnswer, 'file'>): JsonObject {
  try {
    return JSON.parse(new TextDecoder().decode(file!.bytes)) as JsonObject
  } catch {
    throw new TypeError('This is no JSON.')
  }
}

/** Whatever the order of the fields is. */
export const isSameJson = (one: Json | undefined, other: Json | undefined): boolean => JSON.stringify(inOrder(one ?? null)) === JSON.stringify(inOrder(other ?? null))
const inOrder = (value: Json): Json =>
  isObject(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, inside]) => [name, inOrder(inside!)])) : value

export const textsIn = (value: Json | undefined): string[] => (Array.isArray(value) ? value.filter(isText) : [])

export const isAddress = (text: string): boolean => text.length <= 320 && /^[^\s<>(),;:"[\]\\]+@[^\s<>(),;:"[\]\\@]+$/.test(text)
/** Mail addresses of the input, each once. */
export function addressesIn(value: Json | undefined): string[] {
  const all = textsIn(value).map((one) => one.trim())
  const wrong = all.find((one) => !isAddress(one))
  if (wrong !== undefined) throw new BadInput(`"${startOf(wrong, 100)}" is no mail address.`)
  return [...new Map(all.map((one) => [one.toLowerCase(), one])).values()]
}

/** `2027-03-30T10:00:00Z` */
export const instant = (at: number | string): string => new Date(at).toISOString().replace('.000Z', 'Z')
export function timeIn(value: Json | undefined, name: string): number {
  const at = typeof value === 'string' ? Date.parse(value) : Number.NaN
  if (Number.isNaN(at)) throw new BadInput(`"${name}" is no time.`)
  return at
}

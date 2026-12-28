/** What the functions for Google Workspace share. */
import { BadInput } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import type { AppRequest } from '../../schema/index.ts'
import type { AskedAnswer, AskHow, FunctionParts } from '../index.ts'

export type Asks = Pick<FunctionParts, 'ask'>
type Query = Record<string, string | number | boolean | readonly string[] | null | undefined>

/** One question. What stands in `query` and in `at` are values, whatever signs they have in them. */
export async function got(parts: Asks, path: string, { at, values = {}, query = {} }: { at?: string; values?: JsonObject; query?: Query } = {}): Promise<Json> {
  const { value } = await parts.ask({ method: 'GET', ...(at !== undefined && { at }), path, query: placesOf(query) }, { ...values, ...query } as JsonObject)
  return value!
}

/** One request with a body, which is a value too. */
export function sent(parts: Pick<FunctionParts, 'ask'>, method: AppRequest['method'], path: string, { at, values = {}, query = {}, body, how }: { at?: string; values?: JsonObject; query?: Query; body?: Json; how?: AskHow } = {}): Promise<AskedAnswer> {
  return parts.ask({ method, ...(at !== undefined && { at }), path, query: placesOf(query), ...(body !== undefined && { body: '${input.body}' }) }, { ...values, ...query, ...(body !== undefined && { body }) } as JsonObject, how)
}
const placesOf = (query: Query): Record<string, Json> => Object.fromEntries(Object.entries(query).filter(([, value]) => value !== undefined && value !== null).map(([name]) => [name, `\${input.${name}}`]))

/** All entries of a list with pages, until there are `most` of them. */
export async function listed<One>(parts: Asks, path: string, list: string, most: number, { query = {}, page = 100, ...more }: { at?: string; values?: JsonObject; query?: Query; page?: number } = {}): Promise<{ all: One[]; more: boolean; last: JsonObject }> {
  const all: One[] = []
  for (let pageToken: string | undefined; ; ) {
    const answer = (await got(parts, path, { ...more, query: { ...query, [SIZES[list] ?? 'pageSize']: Math.min(page, most - all.length), pageToken } })) as JsonObject
    all.push(...((answer[list] as One[] | undefined) ?? []))
    pageToken = (answer.nextPageToken as string | undefined) || undefined
    if (pageToken === undefined || all.length >= most) return { all: all.slice(0, most), more: pageToken !== undefined || all.length > most, last: answer }
  }
}
/** Gmail and the calendar have another name for the size of a page than the others. */
const SIZES: Readonly<Record<string, string>> = { messages: 'maxResults', drafts: 'maxResults', items: 'maxResults' }

/** The same for each of them, a few at a time and in their order. */
export async function each<One, Made>(all: readonly One[], work: (one: One) => Promise<Made>, atOnce = 5): Promise<Made[]> {
  const made: Made[] = []
  for (let at = 0; at < all.length; at += atOnce) made.push(...(await Promise.all(all.slice(at, at + atOnce).map(work))))
  return made
}

/** The code with which the system itself has said no. Null after another failure: then nobody knows whether it was done. */
export const refusalIn = (error: unknown): string | null => (error instanceof Error && (error as { kind?: unknown }).kind === 'refused' ? String((error as { code?: unknown }).code) : null)

/** A long answer, which came as a file because other answers are shorter. */
export function jsonIn({ file }: Pick<AskedAnswer, 'file'>): JsonObject {
  try {
    return JSON.parse(new TextDecoder().decode(file!.bytes)) as JsonObject
  } catch {
    throw new TypeError('This is no JSON.')
  }
}

export const isText = (value: Json | undefined): value is string => typeof value === 'string' && value.trim() !== ''
export const textsIn = (value: Json | undefined): string[] => (Array.isArray(value) ? value.filter(isText) : [])

export const isAddress = (text: string): boolean => text.length <= 320 && /^[^\s<>(),;:"[\]\\]+@[^\s<>(),;:"[\]\\@]+$/.test(text)
/** Mail addresses of the input, each once. */
export function addressesIn(value: Json | undefined): string[] {
  const all = textsIn(value).map((one) => one.trim())
  const wrong = all.find((one) => !isAddress(one))
  if (wrong !== undefined) throw new BadInput(`"${wrong.slice(0, 100)}" is no mail address.`)
  return [...new Map(all.map((one) => [one.toLowerCase(), one])).values()]
}

/** `2027-03-30T10:00:00Z` */
export const instant = (at: number | string): string => new Date(at).toISOString().replace('.000Z', 'Z')
export function timeIn(value: Json | undefined, name: string): number {
  const at = typeof value === 'string' ? Date.parse(value) : Number.NaN
  if (Number.isNaN(at)) throw new BadInput(`"${name}" is no time.`)
  return at
}

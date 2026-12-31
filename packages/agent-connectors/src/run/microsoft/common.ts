/** What the functions for Microsoft 365 share: how Microsoft Graph is asked (https://learn.microsoft.com/en-us/graph/overview). */
import { NotYet } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { type Asks, instant, jsonIn, type Query, valuesFor } from '../asking.ts'
import { isText } from '../common.ts'
import { inParts } from '../files.ts'
import type { AppFile, AskedAnswer, AskHow } from '../index.ts'

/** The mailbox that the call names, or the one of the account. */
export const boxOf = ({ mailbox }: JsonObject): { path: string; values: JsonObject } => (isText(mailbox) ? { path: '/users/{mailbox}', values: { mailbox } } : { path: '/me', values: {} })

/** A text within a filter: https://learn.microsoft.com/en-us/graph/query-parameters#escaping-single-quotes */
export const quoted = (text: string): string => `'${text.replaceAll("'", "''")}'`

interface Listing {
  values?: JsonObject
  query?: Query
  /** The most entries of one page. Null: this list takes no such number. */
  page?: number | null
  /** With whole texts in it, so it is longer than other answers: at most so many bytes for a page. */
  asFile?: number
  /** Only some entries of a page count, so none is asked for with fewer of them. */
  isSome?: boolean
  /** Fixed ones, for a list that wants them. */
  headers?: Record<string, string>
  /** Ends the search after so many pages, also when it has not found enough. */
  stop?(pages: number): boolean
  /** For a list that takes only so many questions in a second. */
  spaced?: AskHow['spaced']
}
interface Page<One> {
  value: One[]
  '@odata.nextLink'?: string
}

/** The entries of a list, page by page, until `enough` of them are there. `choose` says which of a page count. */
export async function listed<One>(parts: Asks, path: string, enough: number, { values = {}, query = {}, page = 100, isSome = false, asFile, headers, stop, spaced }: Listing = {}, choose: (page: One[]) => One[] | Promise<One[]> = (page) => page): Promise<{ all: One[]; more: boolean; seen: number }> {
  const all: One[] = []
  let seen = 0
  let pages = 0
  for (let link: string | undefined; ; ) {
    const asked = valuesFor({ ...query, ...(page !== null && { $top: isSome ? page : Math.min(page, Math.max(enough, 1)) }) })
    const answer = await parts.ask({ method: 'GET', path: link === undefined ? path : '/', ...(link === undefined && { query: asked.places }), ...(headers && { headers }) }, { ...values, ...asked.values }, { ...(link !== undefined && { link }), ...(asFile !== undefined && { asFile }), ...(spaced && { spaced }) })
    const { value, '@odata.nextLink': next } = (asFile === undefined ? answer.value : jsonIn(answer)) as unknown as Page<One>
    if (!Array.isArray(value)) throw new TypeError('This is no list.')
    if (value.length > 0) all.push(...(await choose(value)))
    seen += value.length
    pages++
    if (next === undefined || all.length >= enough || stop?.(pages) === true) return { all: all.slice(0, enough), more: next !== undefined || all.length > enough, seen }
    link = next
  }
}

/** A time that Graph gives, as we write it. */
export function timeOf(text: string | undefined): string {
  const at = Date.parse(text ?? '')
  if (Number.isNaN(at)) throw new TypeError('This is no time.')
  return instant(at)
}

/** Both hosts take parts of 320 KiB times a number, and that of the mails less than 4 MB at once: https://learn.microsoft.com/en-us/graph/outlook-large-attachments */
const PART = 10 * 320 * 1024
/**
 * The bytes of a file go to the address that Graph has given for them, which holds the right to it. `last`: how the part goes that makes the file
 * whole. Without an answer to that one nobody knows whether it is there, so it never goes twice by itself.
 */
export async function sentInParts(parts: Asks, at: string, link: string, file: Pick<AppFile, 'size' | 'read'>, last: AskHow = {}): Promise<AskedAnswer> {
  let answer: AskedAnswer | null = null
  for await (const { from, data } of inParts(file, PART)) {
    const isLast = from + data.length === file.size
    const range = `bytes ${from}-${from + data.length - 1}/${file.size}`
    // 416: this part has arrived before, and its answer was lost
    const how: AskHow = isLast ? last : { prepares: true, mayRepeat: true, takes: [416] }
    answer = await parts.ask({ method: 'PUT', at, path: '/', headers: { 'Content-Range': range } }, {}, { ...how, link, bytes: { data, type: 'application/octet-stream' } })
  }
  return answer!
}

/** Microsoft has taken an order and done nothing of it yet. */
export const ORDERED = { hasDone: () => false } as const
/** An order is on its way, so whatever goes wrong with a question about it, nobody knows how it ends. */
export async function afterAnOrder<Of>(question: () => Promise<Of>, notSeen: string): Promise<Of> {
  try {
    return await question()
  } catch {
    throw new NotYet(notSeen)
  }
}

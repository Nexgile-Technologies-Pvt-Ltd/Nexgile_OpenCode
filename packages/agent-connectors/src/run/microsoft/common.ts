/** What the functions for Microsoft 365 share: how Microsoft Graph is asked (https://learn.microsoft.com/en-us/graph/overview). */
import type { Json, JsonObject } from '../../json.ts'
import { type Asks, jsonIn, type Query, valuesFor } from '../asking.ts'
import { isText } from '../common.ts'

/** What an id is made of. A mail keeps this one when it is moved: https://learn.microsoft.com/en-us/graph/outlook-immutable-id */
export const SAME_ID = 'IdType="ImmutableId"'

/** The mailbox that the call names, or the one of the account. */
export const boxOf = ({ mailbox }: JsonObject): { path: string; values: JsonObject } => (isText(mailbox) ? { path: '/users/{mailbox}', values: { mailbox } } : { path: '/me', values: {} })

/** A text within a filter: https://learn.microsoft.com/en-us/graph/query-parameters#escaping-single-quotes */
export const quoted = (text: string): string => `'${text.replaceAll("'", "''")}'`

interface Listing {
  values?: JsonObject
  query?: Query
  /** The most entries of one page. */
  page?: number
  prefer?: string
  /** With whole texts in it, so it is longer than other answers: at most so many bytes for a page. */
  asFile?: number
}
interface Page<One> {
  value: One[]
  '@odata.nextLink'?: string
}

/** The entries of a list, page by page, until `enough` of them are there. `take` says which count. */
export async function listed<One>(parts: Asks, path: string, enough: number, { values = {}, query = {}, page = 100, prefer, asFile }: Listing = {}, take: (one: One) => boolean = () => true): Promise<{ all: One[]; more: boolean; seen: number }> {
  const all: One[] = []
  const headers = prefer === undefined ? {} : { headers: { Prefer: prefer } }
  let seen = 0
  for (let link: string | undefined; ; ) {
    const asked = valuesFor({ ...query, $top: Math.min(page, Math.max(enough, 1)) })
    const answer = await parts.ask({ method: 'GET', path: link === undefined ? path : '/', ...(link === undefined && { query: asked.places }), ...headers }, { ...values, ...asked.values }, { ...(link !== undefined && { link }), ...(asFile !== undefined && { asFile }) })
    const { value, '@odata.nextLink': next } = (asFile === undefined ? answer.value : jsonIn(answer)) as unknown as Page<One>
    // what is no list ends here
    for (const one of value) if (take(one)) all.push(one)
    seen += value.length
    if (next === undefined || all.length >= enough) return { all: all.slice(0, enough), more: next !== undefined || all.length > enough, seen }
    link = next
  }
}

/** A value that may be missing or null, as the same nothing. */
export const orNull = (value: Json | undefined): Json => value ?? null

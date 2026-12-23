/**
 * What the readers of SharePoint's places share (SRC-3, SRC-14): calls to Microsoft Graph through a connection, whose
 * problems are the sync's codes. `sharepoint.ts` has the class that makes them, and says what each status means.
 */
import { GRAPH_HOST } from '../connections/kinds.ts'
import { ConnectorError, type WentAway } from './connector.ts'
import { listOf, textOf, type Json } from './connection-reader.ts'

export const GRAPH = `https://${GRAPH_HOST}/v1.0`
/** A page of a large library or list takes Microsoft its time; the sync gives a page two minutes. */
export const PAGE_TIMEOUT_MS = 90_000

/** An id in an address. */
export const part = (value: string) => encodeURIComponent(value)

export interface GraphCalls {
  /** `one`: a 403 or a 404 is about one file, list or page of the site, and not about the site. */
  get(address: string, about: { siteId: string; one?: boolean }, signal: AbortSignal, timeoutMs?: number): Promise<Json>
  /** The connection works; said once for each listing. */
  works(siteId: string): Promise<void>
}

/** The address an answer goes on at. Only one of Graph is ever followed: what came from outside chooses no host. */
export function linkOf(answer: Json, name: '@odata.nextLink' | '@odata.deltaLink'): string | null {
  const link = textOf(answer[name])
  if (link !== null && !link.startsWith(`${GRAPH}/`)) throw new ConnectorError('unavailable')
  return link
}

/** TRC-3: what became of something that the list of a site does not name any more; `ifThere`: it is still there. */
export async function wentWhere(calls: GraphCalls, address: string, siteId: string, signal: AbortSignal, ifThere: WentAway | null): Promise<WentAway | null> {
  try {
    await calls.get(address, { siteId, one: true }, signal)
    return ifThere
  } catch (err) {
    if (!(err instanceof ConnectorError)) throw err
    if (err.code === 'not_found') return 'deleted'
    if (err.code === 'blocked') return 'no_access'
    throw err
  }
}

/**
 * Every page of a list, from `address` on. `take` gets each page's entries and answers whether to go on. Answers the
 * address for later changes, of a list that has one and was read to its end.
 */
export async function readPages(calls: GraphCalls, address: string, about: { siteId: string; one?: boolean }, signal: AbortSignal, take: (entries: Json[]) => boolean): Promise<string | null> {
  const seen = new Set<string>()
  for (let at = address; ; ) {
    // An answer that leads to itself would be read for ever
    if (seen.has(at)) throw new ConnectorError('unavailable')
    seen.add(at)
    const page = await calls.get(at, about, signal, PAGE_TIMEOUT_MS)
    if (!take(listOf(page.value))) return null
    const next = linkOf(page, '@odata.nextLink')
    if (next === null) return linkOf(page, '@odata.deltaLink')
    at = next
  }
}

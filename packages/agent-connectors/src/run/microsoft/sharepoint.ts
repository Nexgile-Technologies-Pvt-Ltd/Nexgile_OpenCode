/**
 * What SharePoint does only at its own interface, and not in Microsoft Graph: who may open a site, a list or a file, the bin of a site, a site below
 * another one, files that hang on an entry of a list, and the folders in it.
 * https://learn.microsoft.com/en-us/sharepoint/dev/sp-add-ins/get-to-know-the-sharepoint-rest-service
 *
 * It takes another token than Graph (`own_tokens` in the description), and it lies below the address of each site. So a site is named here by its path,
 * such as "/sites/finance", and the number of a list and of an entry is the same as in Graph.
 */
import { BadInput, NotDone, NotYet } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import type { AppRequest } from '../../schema/index.ts'
import { type Asks, type Query, valuesFor } from '../asking.ts'
import type { AskedAnswer, AskHow } from '../index.ts'

const PLAIN = 'application/json;odata=nometadata'
interface Asked { values?: JsonObject; query?: Query; body?: Json; headers?: Record<string, string>; how?: AskHow }
/** Changes only what is named: https://learn.microsoft.com/en-us/sharepoint/dev/sp-add-ins/complete-basic-operations-using-sharepoint-rest-endpoints */
export const MERGE = { 'X-HTTP-Method': 'MERGE', 'IF-MATCH': '*' } as const

/** SharePoint says 500 to an order that it understands and refuses, and names what it has thrown: "-2130575342, Microsoft.SharePoint.SPException". */
const saidNo = (value: Json | undefined): NotDone | NotYet => {
  const { code = '', message } = ((value as JsonObject | null | undefined)?.['odata.error'] ?? {}) as { code?: string; message?: { value?: string } }
  if (/Exception$/.test(code) && !/Timeout/i.test(code)) return new NotDone(message?.value?.replace(/\s+/g, ' ').trim() || 'SharePoint does not say why.')
  return new NotYet('SharePoint had a fault of its own (HTTP 500), so nobody knows whether this was done.')
}

/** One request below a site. `path`: "/_api/web/lists(guid'{list}')". What stands in brackets are values. */
export async function atSite(parts: Asks, method: AppRequest['method'], site: string, path: string, { values = {}, query = {}, body, headers, how }: Asked = {}): Promise<AskedAnswer> {
  const steps = site.split('/').filter((step) => step !== '')
  const asked = valuesFor(query)
  // it says how it is written, and a type of ours in front of it would say less
  const bytes = body === undefined ? undefined : { data: new TextEncoder().encode(JSON.stringify(body)), type: PLAIN }
  // some questions go as a POST too. SharePoint's own fault says nothing about a change then, and the question goes again by itself
  const isChange = method !== 'GET' && how?.prepares !== true
  const answer = await parts.ask(
    { method, at: 'sites', path: `${steps.map((_, at) => `/{site_${at}}`).join('')}${path}`, query: asked.places, headers: { Accept: PLAIN, ...headers } },
    { ...Object.fromEntries(steps.map((step, at) => [`site_${at}`, step])), ...values, ...asked.values },
    { ...how, ...(bytes && { bytes }), ...(isChange && { takes: [...(how?.takes ?? []), 500] }) },
  )
  if (isChange && answer.status === 500 && !how?.takes?.includes(500)) throw saidNo(answer.value)
  return answer
}
export async function readAt<Read>(parts: Asks, site: string, path: string, asked: Omit<Asked, 'body'> = {}): Promise<Read> {
  return (await atSite(parts, 'GET', site, path, asked)).value as unknown as Read
}

/** SharePoint gives at most 5,000 entries of a page, and says where the next one begins. */
const PAGE = 1_000
interface Page<One> { value: One[]; 'odata.nextLink'?: string }
/** The entries of a list, until `enough` of them are there. */
export async function listedAt<One>(parts: Asks, site: string, path: string, enough: number, { values = {}, query = {} }: Omit<Asked, 'body' | 'how'> = {}): Promise<{ all: One[]; more: boolean }> {
  const all: One[] = []
  for (let link: string | undefined; ; ) {
    const page: Page<One> = link === undefined
      ? await readAt(parts, site, path, { values, query: { ...query, $top: Math.min(PAGE, Math.max(enough, 1)) } })
      : ((await parts.ask({ method: 'GET', at: 'sites', path: '/', headers: { Accept: PLAIN } }, {}, { link })).value as unknown as Page<One>)
    if (!Array.isArray(page?.value)) throw new TypeError('This is no list.')
    all.push(...page.value)
    link = page['odata.nextLink']
    if (link === undefined || page.value.length === 0 || all.length >= enough) return { all: all.slice(0, enough), more: link !== undefined || all.length > enough }
  }
}

/** A text between two of "'" in a path: a "'" in it is written twice. */
export const inQuotes = (text: string): string => text.replaceAll("'", "''")

/** The path of a site on its server: "/sites/finance". The first site of a company has none. */
export function pathOfSite(webUrl: string | undefined): string {
  if (webUrl === undefined || !URL.canParse(webUrl)) throw new TypeError('Graph did not say where the site is.')
  const { pathname } = new URL(webUrl)
  return decodeURIComponent(pathname).replace(/\/+$/, '')
}
/** The interface is asked at one address, that of the settings. */
export function isAtHome(webUrl: string, { sharepoint = '' }: Readonly<Record<string, string>>): void {
  const { hostname } = new URL(webUrl)
  if (hostname.toLowerCase() !== `${sharepoint}.sharepoint.com`.toLowerCase()) throw new BadInput(`This lies at ${hostname}, and the settings of the connection name ${sharepoint}.sharepoint.com. Only what lies there can be changed like this.`)
}

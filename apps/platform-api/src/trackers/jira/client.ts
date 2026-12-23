/**
 * JSY-1.1 (#1087): the two clients of `TrackerClient` for Jira.
 *
 * - **Cloud** (`cloudClient`, REST version 3): `/search/jql`, which goes on with `nextPageToken`. When Jira does not know a
 *   token any more (they end, and a page may be asked for hours later), the list goes on behind the last ticket's id.
 *   The older `/search` is gone there.
 * - **Data Center** (`dataCenterClient`, version 2): `/search`. It answers no page that ends behind the 10,000th ticket of a
 *   query (`maxResultWindow`), so `startAt` cannot lead through a large project: each page asks for the tickets behind the
 *   last one's id, from the start, as Atlassian advises for such a list.
 *
 * Both lists are in the order of the ids and not of the last change: a ticket that is changed while a project is read
 * would move in the other order, and one behind it could be passed over.
 *
 * A date in a query has no time zone: Jira reads it in the account's, which `/myself` tells.
 * Sources (read on 22 December 2026): https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-search/,
 * https://developer.atlassian.com/server/jira/platform/rest/v11003/api-group-search/.
 */
import { TRACKER_LIMITS, type TrackerConnectionKind } from '@nexgile/platform-client'
import type { SafeResponse } from '../../http/safe-fetch.ts'
import { ConnectionProblem } from '../../knowledge/connections/kinds.ts'
import type { ConnectionSession } from '../../knowledge/connections/session.ts'
import type { ReadTicket, TicketQuery, TrackerClient, TrackerProjectRef } from '../client.ts'
import { TrackerError } from '../errors.ts'
import { isObject, lineOf, listOf, numberIdOf, shapeOf, TICKET_FIELDS, ticketOf, type Json, type Product } from './fields.ts'

/** A page of tickets with their text and changes is larger than the usual answer. */
const PAGE_BYTES = 32 * 1024 * 1024
const PAGE_TIMEOUT_MS = 60_000
/** Ids in one page: Cloud gives 5,000 when nothing else is asked for, a Data Center 1,000 unless it is set to another number. */
const IDS_CLOUD = 5_000
const IDS_DATA_CENTER = 1_000
/** Tickets that a search of Cloud gives as they are now. */
export const RECONCILED = 50

const asJson = (body: object) => ({ method: 'POST' as const, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), timeoutMs: PAGE_TIMEOUT_MS, maxBytes: PAGE_BYTES })
const behind = (after: string | null) => (after === null ? '' : ` AND id > ${after}`)

function answerOf(res: SafeResponse): unknown {
  try {
    return res.json()
  } catch {
    throw new TrackerError('not_understood')
  }
}
/** The answer of a call that has to work: anything but 200 says that the project, or all of Jira, is closed to the account. */
function read(res: SafeResponse): unknown {
  if (res.status === 200) return answerOf(res)
  if (res.status === 403) throw new ConnectionProblem('places_closed', 'The account may not read this in Jira.')
  if (res.status === 400 || res.status === 404 || res.status === 410) throw new TrackerError('project_gone')
  throw new TrackerError('not_understood')
}

/** `2026/01/09 03:02` as a clock in `timeZone` shows it; a zone this machine does not know gives a day more, in UTC. */
export function jqlDate(at: Date, timeZone: string): string {
  const shown = (when: Date, zone: string) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(when).map((x) => [x.type, x.value]))
    return `${p.year}/${p.month}/${p.day} ${p.hour}:${p.minute}`
  }
  try {
    return shown(at, timeZone)
  } catch {
    return shown(new Date(at.getTime() - 86_400_000), 'UTC')
  }
}

const refOf = (project: Json): TrackerProjectRef | null => {
  const [externalId, key] = [numberIdOf(project.id), lineOf(project.key)]
  return externalId && key ? { externalId, key, name: lineOf(project.name) ?? key } : null
}

/** What both products do alike, below `/rest/api/<version>`. */
function shared(session: ConnectionSession, product: Product, api: string) {
  let timeZone = 'UTC'
  const get = async (path: string) => read(await session.request(`${api}${path}`, { timeoutMs: PAGE_TIMEOUT_MS, maxBytes: PAGE_BYTES }))
  const project = async (ref: string): Promise<Json | null> => {
    const res = await session.request(`${api}/project/${encodeURIComponent(ref)}`, { maxBytes: PAGE_BYTES })
    if (res.status === 404) return null
    const answer = read(res)
    return isObject(answer) ? answer : null
  }
  return {
    get,
    async open() {
      const me = await get('/myself')
      timeZone = lineOf(isObject(me) ? me.timeZone : null) ?? 'UTC'
    },
    async project(ref: string) {
      const found = await project(ref)
      return found && refOf(found)
    },
    async shape(id: string) {
      const found = await project(id)
      if (!found) throw new TrackerError('project_gone')
      const at = encodeURIComponent(id)
      const [perType, statuses, fields] = [await get(`/project/${at}/statuses`), await get('/status'), await get('/field')]
      // links can be turned off: Jira then has no kinds of them (404)
      const links = await session.request(`${api}/issueLinkType`)
      return shapeOf({ types: Array.isArray(found.issueTypes) ? found.issueTypes : perType, statuses, perType, fields, linkTypes: links.status === 200 ? answerOf(links) : null })
    },
    where: (q: Pick<TicketQuery, 'project' | 'since'>, after: string | null) => `project = ${q.project}${behind(after)}${q.since ? ` AND updated >= "${jqlDate(q.since, timeZone)}"` : ''} ORDER BY id ASC`,
    fieldsOf: (q: Pick<TicketQuery, 'fields' | 'epicField' | 'sprintField'>) => [...TICKET_FIELDS, ...(q.epicField ? [q.epicField] : []), ...(q.sprintField ? [q.sprintField] : []), ...q.fields],
    ticketsOf: (answer: unknown, q: Pick<TicketQuery, 'fields' | 'epicField' | 'sprintField'>): ReadTicket[] => {
      if (!isObject(answer) || !Array.isArray(answer.issues)) throw new TrackerError('not_understood')
      return listOf(answer.issues).flatMap((issue) => ticketOf(product, issue, q.fields, q) ?? [])
    },
    idsOf: (answer: unknown): string[] => {
      if (!isObject(answer) || !Array.isArray(answer.issues)) throw new TrackerError('not_understood')
      return listOf(answer.issues).flatMap((issue) => numberIdOf(issue.id) ?? [])
    },
  }
}

/** Reads tickets by id. Jira refuses the whole list for one that is gone, so a refused list is read in halves. */
async function byHalves(ids: readonly string[], ask: (ids: readonly string[]) => Promise<ReadTicket[] | null>): Promise<ReadTicket[]> {
  if (ids.length === 0) return []
  const found = await ask(ids)
  if (found) return found
  if (ids.length === 1) return []
  const half = Math.ceil(ids.length / 2)
  return [...(await byHalves(ids.slice(0, half), ask)), ...(await byHalves(ids.slice(half), ask))]
}

/** Jira's token belongs to the query it was given for: it is kept with the id that query started behind. */
function placeOf(token: string | null): { start: string | null; token: string } | null {
  const m = /^(\d*)\|(.+)$/s.exec(token ?? '')
  return m && { start: m[1] || null, token: m[2]! }
}

export function cloudClient(session: ConnectionSession): TrackerClient {
  const api = '/rest/api/3'
  const jira = shared(session, 'cloud', api)
  const search = (body: object) => session.request(`${api}/search/jql`, asJson(body))
  const isObjectOf = (answer: unknown): Json => (isObject(answer) ? answer : {})
  return {
    open: jira.open,
    project: jira.project,
    shape: jira.shape,
    async projects(text, start) {
      const query = new URLSearchParams({ startAt: String(start), maxResults: String(TRACKER_LIMITS.choices), orderBy: 'name', ...(text ? { query: text } : {}) })
      const answer = isObjectOf(await jira.get(`/project/search?${query}`))
      const values = listOf(answer.values)
      return { projects: values.flatMap((p) => refOf(p) ?? []), next: answer.isLast === false && values.length > 0 ? start + values.length : null }
    },
    async count(project) {
      const { count } = isObjectOf(read(await session.request(`${api}/search/approximate-count`, asJson({ jql: `project = ${project}` }))))
      return typeof count === 'number' && Number.isInteger(count) && count >= 0 ? count : null
    },
    async tickets(q) {
      const body = { maxResults: q.size, fields: jira.fieldsOf(q), expand: 'changelog' }
      const from = q.from && (placeOf(q.from.token) ?? { start: q.from.after, token: null })
      let start = from?.start ?? null
      let res = await search({ ...body, jql: jira.where(q, start), ...(from?.token ? { nextPageToken: from.token } : {}) })
      if (res.status === 400 && from?.token) {
        start = q.from!.after
        res = await search({ ...body, jql: jira.where(q, start) })
      }
      const answer = isObjectOf(read(res))
      const last = jira.idsOf(answer).at(-1) ?? null
      const token = answer.nextPageToken
      return { tickets: jira.ticketsOf(answer, q), next: answer.isLast !== true && typeof token === 'string' && token.length <= 4_000 && last !== null ? { after: last, token: `${start ?? ''}|${token}` } : null }
    },
    async ids(project, after) {
      const answer = isObjectOf(read(await search({ jql: jira.where({ project, since: null }, after), maxResults: IDS_CLOUD, fields: ['id'] })))
      const ids = jira.idsOf(answer)
      return { ids, next: typeof answer.nextPageToken === 'string' && answer.isLast !== true ? (ids.at(-1) ?? null) : null }
    },
    some: (ids, q) =>
      byHalves(ids, async (some) => {
        // a search of Cloud is some seconds behind, except for up to 50 tickets that are named
        const now = some.length <= RECONCILED ? { reconcileIssues: some.map(Number) } : {}
        const res = await search({ jql: `project = ${q.project} AND id in (${some.join(', ')}) ORDER BY id ASC`, maxResults: some.length, fields: jira.fieldsOf(q), expand: 'changelog', ...now })
        if (res.status === 400) return null
        const answer = read(res)
        // Jira may give fewer than were asked for on a page: the rest is asked for again
        const found = jira.ticketsOf(answer, q)
        return isObjectOf(answer).nextPageToken && found.length < some.length && some.length > 1 ? null : found
      }),
  }
}

export function dataCenterClient(session: ConnectionSession): TrackerClient {
  const api = '/rest/api/2'
  const jira = shared(session, 'datacenter', api)
  const search = async (jql: string, more: { maxResults: number; fields?: readonly string[]; expand?: readonly string[] }) => session.request(`${api}/search`, asJson({ jql, startAt: 0, ...more }))
  /** `total` counts the whole query, which starts at the page's first ticket. */
  const more = (answer: unknown, given: number): boolean => isObject(answer) && typeof answer.total === 'number' && answer.total > given
  return {
    open: jira.open,
    project: jira.project,
    shape: jira.shape,
    async projects(text, start) {
      const wanted = text.toLowerCase()
      // this list has no pages in Data Center
      const all = listOf(await jira.get('/project')).flatMap((p) => (p.archived === true ? [] : (refOf(p) ?? [])))
      const found = all.filter((p) => !wanted || p.key.toLowerCase().includes(wanted) || p.name.toLowerCase().includes(wanted)).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
      const end = start + TRACKER_LIMITS.choices
      return { projects: found.slice(start, end), next: end < found.length ? end : null }
    },
    async count(project) {
      const answer = read(await search(`project = ${project}`, { maxResults: 0, fields: ['summary'] }))
      return isObject(answer) && typeof answer.total === 'number' && Number.isInteger(answer.total) && answer.total >= 0 ? answer.total : null
    },
    async tickets(q) {
      const answer = read(await search(jira.where(q, q.from?.after ?? null), { maxResults: q.size, fields: jira.fieldsOf(q), expand: ['changelog', 'renderedFields'] }))
      const tickets = jira.ticketsOf(answer, q)
      const ids = jira.idsOf(answer)
      return { tickets, next: more(answer, ids.length) && ids.length > 0 ? { after: ids.at(-1)!, token: null } : null }
    },
    async ids(project, after) {
      const answer = read(await search(jira.where({ project, since: null }, after), { maxResults: IDS_DATA_CENTER, fields: ['summary'] }))
      const ids = jira.idsOf(answer)
      return { ids, next: more(answer, ids.length) ? (ids.at(-1) ?? null) : null }
    },
    some: (ids, q) =>
      byHalves(ids, async (some) => {
        const res = await search(`project = ${q.project} AND id in (${some.join(', ')}) ORDER BY id ASC`, { maxResults: some.length, fields: jira.fieldsOf(q), expand: ['changelog', 'renderedFields'] })
        return res.status === 400 ? null : jira.ticketsOf(read(res), q)
      }),
  }
}

export const jiraClient = (kind: TrackerConnectionKind, session: ConnectionSession): TrackerClient => (kind === 'jira_cloud' ? cloudClient(session) : dataCenterClient(session))

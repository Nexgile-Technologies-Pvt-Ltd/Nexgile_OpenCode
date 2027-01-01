/**
 * JSY-4 (#1093): the client of `TrackerClient` for Azure DevOps Boards (REST version 7.1).
 *
 * - **The list of a project's work items** comes from a query (WIQL), which gives ids only and refuses a project with more
 *   than 20,000 of them (`VS402337`). Such a project is asked for in slices of the ids. The ids are of the whole organisation,
 *   so a slice of 20,000 ids never holds too many; it grows while it holds few. One list serves the pages of a turn.
 * - **The work items** are asked for by id, up to 200 at once, with every field and their links.
 * - **Changes and comments** have a request of their own for each work item. Changes are asked for only when its state moved
 *   since it was made, comments only when it counts some, and a page ends early once it needs `DETAIL_CALLS` of them.
 * - A work item can move to another project: it then is not in this one's list, and by id it is left out.
 *
 * Azure DevOps slows a caller down with `Retry-After`, also on answers that worked: the session waits, or says so
 * (session.ts), and the page then ends with the work items that were read.
 *
 * Sources (read on 23 December 2026): https://learn.microsoft.com/en-us/rest/api/azure/devops/wit/,
 * https://learn.microsoft.com/en-us/azure/devops/organizations/settings/work/object-limits.
 */
import { TRACKER_LIMITS } from '@nexgile/platform-client'
import type { SafeResponse } from '../../http/safe-fetch.ts'
import { BusyProblem, ConnectionProblem } from '../../knowledge/connections/kinds.ts'
import type { ConnectionSession } from '../../knowledge/connections/session.ts'
import { wordsStandIn } from '../../text-search/looked-for.ts'
import type { ReadTicket, TicketQuery, TrackerClient, TrackerProjectRef } from '../client.ts'
import { TrackerError } from '../errors.ts'
import { idOf, isObject, lineOf, listOf, numberIdOf, type Json } from '../jira/fields.ts'
import { azureLabelsPut } from '../sync/labeled.ts'
import { attachmentOf, idOfKey, itemOf, shapeOf, statesOf, ticketOf, typesOf, type AzureTypes, type ItemThere } from './fields.ts'

const PAGE_BYTES = 32 * 1024 * 1024
const PAGE_TIMEOUT_MS = 60_000
/** The most ids that one query may find, less one: at the border Azure DevOps' own sources do not agree. */
export const SLICE = 19_999
const WIDEST = 100_000_000
const PER_BATCH = 200
/** Requests for the changes and the comments of one page, and how many go at once. */
const DETAIL_CALLS = 200
const AT_ONCE = 4
const UPDATES = 200
const COMMENTS_PER_PAGE = 200
const PROJECTS_PER_PAGE = 1_000
const PROJECTS_MAX = 20_000

const asJson = (body: object) => ({ method: 'POST' as const, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), timeoutMs: PAGE_TIMEOUT_MS, maxBytes: PAGE_BYTES })
export function answerOf(res: SafeResponse): Json {
  try {
    const value = res.json()
    if (isObject(value)) return value
  } catch {
    // below
  }
  throw new TrackerError('not_understood')
}
/** Azure DevOps' own number of an error, never its words. */
export function codeOf(res: SafeResponse): string | null {
  try {
    const { message } = answerOf(res)
    return typeof message === 'string' ? (/\b(?:TF|VS)\d{4,9}\b/.exec(message)?.[0] ?? null) : null
  } catch {
    return null
  }
}
/** The answer of a call that has to work. */
export function read(res: SafeResponse): Json {
  if (res.status === 200) return answerOf(res)
  if (res.status === 403) throw new ConnectionProblem('places_closed', 'The account may not read this in Azure DevOps.')
  if (res.status === 404) throw new TrackerError('project_gone')
  throw new TrackerError('not_understood')
}

export function projectOf(value: unknown): TrackerProjectRef | null {
  if (!isObject(value) || (value.state !== undefined && value.state !== 'wellFormed')) return null
  const [externalId, name] = [idOf(value.id), lineOf(value.name)]
  return externalId && name ? { externalId, key: name, name } : null
}

/** The projects the account sees, by name. The list says nothing of how many follow: a page that is not full is the last. */
export async function projectsOf(session: ConnectionSession): Promise<TrackerProjectRef[]> {
  const all: TrackerProjectRef[] = []
  for (let skip = 0; skip < PROJECTS_MAX; skip += PROJECTS_PER_PAGE) {
    const some = listOf(read(await session.request(`/_apis/projects?${new URLSearchParams({ stateFilter: 'wellFormed', $top: String(PROJECTS_PER_PAGE), $skip: String(skip), 'api-version': '7.1' })}`, { maxBytes: PAGE_BYTES })).value)
    all.push(...some.flatMap((p) => projectOf(p) ?? []))
    if (some.length < PROJECTS_PER_PAGE) break
  }
  return all.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
}

/** By its id or name; null: not there, or not for this account. */
export async function projectNamed(session: ConnectionSession, ref: string): Promise<TrackerProjectRef | null> {
  const res = await session.request(`/_apis/projects/${encodeURIComponent(ref)}?api-version=7.1`)
  return res.status === 404 ? null : projectOf(read(res))
}

export async function readTypes(session: ConnectionSession, project: string): Promise<AzureTypes> {
  const at = `/${encodeURIComponent(project)}/_apis/wit`
  const get = async (path: string) => read(await session.request(`${at}/${path}?api-version=7.1`, { timeoutMs: PAGE_TIMEOUT_MS, maxBytes: PAGE_BYTES }))
  const [types, categories] = [await get('workitemtypes'), await get('workitemtypecategories')]
  // an older answer names the types without their states
  const without = [...typesOf(types, categories).values()].filter((t) => t.states.length === 0)
  const states = new Map(await each(without, async (t) => [t.name, statesOf((await get(`workitemtypes/${encodeURIComponent(t.name)}/states`)).value)] as const))
  return typesOf(types, categories, states)
}

async function each<T, R>(items: readonly T[], run: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = []
  for (let i = 0; i < items.length; i += AT_ONCE) out.push(...(await Promise.all(items.slice(i, i + AT_ONCE).map(run))))
  return out
}

/** Ids behind `from`, in their order, of every work item up to `end`; null: up to the last one there is. */
interface Slice {
  project: string
  since: number | null
  from: number
  ids: number[]
  end: number | null
  /** How many ids wide the next slice is; null: the whole rest was given. */
  width: number | null
}

export function azureClient(session: ConnectionSession): TrackerClient {
  const slices: Slice[] = []
  const types = new Map<string, Promise<AzureTypes>>()
  const names = new Map<string, string>()
  let widthOfIds: number | null = null
  const typesIn = (project: string) => {
    const known = types.get(project) ?? readTypes(session, project)
    types.set(project, known)
    return known
  }
  const nameOf = async (project: string): Promise<string> => {
    const name = names.get(project) ?? (await projectNamed(session, project))?.name
    if (name === undefined) throw new TrackerError('project_gone')
    names.set(project, name)
    return name
  }

  /** The ids of one query; null: it finds too many. */
  async function query(of: Pick<Slice, 'project' | 'since' | 'from'>, to: number | null): Promise<number[] | null> {
    const where = ['[System.TeamProject] = @project', `[System.Id] > ${of.from}`, ...(to === null ? [] : [`[System.Id] <= ${to}`]), ...(of.since === null ? [] : [`[System.ChangedDate] >= '${new Date(of.since).toISOString()}'`])]
    const params = new URLSearchParams({ timePrecision: 'true', $top: String(SLICE), 'api-version': '7.1' })
    const res = await session.request(`/${encodeURIComponent(of.project)}/_apis/wit/wiql?${params}`, asJson({ query: `SELECT [System.Id] FROM WorkItems WHERE ${where.join(' AND ')} ORDER BY [System.Id]` }))
    if (res.status === 400 && codeOf(res) === 'VS402337') return null
    return listOf(read(res).workItems).flatMap((w) => (numberIdOf(w.id) ? [Number(w.id)] : [])).sort((a, b) => a - b)
  }

  async function slice(of: Pick<Slice, 'project' | 'since' | 'from'>, width: number | null): Promise<Slice> {
    const rest = await query(of, null)
    if (rest) return { ...of, ids: rest, end: rest.length >= SLICE ? rest.at(-1)! : null, width: null }
    for (let wide = Math.min(Math.max(width ?? SLICE, SLICE), WIDEST); ; ) {
      const ids = await query(of, of.from + wide)
      if (ids) return { ...of, ids, end: ids.length >= SLICE ? ids.at(-1)! : of.from + wide, width: ids.length < SLICE / 4 ? wide * 2 : wide }
      // so many ids cannot hold more work items than there are ids
      if (wide === SLICE) throw new TrackerError('not_understood')
      wide = Math.max(SLICE, Math.floor(wide / 2))
    }
  }

  /** The slice that holds what comes behind `from`: one that this turn asked for already, or a new one. */
  async function behind(project: string, since: Date | null, from: number, width: number | null): Promise<Slice> {
    const at = since?.getTime() ?? null
    const known = slices.find((s) => s.project === project && s.since === at && s.from <= from && (s.end === null || from < s.end))
    if (known) return known
    const asked = await slice({ project, since: at, from }, width)
    slices.push(asked)
    return asked
  }

  /** With every field and link; one that is not there is left out. */
  async function batch(ids: readonly number[]): Promise<Json[]> {
    const found: Json[] = []
    for (let i = 0; i < ids.length; i += PER_BATCH) {
      const { value } = read(await session.request('/_apis/wit/workitemsbatch?api-version=7.1', asJson({ ids: ids.slice(i, i + PER_BATCH), $expand: 'relations', errorPolicy: 'omit' })))
      if (!Array.isArray(value)) throw new TrackerError('not_understood')
      found.push(...listOf(value))
    }
    return found
  }
  async function itemsOf(ids: readonly number[], project: string): Promise<ItemThere[]> {
    const name = await nameOf(project)
    const here = (item: Json) => isObject(item.fields) && item.fields['System.TeamProject'] === name
    return (await batch(ids)).flatMap((item) => (here(item) ? (itemOf(item) ?? []) : [])).sort((a, b) => Number(a.id) - Number(b.id))
  }

  /** What is asked of one work item; null: it went away since the list was made, which the next look finds out. */
  const within = (project: string) => async (path: string): Promise<Json | null> => {
    const res = await session.request(`/${encodeURIComponent(project)}/_apis/wit/workItems/${path}`, { timeoutMs: PAGE_TIMEOUT_MS, maxBytes: PAGE_BYTES })
    return res.status === 404 ? null : read(res)
  }

  /** The tickets with their changes and comments; fewer than were given when that would take more than `most` requests. */
  async function whole(items: readonly ItemThere[], q: Pick<TicketQuery, 'project' | 'fields' | 'comments'>, most: number): Promise<ReadTicket[]> {
    const known = await typesIn(q.project)
    let calls = 0
    const fits = items.findIndex((item) => (calls += Number(item.moved) + Number(q.comments && item.comments > 0)) > most)
    const get = within(q.project)
    const one = async (item: ItemThere) => {
      const updates = item.moved ? await updatesOf(item.id, get) : null
      const comments = q.comments && item.comments > 0 ? await commentsBehind(item, get) : null
      const ticket = ticketOf(known, item, q.fields, { updates, comments, withComments: q.comments })
      return comments === null && q.comments && item.comments > 0 ? { ...ticket, comments: null } : ticket
    }
    const page = fits === -1 ? items : items.slice(0, Math.max(1, fits))
    const out: ReadTicket[] = []
    for (let i = 0; i < page.length; i += AT_ONCE) {
      try {
        out.push(...(await Promise.all(page.slice(i, i + AT_ONCE).map(one))))
      } catch (err) {
        // what was read is a shorter page, so that each time something is done
        if (err instanceof BusyProblem && out.length > 0 && most !== Number.POSITIVE_INFINITY) break
        throw err
      }
    }
    return out
  }

  /** The list has the oldest first and cannot be turned round: the newest are on its last page. */
  async function updatesOf(id: string, get: (path: string) => Promise<Json | null>): Promise<Json | null> {
    const value: Json[] = []
    for (let skip = 0; ; skip += UPDATES) {
      const answer = await get(`${id}/updates?${new URLSearchParams({ $top: String(UPDATES), $skip: String(skip), 'api-version': '7.1' })}`)
      const some = listOf(answer?.value)
      value.push(...some)
      if (some.length < UPDATES || value.length >= 10_000) return { value }
    }
  }
  async function commentsBehind(item: ItemThere, get: (path: string) => Promise<Json | null>): Promise<Json | null> {
    const comments: Json[] = []
    for (let token: string | null = null; ; ) {
      const params = new URLSearchParams({ $top: String(COMMENTS_PER_PAGE), order: 'desc', $expand: 'renderedText', ...(token === null ? {} : { continuationToken: token }), 'api-version': '7.1-preview.4' })
      const answer = await get(`${item.id}/comments?${params}`)
      if (!answer) return null
      const some = listOf(answer.comments)
      comments.push(...some)
      token = typeof answer.continuationToken === 'string' && answer.continuationToken !== '' ? answer.continuationToken : null
      if (token === null || some.length === 0 || comments.length >= TRACKER_LIMITS.comments) return { totalCount: answer.totalCount, comments }
    }
  }

  return {
    // days and times are in UTC here
    open: () => Promise.resolve(),
    async projects(search, start) {
      const found = (await projectsOf(session)).filter((p) => wordsStandIn(search, p.name))
      const end = start + TRACKER_LIMITS.choices
      return { projects: found.slice(start, end), next: end < found.length ? end : null }
    },
    project: (ref) => projectNamed(session, ref),
    async shape(project) {
      const [known, fields] = [await typesIn(project), read(await session.request(`/${encodeURIComponent(project)}/_apis/wit/fields?api-version=7.1`, { timeoutMs: PAGE_TIMEOUT_MS, maxBytes: PAGE_BYTES }))]
      return shapeOf(known, fields)
    },
    /** By its list, which the reading then uses too: Azure DevOps has no number of them. */
    async count(project) {
      let count = 0
      for (let from = 0, width: number | null = null; ; ) {
        const s = await behind(project, null, from, width)
        count += s.ids.length
        if (s.end === null || count > TRACKER_LIMITS.tickets) return count
        ;[from, width] = [s.end, s.width]
      }
    },
    async tickets(q) {
      const from = q.from ? Number(q.from.after) : 0
      const s = await behind(q.project, q.since, from, q.from?.token ? Number(q.from.token) || null : null)
      const rest = s.ids.filter((id) => id > from)
      const ids = rest.slice(0, q.size)
      const items = ids.length > 0 ? await itemsOf(ids, q.project) : []
      const tickets = await whole(items, q, DETAIL_CALLS)
      const token = s.width === null ? null : String(s.width)
      if (tickets.length < items.length) return { tickets, next: { after: tickets.at(-1)!.externalId, token } }
      if (ids.length < rest.length) return { tickets, next: { after: String(ids.at(-1)!), token } }
      return { tickets, next: s.end === null ? null : { after: String(s.end), token } }
    },
    /** Asked anew each time: this look finds out what is gone. */
    async ids(project, after) {
      const s = await slice({ project, since: null, from: after === null ? 0 : Number(after) }, widthOfIds)
      widthOfIds = s.width
      return { ids: s.ids.map(String), next: s.end === null ? null : String(s.end) }
    },
    async some(ids, q) {
      return whole(await itemsOf(ids.map(Number), q.project), q, Number.POSITIVE_INFINITY)
    },
    async labelsPut(project, ticket) {
      return listOf((await updatesOf(ticket, within(project)))?.value).flatMap((update) => azureLabelsPut(update) ?? [])
    },
    async file(file, maxBytes) {
      const id = idOfKey(file.ticket)
      if (id === null) return null
      // the copy knows a file by the number of its link; its bytes have an id of their own
      const [item] = await batch([Number(id)])
      const attachment = item && attachmentOf(item, file.externalId)
      if (!attachment) return null
      const res = await session.request(`/_apis/wit/attachments/${attachment}?${new URLSearchParams({ fileName: file.name, download: 'true', 'api-version': '7.1' })}`, { timeoutMs: PAGE_TIMEOUT_MS, maxBytes, headers: { accept: 'application/octet-stream' } })
      if (res.status === 404) return null
      if (res.status === 200) return res.body
      if (res.status === 403) throw new ConnectionProblem('places_closed', 'The account may not read this in Azure DevOps.')
      throw new TrackerError('not_understood')
    },
  }
}

/**
 * A SharePoint list as a source (SRC-14, #917): decision tables, countries with limits, suppliers. The list becomes one
 * Markdown table (`sharepoint-list-text.ts`), so its rows are found and quoted like the ones of any other file.
 *
 * - **Parts**: up to `ROWS_PER_FILE` rows are one file, whose id is the list's. A longer list is split by the rows' IDs, 1 to
 *   2,000 and so on, so that a row stays in its file whatever happens to the others; the first of them keeps the list's id. A
 *   list of more than `LIST_ROWS_MAX` rows is left out as `too_many_rows`.
 * - **What changed** is the list's own `delta`: no answer in it, and nothing was read but that. With one, all rows are
 *   listed again, by their IDs and ETags only, and a file has another version when one of its rows, or a column, has. So
 *   many changed rows are one version of the file.
 * - **The marker** holds Graph's address for later changes, what the columns were, and which parts there are.
 * - **Reading** a file reads all rows of the list once for the whole job, since Graph has no way to ask for some of them.
 *
 * Not known through Graph (looked up on 23 December 2026): the list's views, and with them the columns, the order and the
 * groups that people see at first (https://learn.microsoft.com/en-us/graph/api/resources/list has no such relation).
 */
import { createHash } from 'node:crypto'
import { listOf, momentOf, recordOf, textOf, type Json } from './calls.ts'
import { ConnectorError, type ShortQuestion, type SourceChange, type SourceItem, type SourceReader } from './connector.ts'
import { GRAPH, part, readPages, wentWhere, type GraphCalls } from './graph-calls.ts'
import { Once } from './readers.ts'
import { fieldsQuery, listColumnsOf, listMarkdown, type ListColumns } from './sharepoint-list-text.ts'
import type { PermissionCalls, PermissionPlaces } from './sharepoint-readers.ts'

export const LIST_ROWS_MAX = 20_000
export const ROWS_PER_FILE = 2_000
/** Rows in one answer. */
const PAGE_ROWS = 1_000
/** Lists whose rows are counted at a time, and how long a person waits for the numbers of all. */
const COUNTS_AT_ONCE = 8
const COUNT_FOR_MS = 8_000

/** What `knowledge_sources.settings` keeps of a chosen list. */
export interface ListSettings {
  siteId: string
  listId: string
}

export function listSettingsOf(value: unknown): ListSettings | null {
  const { siteId, listId } = recordOf(value)
  return typeof siteId === 'string' && typeof listId === 'string' && siteId && listId ? { siteId, listId } : null
}

const listAt = ({ siteId, listId }: ListSettings) => `/sites/${part(siteId)}/lists/${part(listId)}`
const nameOf = (list: Json): string => textOf(list.displayName) ?? textOf(list.name) ?? '-'
/** Libraries and catalogs are lists of files and of SharePoint's own things. */
const isTable = (list: Json): boolean => {
  const { hidden, template } = recordOf(list.list)
  return hidden !== true && list.system === undefined && !/library|catalog|^(xmlForm|dataSources|userInformation|workflowProcess|noCodeWorkflows|adminTasks|healthReports|healthRules)$/i.test(textOf(template) ?? '')
}
/** KNW-7: the list's own `delta` from this moment on: https://learn.microsoft.com/graph/api/listitem-delta. Whoever asks for it with a mark reads no row, and stops at the first one that has changed. */
export function shortOfList(calls: GraphCalls, siteId: string, listNow: (signal: AbortSignal) => Promise<string | null>): ShortQuestion {
  const about = { siteId, one: true }
  return {
    async mark({ signal }) {
      const listId = await listNow(signal)
      return listId === null ? null : readPages(calls, `${listAt({ siteId, listId })}/items/delta?token=latest&$select=id`, about, signal, () => true)
    },
    async isNewer(mark, { signal }) {
      if (!mark.startsWith(`${GRAPH}/`)) return true
      let isNewer = false
      try {
        await readPages(calls, mark, about, signal, (items) => !(isNewer = items.length > 0))
      } catch (err) {
        if (err instanceof ConnectorError && err.code === 'marker_expired') return true
        throw err
      }
      return isNewer
    },
  }
}
/** What is asked of a list, or of each of a site's lists. */
export const LIST = '$select=id,name,displayName,description,webUrl,createdDateTime,lastModifiedDateTime,list'

// ── choosing ─────────────────────────────────────────────────────────────────

/** How many rows or pages there are; `more`: at least this many. */
export interface Holds {
  count: number
  more: boolean
}
export interface FoundList {
  listId: string
  name: string
  url: string | null
  /** Null: not counted in time. */
  holds: Holds | null
}

const isRow = (item: Json): boolean => item.deleted === undefined && !/^0x0120/i.test(textOf(recordOf(item.contentType).id) ?? '')

/** The lists that can be chosen, of `given` ones of a site, with the number of their rows. */
export async function countLists(calls: GraphCalls, siteId: string, given: readonly Json[], signal: AbortSignal): Promise<FoundList[]> {
  const lists = given.filter((list) => textOf(list.id) !== null && isTable(list))
  const found: FoundList[] = lists.map((list) => ({ listId: textOf(list.id)!, name: nameOf(list), url: textOf(list.webUrl), holds: null }))
  const until = performance.now() + COUNT_FOR_MS
  const waiting = [...found]
  const count = async () => {
    for (let list = waiting.shift(); list && performance.now() < until; list = waiting.shift()) {
      try {
        const page = await calls.get(`${listAt({ siteId, listId: list.listId })}/items?$select=id,contentType&$top=${PAGE_ROWS}`, { siteId, one: true }, signal)
        list.holds = { count: listOf(page.value).filter(isRow).length, more: textOf(page['@odata.nextLink']) !== null }
      } catch (err) {
        // A number that is missing keeps nobody from choosing; what is wrong with the connection is another matter
        if (!(err instanceof ConnectorError) || err.code === 'unauthorized' || err.code === 'throttled') throw err
      }
    }
  }
  await Promise.all(Array.from({ length: COUNTS_AT_ONCE }, count))
  return found
}

/** The chosen list, read once more; `not_found` for one that cannot be chosen. */
export async function chosenList(calls: GraphCalls, at: ListSettings, signal: AbortSignal): Promise<{ settings: ListSettings; name: string; url: string | null }> {
  const list = await calls.get(`${listAt(at)}?${LIST}`, { siteId: at.siteId, one: true }, signal)
  const listId = textOf(list.id)
  if (!listId || !isTable(list)) throw new ConnectorError('not_found')
  return { settings: { siteId: at.siteId, listId }, name: nameOf(list), url: textOf(list.webUrl) }
}

// ── the parts ────────────────────────────────────────────────────────────────

interface Row {
  id: number
  tag: string
  modifiedAt: Date | null
  by: string | null
}
/** A file of the list: all of it, or the rows with the IDs of its number. */
type Part = 'all' | number

const partOf = (id: number): number => Math.ceil(id / ROWS_PER_FILE)
const idsOf = (n: number) => ({ from: (n - 1) * ROWS_PER_FILE + 1, to: n * ROWS_PER_FILE })
const externalIdOf = (listId: string, at: Part) => (at === 'all' || at === 1 ? listId : `${listId}/${at}`)
const versionOf = (at: Part, shape: string, rows: readonly Row[]) => `rows:${at}:${digest([shape, ...rows.map((row) => `${row.id}=${row.tag}`)].join('\n'))}`
const digest = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 40)

function rowOf(item: Json): Row | null {
  const id = Number(textOf(item.id))
  if (!Number.isSafeInteger(id) || id < 1 || !isRow(item)) return null
  const by = recordOf(item.lastModifiedBy)
  return { id, tag: textOf(item.eTag) ?? textOf(item.lastModifiedDateTime) ?? '', modifiedAt: momentOf(item.lastModifiedDateTime), by: textOf(recordOf(by.user).displayName) ?? textOf(recordOf(by.application).displayName) }
}

/** The rows of each file, in the order of their IDs. */
export function partsOf<T extends { id: number }>(rows: readonly T[]): Map<Part, T[]> {
  const sorted = [...rows].sort((a, b) => a.id - b.id)
  if (sorted.length <= ROWS_PER_FILE) return new Map([['all', sorted]])
  return Map.groupBy(sorted, (row) => partOf(row.id)) as Map<Part, T[]>
}

// ── the marker ───────────────────────────────────────────────────────────────

interface Marker {
  /** Graph's address for later changes. */
  link: string
  shape: string
  /** The numbers of the files; empty when the list is one. */
  parts: number[]
}

function markerOf(text: string): Marker {
  try {
    const { v, link, shape, parts } = recordOf(JSON.parse(text))
    if (v === 1 && typeof link === 'string' && link.startsWith(`${GRAPH}/`) && typeof shape === 'string' && Array.isArray(parts) && parts.every(Number.isSafeInteger)) return { link, shape, parts }
  } catch {
    // the same as one that is not of this form
  }
  throw new ConnectorError('marker_expired')
}

// ── reading ──────────────────────────────────────────────────────────────────

const LISTED_ROW = '$select=id,eTag,contentType,lastModifiedDateTime,lastModifiedBy'

/** The list and its columns now. */
interface Shape {
  list: Json
  columns: ListColumns
  /** Another one when the table has another heading or another first line. */
  digest: string
}

// ── who may read ─────────────────────────────────────────────────────────────

/** Rows of a file with permissions of their own, each of which is asked for; with more, nobody reads the file. */
export const OWN_MAX = 100
const ENTRIES_PER_PAGE = 5_000

/**
 * SRC-6.3: who may read a file of the list may open the list and every row in the file. Which rows have permissions of their
 * own, and which folders (they hold for the rows below), Graph does not say: SharePoint's own service does, to an app with a
 * certificate. Where it says nothing, nobody can be sure that a row is for everyone who opens the list.
 */
export function listPlaces(calls: Pick<PermissionCalls, 'getFromSite'>, at: ListSettings): PermissionPlaces {
  const whole = `${listAt(at)}/permissions`
  const entries = new Once<Entry[] | null>()
  return {
    whole: async () => whole,
    async of(externalId, signal) {
      const all = await entries.get('all', () => entriesOf(calls, at.listId, signal))
      if (!all) return 'no_right'
      const parts = partsOf(all.filter((e) => !e.folder))
      const rows = [...parts].find(([which]) => externalIdOf(at.listId, which) === externalId)?.[1] ?? []
      const own = [...all.filter((e) => e.folder), ...rows].filter((e) => e.own)
      return own.length > OWN_MAX ? 'own_permissions' : [whole, ...own.map(({ id }) => `${listAt(at)}/items/${id}/permissions`)]
    },
  }
}

interface Entry {
  id: number
  folder: boolean
  /** It does not have the permissions of what it is in. */
  own: boolean
}

/** The rows and folders of the list; null when SharePoint does not tell us, or not everything. */
async function entriesOf(calls: Pick<PermissionCalls, 'getFromSite'>, listId: string, signal: AbortSignal): Promise<Entry[] | null> {
  const found: Entry[] = []
  const path = `/_api/web/lists(guid'${listId.replace(/[^0-9a-f-]/gi, '')}')/items?$select=Id,FileSystemObjectType,HasUniqueRoleAssignments&$top=${ENTRIES_PER_PAGE}`
  for (let next: string | null = path; next; ) {
    const answer: Json | null = await calls.getFromSite(next, signal)
    if (!Array.isArray(answer?.value)) return null
    for (const entry of listOf(answer.value)) {
      const { Id: id, FileSystemObjectType: type, HasUniqueRoleAssignments: own } = entry
      if (typeof id !== 'number' || !Number.isSafeInteger(id) || typeof own !== 'boolean') return null
      found.push({ id, folder: type === 1, own })
    }
    if (found.length > 2 * LIST_ROWS_MAX) return null
    const more = textOf(answer['odata.nextLink'])
    const from = more?.toLowerCase().indexOf('/_api/web/') ?? -1
    if (more && from < 0) return null
    next = more ? more.slice(from) : null
  }
  return found
}

export function listReader(calls: GraphCalls, at: ListSettings): SourceReader {
  const { siteId, listId } = at
  /** The list is what was chosen: when it is gone, so is the source. */
  const place = { siteId }
  /** When a file of it is asked for, the answer is about that file. */
  const file = { siteId, one: true }
  let worked = false
  let loading: Promise<{ shape: Shape; rows: Array<Row & { fields: Json }> }> | null = null

  async function shapeOf(about: { siteId: string; one?: boolean }, signal: AbortSignal): Promise<Shape> {
    const list = await calls.get(`${listAt(at)}?${LIST}`, about, signal)
    const given: Json[] = []
    await readPages(calls, `${listAt(at)}/columns`, about, signal, (columns) => {
      given.push(...columns)
      return true
    })
    const columns = listColumnsOf(given)
    return { list, columns, digest: digest(JSON.stringify([nameOf(list), textOf(list.description), columns.shown.map((c) => [c.name, c.heading]), columns.missing])) }
  }

  /** Every row with its fields; `too_many_rows` when the list grew over the limit since it was listed. */
  const load = (signal: AbortSignal) => {
    loading ??= (async () => {
      const shape = await shapeOf(file, signal)
      const rows: Array<Row & { fields: Json }> = []
      await readPages(calls, `${listAt(at)}/items?${LISTED_ROW}&${fieldsQuery(shape.columns)}&$top=${PAGE_ROWS}`, file, signal, (items) => {
        for (const item of items) {
          const row = rowOf(item)
          if (row) rows.push({ ...row, fields: recordOf(item.fields) })
        }
        return rows.length <= LIST_ROWS_MAX
      })
      if (rows.length > LIST_ROWS_MAX) throw new ConnectorError('too_many_rows')
      return { shape, rows }
    })().catch((err: unknown) => {
      loading = null
      throw err
    })
    return loading
  }

  /** The row that changed last; of several in the same second, the one that was added last. */
  const newestOf = (rows: readonly Row[]): Row | null => rows.reduce<Row | null>((newest, row) => ((row.modifiedAt?.getTime() ?? 0) >= (newest?.modifiedAt?.getTime() ?? 0) ? row : newest), null)

  function originalOf(which: Part, { list, digest }: Shape, rows: readonly Row[]): SourceItem {
    const newest = newestOf(rows)
    const name = nameOf(list)
    const ids = which === 'all' ? null : idsOf(which)
    return {
      externalId: externalIdOf(listId, which),
      name: ids ? `${name} (IDs ${ids.from} to ${ids.to}).md` : `${name}.md`,
      url: textOf(list.webUrl),
      version: versionOf(which, digest, rows),
      modifiedAt: newest?.modifiedAt ?? momentOf(list.lastModifiedDateTime),
      modifiedBy: newest?.by ?? null,
      contentType: 'text/markdown',
      // the table is made when it is read
      sizeBytes: null,
    }
  }

  return {
    short: shortOfList(calls, siteId, () => Promise.resolve(listId)),

    async changes(text, { signal }) {
      const known = text === null ? null : markerOf(text)
      const shape = await shapeOf(place, signal)
      if (!worked) await calls.works(siteId)
      worked = true
      if (known) {
        let changed = false
        const link = await readPages(calls, known.link, place, signal, (items) => {
          changed ||= items.length > 0
          return !changed
        })
        if (!changed && link !== null && known.shape === shape.digest) return { items: [], marker: JSON.stringify({ v: 1, ...known, link }), more: false }
      }
      // An entry that changes while the list is read can come twice: the later one counts
      const rows = new Map<number, Row>()
      const link = await readPages(calls, `${listAt(at)}/items/delta?${LISTED_ROW}&$top=${PAGE_ROWS}`, place, signal, (items) => {
        for (const item of items) {
          const row = rowOf(item)
          if (row) rows.set(row.id, row)
          else rows.delete(Number(textOf(item.id)))
        }
        return rows.size <= LIST_ROWS_MAX
      })
      const goneOf = (parts: ReadonlySet<number>): SourceChange[] => (known?.parts ?? []).filter((n) => n !== 1 && !parts.has(n)).map((n) => ({ externalId: externalIdOf(listId, n), gone: true }))
      if (rows.size > LIST_ROWS_MAX) return { items: [{ ...originalOf('all', shape, []), version: null, leftOut: 'too_many_rows' }, ...goneOf(new Set())], marker: null, more: false }
      const parts = partsOf([...rows.values()])
      const numbers = [...parts.keys()].filter((n): n is number => n !== 'all')
      const items: SourceChange[] = [...parts].map(([which, of]) => ({ ...originalOf(which, shape, of), ...(of.length === 0 ? { leftOut: 'empty_file' as const } : {}) }))
      // The first rows of a long list can all be gone, and the file with them
      if (known && numbers.length > 0 && !numbers.includes(1)) items.push({ externalId: listId, gone: true })
      return { items: [...items, ...goneOf(new Set(numbers))], marker: link === null ? null : JSON.stringify({ v: 1, link, shape: shape.digest, parts: numbers } satisfies Marker & { v: 1 }), more: false }
    },

    async read(item, { signal }) {
      const { shape, rows } = await load(signal)
      const number = /^rows:(\d+):/.exec(item.version ?? '')?.[1]
      const which: Part = number === undefined ? 'all' : Number(number)
      const mine = rows.filter((row) => which === 'all' || partOf(row.id) === which).sort((a, b) => a.id - b.id)
      if (mine.length === 0) throw new ConnectorError(which === 'all' ? 'empty_file' : 'not_found')
      const body = new Blob([listMarkdown({ name: nameOf(shape.list), description: textOf(shape.list.description), ids: which === 'all' ? null : idsOf(which), columns: shape.columns, rows: mine })])
      const { version, modifiedAt, modifiedBy } = originalOf(which, shape, mine)
      return { body: body.stream(), version, modifiedAt, createdAt: momentOf(shape.list.createdDateTime), modifiedBy }
    },

    // A list that is there has no rows for this file any more, or too many: which of the two, nobody says
    whyGone: (_, { signal }) => wentWhere(calls, `${listAt(at)}?$select=id`, siteId, signal, null),
  }
}

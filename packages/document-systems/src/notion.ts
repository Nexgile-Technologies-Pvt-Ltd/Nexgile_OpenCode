/**
 * Notion (SRC-12, #915; for the agent Runtime KBS-8, #2001): what a source reads, and the places that a person chooses one of, over the
 * token of an internal connection of the customer's workspace, which sees the pages that were shared with it. A source is one page with
 * everything below it, or one database.
 *
 * **What it becomes.** A page is one Markdown file: its text (`notion-markdown.ts`), and for a row of a database its values
 * first (`notion-values.ts`). A database is a Markdown table of its rows, with one file for each row beside it. Files that
 * people uploaded are named in the text and not copied; comments are not read.
 *
 * **Listing.** Notion has no list of a page's sub-pages, of what changed, or of what is shared: what is below a page is only
 * in its text. So every run goes from the chosen page down (`AskedNodeStore`, source-tree.ts), and the marker says
 * which step is next, so a stop loses one answer at most:
 *
 * 1. `inside`: pages that this listing did not ask for yet, `ASKED_PER_STEP` at a time. Their text names the sub-pages and
 *    databases in them. A tag can also be a link to a page elsewhere, or a view of another database: one that was not here
 *    before is asked for what it is in.
 * 2. `rows`: the rows of one table, 100 in an answer. They say when each was edited last, so a row that did not change is
 *    not asked for again; what is below it is.
 * 3. `choose`: nothing is left to ask. The chosen place is asked for once more: when it was closed to us meanwhile, its pages
 *    must not all count as withdrawn.
 * 4. `out`: what belongs to the source, `OUT_BATCH` at a time.
 *
 * **Versions.** A page's is the digest of its text without the addresses that Notion signs anew each time. A row's is the
 * time of its last edit with the digest of what was written in it: Notion cuts that time to the minute, so an edit that is
 * younger than `SETTLED_MS` gets a version that no later listing gives it again.
 *
 * **More than one answer gives.** Of a query Notion answers 10,000 rows, and the next ones when it is asked for those made
 * later. A table of more than `LIST_ROWS_MAX` rows is left out as `too_many_rows`, and more than `ROWS_PER_FILE` make several
 * files. Of a page with more than about 20,000 blocks the parts that are missing are asked for one by one.
 *
 * Titles, addresses and texts are the customer's: none is in a log line, an audit row or an error.
 */
import { createHash } from 'node:crypto'
import { listOf, momentOf, recordOf, textOf, type ConnectionReader, type Json } from './calls.ts'
import { ConnectorError, type CallOptions, type ListOptions, type ShortQuestion, type SourceFile, type SourceItem, type SourcePage, type SourceReader, type WentAway } from './connector.ts'
import { notionBlockOf, notionMarkdown } from './notion-markdown.ts'
import { notionPost, pageOfBlock, sharedPlaces, thingAt, thingOf, uuidOf, type NotionGet, type NotionThing } from './notion-pages.ts'
import { notionColumns, notionTitle, notionWords, relatedPages, rowDigest, rowText, tableText, type NotionColumns } from './notion-values.ts'
import type { ChosenPlace, FolderPlace, FolderPlaces, PlaceRules, PlacesOfSystem, SystemHost } from './places.ts'
import { LIST_ROWS_MAX, ROWS_PER_FILE } from './sharepoint-lists.ts'
import type { AskedNodeStore, ChosenNode, NodeToAsk, SourceNode } from './source-tree.ts'

export const NOTION = 'notion'
const ASKED_PER_STEP = 40
/** Notion allows some requests in a second for all of a connection. */
export const NOTION_CALLS_AT_ONCE = 4
const OUT_BATCH = 500
/** An edit younger than this may be followed by another one in the same minute. */
const SETTLED_MS = 2 * 60_000
/** Parts of a long page that are asked for by themselves. */
const PARTS_MAX = 100
/** The largest answer that is read whole. */
const ANSWER_MAX_BYTES = 32 * 1024 * 1024
/** Pages above a chosen one that are asked for by name. */
const LEVELS_MAX = 20
/** What a table is called among the nodes and the originals, and what a database is; a page is its id alone. */
const [TABLE, DATABASE] = ['table/', 'database/']

/** So many pages of a search with everything that was edited since the last reading. With more, something of ours is surely among it. */
const SEARCHED_MAX = 5
/** What an answer names, and what it is in, as the nodes are called. What is in a block has changed the page around it, too. */
function nodesAround(thing: Json): string[] {
  const parent = recordOf(thing.parent)
  const called = (prefix: string, id: unknown): string[] => ((found) => (found === null ? [] : [`${prefix}${found}`]))(uuidOf(id))
  return [...called(thing.object === 'data_source' ? TABLE : '', thing.id), ...called('', parent.page_id), ...called(TABLE, parent.data_source_id), ...called(DATABASE, parent.database_id)]
}

const digest = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 40)
const named = (title: string) => title || 'Untitled'

// ── the places ───────────────────────────────────────────────────────────────

/** What `knowledge_sources.settings` keeps, and the id of a place says: `page/<id>` or `database/<id>`. */
interface NotionSettings {
  kind: 'page' | 'database'
  id: string
}
const settingsOf = (value: unknown): NotionSettings | null => {
  const { kind, id } = recordOf(value)
  const uuid = uuidOf(id)
  return uuid && (kind === 'page' || kind === 'database') ? { kind, id: uuid } : null
}
const placeIdOf = ({ kind, id }: Pick<NotionThing, 'kind' | 'id'>) => `${kind}/${id}`
function readPlaceId(text: string): NotionSettings | null {
  const [kind, id, more] = text.split('/')
  return more === undefined ? settingsOf({ kind, id }) : null
}

export const notionPlaces: PlaceRules = {
  kindOf: (id) => readPlaceId(id)?.kind ?? null,
  keyOf: (settings) => JSON.stringify([settingsOf(settings)?.id ?? null]),
  // its files are made of pages, which have no type, size or folder that a person could leave out
  hasFiles: () => false,
  listedFolderOf: () => null,
  folderPlaceOf: () => null,
}

// ── calls ────────────────────────────────────────────────────────────────────

/** A `NotionGet` over a connection. What a 400 means is the caller's to know: `goesOn` says that the call had a cursor. */
function callsOf(connection: ConnectionReader, signal: AbortSignal): NotionGet & ((path: string, init?: object, about?: { goesOn?: boolean }) => Promise<Json | null>) {
  return async (path: string, init = {}, about: { goesOn?: boolean } = {}) => {
    const res = await connection.request(path, { ...init, signal, maxBytes: ANSWER_MAX_BYTES })
    if (res.status === 404) return null
    // a cursor that Notion does not take any more
    if (res.status === 400 && about.goesOn) throw new ConnectorError('marker_expired')
    if (res.status !== 200) throw new ConnectorError('unavailable')
    try {
      return recordOf(res.json())
    } catch {
      throw new ConnectorError('unavailable')
    }
  }
}

/** Runs all, `NOTION_CALLS_AT_ONCE` at a time. After the first that fails none begins, and it is thrown when the others came to an end. */
async function eachOf<T>(items: readonly T[], run: (item: T) => Promise<void>): Promise<void> {
  const waiting = [...items]
  let failed = false
  const results = await Promise.allSettled(
    Array.from({ length: Math.min(NOTION_CALLS_AT_ONCE, items.length) }, async () => {
      for (let item = waiting.shift(); item !== undefined && !failed; item = waiting.shift()) {
        await run(item).catch((err: unknown) => {
          failed = true
          throw err
        })
      }
    }),
  )
  for (const result of results) if (result.status === 'rejected') throw result.reason
}

// ── a source ─────────────────────────────────────────────────────────────────

/** What a listing does next; the product keeps it as the marker. */
type Step =
  /** `n`: how many steps there were, so that no marker is the same as the one before. */
  | { at: 'inside'; n: number }
  /** `cursor`: where the query goes on; `since`: it asks for rows made then or later; `count`: rows that came so far. */
  | { at: 'rows'; n: number; table: string; cursor: string | null; since: string | null; count: number }
  | { at: 'choose' }
  | { at: 'out'; after: string }

/** A data source now: what its table is called, and its columns. */
interface Table {
  title: string
  description: string
  columns: NotionColumns
  /** Another one when the table has another heading or another first line. */
  digest: string
  editedAt: Date | null
  createdAt: Date | null
}

function itemOf(node: ChosenNode): SourceItem {
  const rows = node.id.startsWith(TABLE) ? /^rows:(\d+|many)/.exec(node.version ?? '')?.[1] : undefined
  const leftOut = rows === '0' ? ('empty_file' as const) : rows === 'many' ? ('too_many_rows' as const) : undefined
  return { externalId: node.id, name: `${node.name}.md`, folderPath: node.folders, url: node.url, version: node.version, modifiedAt: node.modifiedAt, contentType: 'text/markdown', sizeBytes: null, ...(leftOut ? { leftOut } : {}) }
}
/** `table/<id>` or `table/<id>/<part>`. */
const tableOf = (id: string): { source: string; part: number } | null => {
  const [, source, part] = /^table\/([0-9a-f-]{36})(?:\/(\d{1,3}))?$/.exec(id) ?? []
  return source ? { source, part: Number(part ?? 1) } : null
}
const partsOf = (rows: number): Array<{ part: number; from: number; to: number; of: number }> =>
  Array.from({ length: Math.max(1, Math.ceil(rows / ROWS_PER_FILE)) }, (_, i) => ({ part: i + 1, from: i * ROWS_PER_FILE + 1, to: Math.min(rows, (i + 1) * ROWS_PER_FILE), of: rows }))
const versionOf = (count: number, table: Table, rows: ReadonlyArray<{ id: string; version: string | null }>) => `rows:${count}:${digest([table.digest, ...rows.map((r) => `${r.id}=${r.version}`)].join('\n'))}`

/** One query of the rows of a data source, the oldest first. */
const rowsQuery = (cursor: string | null, since: string | null) =>
  notionPost({ page_size: 100, sorts: [{ timestamp: 'created_time', direction: 'ascending' }], ...(cursor ? { start_cursor: cursor } : {}), ...(since ? { filter: { timestamp: 'created_time', created_time: { on_or_after: since } } } : {}) })

/** Where a query goes on after this answer; null: that was all. `stuck`: Notion gives no way to the rows after these. */
function afterRows(answer: Json, since: string | null): { cursor: string | null; since: string | null } | 'stuck' | null {
  const cursor = answer.has_more === true ? textOf(answer.next_cursor) : null
  if (cursor) return { cursor, since }
  if (recordOf(answer.request_status).type !== 'incomplete') return null
  // 10,000 rows are the most that a query answers: the ones from the last minute on come with the next
  const last = textOf(listOf(answer.results).at(-1)?.created_time)
  return last && last !== since ? { cursor: null, since: last } : 'stuck'
}

class NotionReader implements SourceReader {
  /** The tables whose rows were read for a file, so that its other files do not read them again. */
  private readonly loaded = new Map<string, Promise<{ table: Table; rows: Json[] }>>()
  private readonly tables = new Map<string, Promise<Table | null>>()

  constructor(
    private readonly host: SystemHost,
    private readonly connection: ConnectionReader,
    private readonly settings: NotionSettings,
    private readonly nodes: AskedNodeStore,
  ) {}

  // ── what a page and a table say ────────────────────────────────────────────

  /** The text of a page as Notion writes it, with the parts of a long page that its first answer lacks. Null: not there. */
  private async textOf(get: NotionGet, id: string): Promise<string | null> {
    const ask = (of: string) => get(`/v1/pages/${of}/markdown?markdown_version=v2`)
    const whole = await ask(id)
    if (!whole) return null
    let text = typeof whole.markdown === 'string' ? whole.markdown : ''
    let missing: unknown = whole.truncated === true ? whole.unknown_block_ids : []
    const asked = new Set<string>()
    while (asked.size < PARTS_MAX) {
      const wanted = new Set((Array.isArray(missing) ? missing : []).map(uuidOf).filter((block) => block !== null && !asked.has(block)))
      const tags = [...text.matchAll(/<unknown\s[^>]*?url="([^"]*)"[^>]*>/g)].map((tag) => ({ tag: tag[0], block: notionBlockOf(tag[1]!) })).filter(({ block }) => block !== null && wanted.has(block))
      if (tags.length === 0) break
      const more: string[] = []
      await eachOf(tags.slice(0, PARTS_MAX - asked.size), async ({ tag, block }) => {
        asked.add(block!)
        const part = await ask(block!)
        // one that is closed to us stays named as such
        if (part && typeof part.markdown === 'string') text = text.replace(tag, () => part.markdown as string)
        if (part?.truncated === true && Array.isArray(part.unknown_block_ids)) more.push(...(part.unknown_block_ids as string[]))
      })
      missing = more
    }
    return text
  }

  private tableNow(get: NotionGet, id: string): Promise<Table | null> {
    let table = this.tables.get(id)
    if (!table) {
      table = (async () => {
        const source = await get(`/v1/data_sources/${id}`)
        if (!source || source.in_trash === true) return null
        const title = named(notionWords(source.title).replace(/\s+/g, ' ').trim())
        const description = notionWords(source.description)
        const columns = notionColumns(source.properties)
        return { title, description, columns, digest: digest(JSON.stringify([title, description, columns])), editedAt: momentOf(source.last_edited_time), createdAt: momentOf(source.created_time) }
      })()
      this.tables.set(id, table)
      table.catch(() => this.tables.delete(id))
    }
    return table
  }

  /** A row that is a page of the table itself: of a wiki, the pages below its pages are answered too. */
  private readonly isRowOf = (page: Json, source: string) => page.object === 'page' && page.in_trash !== true && uuidOf(page.id) !== null && uuidOf(recordOf(page.parent).data_source_id) === source

  private rowVersion(page: Json): string {
    const edited = textOf(page.last_edited_time) ?? ''
    const now = this.host.now()
    return `edited:${edited}:${rowDigest(page)}${now - Date.parse(edited) < SETTLED_MS ? `~${now}` : ''}`
  }

  // ── whether something is new ───────────────────────────────────────────────

  /** The search, with what was edited last first: https://developers.notion.com/reference/post-search. It finds everything that the connection sees, so what is not of this place is passed over. */
  readonly short: ShortQuestion = {
    mark: () => Promise.resolve(new Date(this.host.now()).toISOString()),
    isNewer: async (mark, { signal }) => {
      const get = callsOf(this.connection, signal)
      // the time of an edit is cut to the minute, and two clocks are not the same
      const since = Date.parse(mark) - SETTLED_MS
      for (let cursor: string | null = null, n = 0; n < SEARCHED_MAX; n++) {
        const answer: Json = recordOf(await get('/v1/search', notionPost({ sort: { timestamp: 'last_edited_time', direction: 'descending' }, page_size: 100, ...(cursor ? { start_cursor: cursor } : {}) })))
        const found = listOf(answer.results)
        const edited = found.filter((thing) => (momentOf(thing.last_edited_time)?.getTime() ?? 0) >= since)
        const names = [...new Set(edited.flatMap(nodesAround))]
        if (names.length > 0 && (await this.nodes.lastKnown(names)).size > 0) return true
        cursor = answer.has_more === true && edited.length === found.length ? textOf(answer.next_cursor) : null
        if (!cursor) return false
      }
      return true
    },
  }

  // ── listing ────────────────────────────────────────────────────────────────

  async changes(marker: string | null, opts: ListOptions): Promise<SourcePage> {
    const step: Step | null = marker === null ? null : JSON.parse(marker)
    if (step?.at === 'out') return this.out(opts.runId, step.after)
    const get = callsOf(this.connection, opts.signal)
    const next = step === null ? await this.start(get, opts.runId) : step.at === 'inside' ? await this.inside(get, opts.runId, step) : step.at === 'rows' ? await this.rows(get, opts.runId, step) : await this.choose(get, opts.runId)
    return { items: [], marker: JSON.stringify(next), more: true }
  }

  /** The chosen place now; what is wrong when it is not there is said on the connection too. */
  private async place(get: NotionGet): Promise<NotionThing> {
    const { kind, id } = this.settings
    const found = await get(`/v1/${kind === 'page' ? 'pages' : 'databases'}/${id}`)
    if (found?.in_trash === true) throw new ConnectorError('place_gone')
    const place = found && thingOf(found)
    if (place) return place
    // Notion says the same of what is gone and of what is not shared any more
    await this.host.look()
    throw new ConnectorError('unauthorized')
  }

  private async start(get: NotionGet, listing: string): Promise<Step> {
    const place = await this.place(get)
    const node: SourceNode = { id: place.kind === 'page' ? place.id : `${DATABASE}${place.id}`, kind: place.kind === 'page' ? 'page' : 'folder', parentId: null, name: named(place.title), url: place.url }
    await this.nodes.store(listing, [node])
    return { at: 'inside', n: 0 }
  }

  private async inside(get: NotionGet, listing: string, step: Extract<Step, { at: 'inside' }>): Promise<Step> {
    const nodes = await this.nodes.toAsk(listing, ASKED_PER_STEP)
    const pages = nodes.filter((node) => !node.id.startsWith(TABLE))
    const n = step.n + 1
    if (pages.length > 0) {
      await eachOf(pages, (node) => (node.id.startsWith(DATABASE) ? this.askDatabase(get, listing, node) : this.askPage(get, listing, node)))
      return { at: 'inside', n }
    }
    return nodes[0] ? { at: 'rows', n, table: nodes[0].id, cursor: null, since: null, count: 0 } : { at: 'choose' }
  }

  /** Whether what an answer names is in this page itself, and not only a link to it. */
  private async isIn(get: NotionGet, thing: NotionThing, pageId: string): Promise<boolean> {
    const { parent } = thing
    return parent?.kind === 'page' ? parent.id === pageId : parent?.kind === 'block' && (await pageOfBlock(get, parent.id)) === pageId
  }

  private async askPage(get: NotionGet, listing: string, node: NodeToAsk): Promise<void> {
    const text = await this.textOf(get, node.id)
    // gone since its page was read, or closed to us
    if (text === null) return this.nodes.drop(node.id)
    const { markdown, links } = notionMarkdown(text)
    const known = await this.nodes.lastKnown(links.map((l) => (l.kind === 'database' ? `${DATABASE}${l.id}` : l.id)))
    const below: SourceNode[] = []
    for (const link of links) {
      const id = link.kind === 'database' ? `${DATABASE}${link.id}` : link.id
      const before = known.get(id)
      if (link.id === node.id || (before?.listing === listing && before.parentId === node.id)) continue
      const child: SourceNode = { id, kind: link.kind === 'page' ? 'page' : 'folder', parentId: node.id, name: named(link.title), url: link.url }
      // a database is looked at when it is asked for, and what is in a folder has no other place
      if (link.kind === 'page' && before?.parentId !== node.id && node.kind === 'page') {
        const page = await get(`/v1/pages/${link.id}`)
        const thing = page && thingOf(page)
        if (!page || !thing || !(await this.isIn(get, thing, node.id))) continue
        child.modifiedAt = momentOf(page.last_edited_time)
      }
      below.push(child)
    }
    const isRow = node.version?.startsWith('edited:') === true && node.parentId?.startsWith(TABLE) === true
    const version = isRow ? node.version! : `text:${digest(`${node.name}\n${markdown}`)}`
    // the text does not say when it was changed
    const modifiedAt = version === node.version || (node.version === null && node.modifiedAt) ? node.modifiedAt : momentOf((await get(`/v1/pages/${node.id}`))?.last_edited_time)
    await this.nodes.store(listing, [{ id: node.id, kind: node.kind, parentId: node.parentId, name: node.name, url: node.url, version, modifiedAt, asked: true }, ...below])
  }

  /** A database is a table, or a folder with several. A view of a database that is elsewhere is not copied. */
  private async askDatabase(get: NotionGet, listing: string, node: NodeToAsk): Promise<void> {
    const id = node.id.slice(DATABASE.length)
    const answer = await get(`/v1/databases/${id}`)
    const found = answer && thingOf(answer)
    const inTable = node.parentId?.startsWith(TABLE) === true
    if (!answer || !found || (id !== this.settings.id && !inTable && !(await this.isIn(get, found, node.parentId!)))) return this.nodes.drop(node.id)
    const sources = listOf(answer.data_sources).flatMap((s) => (uuidOf(s.id) ? [{ id: uuidOf(s.id)!, name: textOf(s.name) }] : []))
    const one = sources.length === 1
    const tables = sources.map((s): SourceNode => ({ id: `${TABLE}${s.id}`, kind: 'page', parentId: one ? node.parentId : node.id, name: named(one ? found.title || (s.name ?? '') : (s.name ?? '')), url: found.url }))
    await this.nodes.store(listing, [{ id: node.id, kind: 'folder', parentId: node.parentId, name: named(found.title), url: found.url, asked: true }, ...tables])
  }

  private async rows(get: ReturnType<typeof callsOf>, listing: string, step: Extract<Step, { at: 'rows' }>): Promise<Step> {
    const inside: Step = { at: 'inside', n: step.n + 1 }
    const node = await this.nodes.one(step.table)
    const source = tableOf(step.table)?.source
    const answer = node && source ? await get(`/v1/data_sources/${source}/query`, rowsQuery(step.cursor, step.since), { goesOn: step.cursor !== null }) : null
    if (!node || !source || !answer) {
      await this.nodes.drop(step.table, true)
      return inside
    }
    const found = listOf(answer.results).flatMap((given): SourceNode[] => {
      const thing = thingOf(given)
      if (!thing) return []
      // of a wiki, a database in it is answered as well
      if (thing.kind === 'database') return [{ id: `${DATABASE}${thing.id}`, kind: 'folder', parentId: step.table, name: named(thing.title), url: thing.url }]
      const page = { id: thing.id, kind: 'page' as const, name: named(notionTitle(given)), url: thing.url, version: this.rowVersion(given), modifiedAt: momentOf(given.last_edited_time), madeAt: momentOf(given.created_time) }
      return this.isRowOf(given, source) ? [{ ...page, parentId: step.table }] : thing.parent?.kind === 'page' ? [{ ...page, parentId: thing.parent.id }] : []
    })
    await this.nodes.store(listing, found)
    const count = step.count + found.length
    const next = afterRows(answer, step.since)
    if (next !== null && next !== 'stuck' && count <= LIST_ROWS_MAX) return { ...step, n: step.n + 1, count, ...next }

    // the rows of a minute can come twice, so the ones that were written down are counted
    const rows = (await this.nodes.below(listing, step.table)).filter((row) => !row.id.startsWith(TABLE))
    const tooMany = rows.length > LIST_ROWS_MAX || next === 'stuck'
    if (next !== null && !tooMany) return { ...step, n: step.n + 1, count: rows.length, ...(next as { cursor: string | null; since: string | null }) }
    this.tables.delete(source)
    const table = await this.tableNow(get, source)
    if (!table) throw new ConnectorError('unavailable')
    const newest = (of: ReadonlyArray<{ modifiedAt: Date | null }>) => of.reduce<Date | null>((last, { modifiedAt: at }) => (at && (!last || at > last) ? at : last), null) ?? table.editedAt
    const base = { kind: 'page' as const, url: node.url, asked: true }
    const files = tooMany
      ? [{ ...base, id: step.table, parentId: node.parentId, name: node.name, version: 'rows:many', modifiedAt: table.editedAt }]
      : partsOf(rows.length).map(({ part, from, to }) => {
          const of = rows.slice(from - 1, to)
          return { ...base, id: part === 1 ? step.table : `${step.table}/${part}`, parentId: part === 1 ? node.parentId : step.table, name: part === 1 ? node.name : `${node.name} (rows ${from} to ${to})`, version: versionOf(of.length, table, of), modifiedAt: newest(of) }
        })
    await this.nodes.table(listing, step.table, files, { rows: !tooMany, except: TABLE })
    return inside
  }

  private async choose(get: NotionGet, listing: string): Promise<Step> {
    await this.place(get)
    await this.nodes.choose(listing, { of: 'all' })
    return { at: 'out', after: '' }
  }

  private async out(listing: string, after: string): Promise<SourcePage> {
    const nodes = await this.nodes.chosen(listing, after, OUT_BATCH)
    const items = nodes.map(itemOf)
    if (nodes.length === OUT_BATCH) return { items, marker: JSON.stringify({ at: 'out', after: nodes.at(-1)!.id } satisfies Step), more: true }
    await this.connection.works()
    return { items, marker: null, more: false }
  }

  // ── reading ────────────────────────────────────────────────────────────────

  /** The titles of pages that this source has. */
  private async titles(ids: readonly string[]): Promise<Map<string, string>> {
    const known = await this.nodes.lastKnown([...new Set(ids)])
    return new Map([...known].map(([id, { name }]) => [id, name]))
  }

  async read(item: SourceItem, opts: CallOptions): Promise<SourceFile> {
    const get = callsOf(this.connection, opts.signal)
    const table = tableOf(item.externalId)
    return table ? this.readTable(get, table) : this.readPage(get, item)
  }

  private async readPage(get: NotionGet, { externalId, version }: SourceItem): Promise<SourceFile> {
    const page = uuidOf(externalId) ? await get(`/v1/pages/${externalId}`) : null
    const text = page && page.in_trash !== true ? await this.textOf(get, externalId) : null
    if (!page || text === null) throw new ConnectorError('not_found')
    const source = uuidOf(recordOf(page.parent).data_source_id)
    const table = source ? await this.tableNow(get, source) : null
    const first = notionMarkdown(text)
    const titles = await this.titles([...first.unnamed, ...relatedPages(page)])
    const { markdown } = first.unnamed.length > 0 ? notionMarkdown(text, titles) : first
    const title = named(notionTitle(page))
    const top = table ? rowText({ page, table: table.title, columns: table.columns, titleOf: (id) => titles.get(id) ?? null }) : `# ${title}`
    return {
      body: new Blob([`${[top, markdown].filter(Boolean).join('\n\n')}\n`]).stream(),
      version: version?.startsWith('edited:') ? this.rowVersion(page) : `text:${digest(`${title}\n${first.markdown}`)}`,
      modifiedAt: momentOf(page.last_edited_time),
      createdAt: momentOf(page.created_time),
    }
  }

  private load(get: ReturnType<typeof callsOf>, source: string): Promise<{ table: Table; rows: Json[] }> {
    const loading =
      this.loaded.get(source) ??
      (async () => {
        const table = await this.tableNow(get, source)
        if (!table) throw new ConnectorError('not_found')
        const rows = new Map<string, Json>()
        let at: { cursor: string | null; since: string | null } | 'stuck' | null = { cursor: null, since: null }
        while (at !== null) {
          const answer: Json | null = await get(`/v1/data_sources/${source}/query`, rowsQuery(at.cursor, at.since))
          if (!answer) throw new ConnectorError('not_found')
          for (const row of listOf(answer.results)) if (this.isRowOf(row, source)) rows.set(uuidOf(row.id)!, row)
          at = afterRows(answer, at.since)
          if (at === 'stuck' || rows.size > LIST_ROWS_MAX) throw new ConnectorError('too_many_rows')
        }
        // the order of the listing: the oldest first, and by id within a minute
        const sorted = [...rows].map(([id, row]) => ({ id, row, made: momentOf(row.created_time)?.getTime() ?? 0 })).sort((a, b) => a.made - b.made || (a.id < b.id ? -1 : 1))
        return { table, rows: sorted.map((r) => r.row) }
      })()
    // one table at a time is kept: a long one is some megabytes
    this.loaded.clear()
    this.loaded.set(source, loading)
    loading.catch(() => this.loaded.delete(source))
    return loading
  }

  private async readTable(get: ReturnType<typeof callsOf>, { source, part }: { source: string; part: number }): Promise<SourceFile> {
    const { table, rows } = await this.load(get, source)
    const parts = partsOf(rows.length)
    const at = parts[part - 1]
    if (rows.length === 0 || !at) throw new ConnectorError(at ? 'empty_file' : 'not_found')
    const mine = rows.slice(at.from - 1, at.to)
    const titles = await this.titles(mine.flatMap(relatedPages))
    const text = tableText({ title: table.title, description: table.description, part: parts.length === 1 ? null : at, columns: table.columns, rows: mine, titleOf: (id) => titles.get(id) ?? null })
    return {
      body: new Blob([text]).stream(),
      version: versionOf(mine.length, table, mine.map((row) => ({ id: uuidOf(row.id)!, version: this.rowVersion(row) }))),
      modifiedAt: mine.reduce<Date | null>((last, row) => {
        const edited = momentOf(row.last_edited_time)
        return edited && (!last || edited > last) ? edited : last
      }, null),
      createdAt: table.createdAt,
    }
  }

  /** TRC-3. Notion says of a page in the trash that it is there. What is gone for good is a 404, as is what is not shared (any more). */
  async whyGone({ externalId }: { externalId: string }, opts: CallOptions): Promise<WentAway | null> {
    const get = callsOf(this.connection, opts.signal)
    const table = tableOf(externalId)
    const now = await get(table ? `/v1/data_sources/${table.source}` : `/v1/pages/${externalId}`)
    if (!now) return 'no_access'
    if (now.in_trash === true) return 'deleted'
    // the later part of a table that has fewer rows now
    return table && table.part > 1 ? null : 'out_of_scope'
  }
}

/** What a source with these settings reads. `reader`: the calls of its connection; `nodes`: where its tree is kept. */
export function notionReader(host: SystemHost, reader: ConnectionReader, given: unknown, nodes: AskedNodeStore): SourceReader {
  const settings = settingsOf(given)
  if (!settings) throw new ConnectorError('unauthorized')
  return new NotionReader(host, reader, settings, nodes)
}

// ── the places of a connection ───────────────────────────────────────────────

export class PlacesOfNotion implements PlacesOfSystem {
  constructor(private readonly host: SystemHost) {}

  async places(within: string | null, page: string | null, { signal }: CallOptions, words?: string): Promise<FolderPlaces> {
    const get = callsOf(await this.host.open(), signal)
    const placeOf = (thing: Pick<NotionThing, 'kind' | 'id' | 'title' | 'url'>): FolderPlace => ({ id: placeIdOf(thing), kind: thing.kind, name: named(thing.title), url: thing.url, access: 'read' })
    if (words) {
      const answer = recordOf(await get('/v1/search', notionPost({ query: words, page_size: 100, ...(page ? { start_cursor: page } : {}) }), { goesOn: page !== null }))
      const found = new Map(listOf(answer.results).flatMap((given) => {
        const thing = thingOf(given)
        return thing ? [[thing.id, placeOf(thing)] as const] : []
      }))
      return { places: [...found.values()], next: answer.has_more === true ? textOf(answer.next_cursor) : null }
    }
    if (within === null) {
      const { places, more } = await sharedPlaces(get)
      return { places: places.map(placeOf), next: null, ...(more ? { more } : {}) }
    }
    const at = readPlaceId(within)
    const text = at?.kind === 'page' ? await get(`/v1/pages/${at.id}/markdown?markdown_version=v2`) : null
    if (!text) throw new ConnectorError('not_found')
    const links = new Map(notionMarkdown(textOf(text.markdown) ?? '').links.map((link) => [link.id, link]))
    return { places: [...links.values()].flatMap((link) => (link.kind === 'folder' ? [] : [placeOf({ ...link, kind: link.kind })])), next: null }
  }

  async choose(id: string, { signal }: CallOptions): Promise<ChosenPlace> {
    const at = readPlaceId(id)
    if (!at) throw new ConnectorError('not_found')
    const get = callsOf(await this.host.open(), signal)
    const chosen = await thingAt(get, at.kind, at.id)
    if (!chosen) throw new ConnectorError('not_found')
    const names = [named(chosen.title)]
    // what is above it, as far as the connection sees it
    for (let below: NotionThing = chosen, n = 0; below.parent && n < LEVELS_MAX; n++) {
      const page = below.parent.kind === 'block' ? await pageOfBlock(get, below.parent.id) : below.parent.id
      const above = page && (await thingAt(get, below.parent.kind === 'database' ? 'database' : 'page', page))
      if (!above) break
      names.unshift(named(above.title))
      below = above
    }
    return { settings: { ...at }, topFolder: null, names, url: chosen.url }
  }
}

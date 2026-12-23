/**
 * A Notion for tests and the local stack (SRC-12, #915): the parts of its API that the connector of pages and databases
 * uses. Everything in it is made up. `serveSources([notion])` serves it (`source-server.ts`); the shapes of its answers are
 * compared with Notion's documented ones in `test/fake-documents-shapes.test.ts` (`documented.ts` has the page of each).
 *
 * - **Sign-in:** the token of an internal connection, with the capabilities it was given (`capabilities`). It sees what was
 *   shared with it (`share`) and everything below that, but for a page with permissions of its own (`close`).
 * - **Pages:** `GET /v1/pages/:id`, and their text as `GET /v1/pages/:id/markdown` in Notion-flavored Markdown (v2). Sub-pages
 *   and databases stand at the end of the text, or in a toggle (`nested`), whose block is then their parent. `{{file:name}}` in
 *   a text is an uploaded file: its address is signed anew with every answer. `later` are parts of a long page that the first
 *   answer lacks.
 * - **Databases:** `GET /v1/databases/:id`, `GET /v1/data_sources/:id` and its `query`, 100 rows an answer and 10,000 a query.
 * - **Search** by title, of pages, rows and data sources. `hide` leaves one out, as Notion says that its search may.
 * - **Times** are cut to the minute, as Notion's are.
 * - **Errors** as Notion documents them: 404 for what is gone and for what was not shared, 403 for a missing capability.
 *
 * What Notion's pages leave open is marked `Not documented` where it is decided here, for the hardest case.
 */
import { createHash } from 'node:crypto'
import { countOf, pageOf, type SourceAnswer, type SourceFake, type SourceRequest } from './source-server.ts'

export const NOTION_HOST = 'api.notion.com'
const VERSIONS = ['2026-03-11', '2026-12-01']
/** "page_size: maximum 100", and "up to 10,000 results per query". */
const [PAGE_MOST, QUERY_MOST] = [100, 10_000]

export type NotionCapability = 'read' | 'insert' | 'update' | 'users'
export interface FakeNotionConnection {
  readonly id: string
  readonly name: string
  token: string
}
export interface FakeNotionPerson {
  readonly id: string
  readonly name: string
}

/** The types of a column that a test can use; `button` has no value. */
export type NotionColumn = 'title' | 'rich_text' | 'number' | 'select' | 'status' | 'multi_select' | 'date' | 'people' | 'files' | 'checkbox' | 'url' | 'email' | 'phone_number' | 'formula' | 'relation' | 'rollup' | 'created_time' | 'created_by' | 'last_edited_time' | 'last_edited_by' | 'unique_id' | 'button'
/**
 * What a test gives for a value: a text for a title, a text, a choice, a day or an address; a list of texts for several
 * choices or files; people and pages as themselves; and Notion's own shape for a date with an end, a formula or a rollup.
 */
export type NotionValues = Record<string, unknown>

interface Thing {
  id: string
  title: string
  parent: Thing | null
  /** The block of its parent page that it is in, when that is not the page itself. */
  block: string | null
  createdAt: number
  editedAt: number
  trashed: boolean
  /** It has permissions of its own: what is shared with its parent does not count for it. */
  closed: boolean
  shared: Set<string>
  hidden: boolean
}
interface PageThing extends Thing {
  is: 'page'
  text: string
  later: Array<{ id: string; text: string }>
  values: NotionValues
  /** The data source it is a row of. */
  source: SourceThing | null
}
interface SourceThing {
  id: string
  name: string
  database: DatabaseThing
  columns: Map<string, NotionColumn>
  rows: PageThing[]
}
interface DatabaseThing extends Thing {
  is: 'database'
  description: string
  inline: boolean
  sources: SourceThing[]
}

export interface FakeNotionPlace {
  readonly id: string
  readonly url: string
  title: string
  share(connection: FakeNotionConnection): void
  unshare(connection: FakeNotionConnection): void
  /** Permissions of its own: nobody sees it who sees its parent alone. */
  close(): void
  rename(title: string): void
  move(to: FakeNotionPage | null): void
  trash(): void
  restore(): void
  /** The search does not find it. */
  hide(): void
}
export interface FakeNotionPage extends FakeNotionPlace {
  /** Its text in Notion-flavored Markdown, without its sub-pages. `later`: parts that the first answer lacks. */
  write(text: string, later?: string[]): void
  /** The values of a row. */
  set(values: NotionValues): void
}
export interface FakeNotionDatabase extends FakeNotionPlace {
  /** The ids of its data sources: one, unless `source` added more. */
  sourceIds(): string[]
  describe(text: string): void
  source(name: string, columns: Record<string, NotionColumn>): void
  column(name: string, type: NotionColumn | null, source?: number): void
  row(values: NotionValues, options?: { text?: string; source?: number }): FakeNotionPage
  /** Thousands of rows in one call. */
  fill(rows: number, values: (n: number) => NotionValues): FakeNotionPage[]
}
interface PlaceOptions {
  /** The page it is in; none: at the top of the workspace. */
  in?: FakeNotionPage
  /** In a toggle of that page. */
  nested?: boolean
}

export interface FakeNotion extends SourceFake {
  readonly workspace: string
  /** `token`: one that is known before; none: a new one. */
  connection(name: string, capabilities?: readonly NotionCapability[], token?: string): FakeNotionConnection
  /** A person's own token: it sees what that person sees, which is everything here. */
  personalToken(person: FakeNotionPerson): FakeNotionConnection
  /** The token is replaced: the old one works no more. */
  refresh(connection: FakeNotionConnection): void
  person(name: string): FakeNotionPerson
  page(title: string, options?: PlaceOptions & { text?: string }): FakeNotionPage
  database(title: string, columns: Record<string, NotionColumn>, options?: PlaceOptions & { inline?: boolean }): FakeNotionDatabase
  /** Requests that would have changed something and were let through, which none of ours may be. */
  writes(): string[]
}

const error = (status: number, code: string, message: string): SourceAnswer => ({ status, body: { object: 'error', status, code, message } })
const notFound = (what: string, id: string) => error(404, 'object_not_found', `Could not find ${what} with ID: ${id}. Make sure the relevant pages and databases are shared with your connection.`)
const invalid = (message: string) => error(400, 'validation_error', message)
const restricted = () => error(403, 'restricted_resource', 'Insufficient permissions for this endpoint.')
const escaped = (text: string) => text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')
const cutToMinute = (at: number) => Math.floor(at / 60_000) * 60_000
const minute = (at: number) => new Date(cutToMinute(at)).toISOString()

export function createFakeNotion(options: { now?: () => number; workspace?: string } = {}): FakeNotion {
  const now = options.now ?? Date.now
  const workspace = options.workspace ?? 'Fabrikam'
  const connections = new Map<string, { connection: FakeNotionConnection; may: Set<NotionCapability>; person: FakeNotionPerson | null }>()
  const people = new Map<string, FakeNotionPerson>()
  const things = new Map<string, PageThing | DatabaseThing>()
  const sources = new Map<string, SourceThing>()
  const blocks = new Map<string, { parent: PageThing; type: string; text?: string }>()
  const writes: string[] = []
  let ids = 0
  function newId(): string {
    const hex = createHash('sha256').update(`notion ${++ids}`).digest('hex')
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`
  }
  const workspaceId = newId()
  const bare = (id: string) => id.replaceAll('-', '')
  const urlOf = (t: { id: string; title: string }) => `https://app.notion.com/p/${t.title.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '')}${t.title ? '-' : ''}${bare(t.id)}`
  const signed = (name: string) =>
    `https://prod-files-secure.s3.us-west-2.amazonaws.com/${workspaceId}/${newId()}/${encodeURIComponent(name)}?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Date=${new Date(now()).toISOString().replace(/[-:]|\.\d+/g, '')}&X-Amz-Expires=3600&X-Amz-Signature=${crypto.randomUUID().replaceAll('-', '')}&x-id=GetObject`

  // ── what a test does in it ─────────────────────────────────────────────────

  const edited = (t: Thing) => void (t.editedAt = now())
  function place(thing: PageThing | DatabaseThing): FakeNotionPlace {
    return {
      id: thing.id,
      get url() {
        return urlOf(thing)
      },
      get title() {
        return thing.title
      },
      share: (connection) => void thing.shared.add(connection.id),
      unshare: (connection) => void thing.shared.delete(connection.id),
      close: () => void (thing.closed = true),
      rename(title) {
        thing.title = title
        edited(thing)
      },
      move(to) {
        if (thing.parent) edited(thing.parent)
        thing.parent = to ? things.get(to.id)! : null
        thing.block = null
        if (thing.parent) edited(thing.parent)
      },
      trash() {
        thing.trashed = true
        if (thing.parent) edited(thing.parent)
      },
      restore: () => void (thing.trashed = false),
      hide: () => void (thing.hidden = true),
    }
  }
  const base = (title: string, { in: within, nested }: PlaceOptions): Thing => {
    const parent = within ? (things.get(within.id) as PageThing) : null
    let block: string | null = null
    if (parent && nested) blocks.set((block = newId()), { parent, type: 'toggle' })
    if (parent) edited(parent)
    return { id: newId(), title, parent, block, createdAt: now(), editedAt: now(), trashed: false, closed: false, shared: new Set(), hidden: false }
  }
  function pageFor(thing: PageThing): FakeNotionPage {
    // `place` has getters, which a spread would read once
    return Object.assign(place(thing), {
      write(text: string, later: string[] = []) {
        thing.text = text
        for (const { id } of thing.later) blocks.delete(id)
        thing.later = later.map((more) => ({ id: newId(), text: more }))
        for (const { id, text: more } of thing.later) blocks.set(id, { parent: thing, type: 'paragraph', text: more })
        edited(thing)
      },
      set(values: NotionValues) {
        Object.assign(thing.values, values)
        const title = thing.source && [...thing.source.columns].find(([, type]) => type === 'title')?.[0]
        if (title && typeof values[title] === 'string') thing.title = values[title]
        edited(thing)
      },
    })
  }
  function addPage(title: string, o: PlaceOptions & { text?: string }): FakeNotionPage {
    const thing: PageThing = { ...base(title, o), is: 'page', text: o.text ?? '', later: [], values: {}, source: null }
    things.set(thing.id, thing)
    return pageFor(thing)
  }
  function addDatabase(title: string, columns: Record<string, NotionColumn>, o: PlaceOptions & { inline?: boolean }): FakeNotionDatabase {
    const thing: DatabaseThing = { ...base(title, o), is: 'database', description: '', inline: o.inline ?? false, sources: [] }
    things.set(thing.id, thing)
    const addSource = (name: string, of: Record<string, NotionColumn>) => {
      const source: SourceThing = { id: newId(), name, database: thing, columns: new Map(Object.entries(of)), rows: [] }
      thing.sources.push(source)
      sources.set(source.id, source)
    }
    addSource(title, columns)
    const addRow = (values: NotionValues, { text = '', source: n = 0 }: { text?: string; source?: number } = {}): FakeNotionPage => {
      const source = thing.sources[n]!
      const titled = [...source.columns].find(([, type]) => type === 'title')?.[0]
      const row: PageThing = { ...base(String((titled && values[titled]) ?? ''), {}), parent: thing, is: 'page', text, later: [], values: { ...values }, source }
      things.set(row.id, row)
      source.rows.push(row)
      return pageFor(row)
    }
    return Object.assign(place(thing), {
      sourceIds: () => thing.sources.map((s) => s.id),
      describe: (text: string) => void (thing.description = text),
      source: addSource,
      column(name: string, type: NotionColumn | null, n = 0) {
        // the rows keep their times when a column changes
        if (type) thing.sources[n]!.columns.set(name, type)
        else thing.sources[n]!.columns.delete(name)
      },
      row: addRow,
      fill: (rows: number, values: (n: number) => NotionValues) => Array.from({ length: rows }, (_, i) => addRow(values(i + 1))),
    })
  }

  // ── what a connection sees ─────────────────────────────────────────────────

  type Caller = { connection: FakeNotionConnection; may: Set<NotionCapability>; person: FakeNotionPerson | null }
  const inTrash = (t: Thing): boolean => t.trashed || (t.parent !== null && inTrash(t.parent))
  const sees = (c: Caller, t: Thing): boolean => c.person !== null || t.shared.has(c.connection.id) || (!t.closed && t.parent !== null && sees(c, t.parent))

  const richText = (text: string) =>
    text === '' ? [] : [{ type: 'text', text: { content: text, link: null }, annotations: { bold: false, italic: false, strikethrough: false, underline: false, code: false, color: 'default' }, plain_text: text, href: null }]
  const choice = (name: string) => ({ id: createHash('md5').update(name).digest('hex').slice(0, 8), name, color: 'default' })
  const userJson = (id: string, c: Caller) => {
    const person = people.get(id)
    return person && c.may.has('users') ? { object: 'user', id, name: person.name, avatar_url: null, type: 'person', person: {} } : { object: 'user', id }
  }
  const idsOf = (value: unknown): string[] => (Array.isArray(value) ? value : [value]).filter(Boolean).map((v) => (v as { id: string }).id)
  const textsOf = (value: unknown): string[] => (Array.isArray(value) ? value : value === undefined || value === null ? [] : [value]).map(String)
  function valueOf(type: NotionColumn, value: unknown, row: PageThing, c: Caller): unknown {
    const none = value === undefined || value === null
    switch (type) {
      case 'title':
      case 'rich_text':
        return Array.isArray(value) ? value : richText(none ? '' : String(value))
      case 'select':
      case 'status':
        return none ? null : choice(String(value))
      case 'multi_select':
        return textsOf(value).map(choice)
      case 'date':
        return none ? null : typeof value === 'string' ? { start: value, end: null, time_zone: null } : value
      case 'people':
        return idsOf(value).map((id) => userJson(id, c))
      case 'files':
        return textsOf(value).map((name) => ({ name, type: 'file', file: { url: signed(name), expiry_time: new Date(now() + 3_600_000).toISOString() } }))
      case 'relation':
        return idsOf(value).map((id) => ({ id }))
      case 'checkbox':
        return value === true
      case 'created_time':
        return minute(row.createdAt)
      case 'last_edited_time':
        return minute(row.editedAt)
      case 'created_by':
      case 'last_edited_by':
        return userJson([...people.keys()][0] ?? workspaceId, c)
      case 'button':
        return {}
      default:
        return none ? null : value
    }
  }

  const parentJson = (t: Thing) =>
    t.parent === null ? { type: 'workspace', workspace: true } : t.block ? { type: 'block_id', block_id: t.block } : { type: 'page_id', page_id: t.parent.id }
  const usersJson = { created_by: { object: 'user', id: workspaceId }, last_edited_by: { object: 'user', id: workspaceId } }
  function pageJson(p: PageThing, c: Caller) {
    const columns: Array<[string, NotionColumn, unknown]> = p.source ? [...p.source.columns].map(([name, type]) => [name, type, p.values[name]]) : [['title', 'title', p.title]]
    return {
      object: 'page', id: p.id, created_time: minute(p.createdAt), last_edited_time: minute(p.editedAt), ...usersJson, cover: null, icon: null,
      parent: p.source ? { type: 'data_source_id', data_source_id: p.source.id, database_id: p.source.database.id } : parentJson(p),
      in_trash: inTrash(p),
      properties: Object.fromEntries(
        columns.map(([name, type, value]) => [name, { id: type === 'title' ? 'title' : createHash('md5').update(name).digest('base64url').slice(0, 4), type, [type]: valueOf(type, value, p, c), ...(type === 'relation' ? { has_more: false } : {}) }]),
      ),
      url: urlOf(p), public_url: null,
    }
  }
  function databaseJson(d: DatabaseThing) {
    return {
      object: 'database', id: d.id, title: richText(d.title), description: richText(d.description), parent: parentJson(d), is_inline: d.inline, database_type: null, in_trash: inTrash(d), is_locked: false, show_data_source_title: false,
      created_time: minute(d.createdAt), last_edited_time: minute(d.editedAt), data_sources: d.sources.map(({ id, name }) => ({ id, name: d.sources.length === 1 ? d.title : name })), icon: null, cover: null, url: urlOf(d), public_url: null,
    }
  }
  function sourceJson(s: SourceThing) {
    const d = s.database
    return {
      object: 'data_source', id: s.id, title: richText(d.sources.length === 1 ? d.title : s.name), description: richText(d.description), parent: { type: 'database_id', database_id: d.id }, database_parent: parentJson(d), is_inline: d.inline, database_type: null, in_trash: inTrash(d),
      created_time: minute(d.createdAt), last_edited_time: minute(d.editedAt), ...usersJson,
      properties: Object.fromEntries([...s.columns].map(([name, type]) => [name, { id: type === 'title' ? 'title' : createHash('md5').update(name).digest('base64url').slice(0, 4), name, description: null, type, [type]: {} }])),
      icon: null, cover: null, url: urlOf(d), public_url: null,
    }
  }

  /** The text of a page as v2, and which blocks of it are not there. */
  function markdownOf(p: PageThing, c: Caller): SourceAnswer {
    const unknown: string[] = p.later.map((l) => l.id)
    const parts = [p.text.replace(/\{\{file:([^}]+)\}\}/g, (_, name: string) => escaped(signed(name)))]
    for (const id of unknown) parts.push(`<unknown url="${urlOf(p)}#${bare(id)}" alt="paragraph"/>`)
    for (const t of things.values()) {
      if (t.parent !== p || inTrash(t) || (t.is === 'page' && t.source)) continue
      let tag: string
      if (!sees(c, t)) {
        unknown.push(t.id)
        tag = `<unknown url="${urlOf({ id: t.id, title: '' })}" alt="child_${t.is}"/>`
      } else tag = t.is === 'page' ? `<page url="${urlOf(t)}">\n${escaped(t.title)}\n</page>` : `<database url="${urlOf(t)}" data-source-url="collection://${t.sources[0]!.id}" inline="${t.inline}">\n${escaped(t.title)}\n</database>`
      parts.push(t.block ? `<toggle>\nMore\n\n${tag}\n</toggle>` : tag)
    }
    return { status: 200, body: { object: 'page_markdown', id: p.id, markdown: parts.filter(Boolean).join('\n\n'), truncated: unknown.length > 0, unknown_block_ids: unknown.slice(0, 100) } }
  }

  // ── calls ──────────────────────────────────────────────────────────────────

  /** A part of a list; the cursor is the id of the entry it goes on with, so nothing that comes or goes moves another. */
  function partOf(all: Thing[], json: (t: any) => object, body: Record<string, any>, type: string, most = Number.POSITIVE_INFINITY): SourceAnswer {
    const size = body.page_size === undefined ? PAGE_MOST : countOf(String(body.page_size), PAGE_MOST, PAGE_MOST)
    const start = body.start_cursor === undefined ? 0 : all.findIndex((t) => t.id === body.start_cursor)
    if (start < 0) return invalid('body failed validation: body.start_cursor should be a valid cursor')
    const { page, next } = pageOf(all.slice(0, most), start, size)
    const cut = all.length > most
    return {
      status: 200,
      body: { object: 'list', results: page.map(json), next_cursor: next === null ? null : all[next]!.id, has_more: next !== null, type, [type]: {}, request_status: cut ? { type: 'incomplete', incomplete_reason: 'query_result_limit_reached' } : { type: 'complete' } },
    }
  }

  function search(c: Caller, body: Record<string, any>): SourceAnswer {
    const { filter = {}, query = '', sort } = body
    if (filter.value !== undefined && !(filter.property === 'object' && ['page', 'data_source'].includes(filter.value))) return invalid('body failed validation: body.filter')
    const words = String(query).toLowerCase()
    const found = [...things.values()].filter((t) => !t.hidden && !inTrash(t) && sees(c, t) && t.title.toLowerCase().includes(words) && (filter.value === undefined || filter.value === (t.is === 'page' ? 'page' : 'data_source')))
    found.sort((a, b) => (sort?.direction === 'ascending' ? 1 : -1) * (a.editedAt - b.editedAt) || (a.id < b.id ? -1 : 1))
    // of a database with several data sources, each is a result; one is enough here
    return partOf(found, (t: PageThing | DatabaseThing) => (t.is === 'page' ? pageJson(t, c) : sourceJson(t.sources[0]!)), body, 'page_or_data_source')
  }

  function query(c: Caller, source: SourceThing, body: Record<string, any>): SourceAnswer {
    const { filter, sorts = [] } = body
    const from = filter?.timestamp === 'created_time' ? filter.created_time?.on_or_after : undefined
    if (filter !== undefined && typeof from !== 'string') return invalid('body failed validation: body.filter')
    if (sorts.some((s: any) => s.timestamp !== 'created_time' && s.timestamp !== 'last_edited_time')) return invalid('body failed validation: body.sorts')
    const rows = source.rows.filter((r) => !inTrash(r) && sees(c, r) && (from === undefined || cutToMinute(r.createdAt) >= Date.parse(from)))
    // Not documented: the order of rows of the same minute. By id here, which is no order that a person knows.
    const [sort] = sorts
    const by = sort?.timestamp === 'last_edited_time' ? 'editedAt' : 'createdAt'
    rows.sort((a, b) => (sort?.direction === 'descending' ? -1 : 1) * (cutToMinute(a[by]) - cutToMinute(b[by])) || (a.id < b.id ? -1 : 1))
    return partOf(rows, (r: PageThing) => pageJson(r, c), body, 'page_or_data_source', QUERY_MOST)
  }

  function handle(request: SourceRequest): SourceAnswer {
    const { url, method, headers } = request
    const caller = connections.get(/^bearer (.+)$/i.exec(headers.authorization ?? '')?.[1] ?? '')
    if (!caller) return error(401, 'unauthorized', 'API token is invalid.')
    const version = headers['notion-version']
    if (!version) return error(400, 'missing_version', 'Notion-Version header failed validation: Notion-Version header should be defined, instead was `undefined`.')
    if (!VERSIONS.includes(version)) return invalid('Notion-Version header failed validation')
    const path = url.pathname.replace(/^\/v1/, '')
    if (path === url.pathname) return error(400, 'invalid_request_url', 'Invalid request URL.')
    let body: Record<string, any> = {}
    if (request.body.byteLength > 0) {
      try {
        body = JSON.parse(new TextDecoder().decode(request.body))
      } catch {
        return error(400, 'invalid_json', 'Error parsing JSON body.')
      }
    }
    const { may, connection, person } = caller
    if (method === 'GET' && path === '/users/me') {
      if (!['read', 'insert', 'update'].some((right) => may.has(right as NotionCapability))) return restricted()
      const owner = person ? { type: 'user', user: { object: 'user', id: person.id } } : { type: 'workspace', workspace: true }
      return { status: 200, body: { object: 'user', id: connection.id, name: connection.name, avatar_url: null, type: 'bot', bot: { owner, workspace_name: workspace, workspace_id: workspaceId, workspace_limits: { max_file_upload_size_in_bytes: 5_242_880 } } } }
    }
    // Not documented: that a missing capability is said before anything else that is wrong with a request.
    if ((method === 'POST' && path === '/pages') || (method === 'PATCH' && /^\/pages\/[^/]+$/.test(path))) {
      if (!may.has(method === 'POST' ? 'insert' : 'update')) return restricted()
      const id = method === 'POST' ? String(body.parent?.page_id) : path.slice('/pages/'.length)
      const target = things.get(id)
      if (!target || !sees(caller, target)) return notFound('page', id)
      writes.push(`${method} ${path}`)
      return { status: 200, body: pageJson(target as PageThing, caller) }
    }
    if (!may.has('read')) return restricted()
    if (method === 'POST' && path === '/search') return search(caller, body)
    const [, kind, id = '', more] = /^\/(pages|databases|data_sources|blocks)\/([^/]+)(?:\/([a-z]+))?$/.exec(path) ?? []
    if (!kind) return error(400, 'invalid_request_url', 'Invalid request URL.')
    if (!/^[0-9a-f]{8}-?(?:[0-9a-f]{4}-?){3}[0-9a-f]{12}$/i.test(id)) return invalid(`path failed validation: path.id should be a valid uuid, instead was \`"${id}"\`.`)
    const full = [...id.replaceAll('-', '').matchAll(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/g)][0]!.slice(1).join('-').toLowerCase()
    const thing = things.get(full)
    const seen = thing && sees(caller, thing) ? thing : null

    if (kind === 'data_sources') {
      const source = sources.get(full)
      if (!source || !sees(caller, source.database)) return notFound('data source', full)
      if (method === 'GET' && !more) return { status: 200, body: sourceJson(source) }
      return method === 'POST' && more === 'query' ? query(caller, source, body) : error(400, 'invalid_request_url', 'Invalid request URL.')
    }
    if (method !== 'GET') return error(400, 'invalid_request_url', 'Invalid request URL.')
    if (kind === 'databases' && !more) return seen?.is === 'database' ? { status: 200, body: databaseJson(seen) } : notFound('database', full)
    if (kind === 'blocks' && !more) {
      const block = blocks.get(full)
      if (!block || !sees(caller, block.parent)) return notFound('block', full)
      return { status: 200, body: { object: 'block', id: full, parent: { type: 'page_id', page_id: block.parent.id }, created_time: minute(block.parent.createdAt), last_edited_time: minute(block.parent.editedAt), ...usersJson, has_children: true, in_trash: false, type: block.type, [block.type]: { rich_text: richText('More'), color: 'default' } } }
    }
    if (kind !== 'pages') return error(400, 'invalid_request_url', 'Invalid request URL.')
    if (!more) return seen?.is === 'page' ? { status: 200, body: pageJson(seen, caller) } : notFound('page', full)
    if (more !== 'markdown') return error(400, 'invalid_request_url', 'Invalid request URL.')
    const syntax = url.searchParams.get('markdown_version') ?? (version === '2026-12-01' ? 'v2' : 'v1')
    if (syntax !== 'v2') return invalid('This made-up Notion writes `markdown_version` v2 only.')
    const block = blocks.get(full)
    if (block?.text !== undefined && sees(caller, block.parent)) return { status: 200, body: { object: 'page_markdown', id: full, markdown: block.text, truncated: false, unknown_block_ids: [] } }
    return seen?.is === 'page' ? markdownOf(seen, caller) : notFound('page', full)
  }

  function addConnection(name: string, capabilities: readonly NotionCapability[], person: FakeNotionPerson | null, token = `ntn_made-up-${crypto.randomUUID()}`): FakeNotionConnection {
    const connection: FakeNotionConnection = { id: newId(), name, token }
    connections.set(connection.token, { connection, may: new Set(capabilities), person })
    return connection
  }

  return {
    workspace,
    connection: (name, capabilities = ['read'], token) => addConnection(name, capabilities, null, token),
    personalToken: (person) => addConnection(person.name, ['read', 'insert', 'update', 'users'], person),
    refresh(connection) {
      const known = connections.get(connection.token)!
      connections.delete(connection.token)
      connection.token = `ntn_made-up-${crypto.randomUUID()}`
      connections.set(connection.token, known)
    },
    person(name) {
      const person = { id: newId(), name }
      people.set(person.id, person)
      return person
    },
    page: (title, o = {}) => addPage(title, o),
    database: (title, columns, o = {}) => addDatabase(title, columns, o),
    writes: () => [...writes],
    answersFor: (host) => host === NOTION_HOST,
    handle,
    failure(status) {
      if (status === 429) return error(429, 'rate_limited', 'You have been rate limited. Please try again in a few minutes.')
      if (status === 529) return error(529, 'service_overload', 'Notion is overloaded. Please try again later.')
      if (status === 401) return error(401, 'unauthorized', 'API token is invalid.')
      if (status === 403) return restricted()
      if (status === 404) return notFound('page', '00000000-0000-4000-8000-000000000000')
      return status === 503 ? error(503, 'service_unavailable', 'Notion is unavailable. Please try again later.') : error(status, 'internal_server_error', 'An unexpected error occurred.')
    },
  }
}

/**
 * The lists and the modern pages of the made-up Microsoft's sites (SRC-14, #917); `fake-graph.ts` serves them.
 *
 * - **Lists** have columns of Microsoft's types, rows with numbers from 1, and a `delta` of their own with a marker for the
 *   next page and one for the next time. `list.expireMarkers()` makes the markers given so far answer 410.
 * - **Columns that look something up** (another list, people) answer the number of the entry, `<name>LookupId`, and its
 *   name only when they are named in `fields($select=…)`, at most 12 of them in a request, as documented.
 * - **Pages** have a version (`2.0`, and `2.1` while somebody works on it) and sections with web parts, for an app that may
 *   read the site. `site.closePages()` refuses them, as Microsoft might for an app with `Sites.Selected`: its page on
 *   selected permissions names lists and files, and says nothing of pages.
 *
 * - **Who may read** (#909): a list, a row, a folder of a list and a page have the site's permissions, or those given with
 *   `permissions(…)`. Graph tells them at `…/permissions`, to an app that owns the site or controls it fully. Which rows have
 *   permissions of their own only SharePoint's own service says (`HasUniqueRoleAssignments` of `/_api/web/lists(…)/items`).
 *
 * What Microsoft's pages leave open is marked `Not documented` where it is decided here.
 */
import { countOf, type SourceAnswer, type SourceRequest } from './source-server.ts'
import type { FakePerson, ItemGrant } from './fake-graph.ts'

/** A column as Microsoft describes it, without what each has: its type is the one key that is an object. */
export type FakeColumn = { name: string; displayName?: string; hidden?: boolean; readOnly?: boolean; columnGroup?: string } & Partial<
  Record<'text' | 'choice' | 'lookup' | 'personOrGroup' | 'dateTime' | 'number' | 'currency' | 'boolean' | 'calculated' | 'hyperlinkOrPicture' | 'geolocation' | 'term' | 'thumbnail', Record<string, unknown>>
>
/** An entry of another list. */
export interface FakeLookup {
  id: number
  value: string
}
/** By the names of the columns. People and lookups are given as such, and answered as Microsoft answers them. */
export type FakeFields = Record<string, unknown>

export interface FakeList {
  readonly id: string
  readonly name: string
  addRow(fields: FakeFields, by?: FakePerson, folder?: number): number
  /** Thousands of rows in one call. */
  fill(rows: number, fields: (index: number) => FakeFields): void
  changeRow(id: number, fields: FakeFields, by?: FakePerson): void
  removeRow(id: number): void
  /** A folder in the list, which is an entry too. */
  addFolder(name: string): number
  setColumns(columns: FakeColumn[]): void
  rename(name: string): void
  /** The apps have no right on it (any more), or have it again. */
  close(closed?: boolean): void
  expireMarkers(): void
  /** Permissions of its own for the list, or for one row or folder of it; `null`: those of what it is in again. */
  permissions(grants: ItemGrant[] | null, entry?: number): void
}

export interface FakeWebPart {
  /** A text web part. */
  html?: string
  /** Another one: its type (a GUID) and what it says of itself. */
  type?: string
  title?: string
  properties?: Record<string, unknown>
}
export interface FakePage {
  readonly id: string
  readonly title: string
  /** Writes a draft of it, or with `publish` a new published version. */
  change(o: { title?: string; parts?: FakeWebPart[]; side?: FakeWebPart[]; publish?: boolean; by?: FakePerson }): void
  publish(): void
  /** Somebody opened it to edit, and wrote nothing yet. */
  checkOut(): void
  remove(): void
  close(closed?: boolean): void
  permissions(grants: ItemGrant[] | null): void
}
export interface AddPage {
  /** From left to right and from the top, a section for each. */
  parts?: FakeWebPart[]
  /** The section at the side. */
  side?: FakeWebPart[]
  /** Folders below the site's pages. */
  folder?: string
  /** False: a draft that was never published. */
  published?: boolean
  /** Of another kind, such as `videoPage`. */
  kind?: string
  by?: FakePerson
}

/** What `fake-graph.ts` answers with. */
export interface Tools {
  now(): number
  graph: string
  iso(at: number): string
  guidOf(text: string): string
  system: FakePerson
  identity(person: FakePerson): Record<string, unknown>
  error(status: number, code: string, message: string, headers?: Record<string, string>): SourceAnswer
  /** Permissions as Graph tells them; `null`: the site's. */
  permissionsJson(grants: ItemGrant[] | null, of: string): Record<string, unknown>[]
  listOf(request: SourceRequest, context: string, items: readonly unknown[], max?: number): SourceAnswer
  /** Something in the list with this id is another one now. */
  changed?(list: string): void
}

interface Row {
  id: number
  fields: FakeFields
  edits: number
  at: number
  by: FakePerson
  seq: number
  deleted: boolean
  folder: boolean
  /** The entry of the folder it is in. */
  parent: Row | null
  grants: ItemGrant[] | null
}
interface ListState extends FakeList {
  template: string
  hidden: boolean
  description: string
  columns: FakeColumn[]
  rows: Map<number, Row>
  seq: number
  markers: number
  markersFrom: number
  closed: boolean
  changedAt: number
  grants: ItemGrant[] | null
}
interface PageState extends FakePage {
  name: string
  kind: string
  folder: string
  version: string
  level: string
  parts: FakeWebPart[]
  side: FakeWebPart[]
  at: number
  by: FakePerson
  edits: number
  closed: boolean
  grants: ItemGrant[] | null
}

/** A page of a site as somebody who searches sees it (`fake-graph-people.ts`). */
export interface PageOfSite {
  id: string
  /** Its place in the library "Site Pages". */
  number: number
  siteId: string
  listId: string
  name: string
  title: string
  /** Not encoded. */
  address: string
  /** What stands on it. */
  words: string
  at: number
  by: FakePerson
  closed: boolean
  grants: ItemGrant[]
}

export interface SiteContent {
  list(name: string, options?: { columns?: FakeColumn[]; template?: string; hidden?: boolean; description?: string }): FakeList
  page(title: string, options?: AddPage): FakePage
  closePages(closed?: boolean): void
  /** There is a list with this id. */
  has(listId: string): boolean
  /** The answer of `/lists…` or `/pages…` below the site; null for another address. `owns`: the app sees all permissions. */
  answer(request: SourceRequest, path: string, owns: boolean): SourceAnswer | null
  /** `/_api/web/lists(guid'…')/items` of SharePoint's own service, for an app that sees the list. */
  entries(request: SourceRequest, listId: string): SourceAnswer | null
  /** The modern pages; `siteGrants`: the permissions of a page without its own. */
  pages(siteGrants: ItemGrant[]): PageOfSite[]
}

const COLUMN: Omit<FakeColumn, 'name'> = { columnGroup: 'Custom Columns', hidden: false, readOnly: false }
/** What each list has without anybody adding it. */
const OWN: FakeColumn[] = [
  { name: 'ContentType', displayName: 'Content Type', columnGroup: 'Custom Columns', text: {} },
  { name: 'Modified', displayName: 'Modified', readOnly: true, dateTime: { displayAs: 'default', format: 'dateTime' } },
  { name: 'Editor', displayName: 'Modified By', readOnly: true, personOrGroup: { allowMultipleSelection: false } },
  { name: '_UIVersionString', displayName: 'Version', readOnly: true, text: {} },
  { name: 'Attachments', displayName: 'Attachments', boolean: {} },
  { name: '_ColorTag', displayName: 'Color Tag', text: {} },
]
export const TITLE: FakeColumn = { name: 'Title', displayName: 'Title', text: { allowMultipleLines: false, appendChangesToExistingText: false, linesForEditing: 0, maxLength: 255 } }
const LOOKUPS_AT_ONCE = 12

const isPerson = (value: unknown): value is FakePerson => typeof value === 'object' && value !== null && 'signInName' in value
const isLookup = (value: unknown): value is FakeLookup => typeof value === 'object' && value !== null && 'id' in value && 'value' in value
const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')

export function siteContent(site: { id: string; address: string }, tools: Tools): SiteContent {
  const { now, graph, iso, guidOf, system, identity, error, listOf, permissionsJson } = tools
  const lists: ListState[] = []
  const pages: PageState[] = []
  let pagesClosed = false
  const denied = () => error(403, 'accessDenied', 'Access denied')
  const notFound = () => error(404, 'itemNotFound', 'The resource could not be found.')
  const numberOf = (person: FakePerson) => String((Number.parseInt(person.id.slice(0, 6), 16) % 900) + 10)

  // ── lists ────────────────────────────────────────────────────────────────

  function makeList(name: string, o: { columns?: FakeColumn[]; template?: string; hidden?: boolean; description?: string }): ListState {
    let last = 0
    const touch = (row: Row, by: FakePerson) => {
      Object.assign(row, { seq: ++list.seq, at: now(), by, edits: row.edits + 1 })
      list.changedAt = row.at
      // the list of changes is in the order of the changes
      list.rows.delete(row.id)
      list.rows.set(row.id, row)
      tools.changed?.(list.id)
    }
    const need = (id: number): Row => {
      const row = list.rows.get(id)
      if (!row || row.deleted) throw new Error(`the made-up list ${name} has no row ${id}`)
      return row
    }
    const add = (fields: FakeFields, by: FakePerson, folder = false, parent: Row | null = null) => {
      const row: Row = { id: ++last, fields, edits: 0, at: 0, by, seq: 0, deleted: false, folder, parent, grants: null }
      touch(row, by)
      return row.id
    }
    const list: ListState = {
      id: guidOf(`list:${site.id}:${name}`), name, template: o.template ?? 'genericList', hidden: o.hidden ?? false, description: o.description ?? '', columns: o.columns ?? [TITLE], rows: new Map(), seq: 0, markers: 0, markersFrom: 0, closed: false, changedAt: now(), grants: null,
      addRow: (fields, by = system, folder) => add(fields, by, false, folder === undefined ? null : need(folder)),
      fill(rows, fields) {
        for (let i = 0; i < rows; i++) add(fields(i), system)
      },
      changeRow(id, fields, by = system) {
        const row = need(id)
        row.fields = { ...row.fields, ...fields }
        touch(row, by)
      },
      removeRow(id) {
        const row = need(id)
        row.deleted = true
        touch(row, system)
      },
      addFolder: (folder) => add({ Title: folder }, system, true),
      setColumns(columns) {
        list.columns = columns
      },
      rename(next) {
        ;(list as { name: string }).name = next
      },
      close(closed = true) {
        list.closed = closed
      },
      expireMarkers() {
        list.markersFrom = list.markers
      },
      // not an edit: the list of changes does not name it
      permissions(grants, entry) {
        ;(entry === undefined ? list : need(entry)).grants = grants
      },
    }
    return list
  }

  const listJson = (list: ListState) => ({
    '@odata.etag': `"${list.id},${list.seq}"`, createdDateTime: iso(list.changedAt), description: list.description, eTag: `"${list.id},${list.seq}"`, id: list.id, lastModifiedDateTime: iso(list.changedAt), name: list.name, displayName: list.name,
    webUrl: `${site.address}/Lists/${encodeURIComponent(list.name)}`, list: { contentTypesEnabled: false, hidden: list.hidden, template: list.template },
  })
  const picked = (json: Record<string, unknown>, select: string | null) => {
    const wanted = select?.split(',').map((s) => s.trim())
    return wanted ? Object.fromEntries(Object.entries(json).filter(([key]) => key.startsWith('@') || wanted.includes(key))) : json
  }
  const columnJson = (list: ListState, column: FakeColumn) => ({ description: '', displayName: column.name, enforceUniqueValues: false, id: guidOf(`column:${list.id}:${column.name}`), indexed: false, required: false, ...COLUMN, ...column })

  function fieldsJson(list: ListState, row: Row, select: string[] | null): Record<string, unknown> {
    const json: Record<string, unknown> = { '@odata.etag': `"${guidOf(`${list.id}:${row.id}`)},${row.edits}"` }
    if (!select || select.includes('id')) json.id = String(row.id)
    for (const column of list.columns) {
      const value = row.fields[column.name]
      const named = select?.includes(column.name) ?? false
      if (value === undefined || (select && !named)) continue
      const values = Array.isArray(value) ? value : [value]
      if (values.length === 0 || !values.every((v) => isPerson(v) || isLookup(v))) {
        json[column.name] = value
        continue
      }
      const found = values.map((v) => (isPerson(v) ? { LookupId: Number(numberOf(v)), LookupValue: v.name, Email: v.email } : { LookupId: (v as FakeLookup).id, LookupValue: (v as FakeLookup).value }))
      if (!Array.isArray(value)) json[`${column.name}LookupId`] = String(found[0]!.LookupId)
      // "the names of columns that look something up are only there when they are selected"
      if (named) json[column.name] = Array.isArray(value) ? found : found[0]!.LookupValue
    }
    return json
  }

  function rowJson(list: ListState, row: Row, select: string | null, fields: string[] | null | undefined): Record<string, unknown> {
    const etag = `"${guidOf(`${list.id}:${row.id}`)},${row.edits}"`
    const contentType = row.folder ? { id: '0x012000A1B2C3', name: 'Folder' } : { id: '0x0100D4E5F6', name: 'Item' }
    if (row.deleted) return { id: String(row.id), parentReference: { siteId: site.id }, contentType, deleted: { state: 'deleted' } }
    const json = picked(
      {
        '@odata.etag': etag, createdDateTime: iso(row.at), eTag: etag, id: String(row.id), lastModifiedDateTime: iso(row.at), webUrl: `${site.address}/Lists/${encodeURIComponent(list.name)}/${row.id}_.000`, createdBy: identity(row.by), lastModifiedBy: identity(row.by),
        parentReference: { siteId: site.id }, contentType,
      },
      select,
    )
    return fields === undefined ? json : { ...json, fields: fieldsJson(list, row, fields) }
  }

  /** `$expand=fields` or `fields($select=A,B)`: the columns, null for all, undefined without it, or the answer that refuses it. */
  function fieldsOf(list: ListState, request: SourceRequest): string[] | null | undefined | SourceAnswer {
    const expand = request.url.searchParams.get('$expand')
    if (expand === null) return undefined
    const m = /^fields(?:\(\$?select=([^)]*)\))?$/i.exec(expand)
    if (!m) return error(400, 'invalidRequest', 'The expand is not valid.')
    const select = m[1]?.split(',').map((s) => decodeURIComponent(s.trim())) ?? null
    const unknown = select?.find((name) => name !== 'id' && !list.columns.some((c) => c.name === name))
    if (unknown) return error(400, 'invalidRequest', `Field '${unknown}' is not recognized`)
    // "Up to 12 lookup fields can be requested in a single query"
    const lookups = list.columns.filter((c) => select?.includes(c.name) && (c.lookup || c.personOrGroup || c.term)).length
    return lookups > LOOKUPS_AT_ONCE ? error(400, 'invalidRequest', 'The request exceeds the limit of lookup columns.') : select
  }
  const isAnswer = (x: unknown): x is SourceAnswer => typeof x === 'object' && x !== null && 'status' in x

  function delta(list: ListState, request: SourceRequest): SourceAnswer {
    const q = request.url.searchParams
    const fields = fieldsOf(list, request)
    if (isAnswer(fields)) return fields
    const [select, size] = [q.get('$select'), countOf(q.get('$top'), 200, 5000)]
    let marker = { after: 0, start: list.seq, n: Number.POSITIVE_INFINITY }
    const text = q.get('token')
    if (text === 'latest') marker = { after: list.seq, start: list.seq, n: Number.POSITIVE_INFINITY }
    else if (text !== null) {
      try {
        marker = JSON.parse(Buffer.from(text, 'base64url').toString()) as typeof marker
      } catch {
        return error(400, 'invalidRequest', 'The provided token is not valid.')
      }
      if (marker.n < list.markersFrom) return error(410, 'resyncChangesApplyDifferences', 'Resync required.', { location: `${graph}/sites/${site.id}/lists/${list.id}/items/delta` })
    }
    const addressOf = (after: number, start: number) => {
      const link = new URL(request.url)
      link.searchParams.set('token', b64({ after, start, n: list.markers++ }))
      return link.href
    }
    const later = [...list.rows.values()].filter((row) => row.seq > marker.after && !(row.deleted && row.seq <= marker.start))
    const page = later.slice(0, size)
    const rest = later.length > size
    const after = rest ? page.at(-1)!.seq : list.seq
    return {
      status: 200,
      body: { '@odata.context': `${graph}/$metadata#Collection(listItem)`, value: page.map((row) => rowJson(list, row, select, fields)), ...(rest ? { '@odata.nextLink': addressOf(after, marker.start) } : { '@odata.deltaLink': addressOf(after, list.seq) }) },
    }
  }

  const holding = (list: ListState, row: Row | null): ItemGrant[] | null => (row ? (row.grants ?? holding(list, row.parent)) : list.grants)

  /** Not documented: a role below `owner` is told nothing, as Graph's page on the permissions of a file says of files. */
  function permissionRoutes(request: SourceRequest, list: ListState, entry: string | undefined, owns: boolean): SourceAnswer {
    const answer = (grants: ItemGrant[] | null, of: string) => listOf(request, 'permissions', owns ? permissionsJson(grants, of) : [])
    if (entry === undefined) return answer(list.grants, list.id)
    const id = decodeURIComponent(entry).toLowerCase()
    const page = list === sitePages ? pages.find((p) => p.id === id) : undefined
    if (page) return page.closed ? denied() : answer(page.grants ?? list.grants, page.id)
    const row = list.rows.get(Number(id))
    return row && !row.deleted ? answer(holding(list, row), `${list.id}/${row.id}`) : notFound()
  }

  function listRoutes(request: SourceRequest, path: string, owns: boolean): SourceAnswer {
    const select = request.url.searchParams.get('$select')
    const all = [...lists, sitePages]
    // "Lists with the system facet are hidden by default"
    if (path === '') return listOf(request, 'lists', all.map((list) => picked(listJson(list), select)))
    const [, id = '', rest = ''] = /^\/([^/]+)(\/.*)?$/.exec(path) ?? []
    const list = all.find((l) => l.id === decodeURIComponent(id).toLowerCase() || l.name === decodeURIComponent(id))
    if (!list) return notFound()
    if (list.closed) return denied()
    if (rest === '') return { status: 200, body: { '@odata.context': `${graph}/$metadata#lists/$entity`, ...picked(listJson(list), select) } }
    if (rest === '/columns') return listOf(request, 'columns', [...list.columns, ...OWN].map((c) => columnJson(list, c)))
    if (rest === '/items/delta') return delta(list === sitePages ? pageRows : list, request)
    const permissions = /^(?:\/items\/([^/]+))?\/permissions$/.exec(rest)
    if (permissions) return permissionRoutes(request, list, permissions[1], owns)
    if (rest !== '/items') return notFound()
    const fields = fieldsOf(list, request)
    if (isAnswer(fields)) return fields
    const rows = [...list.rows.values()].filter((row) => !row.deleted).sort((a, b) => a.id - b.id)
    return listOf(request, 'items', rows.map((row) => rowJson(list, row, select, fields)), 5000)
  }

  /** The library of the site's pages, which every site has. */
  const sitePages = makeList('Site Pages', { template: 'webPageLibrary' })
  /** What its list of changes tells: each page is a row in it. */
  const pageRows = makeList('Site Pages', { template: 'webPageLibrary' })

  // ── pages ────────────────────────────────────────────────────────────────

  const nextVersion = (version: string, publish: boolean) => {
    const [major = 0, minor = 0] = version.split('.').map(Number)
    return publish ? `${major + 1}.0` : `${major}.${minor + 1}`
  }
  const addressOfPage = (page: PageState) => `${site.address}/SitePages/${[...page.folder.split('/').filter(Boolean), page.name].map(encodeURIComponent).join('/')}`

  function makePage(title: string, o: AddPage): PageState {
    const row = pageRows.addRow({ Title: title }, o.by)
    const page: PageState = {
      id: guidOf(`page:${site.id}:${o.folder ?? ''}:${title}`), title, name: `${title.replace(/[^\p{L}\p{N}]+/gu, '-')}.aspx`, kind: o.kind ?? 'sitePage', folder: o.folder ?? '', version: o.published === false ? '0.1' : '1.0', level: o.published === false ? 'draft' : 'published',
      parts: o.parts ?? [], side: o.side ?? [], at: now(), by: o.by ?? system, edits: 1, closed: false, grants: null,
      change(c) {
        Object.assign(page, { ...(c.title === undefined ? {} : { title: c.title }), ...(c.parts ? { parts: c.parts } : {}), ...(c.side ? { side: c.side } : {}), version: nextVersion(page.version, c.publish === true), level: c.publish ? 'published' : 'draft', at: now(), by: c.by ?? system, edits: page.edits + 1 })
        pageRows.changeRow(row, {}, page.by)
      },
      publish() {
        Object.assign(page, { version: nextVersion(page.version, true), level: 'published', at: now(), edits: page.edits + 1 })
        pageRows.changeRow(row, {})
      },
      checkOut() {
        page.level = 'checkout'
      },
      remove() {
        pages.splice(pages.indexOf(page), 1)
        pageRows.removeRow(row)
      },
      close(closed = true) {
        page.closed = closed
      },
      permissions(grants) {
        page.grants = grants
      },
    }
    return page
  }

  const pageJson = (page: PageState) => ({
    '@odata.type': `#microsoft.graph.${page.kind}`, '@odata.etag': `"{${page.id}},${page.edits}"`, createdDateTime: iso(page.at), eTag: `"{${page.id}},${page.edits}"`, id: page.id, lastModifiedDateTime: iso(page.at), name: page.name, webUrl: addressOfPage(page), title: page.title, pageLayout: 'article',
    createdBy: identity(page.by), lastModifiedBy: identity(page.by), parentReference: { siteId: site.id }, publishingState: { level: page.level, versionId: page.version, ...(page.level === 'checkout' ? { checkedOutBy: identity(page.by) } : {}) }, showComments: true, showRecommendedPages: false,
  })
  const webPartJson = (page: PageState, part: FakeWebPart, i: number) => {
    const id = guidOf(`part:${page.id}:${i}`)
    if (part.html !== undefined) return { '@odata.type': '#microsoft.graph.textWebPart', id, innerHtml: part.html }
    return {
      '@odata.type': '#microsoft.graph.standardWebPart', id, webPartType: part.type ?? guidOf(`type:${part.title}`),
      data: { audiences: [], dataVersion: '1.0', description: part.title ?? '', title: part.title, properties: part.properties ?? {}, serverProcessedContent: { htmlStrings: [], searchablePlainTexts: [], links: [], imageSources: [] } },
    }
  }
  const canvasJson = (page: PageState) => ({
    horizontalSections: page.parts.map((part, i) => ({ layout: 'oneColumn', id: String(i + 1), emphasis: 'none', columns: [{ id: '1', width: 12, webparts: [webPartJson(page, part, i)] }] })),
    ...(page.side.length > 0 ? { verticalSection: { emphasis: 'neutral', webparts: page.side.map((part, i) => webPartJson(page, part, 100 + i)) } } : {}),
  })

  function pageRoutes(request: SourceRequest, path: string): SourceAnswer {
    if (pagesClosed) return denied()
    const q = request.url.searchParams
    if (path === '') {
      // The names of the types stay with `$select`, since the list holds pages of several types
      return listOf(request, 'pages', pages.map((page) => picked(pageJson(page), q.get('$select'))))
    }
    const [, id = '', cast] = /^\/([^/]+)(\/microsoft\.graph\.sitePage)?$/.exec(path) ?? []
    const page = pages.find((p) => p.id === decodeURIComponent(id).toLowerCase())
    if (!page || (cast && page.kind !== 'sitePage')) return notFound()
    if (page.closed) return denied()
    const expand = q.get('$expand')
    if (expand !== null && (expand !== 'canvasLayout' || !cast)) return error(400, 'invalidRequest', 'The expand is not valid.')
    return { status: 200, body: { '@odata.context': `${graph}/$metadata#pages/$entity`, ...picked(pageJson(page), q.get('$select')), ...(expand ? { canvasLayout: canvasJson(page) } : {}) } }
  }

  return {
    list(name, o = {}) {
      const known = lists.find((l) => l.name === name)
      if (known) return known
      const list = makeList(name, o)
      lists.push(list)
      return list
    },
    page(title, o = {}) {
      const page = makePage(title, o)
      pages.push(page)
      return page
    },
    has: (listId) => [...lists, sitePages].some((list) => list.id === listId.toLowerCase()),
    closePages(closed = true) {
      pagesClosed = closed
    },
    answer(request, path, owns) {
      const m = /^\/(lists|pages)(\/.*)?$/.exec(path)
      if (!m) return null
      if (request.method !== 'GET') return error(405, 'invalidRequest', 'The HTTP method is not allowed on this resource.')
      return m[1] === 'lists' ? listRoutes(request, m[2] ?? '', owns) : pageRoutes(request, m[2] ?? '')
    },
    pages(siteGrants) {
      const partsOf = (page: PageState) => [...page.parts, ...page.side].map((part) => part.html?.replace(/<[^>]*>/g, ' ') ?? part.title ?? '')
      return pages.map((page, i) => ({
        id: page.id, number: i + 1, siteId: site.id, listId: sitePages.id, name: page.name, title: page.title, address: decodeURIComponent(addressOfPage(page)), words: partsOf(page).join('\n'),
        at: page.at, by: page.by, closed: page.closed || pagesClosed, grants: page.grants ?? sitePages.grants ?? siteGrants,
      }))
    },
    entries(request, listId) {
      const list = lists.find((l) => l.id === listId.toLowerCase())
      if (!list || list.closed) return null
      const q = request.url.searchParams
      const [size, after] = [countOf(q.get('$top'), 100, 5000), Number(/p_ID=(\d+)/.exec(q.get('$skiptoken') ?? '')?.[1] ?? 0)]
      const later = [...list.rows.values()].filter((row) => !row.deleted && row.id > after).sort((a, b) => a.id - b.id)
      const some = later.slice(0, size)
      const next = new URL(request.url)
      next.searchParams.set('$skiptoken', `Paged=TRUE&p_ID=${some.at(-1)?.id}`)
      const value = some.map((row) => ({ Id: row.id, ID: row.id, FileSystemObjectType: row.folder ? 1 : 0, HasUniqueRoleAssignments: row.grants !== null }))
      return { status: 200, body: { value, ...(later.length > size ? { 'odata.nextLink': next.href } : {}) } }
    },
  }
}

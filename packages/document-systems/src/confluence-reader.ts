/**
 * How Confluence Cloud and Confluence Data Center are listed and read (SRC-4, #900). The settings of a source and its place in
 * the database are in confluence.ts. The relay in a company's network (apps/relay, SRC-10) reads a Data Center with this too.
 *
 * **Listing.** Confluence has no list of what changed that tells of a move, a label or a page that went away, so every run
 * lists the whole space (a page whose version we hold is still not read). The pages come into `knowledge_source_nodes`
 * (`NodeStore`) first, and only then it is known in which folder each one is and which belong to the source. The
 * marker says which step is next, so a stop loses one answer at most:
 *
 * 1. `pages`: every current page of the space (no drafts, archived or trashed ones), with what it is below. Both products
 *    give these lists with a cursor, so a page that goes away while they are read does not hide another.
 * 2. `labels` (Cloud, with a label): which of them carry it. Data Center says it in the first step.
 *    `marks` (Cloud, SRC-15): the space's labels, and for each that says how confidential a page is, the pages with it. A
 *    label is set without a new version of the page, and no list of pages names any.
 * 3. `choose`: the tree is complete. Before anything is dropped, the space is asked for once more: one that was closed to
 *    us meanwhile gives empty lists, and its copies must not all count as withdrawn.
 * 4. `files` (Cloud): the attached files, of each chosen page when they are few, else of all pages the account reads.
 *    Data Center gives them with the pages.
 * 5. `out`: what belongs to the source, `OUT_BATCH` at a time.
 *
 * **Reading.** A page is copied as an HTML file with its title and its body in storage format, which `@nexgile/file-readers`
 * reads. A link to another page names it by space and title; its address is looked up and written into the copy, so that
 * an "include" macro leads to the page whose text it does not copy. An attached file is copied as it is.
 *
 * **Who may read a page** (SRC-6.3): confluence-readers.ts.
 *
 * Titles, addresses and labels are the customer's: none is in a log line, an audit row or an error.
 */
import { storageDocument } from './confluence-storage.ts'
import type { LinkedPage } from './confluence-pages.ts'
import { listOf, momentOf, namedFile, recordOf, textOf, type ConnectionReader, type Json } from './calls.ts'
import { ConnectorError, type CallOptions, type ListOptions, type ShortQuestion, type SourceFile, type SourceItem, type SourcePage, type SourceReader, type WentAway } from './connector.ts'
import { ConfluenceReaders } from './confluence-readers.ts'
import type { ConfluenceSettings } from './confluence-settings.ts'
import type { ReadersAsked, ReadersFound, ReadersKnown } from './readers.ts'
import type { ChosenNode, NodeChoice, NodeStore, SourceNode } from './source-tree.ts'
import { confluenceVersions } from './versions.ts'

/** Up to this many chosen pages, the attached files are asked for page by page. */
const FILES_PAGE_BY_PAGE = 250
const PAGES_PER_FILES_STEP = 50
/** SRC-15: labels of a space whose pages one step asks for. */
const LABELS_PER_STEP = 50
const OUT_BATCH = 500
/** Calls at the same time within one step. */
const AT_ONCE = 4
/** Links to other spaces whose address is looked up for one page. */
const OTHER_SPACES_MAX = 20

/** REG-3: the status of a page, which needs the right `read:confluence-content.summary` (connections/check.ts tries it). */
export const PAGE_STATE = (id: string) => `/rest/api/content/${encodeURIComponent(id)}/state?status=current`

/** What a listing does next; the sync keeps it as the marker. */
type Step =
  | { at: 'pages'; next: string | null }
  /** `id`: the label's, once it is known; `looked`: it was looked up by name in this listing. */
  | { at: 'labels'; id: string | null; looked: boolean; next: string | null }
  /** SRC-15: `next`: of the list of the space's labels. */
  | { at: 'marks'; next: string | null }
  | { at: 'choose' }
  | { at: 'files'; next: string | null }
  | { at: 'files_of'; after: string }
  | { at: 'out'; after: string }

interface PageBody {
  title: string
  storage: string
  version: string | null
  modifiedAt: Date | null
  createdAt: Date | null
  /** REG-3: its status (Cloud) or its labels (Data Center); absent when the account may not see that. */
  stateWords?: string[]
  /** SRC-15: Data Center: its labels. */
  labels?: string[]
}

/** Which labels say how confidential a page is; null: nobody asks for them. */
type Counts = ((label: string) => boolean) | null

/** What Cloud and Data Center do each in their own way. */
interface Product {
  /** Whether the account reads the space now. */
  readsSpace(): Promise<boolean>
  /** One answer of the list of pages; `next` is what to give for the one after it. */
  pages(next: string | null, listing: string): Promise<{ nodes: SourceNode[]; next: string | null }>
  /** Cloud: the steps between the pages and the tree, and between the tree and the end. */
  steps?: {
    labels(step: Extract<Step, { at: 'labels' }>): Promise<{ ids: string[]; next: Step | null }>
    /** Which pages carry the labels of one answer that `counts`; null: the account may not see labels. */
    marks(next: string | null, counts: (label: string) => boolean): Promise<{ marks: Array<{ id: string; label: string }>; next: string | null } | null>
    files(next: string | null): Promise<{ nodes: SourceNode[]; next: string | null }>
    filesOf(pageId: string): Promise<SourceNode[]>
  }
  /** Null: the page is not there, or no current one any more. */
  page(id: string): Promise<PageBody | null>
  file(id: string, pageId: string, version: string | null): Promise<SourceFile>
  /** The address of a page of another space, when the account may read it. */
  addressOf(spaceKey: string, title: string): Promise<string | null>
  /** TRC-5: whose account it is; undefined: we may not ask. Absent where the lists have the name already. */
  person?(ref: string): Promise<{ name: string | null; address: string | null } | null | undefined>
  /**
   * KNW-7: what was changed last in the space, as a word that is another one after the next change. `files`: the attached files that were changed last, the newest first, where one
   * question does not cover them. That is so in the cloud for a token without the right to search. `null`: nobody has asked for them (`asksFiles`).
   */
  newest(asksFiles: boolean): Promise<{ page: string | null; files: Array<{ pageId: string; word: string }> | null }>
  /** TRC-3: the status of a page or an attached file, also of one that is not current; null when it is not there, or closed to us. */
  statusOf(id: string, kind: 'page' | 'file'): Promise<string | null>
}
type Get = (path: string) => Promise<Json | null>

/** The attached files of the whole site stand in one list, so some of the newest can be of other spaces. */
const NEWEST_FILES = 50
/** Where the files take a question of their own, the one of a source that is asked every five minutes comes once an hour. */
const [HOUR_MS, FILES_WITHIN_MS] = [3_600_000, 5 * 60_000]
/** `id:version`: a change makes a new version. */
const newestWord = (found: Json | undefined): string | null => (found && textOf(found.id) !== null ? `${textOf(found.id)}:${textOf(recordOf(found.version).number)}` : null)
const newestFile = (file: Json, pageId: string | null) => ((word) => (word !== null && pageId !== null ? [{ pageId, word }] : []))(newestWord(file))

/** The page or attached file of a space that was changed last. https://developer.atlassian.com/cloud/confluence/advanced-searching-using-cql/ */
const newestIn = (key: string): string => `/rest/api/content/search?cql=${encodeURIComponent(`space = "${key.replace(/["\\]/g, '')}" and type in (page, attachment) order by lastmodified desc`)}&limit=1&expand=version`

async function eachOf<T, R>(items: readonly T[], run: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(AT_ONCE, items.length) }, async () => {
      while (next < items.length) {
        const i = next++
        out[i] = await run(items[i]!)
      }
    }),
  )
  return out
}

/** The address a person opens: the site's own and a path the answer names. */
export const addressOf = (base: string, path: unknown): string | null => (typeof path === 'string' && path.startsWith('/') ? `${base}${path}` : null)
const isGlobalLabel = (label: Json, name: string) => textOf(label.name)?.toLowerCase() === name.toLowerCase() && (label.prefix === undefined || label.prefix === 'global')

// ── Confluence Cloud ─────────────────────────────────────────────────────────

/** The next page of a list of version 2: a path from the site's root, where the API's address ends in `/wiki` already. */
export function nextV2(answer: Json): string | null {
  const next = textOf(recordOf(answer._links).next)?.replace(/^\/wiki(?=\/)/, '')
  return next?.startsWith('/api/v2/') ? next : null
}

function cloudAttachment(base: string, a: Json): SourceNode | null {
  const id = textOf(a.id)
  const pageId = textOf(a.pageId)
  // one of a blog post or of other content has no page
  if (!id || !pageId || (a.status !== undefined && a.status !== 'current')) return null
  const version = recordOf(a.version)
  return {
    id, kind: 'attachment', parentId: pageId, name: textOf(a.title) ?? id, url: addressOf(base, a.webuiLink ?? recordOf(a._links).webui), version: textOf(version.number), modifiedAt: momentOf(version.createdAt),
    mediaType: textOf(a.mediaType), sizeBytes: typeof a.fileSize === 'number' ? a.fileSize : null,
  }
}

function confluenceCloud(connection: ConnectionReader, settings: ConfluenceSettings, known: NodeStore['known'], opts: CallOptions): Product {
  const get: Get = (path) => connection.get(path, opts)
  const base = connection.session.config.address!
  const spaceId = settings.space.id

  /** Folders are in no list: each is asked for once, and the ones above it. One we may not see is as if it were not there. */
  async function foldersAbove(pages: readonly Json[], listing: string): Promise<SourceNode[]> {
    const found: SourceNode[] = []
    const asked = new Set<string>()
    let wanted = pages.filter((p) => p.parentType === 'folder').map((p) => textOf(p.parentId)).filter((id) => id !== null)
    while (wanted.length > 0) {
      const ids = [...new Set(wanted)].filter((id) => !asked.has(id))
      const have = await known(listing, ids)
      const missing = ids.filter((id) => !have.has(id))
      for (const id of ids) asked.add(id)
      const folders = (await eachOf(missing, (id) => get(`/api/v2/folders/${encodeURIComponent(id)}`))).filter((f) => f !== null)
      for (const f of folders) found.push({ id: textOf(f.id)!, kind: 'folder', parentId: parentIn(f), name: textOf(f.title) ?? '-' })
      wanted = folders.filter((f) => f.parentType === 'folder').map((f) => textOf(f.parentId)).filter((id) => id !== null)
    }
    return found
  }
  /**
   * REG-3: the page's status, the coloured word beside its title. It is asked for with a page's new version, because a page
   * whose status is set or taken away gets one. It needs a right of its own that a token need not have, and that the check
   * of the connection looked for: without it nothing is said, and the connection works all the same.
   */
  let hasStatus = connection.session.config.readsStates !== false
  async function statusOf(id: string): Promise<string[] | null> {
    if (!hasStatus) return null
    const answer = await connection.getIfAllowed(PAGE_STATE(id), opts)
    if (answer === undefined) hasStatus = false
    if (!answer) return null
    const name = textOf(recordOf(answer.contentState).name)
    return name ? [name] : []
  }

  /** What is below a whiteboard or a database of Confluence, which we do not read, stands at the top. */
  const parentIn = (content: Json) => (content.parentType === 'page' || content.parentType === 'folder' ? textOf(content.parentId) : null)

  return {
    readsSpace: async () => (await get(`/api/v2/spaces/${spaceId}`)) !== null,
    async newest(asksFiles) {
      const both = await connection.getIfAllowed(newestIn(settings.space.key), opts)
      if (both) return { page: newestWord(listOf(both.results)[0]), files: null }
      const answer = await get(`/api/v2/spaces/${spaceId}/pages?status=current&sort=-modified-date&limit=1`)
      if (!answer) throw new ConnectorError('unauthorized')
      if (!asksFiles) return { page: newestWord(listOf(answer.results)[0]), files: null }
      const files = recordOf(await get(`/api/v2/attachments?status=current&sort=-modified-date&limit=${NEWEST_FILES}`))
      return { page: newestWord(listOf(answer.results)[0]), files: listOf(files.results).flatMap((file) => newestFile(file, textOf(file.pageId))) }
    },
    async pages(next, listing) {
      const answer = await get(next ?? `/api/v2/spaces/${spaceId}/pages?status=current&limit=250`)
      if (!answer) throw new ConnectorError('unauthorized')
      const pages = listOf(answer.results).filter((p) => p.status === 'current' && textOf(p.id) !== null)
      const nodes = pages.map((p): SourceNode => {
        const version = recordOf(p.version)
        return { id: textOf(p.id)!, kind: 'page', parentId: parentIn(p), name: textOf(p.title) ?? textOf(p.id)!, url: addressOf(base, recordOf(p._links).webui), version: textOf(version.number), modifiedAt: momentOf(version.createdAt), owner: { ref: textOf(p.ownerId), name: null } }
      })
      return { nodes: [...nodes, ...(await foldersAbove(pages, listing))], next: nextV2(answer) }
    },
    steps: {
      async labels(step) {
        if (step.id === null) {
          const answer = recordOf(await get(step.next ?? '/api/v2/labels?prefix=global&limit=250'))
          const id = textOf(listOf(answer.results).find((l) => isGlobalLabel(l, settings.label!.name))?.id)
          const next = nextV2(answer)
          return { ids: [], next: id ? { at: 'labels', id, looked: true, next: null } : next ? { ...step, next } : null }
        }
        const answer = await get(step.next ?? `/api/v2/labels/${encodeURIComponent(step.id)}/pages?space-id=${spaceId}&limit=250`)
        // a label that nothing carries any more can come back with another id
        if (!answer) return { ids: [], next: step.looked ? null : { at: 'labels', id: null, looked: true, next: null } }
        const next = nextV2(answer)
        return { ids: listOf(answer.results).map((p) => textOf(p.id)).filter((id) => id !== null), next: next ? { ...step, next } : null }
      },
      async marks(next, counts) {
        const answer = await connection.getIfAllowed(next ?? `/api/v2/spaces/${spaceId}/content/labels?limit=${LABELS_PER_STEP}`, opts)
        if (!answer) return null
        const labels = listOf(answer.results).flatMap((l) => {
          const [id, name] = [textOf(l.id), textOf(l.name)]
          return id && name && isGlobalLabel(l, name) && counts(name) ? [{ id, name }] : []
        })
        const marks = await eachOf(labels, async ({ id, name }) => {
          const pages: string[] = []
          for (let more: string | null = `/api/v2/labels/${encodeURIComponent(id)}/pages?space-id=${spaceId}&limit=250`; more; ) {
            // one that nothing carries any more is not there
            const found: Json = recordOf(await get(more))
            pages.push(...listOf(found.results).map((p) => textOf(p.id)).filter((page) => page !== null))
            more = nextV2(found)
          }
          return pages.map((page) => ({ id: page, label: name }))
        })
        return { marks: marks.flat(), next: nextV2(answer) }
      },
      async files(next) {
        const answer = recordOf(await get(next ?? '/api/v2/attachments?status=current&limit=250'))
        return { nodes: listOf(answer.results).map((a) => cloudAttachment(base, a)).filter((a) => a !== null), next: nextV2(answer) }
      },
      async filesOf(pageId) {
        const found: SourceNode[] = []
        for (let next: string | null = `/api/v2/pages/${encodeURIComponent(pageId)}/attachments?status=current&limit=250`; next; ) {
          const answer: Json = recordOf(await get(next))
          found.push(...listOf(answer.results).map((a) => cloudAttachment(base, a)).filter((a) => a !== null))
          next = nextV2(answer)
        }
        return found
      },
    },
    async page(id) {
      const p = await get(`/api/v2/pages/${encodeURIComponent(id)}?body-format=storage`)
      if (!p || p.status !== 'current') return null
      const version = recordOf(p.version)
      const status = await statusOf(id)
      return { ...bodyOf(p.title, recordOf(recordOf(p.body).storage).value, version.number, version.createdAt, p.createdAt), ...(status ? { stateWords: status } : {}) }
    },
    async file(id, pageId, version) {
      // the only documented way to an attachment's bytes for a token with scopes; it leads to Atlassian's host for files
      const path = `/rest/api/content/${encodeURIComponent(pageId)}/child/attachment/${encodeURIComponent(id)}/download${version ? `?version=${encodeURIComponent(version)}` : ''}`
      return { body: await connection.download(path, { ...opts, maxRedirects: 3 }) }
    },
    async addressOf(spaceKey, title) {
      const space = listOf(recordOf(await get(`/api/v2/spaces?keys=${encodeURIComponent(spaceKey)}&limit=1`)).results)[0]
      const id = textOf(space?.id)
      if (!id) return null
      const [page] = listOf(recordOf(await get(`/api/v2/pages?space-id=${encodeURIComponent(id)}&title=${encodeURIComponent(title)}&status=current&limit=1`)).results)
      return addressOf(base, recordOf(page?._links).webui)
    },
    async person(ref) {
      // the address is empty for everybody who hides theirs from the account, which is what Atlassian does from the start
      const user = await connection.getIfAllowed(`/rest/api/user?accountId=${encodeURIComponent(ref)}`, opts)
      return user && { name: textOf(user.displayName) ?? textOf(user.publicName), address: textOf(user.email) }
    },
    // which statuses a page is answered with is not documented where none is asked for; a file has no such question
    statusOf: async (id, kind) =>
      textOf((await get(kind === 'page' ? `/api/v2/pages/${encodeURIComponent(id)}?status=current&status=archived&status=trashed&status=deleted` : `/api/v2/attachments/${encodeURIComponent(id)}`))?.status),
  }
}

function bodyOf(title: unknown, storage: unknown, version: unknown, modifiedAt: unknown, createdAt: unknown): PageBody {
  // a page without a body in storage format is not an empty one: it is left out, and says so
  if (typeof storage !== 'string') throw new ConnectorError('unsupported_type')
  return { title: textOf(title) ?? '', storage, version: textOf(version), modifiedAt: momentOf(modifiedAt), createdAt: momentOf(createdAt) }
}

// ── Confluence Data Center ───────────────────────────────────────────────────

/** The next page of a list: a path below the base address. */
export function nextV1(answer: Json): string | null {
  const next = textOf(recordOf(answer._links).next)
  return next?.startsWith('/rest/api/') ? next : null
}

/** The labels everybody sees, not somebody's own (`my:`). */
const labelsOf = (page: Json) => listOf(recordOf(recordOf(page.metadata).labels).results).filter((l) => l.prefix === undefined || l.prefix === 'global').map((l) => textOf(l.name)).filter((name) => name !== null)

function dataCenterAttachment(base: string, pageId: string, a: Json): SourceNode | null {
  const id = textOf(a.id)
  if (!id) return null
  const version = recordOf(a.version)
  const extensions = recordOf(a.extensions)
  return {
    id, kind: 'attachment', parentId: pageId, name: textOf(a.title) ?? id, url: addressOf(base, recordOf(a._links).webui), version: textOf(version.number), modifiedAt: momentOf(version.when),
    mediaType: textOf(extensions.mediaType) ?? textOf(recordOf(a.metadata).mediaType), sizeBytes: typeof extensions.fileSize === 'number' ? extensions.fileSize : null,
  }
}

function confluenceDataCenter(connection: ConnectionReader, settings: ConfluenceSettings, counts: Counts, opts: CallOptions): Product {
  const get: Get = (path) => connection.get(path, opts)
  const base = connection.session.config.address!
  const { key } = settings.space
  /**
   * All files of a page with more than fit beside it. This list counts from its start, so one that is deleted meanwhile moves
   * the others: each answer begins with the last file of the one before, and when it does not, the list is read again.
   */
  async function filesOf(pageId: string): Promise<Json[]> {
    for (let tries = 0; tries < 3; tries++) {
      const found: Json[] = []
      for (;;) {
        const start = Math.max(0, found.length - 1)
        const answer = await get(`/rest/api/content/${encodeURIComponent(pageId)}/child/attachment?limit=200&start=${start}&expand=version`)
        if (!answer) return []
        const files = listOf(answer.results)
        if (found.length > 0 && files[0]?.id !== found.at(-1)!.id) break
        found.push(...files.slice(found.length > 0 ? 1 : 0))
        if (!nextV1(answer) || files.length < 2) return found
      }
    }
    throw new ConnectorError('unavailable')
  }

  return {
    readsSpace: async () => (await get(`/rest/api/space/${encodeURIComponent(key)}`)) !== null,
    newest: async () => ({ page: newestWord(listOf(recordOf(await get(newestIn(key))).results)[0]), files: null }),
    async pages(next) {
      const answer = await get(next ?? `/rest/api/content/scan?spaceKey=${encodeURIComponent(key)}&type=page&status=current&limit=100&expand=version,history,ancestors,metadata.labels,children.attachment.version`)
      if (!answer) throw new ConnectorError('unauthorized')
      const pages = listOf(answer.results).filter((p) => p.status === 'current' && textOf(p.id) !== null)
      const nodes = await eachOf(pages, async (p): Promise<SourceNode[]> => {
        const id = textOf(p.id)!
        const version = recordOf(p.version)
        const beside = recordOf(recordOf(p.children).attachment)
        const files = nextV1(beside) || listOf(beside.results).length >= Number(beside.limit ?? Number.POSITIVE_INFINITY) ? await filesOf(id) : listOf(beside.results)
        return [
          {
            id, kind: 'page', parentId: textOf(listOf(p.ancestors).at(-1)?.id), name: textOf(p.title) ?? id, url: addressOf(base, recordOf(p._links).webui), version: textOf(version.number), modifiedAt: momentOf(version.when),
            labelled: settings.label !== undefined && listOf(recordOf(recordOf(p.metadata).labels).results).some((l) => isGlobalLabel(l, settings.label!.name)),
            // a label is set without a new version of the page, so the list has to say it
            stateWords: labelsOf(p),
            ...(counts ? { labels: labelsOf(p).filter(counts) } : {}),
            // no page has an owner here: who made it is whom people ask, by name, because no address is told
            owner: { ref: null, name: textOf(recordOf(recordOf(p.history).createdBy).displayName) },
          },
          ...files.map((a) => dataCenterAttachment(base, id, a)).filter((a) => a !== null),
        ]
      })
      return { nodes: nodes.flat(), next: nextV1(answer) }
    },
    async page(id) {
      const p = await get(`/rest/api/content/${encodeURIComponent(id)}?status=current&expand=body.storage,version,history,metadata.labels`)
      if (!p || p.status !== 'current') return null
      const version = recordOf(p.version)
      return { ...bodyOf(p.title, recordOf(recordOf(p.body).storage).value, version.number, version.when, recordOf(p.history).createdDate), stateWords: labelsOf(p), labels: labelsOf(p) }
    },
    async file(id) {
      // the address of its bytes, which has its version in it
      const a = await get(`/rest/api/content/${encodeURIComponent(id)}?expand=version,history`)
      const download = textOf(recordOf(a?._links).download)
      if (!a || !download?.startsWith('/')) throw new ConnectorError('not_found')
      const version = recordOf(a.version)
      return { body: await connection.download(download, { ...opts, maxRedirects: 1 }), version: textOf(version.number), modifiedAt: momentOf(version.when), createdAt: momentOf(recordOf(a.history).createdDate) }
    },
    async addressOf(spaceKey, title) {
      const [page] = listOf(recordOf(await get(`/rest/api/content?type=page&status=current&limit=1&spaceKey=${encodeURIComponent(spaceKey)}&title=${encodeURIComponent(title)}`)).results)
      return addressOf(base, recordOf(page?._links).webui)
    },
    statusOf: async (id) => textOf((await get(`/rest/api/content/${encodeURIComponent(id)}?status=any`))?.status),
  }
}

// ── the connector ────────────────────────────────────────────────────────────

const labelled = (names: readonly string[]) => names.map((name) => ({ origin: 'confluence' as const, name }))

function itemOf(node: ChosenNode, owners: boolean): SourceItem {
  const owner = node.ownerRef || node.ownerName ? { ref: node.ownerRef, name: node.ownerName } : null
  const common = { externalId: node.id, folderPath: node.folders, url: node.url, version: node.version, modifiedAt: node.modifiedAt, ...(owners ? { owner } : {}), ...(node.labels ? { labels: labelled(node.labels) } : {}) }
  if (node.kind === 'page' || !node.page) return { ...common, name: `${node.name}.html`, contentType: 'text/html', sizeBytes: null, ...(node.stateWords ? { stateWords: node.stateWords } : {}) }
  const file = namedFile(node.name, node.mediaType)
  return { ...common, name: `${node.page.name} - ${file.name}`, contentType: file.contentType, sizeBytes: node.sizeBytes, attachedTo: node.page.id }
}

/** What a page's status says of one that is not among the current pages that were chosen. */
const WENT_AWAY: Record<string, WentAway> = { archived: 'archived', trashed: 'deleted', deleted: 'deleted', current: 'out_of_scope' }

const choiceOf = (settings: ConfluenceSettings): NodeChoice => (settings.page ? { of: 'page', id: settings.page.id } : settings.label ? { of: 'label' } : { of: 'all' })

/** What a reader needs besides the calls. */
export interface ConfluencePlace {
  nodes: NodeStore
  /** The addresses of linked pages, written into a page's file. Absent: a link stays as the page names it. */
  links?: {
    of(storage: string): LinkedPage[]
    into(storage: string, addressOf: (link: LinkedPage) => string | null): string
    /** Those of the last listing, by title. */
    known(titles: string[]): Promise<ReadonlyMap<string, string>>
  }
  /** Whether owners are read. */
  owners: boolean
  /** SRC-15: which labels say how confidential a page is, as the organisation has it now. */
  counts(): Promise<Counts>
  now(): number
}

export class ConfluenceReader implements SourceReader {
  readonly who: ConfluenceReaders

  constructor(
    private readonly kind: ConfluenceKind,
    private readonly connection: ConnectionReader,
    private readonly settings: ConfluenceSettings,
    private readonly place: ConfluencePlace,
  ) {
    this.who = new ConfluenceReaders(kind === 'confluence_cloud', connection, settings.space, place.now)
  }

  readers(items: readonly ReadersAsked[], { signal, known, wide }: CallOptions & { known: ReadersKnown; wide: boolean }): Promise<ReadersFound> {
    return this.who.of(items, known, signal, wide)
  }

  private product(opts: CallOptions, counts: Counts = null): Product {
    return this.kind === 'confluence_cloud' ? confluenceCloud(this.connection, this.settings, (listing, ids) => this.place.nodes.known(listing, ids), opts) : confluenceDataCenter(this.connection, this.settings, counts, opts)
  }

  /** The newest page and file: Confluence has no list of changes, and a page that was deleted, or that others may read now, is not among the newest. */
  readonly short: ShortQuestion = {
    mark: async (opts) => JSON.stringify(await this.newest(opts, true)),
    isNewer: async (mark, opts) => {
      const [before, now] = [recordOf(JSON.parse(mark)), await this.newest(opts, this.place.now() % HOUR_MS < FILES_WITHIN_MS)]
      // none of ours is among the newest files: those of other spaces were changed meanwhile
      return now.page !== before.page || (now.file !== null && now.file !== before.file)
    },
  }
  private async newest(opts: CallOptions, asksFiles: boolean): Promise<{ page: string | null; file: string | null }> {
    const { page, files } = await this.product(opts).newest(asksFiles)
    if (files === null) return { page, file: null }
    const ours = files.length === 0 ? new Set() : await this.place.nodes.chosenAmong([...new Set(files.map(({ pageId }) => pageId))])
    return { page, file: files.find(({ pageId }) => ours.has(pageId))?.word ?? null }
  }

  async changes(marker: string | null, opts: ListOptions): Promise<SourcePage> {
    const step: Step = marker === null ? { at: 'pages', next: null } : JSON.parse(marker)
    if (step.at === 'out') return this.out(opts.runId, step.after)
    const counts = await this.place.counts()
    return { items: [], marker: JSON.stringify(await this.listed(opts.runId, step, this.product(opts, counts), counts)), more: true }
  }

  /** One step before the end; the next one. */
  private async listed(listing: string, step: Exclude<Step, { at: 'out' }>, product: Product, counts: Counts): Promise<Step> {
    const { nodes: there } = this.place
    const beforeChoice: Step = product.steps && counts ? { at: 'marks', next: null } : { at: 'choose' }
    const store = (nodes: readonly SourceNode[]) => there.store(listing, nodes)
    switch (step.at) {
      case 'pages': {
        if (step.next === null && !(await product.readsSpace())) throw new ConnectorError('unauthorized')
        const { nodes, next } = await product.pages(step.next, listing)
        await store(nodes)
        if (next) return { at: 'pages', next }
        const { label } = this.settings
        return label && product.steps ? { at: 'labels', id: label.id ?? null, looked: label.id === undefined, next: null } : beforeChoice
      }
      case 'labels': {
        const { ids, next } = await product.steps!.labels(step)
        await there.label(listing, ids)
        return next ?? beforeChoice
      }
      case 'marks': {
        const found = counts && (await product.steps!.marks(step.next, counts))
        if (!found) return { at: 'choose' }
        await there.mark(listing, found.marks, step.next === null)
        return found.next ? { at: 'marks', next: found.next } : { at: 'choose' }
      }
      case 'choose': {
        if (!(await product.readsSpace())) throw new ConnectorError('unauthorized')
        const pages = await there.choose(listing, choiceOf(this.settings))
        if (!product.steps || pages === 0) return { at: 'out', after: '' }
        return pages <= FILES_PAGE_BY_PAGE ? { at: 'files_of', after: '' } : { at: 'files', next: null }
      }
      case 'files': {
        const { nodes, next } = await product.steps!.files(step.next)
        const ours = await there.chosenAmong([...new Set(nodes.map((n) => n.parentId!))])
        await store(nodes.filter((n) => ours.has(n.parentId!)))
        return next ? { at: 'files', next } : { at: 'out', after: '' }
      }
      case 'files_of': {
        const pages = await there.chosenPages(step.after, PAGES_PER_FILES_STEP)
        await store((await eachOf(pages, (id) => product.steps!.filesOf(id))).flat())
        return pages.length < PAGES_PER_FILES_STEP ? { at: 'out', after: '' } : { at: 'files_of', after: pages.at(-1)! }
      }
    }
  }

  private async out(listing: string, after: string): Promise<SourcePage> {
    const nodes = await this.place.nodes.chosen(listing, after, OUT_BATCH)
    const items = nodes.map((node) => itemOf(node, this.place.owners))
    if (nodes.length === OUT_BATCH) return { items, marker: JSON.stringify({ at: 'out', after: nodes.at(-1)!.id } satisfies Step), more: true }
    await this.connection.works()
    return { items, marker: null, more: false }
  }

  async read(item: SourceItem, opts: CallOptions): Promise<SourceFile> {
    const product = this.product(opts)
    const node = await this.place.nodes.one(item.externalId)
    if (!node) throw new ConnectorError('not_found')
    if (node.kind === 'attachment') return product.file(item.externalId, node.parentId!, item.version)
    const page = await product.page(item.externalId)
    if (!page) throw new ConnectorError('not_found')
    const { links } = this.place
    const storage = links ? links.into(page.storage, await this.addresses(links, page.storage, product)) : page.storage
    return { body: new Blob([storageDocument(page.title, storage)]).stream(), version: page.version, modifiedAt: page.modifiedAt, createdAt: page.createdAt, ...(page.stateWords ? { stateWords: page.stateWords } : {}), ...(page.labels ? { labels: labelled(page.labels) } : {}) }
  }

  /**
   * TRC-3. Confluence answers a page in the trash and an archived one, each with its status. It says the same of a page that
   * is closed to us as of one that was deleted for good, which is `no_access` here: it does not say that it was deleted.
   * An attached file went with its page, or was taken off it.
   */
  async whyGone({ externalId, attachedTo }: { externalId: string; attachedTo: string | null }, opts: CallOptions): Promise<WentAway | null> {
    const product = this.product(opts)
    const became = (status: string | null): WentAway | null => (status === null ? 'no_access' : (WENT_AWAY[status] ?? null))
    if (attachedTo === null) return became(await product.statusOf(externalId, /^att/.test(externalId) ? 'file' : 'page'))
    const page = became(await product.statusOf(attachedTo, 'page'))
    if (page !== 'out_of_scope') return page
    const file = became(await product.statusOf(externalId, 'file'))
    return file === 'no_access' ? 'deleted' : file
  }

  /** TRC-5: absent for a product whose lists have the name already. */
  get person(): SourceReader['person'] {
    const ask = this.kind === 'confluence_cloud' ? (ref: string, opts: CallOptions) => this.product(opts).person!(ref) : undefined
    return ask
  }

  /** The address of each linked page that is known: this space's from the listing, another one's by asking. */
  private async addresses(of: NonNullable<ConfluencePlace['links']>, storage: string, product: Product): Promise<(link: LinkedPage) => string | null> {
    const links = of.of(storage)
    const spaceOf = (link: LinkedPage) => (link.space ?? this.settings.space.key).toLowerCase()
    const isOwn = (link: LinkedPage) => spaceOf(link) === this.settings.space.key.toLowerCase()
    const found = await of.known(links.filter(isOwn).map((l) => l.title))
    const elsewhere = new Map<string, string | null>()
    const nameOf = (link: LinkedPage) => JSON.stringify([spaceOf(link), link.title])
    for (const link of links.filter((l) => !isOwn(l)).slice(0, OTHER_SPACES_MAX)) elsewhere.set(nameOf(link), await product.addressOf(link.space!, link.title))
    return (link) => (isOwn(link) ? found.get(link.title) : elsewhere.get(nameOf(link))) ?? null
  }

  /** JSY-5, Cloud. The names of who made them need a right of their own, and are left out without it. */
  async versions(item: Pick<SourceItem, 'externalId'>, opts: CallOptions) {
    const node = await this.place.nodes.one(item.externalId)
    if (node?.kind === 'attachment') return []
    const get = async (path: string) => {
      const answer = await this.connection.get(path, opts)
      if (!answer) throw new ConnectorError('not_found')
      return answer
    }
    let names = true
    return confluenceVersions(get, item.externalId, async (accountId) => {
      if (!names) return null
      const res = await this.connection.session.request(`/rest/api/user?accountId=${encodeURIComponent(accountId)}`, opts).catch(() => null)
      if (!res) names = false
      return res?.status === 200 ? textOf(recordOf(res.json()).displayName) : null
    })
  }
}

export type ConfluenceKind = 'confluence_cloud' | 'confluence_datacenter'

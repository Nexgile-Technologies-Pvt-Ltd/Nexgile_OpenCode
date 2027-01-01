/**
 * What a person can choose as a source in **Add source** (TRC-1.3): the knowledge files of the project and of the
 * organisation, the sentences of a chosen file, the project's configuration tables with their rows (DBR-2), its work
 * items, the comments of the document, and for the side of an open point (REG-1) the project's documents with their
 * sentences. The server checks each choice again with the person's rights; a list here only helps to find it.
 */
import type { KnowledgeFile, KnowledgeFilePage, Spec, SpecCommentThread } from '@nexgile/platform-client'
import { documentPassages } from '@nexgile/spec-model/markdown-sections'
import { quotePieces } from '@nexgile/spec-model/quote-pieces'
import { formatNumber } from '../../format'
import { plainSnippet } from '../comments/read-markdown'
import { commentAuthor } from '../comments/model'
import { isNotTheirs, notRead } from '../components/choices'
import { dayWords, hasColumn, rowName, tableName } from '../config-tables/model'
import { shortened } from './model'
import type { SourcesClient } from './store'

type Translate = (key: string, values?: Record<string, unknown>) => string

export interface Choice {
  id: string
  /** Its name, or the words themselves. */
  text: string
  /** What tells it from another of the same name: where it is, its headings. */
  note: string
}

export interface Choices<T extends Choice = Choice> {
  items: T[]
  /** There are more than are shown: another search finds them. */
  more: boolean
  /** Why one of the lists that this one is made of could not be read: what is looked for may be missing here. */
  unread?: unknown
}

/**
 * Of several lists that make one: the reason why one of them could not be read, so that nobody takes the rest for all of it. A list that the
 * person may not see is none of these, and with nothing at all to show the whole list could not be read.
 */
function unreadOf(lists: ReadonlyArray<PromiseSettledResult<unknown>>, isEmpty: boolean): { unread?: unknown } {
  const failed = lists.find((l) => l.status === 'rejected' && !isNotTheirs(notRead('files', l.reason))) as PromiseRejectedResult | undefined
  if (!failed) return {}
  if (isEmpty) throw failed.reason
  return { unread: failed.reason }
}

export interface FileChoice extends Choice {
  version: number
}

export interface QuoteChoice extends Choice {
  version: number
  headingPath: string[]
}

/** A row of a configuration table: the values of its key, and the others, one of which is the source. */
export interface RowChoice extends Choice {
  key: string[]
  cells: Array<{ column: string; value: string }>
}

const PER_LIST = 25
/** Pages of files that are read for one list: about a thousand files. */
const MAX_FILE_PAGES = 11
/** A comment's or a work item's words in a list. */
const WORDS = 200

/**
 * The first files that fit. A list is filled from its next pages when files of a page don't fit, so that a file is found
 * however many others come before it; `more` says that others may follow.
 */
async function filesThatFit(read: (page: { limit: number; cursor?: string }) => Promise<KnowledgeFilePage>, fits: (file: KnowledgeFile) => boolean): Promise<{ items: KnowledgeFile[]; more: boolean }> {
  const items: KnowledgeFile[] = []
  let cursor: string | null = null
  for (let n = 0; n < MAX_FILE_PAGES; n++) {
    const page: KnowledgeFilePage = await read(cursor === null ? { limit: PER_LIST } : { limit: 100, cursor })
    const fitting = page.items.filter(fits)
    items.push(...fitting)
    cursor = page.nextCursor
    if (cursor === null || items.length >= PER_LIST || fitting.length === page.items.length) break
  }
  return { items: items.slice(0, PER_LIST), more: cursor !== null || items.length > PER_LIST }
}

/** The Ready files whose name holds `query`, the project's before the organisation's. One list that fails leaves the other, and is named in `unread`; with nothing in the other it is a failure. Without a project: only the organisation's files that count in every one. `isGuest` (SGN-10): only the project's. `accept`: only these files. */
export async function fileChoices(client: SourcesClient, at: { orgId: string; projectId: string | null; isGuest?: boolean }, query: string, t: Translate, accept: (file: KnowledgeFile) => boolean = () => true): Promise<Choices<FileChoice>> {
  const q = query.trim() ? { query: query.trim().slice(0, 200) } : {}
  const { orgId, projectId } = at
  const fits = (file: KnowledgeFile) => file.status === 'ready' && accept(file)
  const lists = await Promise.allSettled([
    ...(projectId === null ? [] : [filesThatFit((page) => client.call('specs.knowledge.project.list', { params: { orgId, projectId }, query: { ...page, ...q } }), fits)]),
    ...(at.isGuest ? [] : [filesThatFit((page) => client.call('specs.knowledge.org.list', { params: { orgId }, query: { ...page, inProject: projectId ?? 'every', ...q } }), fits)]),
  ])
  const read = lists.flatMap((l) => (l.status === 'fulfilled' ? [l.value] : []))
  if (read.length === 0) throw (lists[0] as PromiseRejectedResult).reason
  const items = read.flatMap((list) =>
    list.items.map((f): FileChoice => ({ id: f.id, text: f.name, version: f.currentVersion, note: t(f.projectId === null ? 'specs.sources.add.fileOfOrg' : 'specs.sources.add.fileOfProject', { version: f.currentVersion }) })),
  )
  return { items, more: read.some((list) => list.more), ...unreadOf(lists, items.length === 0) }
}

/**
 * Sentences as choices. The same sentence has the same id whatever was searched for, so it stays chosen when a narrower
 * search still shows it; the second one with these words under these headings has a number of its own.
 */
function quoteItems(items: ReadonlyArray<{ text: string; headingPath: readonly string[] }>, version: number): QuoteChoice[] {
  const seen = new Map<string, number>()
  return items.map((item) => {
    const note = item.headingPath.join(' › ')
    const id = `${version}:${note}:${item.text}`
    const nth = (seen.get(id) ?? 0) + 1
    seen.set(id, nth)
    return { id: nth === 1 ? id : `${id}:${nth}`, text: item.text, note, headingPath: [...item.headingPath], version }
  })
}

/** The sentences of a file that hold every word of `query`, in the file's order. `version` null: the file has no text. */
export async function quoteChoices(client: SourcesClient, orgId: string, fileId: string, query: string): Promise<Choices<QuoteChoice> & { version: number | null }> {
  const answer = await client.call('specs.knowledge.quotes', { params: { orgId, fileId }, query: query.trim() ? { q: query.trim().slice(0, 300) } : {} })
  const version = answer.version
  return {
    version,
    more: answer.more,
    items: version === null ? [] : quoteItems(answer.items, version),
  }
}

/** The project's configuration tables whose name or system holds `query`. */
export async function tableChoices(client: SourcesClient, at: { orgId: string; projectId: string }, query: string, t: Translate): Promise<Choices> {
  const { items } = await client.call('specs.configTables.list', { params: at })
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const found = items.filter((table) => words.every((w) => tableName(table).toLowerCase().includes(w)))
  return {
    items: found.slice(0, PER_LIST * 2).map((table) => ({ id: table.id, text: tableName(table), note: `${t('specs.configTables.rows', { count: table.rows, rows: formatNumber(table.rows) })} · ${t('specs.configTables.exportOf', { day: dayWords(table.takenOn) })}` })),
    more: found.length > PER_LIST * 2,
  }
}

/** The rows of a table that hold `query` in one of their cells, in the order of the file. */
export async function rowChoices(client: SourcesClient, at: { orgId: string; projectId: string; tableId: string }, query: string): Promise<Choices<RowChoice>> {
  const search = query.trim().slice(0, 200)
  const { table, rows, total } = await client.call('specs.configTables.get', { params: at, query: search ? { search } : {} })
  const items = rows.map(({ cells }): RowChoice => {
    const all = table.columns.map((column, i) => ({ column, value: cells[i]! }))
    const key = table.key.map((name) => all.find((cell) => hasColumn([name], cell.column))!.value)
    const others = all.filter((cell) => !hasColumn(table.key, cell.column))
    return { id: JSON.stringify(key), text: rowName(key), note: shortened(others.map((cell) => `${cell.column}: ${cell.value}`).join(' · '), WORDS), key, cells: others }
  })
  return { items, more: total > items.length }
}

/** The project's work items that the search finds for `query`. */
export async function workItemChoices(client: SourcesClient, at: { orgId: string; projectId: string }, query: string): Promise<Choices> {
  if (!query.trim()) return { items: [], more: false }
  const page = await client.call('specs.search.query', { params: { orgId: at.orgId }, query: { q: Array.from(query.trim()).slice(0, 200).join(''), projectId: at.projectId, type: 'work_item', limit: PER_LIST } })
  return { items: page.items.filter((hit) => hit.objectType === 'work_item').map((hit) => ({ id: hit.objectId, text: hit.anchor.key ? `${hit.anchor.key} ${hit.title}` : hit.title, note: '' })), more: page.nextCursor !== null }
}

/** At most this many pages of a project's specs are read for their names. */
const SPEC_PAGES = 10

/** The documents of the specs whose name or address holds every word of `query`: a document's text need not say what its spec is called. */
async function documentsOfNamedSpecs(client: SourcesClient, at: { orgId: string; projectId: string }, query: string): Promise<Choice[]> {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const named: Choice[] = []
  let cursor: string | null = null
  for (let page = 0; page < SPEC_PAGES; page++) {
    const specs: { items: Spec[]; nextCursor: string | null } = await client.call('specs.specs.list', { params: at, query: { limit: 100, ...(cursor ? { cursor } : {}) } })
    for (const spec of specs.items) {
      const name = `${spec.title} ${spec.slug}`.toLowerCase()
      if (words.every((w) => name.includes(w))) named.push(...spec.documents.map((d) => ({ id: d.id, text: d.title, note: spec.slug })))
    }
    cursor = specs.nextCursor
    if (cursor === null) break
  }
  return named
}

/**
 * The project's documents that hold the words of `query`, those of the specs it names first. A skill is none of them: it says how the
 * agent works, and Nexgile's own ones are in every project and hold many words. One of the two that fails leaves the other, and is named in
 * `unread`; with nothing in the other it is a failure.
 */
export async function documentChoices(client: SourcesClient, at: { orgId: string; projectId: string }, query: string): Promise<Choices> {
  if (!query.trim()) return { items: [], more: false }
  const [named, page] = await Promise.allSettled([
    documentsOfNamedSpecs(client, at, query),
    client.call('specs.search.query', { params: { orgId: at.orgId }, query: { q: Array.from(query.trim()).slice(0, 200).join(''), projectId: at.projectId, type: 'document', limit: 2 * PER_LIST } }),
  ])
  if (named.status === 'rejected' && page.status === 'rejected') throw page.reason
  const found = new Map<string, Choice>()
  if (named.status === 'fulfilled') for (const one of named.value.slice(0, PER_LIST)) found.set(one.id, one)
  const hits = new Set<string>()
  // a found document says its own title, wherever it stands in the list
  if (page.status === 'fulfilled')
    for (const hit of page.value.items)
      if (hit.objectType === 'document' && hit.documentKind !== 'skill' && hit.documentId && !hits.has(hit.documentId)) {
        hits.add(hit.documentId)
        found.set(hit.documentId, { id: hit.documentId, text: hit.title, note: hit.specSlug ?? hit.documentName ?? '' })
      }
  return { items: [...found.values()], ...unreadOf([named, page], found.size === 0), more: (page.status === 'fulfilled' && page.value.nextCursor !== null) || (named.status === 'fulfilled' && named.value.length > PER_LIST) }
}

/** The sentences of a document that hold every word of `query`, read from its text as it is stored. */
export async function documentQuoteChoices(client: SourcesClient, orgId: string, documentId: string, query: string): Promise<Choices<QuoteChoice> & { version: number | null }> {
  const document = await client.call('specs.document.get', { params: { orgId, documentId } })
  const { items, more } = quotePieces(documentPassages(document.markdown), { query: query.trim().slice(0, 300), limit: PER_LIST * 2 })
  return { version: document.revision, more, items: quoteItems(items, document.revision) }
}

/** The document's comments whose words or author hold `query`, the newest first. */
export function commentChoices(threads: readonly SpecCommentThread[], query: string, t: Translate): Choices {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const all = threads
    .flatMap((thread) => thread.comments)
    .filter((c) => !c.deletedAt)
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
    .map((c): Choice => ({ id: c.id, text: shortened(plainSnippet(c.body, WORDS), WORDS), note: commentAuthor(c, t) }))
    .filter((c) => words.every((w) => `${c.text} ${c.note}`.toLowerCase().includes(w)))
  return { items: all.slice(0, PER_LIST * 2), more: all.length > PER_LIST * 2 }
}

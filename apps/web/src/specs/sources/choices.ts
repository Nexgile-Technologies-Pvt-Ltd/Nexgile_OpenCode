/**
 * What a person can choose as a source in **Add source** (TRC-1.3): the knowledge files of the project and of the
 * organisation, the sentences of a chosen file, the project's work items, the comments of the document, and for the side
 * of an open point (REG-1) the project's documents with their sentences. The server
 * checks each choice again with the person's rights; a list here only helps to find it.
 */
import type { KnowledgeFile, SpecCommentThread } from '@nexgile/platform-client'
import { documentPassages } from '@nexgile/spec-model/markdown-sections'
import { quotePieces } from '@nexgile/spec-model/quote-pieces'
import { plainSnippet } from '../comments/CommentsPanel'
import { commentAuthor } from '../comments/model'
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
}

export interface FileChoice extends Choice {
  version: number
}

export interface QuoteChoice extends Choice {
  version: number
  headingPath: string[]
}

const PER_LIST = 25
/** A comment's or a work item's words in a list. */
const WORDS = 200

/** The Ready files whose name holds `query`, the project's before the organisation's. One list that fails leaves the other; both failing is a failure. `accept`: only these files. */
export async function fileChoices(client: SourcesClient, at: { orgId: string; projectId: string | null }, query: string, t: Translate, accept: (file: KnowledgeFile) => boolean = () => true): Promise<Choices<FileChoice>> {
  const q = query.trim() ? { query: query.trim().slice(0, 200) } : {}
  const lists = await Promise.allSettled([
    ...(at.projectId === null ? [] : [client.call('specs.knowledge.project.list', { params: { orgId: at.orgId, projectId: at.projectId }, query: { limit: PER_LIST, ...q } })]),
    client.call('specs.knowledge.org.list', { params: { orgId: at.orgId }, query: { limit: PER_LIST, ...q } }),
  ])
  const read = lists.flatMap((l) => (l.status === 'fulfilled' ? [l.value] : []))
  if (read.length === 0) throw (lists[0] as PromiseRejectedResult).reason
  const items = read.flatMap((page) =>
    page.items
      .filter((f) => f.status === 'ready' && accept(f))
      .map((f): FileChoice => ({ id: f.id, text: f.name, version: f.currentVersion, note: t(f.projectId === null ? 'specs.sources.add.fileOfOrg' : 'specs.sources.add.fileOfProject', { version: f.currentVersion }) })),
  )
  return { items, more: read.some((page) => page.nextCursor !== null) }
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

/** The project's work items that the search finds for `query`. */
export async function workItemChoices(client: SourcesClient, at: { orgId: string; projectId: string }, query: string): Promise<Choices> {
  if (!query.trim()) return { items: [], more: false }
  const page = await client.call('specs.search.query', { params: { orgId: at.orgId }, query: { q: Array.from(query.trim()).slice(0, 200).join(''), projectId: at.projectId, type: 'work_item', limit: PER_LIST } })
  return { items: page.items.filter((hit) => hit.objectType === 'work_item').map((hit) => ({ id: hit.objectId, text: hit.anchor.key ? `${hit.anchor.key} ${hit.title}` : hit.title, note: '' })), more: page.nextCursor !== null }
}

/** The project's documents that the search finds for `query`, each once. */
export async function documentChoices(client: SourcesClient, at: { orgId: string; projectId: string }, query: string): Promise<Choices> {
  if (!query.trim()) return { items: [], more: false }
  const page = await client.call('specs.search.query', { params: { orgId: at.orgId }, query: { q: Array.from(query.trim()).slice(0, 200).join(''), projectId: at.projectId, type: 'document', limit: PER_LIST } })
  const found = new Map<string, Choice>()
  for (const hit of page.items) if (hit.objectType === 'document' && hit.documentId && !found.has(hit.documentId)) found.set(hit.documentId, { id: hit.documentId, text: hit.title, note: hit.specSlug ?? hit.documentName ?? '' })
  return { items: [...found.values()], more: page.nextCursor !== null }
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

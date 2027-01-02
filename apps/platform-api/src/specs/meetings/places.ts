/**
 * KNW-4: the places of a project that a decision can belong to: its pages with their folders and statements, the ones first that have the
 * words of the meeting in them, and the folders themselves. Reads as the transaction may: a page that the person cannot open is not there.
 */
import type { OrgTx } from '@nexgile/db'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { MEETING_POINTS } from '@nexgile/spec-model/meeting-points'
import { folderPath } from '@nexgile/spec-model/spec-contents'
import { foundByWords, QUESTION_CHARS, wordStems } from '../../feedback/verdict-candidates.ts'
import { readFolders } from '../folders/store.ts'
import { uuidArray } from '../work-items/rules.ts'
import { statementsOf, type Statement } from './edits.ts'
import { compareNames } from '../../text-search/name-order.ts'

export interface Page {
  documentId: string
  kind: SpecDocumentKind
  specId: string | null
  specSlug: string | null
  /** A feature's name in its address; null for a spec's document. */
  name: string | null
  title: string
  folder: string[]
}

export interface PageText extends Page {
  markdown: string
  statements: Statement[]
}

type PageRow = Omit<Page, 'folder'> & { folderId: string | null }

/** The first document of each spec says what it shall do, and a feature what the product does today. */
const PAGE = (tx: OrgTx) => tx.fragment`
  d.id as "documentId", d.kind, d.spec_id as "specId", s.slug as "specSlug", case when s.id is null then d.name end as name, left(coalesce(s.title, d.title), 200) as title, i.folder_id as "folderId"`
const PAGES = (tx: OrgTx, projectId: string) => tx.fragment`
  spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id left join spec_folder_items i on i.org_id = d.org_id and i.spec_id = s.id
  where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.kind in ('requirements', 'bugfix', 'feature') and d.deleted_at is null and d.retired_at is null and s.deleted_at is null`

const withFolder = async (tx: OrgTx, projectId: string, rows: readonly PageRow[]): Promise<Page[]> => {
  const folders = await readFolders(tx, projectId)
  return rows.map(({ folderId, ...page }) => ({ ...page, folder: folderPath(folders, folderId).map((f) => f.name) }))
}

/** These pages of the project that are still there and that the person may open. */
export async function pagesByIds(tx: OrgTx, projectId: string, ids: readonly string[]): Promise<Map<string, Page>> {
  if (ids.length === 0) return new Map()
  const rows = await tx.named('specs.meetings.pages')<PageRow>`select ${PAGE(tx)} from ${PAGES(tx, projectId)} and d.id = any(${uuidArray([...new Set(ids)])}::uuid[])`
  return new Map((await withFolder(tx, projectId, rows)).map((p) => [p.documentId, p]))
}

/** The page of this name in the project, in any case and spacing. */
export async function pageNamed(tx: OrgTx, projectId: string, title: string): Promise<Page | null> {
  const rows = await tx.named('specs.meetings.page_named')<PageRow>`
    select ${PAGE(tx)} from ${PAGES(tx, projectId)} and lower(regexp_replace(trim(coalesce(s.title, d.title)), '\s+', ' ', 'g')) = lower(regexp_replace(trim(${title}::text), '\s+', ' ', 'g')) order by d.created_at, d.id limit 1`
  return (await withFolder(tx, projectId, rows))[0] ?? null
}

export async function pageText(tx: OrgTx, projectId: string, documentId: string): Promise<PageText | null> {
  const page = (await pagesByIds(tx, projectId, [documentId])).get(documentId)
  return page ? ((await withTexts(tx, [page]))[0] ?? null) : null
}

/** The texts of these pages, as they stand now. */
export async function withTexts(tx: OrgTx, pages: readonly Page[]): Promise<PageText[]> {
  if (pages.length === 0) return []
  const rows = await tx.named('specs.meetings.page_texts')<{ id: string; markdown: string }>`select id, markdown from spec_documents where org_id = ${tx.orgId} and id = any(${uuidArray(pages.map((p) => p.documentId))}::uuid[])`
  const texts = new Map(rows.map((r) => [r.id, r.markdown]))
  return pages.flatMap((p) => { const markdown = texts.get(p.documentId); return markdown === undefined ? [] : [{ ...p, markdown, statements: statementsOf(markdown, p.kind) }] })
}

/** What the pages of a prompt may take, in characters. */
const PAGES_CHARS = 60_000

export interface Places {
  /** With what they say, the best first. */
  pages: PageText[]
  /** By name only. */
  others: Page[]
  /** Each with its names from the top. */
  folders: string[][]
}

/** The pages for a part of a meeting: those that share its words, then the ones that changed last, as many as a prompt has room for. */
export async function placesFor(tx: OrgTx, projectId: string, words: string): Promise<Places> {
  const L = MEETING_POINTS
  const folders = await readFolders(tx, projectId)
  // a search takes a few thousand characters: the text is asked for piece by piece, and what is found often or high up is about it
  const score = new Map<string, number>()
  for (let from = 0; from < words.length; from += QUESTION_CHARS) {
    const { documents } = await foundByWords(tx, projectId, words.slice(from, from + QUESTION_CHARS))
    documents.forEach((id, i) => score.set(id, (score.get(id) ?? 0) + 1 / (i + 1)))
  }
  const rows = await tx.named('specs.meetings.all_pages')<PageRow>`
    select ${PAGE(tx)} from ${PAGES(tx, projectId)}
    order by d.id = any(${uuidArray([...score.keys()])}::uuid[]) desc, d.updated_at desc, d.id limit ${L.pages + L.otherPages}`
  const said = wordStems(words)
  const named = (title: string) => {
    const stems = [...wordStems(title)]
    return stems.length > 0 && stems.every((s) => said.has(s)) ? 1 : 0
  }
  const all = (await withFolder(tx, projectId, rows))
    .map((page, i) => ({ page, i, score: (score.get(page.documentId) ?? 0) + named(page.title) }))
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .map(({ page }) => page)
  const pages: PageText[] = []
  let chars = 0
  for (const page of await withTexts(tx, all.slice(0, L.pages))) {
    chars += page.statements.slice(0, L.pageStatements).reduce((n, s) => n + s.text.length + 12, 0)
    if (chars > PAGES_CHARS && pages.length > 0) break
    pages.push(page)
  }
  const shown = new Set(pages.map((p) => p.documentId))
  return { pages, others: all.filter((p) => !shown.has(p.documentId)), folders: folders.map((f) => folderPath(folders, f.id).map((x) => x.name)).sort((a, b) => compareNames(a.join('\n'), b.join('\n'))) }
}

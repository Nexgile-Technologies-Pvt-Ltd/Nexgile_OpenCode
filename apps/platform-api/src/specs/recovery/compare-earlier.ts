/**
 * #2420: what is new in what people wrote, beside the pages of the runs before (earlier-pages.ts): what an answer that compares gets of both, and how much
 * of it a run has that has nothing else to do.
 */
import type { OrgTx } from '@nexgile/db'
import { sourceAnchorsOf, wordsOf } from '@nexgile/spec-model'
import { modelOfJobs } from '../../knowledge/labels/model.ts'
import { peopleOf, restrictedAmong } from '../restricted/files.ts'
import { uuidArray } from '../work-items/rules.ts'
import { pagesByText, whatCounts, type ComparedPage, type ComparedText, type TextsToCompare } from './compare.ts'
import { comparedBefore, earlierPages, isNew, newSince } from './earlier-pages.ts'
import { filesLeftOutOf } from './left-out.ts'
import { isTestFile } from './plan.ts'
import type { SourceReader } from './sources.ts'

/** Characters of these pages that one answer gets, of those that it compares with (`PAGES_CHARS`). */
export const EARLIER_CHARS = 60_000
/** Of a page, what was flagged last. */
const FLAGGED_MOST = 20

/** Of these files, those that not everybody of the project may open. */
const closedAmong = async (tx: OrgTx, projectId: string, files: readonly string[]): Promise<Set<string>> =>
  new Set(files.length === 0 ? [] : (await restrictedAmong(tx, projectId, await peopleOf(tx, projectId), files)).map((f) => f.id))

/**
 * How many files and tickets the run would lay beside pages of the runs before, for a person who looks at its tree or approves it: none where there
 * are no such pages. Asked where nothing is left to write.
 */
export async function newToCompare(tx: OrgTx, who: SourceReader, runId: string): Promise<number> {
  if ((await earlierPages(tx, runId)).length === 0) return 0
  const leftOut = await filesLeftOutOf(tx, runId)
  return tx.readForModel(await modelOfJobs(tx), () => tx.readFilesAs({ userId: who.userId }, async () => {
    const { files, closed, tickets } = await whatCounts(tx, who, leftOut)
    const fresh = await newSince(tx, runId, { files: files.filter((f) => !closed.has(f.id)).map((f) => f.id), tickets })
    return fresh.files.size + fresh.tickets.size
  }))
}

/** What the pages of the runs before are compared with: the new texts of an answer, and those pages that are nearest to one of them. */
export interface EarlierToCompare {
  /** All of the answer's texts, the new ones marked where there are pages to lay them beside. */
  texts: ComparedText[]
  pages: ComparedPage[]
  /** The documents of these pages. */
  documents: string[]
  chars: number
}

export async function earlierToCompare(tx: OrgTx, { projectId, runId }: { projectId: string; runId: string }, { texts, reads }: Pick<TextsToCompare, 'texts' | 'reads'>, room = EARLIER_CHARS): Promise<EarlierToCompare> {
  const nothing: EarlierToCompare = { texts, pages: [], documents: [], chars: 0 }
  if (texts.length === 0) return nothing
  const all = await earlierPages(tx, runId)
  if (all.length === 0) return nothing
  const before = await comparedBefore(tx, runId, reads)
  const closed = await closedAmong(tx, projectId, texts.flatMap((t) => ('file' in t ? [t.file.id] : [])))
  const marked = texts.map((t, i): ComparedText => (isNew(reads[i]!, before) && !('file' in t && closed.has(t.file.id)) ? { ...t, isNew: true } : t))
  const fresh = marked.filter((t) => t.isNew)
  if (fresh.length === 0) return nothing

  const ids = uuidArray(all.map((p) => p.documentId))
  const code = await tx.named('specs.recovery.earlier_code')<{ documentId: string; anchor: string; path: string; from: number; to: number }>`
    select s.document_id as "documentId", s.anchor, c.path, c.line_from as "from", c.line_to as "to"
    from requirement_sources s join requirement_source_code c on c.org_id = s.org_id and c.source_id = s.id and c.state not in ('wrong', 'gone')
    where s.org_id = ${tx.orgId} and s.document_id = any(${ids}::uuid[]) and s.activated_at is not null and s.removed_at is null and s.anchor_gone_at is null order by s.created_at, s.id`
  const flags = await tx.named('specs.recovery.earlier_flags')<{ documentId: string; line: string; question: string }>`
    select t.document_id as "documentId", coalesce(t.anchor -> 'quote' ->> 'exact', '') as line, c.body as question from spec_comment_threads t
      join lateral (select body from spec_comments where org_id = t.org_id and thread_id = t.id and deleted_at is null order by seq limit 1) c on true
    where t.org_id = ${tx.orgId} and t.document_id = any(${ids}::uuid[]) and t.flag is not null and t.kind is not null and not t.members_only order by t.created_at desc, t.id`
  const [codeOf, flagsOf] = [Map.groupBy(code, (c) => `${c.documentId} ${c.anchor}`), Map.groupBy(flags, (f) => f.documentId)]
  const pages = all.map((p) => {
    const anchors = sourceAnchorsOf(p.markdown, p.kind)
    const placeOf = (id: string) => (codeOf.get(`${p.documentId} ${id}`) ?? []).toSorted((a, b) => Number(isTestFile(a.path)) - Number(isTestFile(b.path))).slice(0, 1)
    const isLine = (id: string) => !id.startsWith('#')
    const page: ComparedPage = {
      name: p.name, title: p.title, kind: p.kind, isEarlier: true,
      lines: anchors.filter((a) => isLine(a.id)).map((a) => ({ id: a.id, text: a.text, code: placeOf(a.id).map((c) => `${c.path}:${c.from}${c.to > c.from ? `-${c.to}` : ''}`) })),
      headings: anchors.filter((a) => !isLine(a.id)).map((a) => a.text),
      flagged: (flagsOf.get(p.documentId) ?? []).slice(0, FLAGGED_MOST).map((f) => (f.line ? `“${f.line}”: ${f.question}` : f.question)),
    }
    return { page, documentId: p.documentId, words: new Set([p.title, ...page.lines.map((l) => l.text)].flatMap(wordsOf)), chars: page.lines.reduce((n, l) => n + l.text.length + l.code.join().length + 20, 0) + page.headings.join().length + page.flagged.join().length }
  })
  const withLines = pages.filter((p) => p.page.lines.length > 0)
  const out: EarlierToCompare = { texts: marked, pages: [], documents: [], chars: 0 }
  for (const at of pagesByText(withLines.map((p) => p.words), fresh.map((t) => new Set(wordsOf(t.text))))) {
    const { page, documentId, chars } = withLines[at]!
    if (out.chars + chars > room) continue
    out.pages.push(page)
    out.documents.push(documentId)
    out.chars += chars
  }
  return out.pages.length > 0 ? out : nothing
}

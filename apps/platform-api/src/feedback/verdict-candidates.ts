/**
 * FDB-1: the requirements and work items of a project that may be about a theme, for the prompt of `theme_verdict`.
 *
 * 1. What the theme's links and its linked work items name themselves: always given.
 * 2. What has the words of the theme and its reports in it, found with the project's search passages (any word, in the
 *    languages of the project, `text-search/`), then ranked place by place: a rare word that both have says more than a
 *    word that every requirement has.
 * 3. The titles of some others: a message in another language than the requirements shares no word with them.
 *
 * Reads as the transaction may: what a person of the project cannot see is not found. Nothing is stored.
 */
import type { OrgTx } from '@nexgile/db'
import { sourceAnchorsOf, type SourceAnchor } from '@nexgile/spec-model/source-anchors'
import { VERDICT_PROMPT_LIMITS } from '@nexgile/spec-model/feedback-verdict'
import { breakTags } from '../text-search/breaks.ts'
import { anyWordQueries } from '../text-search/store.ts'
import { anyRun, plainWords, runsOf, usualForms } from '../text-search/words.ts'
import { uuidArray } from './store.ts'
import { workItemsWithDates, type LinkedSpec, type LinkedWorkItem } from './verdict-facts.ts'

/** The kinds of document that say what the product shall do. */
export const REQUIREMENT_KINDS = ['requirements', 'bugfix', 'feature'] as const

const FOUND_DOCUMENTS = 8
/** Places of one document that a prompt holds, so that one long document does not take all the room. */
const PLACES_PER_DOCUMENT = 5
export const QUESTION_CHARS = 4_000

export interface RequirementDocument {
  id: string
  kind: string
  /** The spec's title, or the document's own for a document of the project. */
  title: string
  markdown: string
  approved: boolean
}

export interface RequirementCandidate {
  documentId: string
  /** `1.2`, `REQ-CHK-003`; null for the document as a whole. */
  anchor: string | null
  label: string
  text: string
  approved: boolean
}

/** The words of a text, by their first five letters ("baskets" and "basket" are one), and the pairs of a script without spaces. */
export function wordStems(text: string): Set<string> {
  const out = new Set<string>()
  for (const [word] of usualForms(text).toLowerCase().matchAll(/[\p{L}\p{M}\p{N}]+/gu)) if ([...word].length >= 3) out.add([...word].slice(0, 5).join(''))
  for (const run of runsOf(text)) {
    const chars = [...run]
    for (let i = 0; i + 1 < chars.length; i++) out.add(chars[i]! + chars[i + 1]!)
  }
  return out
}

/** What a place of a document is called in a sentence: `Saved basket 1.2`. */
export const placeLabel = (title: string, anchor: string | null): string => (anchor === null || anchor.startsWith('#') ? title : `${title} ${anchor}`)

/**
 * What is said at a place: the criterion's or the rule's sentence; for a requirement its title and what is written below it
 * before its first criterion (its story, or, in a text whose list no parser reads as criteria, all of it).
 */
export function wordsAt(lines: readonly string[], anchor: SourceAnchor, anchors: readonly SourceAnchor[], kind: string): string {
  if (kind !== 'requirements' || anchor.kind !== 'requirement') return anchor.text
  const next = anchors.find((a) => a.kind === 'criterion' && a.line > anchor.line && a.line <= anchor.endLine)
  const below = lines.slice(anchor.line, next ? next.line - 1 : anchor.endLine).filter((l) => l.trim() !== '' && !/^\s*#/.test(l))
  return [anchor.text, ...below.map((l) => l.trim())].filter((l) => l !== '').join('\n')
}

/**
 * The places of `documents` that share words with `words`, the best first: a word counts by how few places have it, and
 * the document's title counts for each of its places a little. At most `PLACES_PER_DOCUMENT` of one document.
 */
export function rankPlaces(words: string, documents: readonly RequirementDocument[], limit: number): RequirementCandidate[] {
  const asked = wordStems(words)
  const places = documents.flatMap((d) => {
    const title = wordStems(d.title)
    const anchors = sourceAnchorsOf(d.markdown, d.kind)
    const lines = d.markdown.split(/\r?\n/)
    const own = anchors.filter((a) => a.kind !== 'heading').map((a) => ({ anchor: a.id as string | null, text: wordsAt(lines, a, anchors, d.kind) })).filter((a) => a.text.trim() !== '')
    // a document without a requirement that has a number: as a whole, by its first words
    const list = own.length > 0 ? own : [{ anchor: null, text: d.markdown.replace(/^#.*$/gm, '').trim().slice(0, VERDICT_PROMPT_LIMITS.requirementChars) }]
    return list.filter((p) => p.text !== '').map((p) => ({ d, title, ...p, stems: wordStems(p.text) }))
  })
  const having = new Map<string, number>()
  for (const p of places) for (const s of new Set([...p.stems, ...p.title])) if (asked.has(s)) having.set(s, (having.get(s) ?? 0) + 1)
  const weight = (s: string): number => Math.log(1 + places.length / (having.get(s) ?? places.length))
  const scored = places
    .map((p, n) => {
      let score = 0
      for (const s of asked) score += p.stems.has(s) ? weight(s) : p.title.has(s) ? weight(s) / 2 : 0
      return { p, n, score }
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.n - b.n)
  const perDocument = new Map<string, number>()
  const out: RequirementCandidate[] = []
  for (const { p } of scored) {
    const n = perDocument.get(p.d.id) ?? 0
    if (n >= PLACES_PER_DOCUMENT || out.length >= limit) continue
    perDocument.set(p.d.id, n + 1)
    out.push({ documentId: p.d.id, anchor: p.anchor, label: placeLabel(p.d.title, p.anchor), text: p.text, approved: p.d.approved })
  }
  return out
}

/** Documents that say what the product shall do, by the condition `which`. */
async function documentsBy(tx: OrgTx, projectId: string, which: ReturnType<OrgTx['fragment']>, order: ReturnType<OrgTx['fragment']>, limit: number, withText = true): Promise<RequirementDocument[]> {
  return tx.named('feedback.verdict.documents')<RequirementDocument>`
    select d.id, d.kind, coalesce(s.title, d.title) as title, case when ${withText} then d.markdown else '' end as markdown, (d.lock = 'approved' or d.approved_version_id is not null) as approved
    from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.kind in ('requirements', 'bugfix', 'feature')
      and d.deleted_at is null and d.retired_at is null and s.deleted_at is null and (${which})
    order by ${order} limit ${limit}`
}

/** The documents and work items whose passages have one of the words, the best first. */
export async function foundByWords(tx: OrgTx, projectId: string, words: string): Promise<{ documents: string[]; workItems: string[] }> {
  const asked = words.slice(0, QUESTION_CHARS)
  const q = await anyWordQueries(tx, breakTags(plainWords(asked) ?? asked), anyRun(asked))
  if (!q) return { documents: [], workItems: [] }
  const rows = await tx.named('feedback.verdict.search')<{ type: 'document' | 'work_item'; id: string }>`
    with asked as (select config, query::tsquery as query from unnest(${q.configs}::text[], ${q.queries}::text[]) as l(config, query)),
    hits as (
      select c.object_type, c.object_id, ts_rank(c.tsv, ${q.english}::text::tsquery, 1) as score
      from spec_search_chunks c
      where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and c.object_type in ('document', 'work_item') and c.search_words is null and c.tsv @@ ${q.english}::text::tsquery
      union all
      select c.object_type, c.object_id, ts_rank(c.search_words, a.query, 1)
      from asked a join spec_search_chunks c on c.search_words @@ a.query and a.config = any(c.search_configs)
      where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and c.object_type in ('document', 'work_item')
    ),
    best as (
      select h.object_type, h.object_id, max(h.score) as score,
        row_number() over (partition by h.object_type order by max(h.score) desc, h.object_id) as n
      from hits h
      where h.object_type = 'work_item' or exists (
        select 1 from spec_documents d where d.org_id = ${tx.orgId} and d.id = h.object_id and d.kind in ('requirements', 'bugfix', 'feature'))
      group by h.object_type, h.object_id
    )
    select object_type as type, object_id as id from best
    where n <= case object_type when 'document' then ${FOUND_DOCUMENTS}::int else ${VERDICT_PROMPT_LIMITS.workItems}::int end
    order by object_type, n`
  return { documents: rows.filter((r) => r.type === 'document').map((r) => r.id), workItems: rows.filter((r) => r.type === 'work_item').map((r) => r.id) }
}

export interface VerdictCandidates {
  requirements: RequirementCandidate[]
  workItems: Array<LinkedWorkItem & { linked: boolean }>
}

/** Everything the prompt gives the agent to look at, at most `VERDICT_PROMPT_LIMITS` of each. */
export async function verdictCandidates(tx: OrgTx, projectId: string, input: { words: string; workItems: readonly LinkedWorkItem[]; specs: readonly LinkedSpec[] }): Promise<VerdictCandidates> {
  const L = VERDICT_PROMPT_LIMITS
  const found = await foundByWords(tx, projectId, input.words)

  // the requirements that a linked work item says it covers, and those of the linked specs
  const linkedSpecs = [...new Set([...input.specs.map((s) => s.id), ...input.workItems.flatMap((w) => (w.specId ? [w.specId] : []))])].slice(0, 20)
  const named = new Set(input.workItems.flatMap((w) => (w.specId ? w.requirementIds.map((r) => `${w.specId}:${r.toLowerCase()}`) : [])))
  const ofSpec = new Map<string, string>()
  const ownDocuments = linkedSpecs.length === 0 ? [] : await documentsBy(tx, projectId, tx.fragment`d.spec_id = any(${uuidArray(linkedSpecs)}::uuid[])`, tx.fragment`d.updated_at desc, d.id`, 20)
  if (named.size > 0 && ownDocuments.length > 0) {
    const rows = await tx.named('feedback.verdict.document_specs')<{ id: string; specId: string }>`
      select id, spec_id as "specId" from spec_documents where org_id = ${tx.orgId} and id = any(${uuidArray(ownDocuments.map((d) => d.id))}::uuid[])`
    for (const r of rows) ofSpec.set(r.id, r.specId)
  }
  const first = ownDocuments.flatMap((d) =>
    sourceAnchorsOf(d.markdown, d.kind)
      .filter((a) => a.kind !== 'heading' && named.has(`${ofSpec.get(d.id)}:${a.id.toLowerCase()}`))
      .map((a): RequirementCandidate => ({ documentId: d.id, anchor: a.id, label: placeLabel(d.title, a.id), text: a.text, approved: d.approved })),
  )
  const known = new Set(ownDocuments.map((d) => d.id))
  const others = found.documents.filter((id) => !known.has(id))
  const foundDocuments = others.length === 0 ? [] : await documentsBy(tx, projectId, tx.fragment`d.id = any(${uuidArray(others)}::uuid[])`, tx.fragment`array_position(${uuidArray(others)}::uuid[], d.id)`, FOUND_DOCUMENTS)
  const ranked = rankPlaces(input.words, [...ownDocuments, ...foundDocuments], L.requirements)
  const requirements: RequirementCandidate[] = []
  const have = new Set<string>()
  const add = (r: RequirementCandidate, most: number) => {
    const key = `${r.documentId}#${r.anchor ?? ''}`
    if (have.has(key) || requirements.length >= most) return
    have.add(key)
    requirements.push(r)
  }
  for (const r of [...first, ...ranked]) add(r, L.requirements)
  // by title: what shares no word with the theme
  const shown = [...new Set(requirements.map((r) => r.documentId))]
  const titles = await documentsBy(tx, projectId, tx.fragment`not d.id = any(${uuidArray(shown)}::uuid[])`, tx.fragment`d.updated_at desc, d.id`, L.otherTitles / 2, false)
  for (const d of titles) add({ documentId: d.id, anchor: null, label: d.title, text: d.title, approved: d.approved }, L.requirements + L.otherTitles / 2)

  const linkedItems = input.workItems.slice(0, L.workItems).map((w) => ({ ...w, linked: true }))
  const isLinked = new Set(input.workItems.map((w) => w.id))
  const foundItems = found.workItems.filter((id) => !isLinked.has(id)).slice(0, L.workItems - linkedItems.length)
  const byId = new Map((foundItems.length === 0 ? [] : await workItemsWithDates(tx, projectId, tx.fragment`w.id = any(${uuidArray(foundItems)}::uuid[]) and w.status <> 'canceled'`, L.workItems)).map((w) => [w.id, w]))
  const items = [...linkedItems, ...foundItems.flatMap((id) => (byId.has(id) ? [{ ...byId.get(id)!, linked: false }] : []))]
  const shownItems = [...isLinked, ...items.map((w) => w.id)]
  const openItems = await workItemsWithDates(tx, projectId, tx.fragment`w.status not in ('done', 'canceled') and not w.id = any(${uuidArray(shownItems)}::uuid[])`, L.otherTitles / 2)
  return { requirements, workItems: [...items, ...openItems.map((w) => ({ ...w, purpose: '', linked: false }))] }
}

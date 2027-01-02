/**
 * EAS-5 (#2279): the passages of Knowledge for the one search with a tab for each kind (specs/search/everywhere): those of one project with
 * the organisation's own files, or of many projects, counted and in pages. The retriever (`retrieve.ts`) answers one place with its best
 * passages; this counts all of them, by the same index and the same rights (`knowledge_search_places`, migration 0631), and shows a hit as
 * the retriever does.
 *
 * - The places are those whose files the viewer may read: the caller gives projects that they see as a whole. The transaction reads as the
 *   viewer (SRC-6), so a file of a closed source, one whose label keeps it from a model and one of a list that they are not on is neither
 *   found nor counted.
 * - SRC-6.3: words of a file only when its source said lately who may open it. A file that could not be asked about is not counted either.
 * - Files that count come first, then those that do not hold today, the withdrawn ones and those that another one replaces.
 * - LNG-1.3: in one project, what is near to the question in meaning comes after what has its words, while there is room on the first page.
 */
import type { OrgTx } from '@nexgile/db'
import type { KnowledgeFileRef, KnowledgeHit } from '@nexgile/platform-client'
import { textArray } from '../modules/oauth/clients.ts'
import type { QuestionQueries } from '../text-search/store.ts'
import { knowledgeReadScopes, readerOfCaller, type KnowledgeCaller } from './authz.ts'
import { replacementsOf } from './copies/store.ts'
import { copiesOn } from './copies/switch.ts'
import { keepsAny, keptAmong } from './labels/kept.ts'
import { noteFilesOpened } from './private/opened.ts'
import { CHECKED_FOR_MINUTES, unchecked } from './readers/fresh.ts'
import { HITS_PER_FILE, knowledgeHitsOf, MAX_SEARCH_LIMIT, type KnowledgeRetriever, type SetAside } from './retrieve.ts'
import { todaySql } from './validity/store.ts'
import { validityOn } from './validity/switch.ts'
import { withdrawalsOn } from './withdrawals/switch.ts'
import { findPrivateArea } from '../specs/private-areas/store.ts'
import { compareNames } from '../text-search/name-order.ts'

export interface EverywhereAsked {
  viewerId: string | KnowledgeCaller
  /** The projects whose files are searched. */
  projectIds: readonly string[]
  /** The search is one in `projectIds[0]` alone: with the organisation's files as that project has them, and the viewer's own area of it. */
  inProject: boolean
  query: string
  questions: QuestionQueries
  /** The words as they were typed (`exactWords`). */
  exact: string | null
  /** The kill switch `specs.search_languages`. */
  languages: boolean
  since: Date | null
  /** Files that were found by their name. */
  named: readonly string[]
  limit: number
  offset: number
  snippetChars: number
}

export interface EverywhereHit {
  hit: KnowledgeHit
  changedAt: Date
  /** Passages of the file that have the words. */
  passages: number
  isPast: boolean
  isExact: boolean
  isNamed: boolean
}

export interface EverywhereFound {
  count: number
  /** Those of `named` that have a passage with the words. */
  named: string[]
  hits: EverywhereHit[]
  /** The names of the sources that did not say in time who may open files that match. */
  notChecked: string[]
  /** SRC-15: files that match and that their label keeps from the model that reads, to be counted without their names. */
  kept: string[]
}

interface Row {
  id: string
  fileId: string
  name: string
  version: number
  projectId: string | null
  headingPath: string[]
  text: string
  score: number
  changedAt: string
  passages: number
  isPast: boolean
  exactHit: boolean
  isNamed: boolean
}

export const NOTHING_FOUND: EverywhereFound = { count: 0, named: [], hits: [], notChecked: [], kept: [] }

/** Where is looked: `org` says whether the organisation's own files are searched there. */
async function placesOf(tx: OrgTx, asked: EverywhereAsked): Promise<Array<{ org: boolean; projectId: string | null; isPrivate: boolean }>> {
  const { org } = await knowledgeReadScopes(tx, asked.viewerId)
  if (!asked.inProject) return [...(org ? [{ org, projectId: null, isPrivate: false }] : []), ...asked.projectIds.map((projectId) => ({ org: false, projectId, isPrivate: false }))]
  const [projectId] = asked.projectIds
  const places = projectId || org ? [{ org, projectId: projectId ?? null, isPrivate: false }] : []
  const reader = readerOfCaller(asked.viewerId)
  if (!projectId || typeof reader !== 'object' || typeof tx.privateAreas !== 'object' || tx.privateAreas.userId !== reader.userId) return places
  const area = await findPrivateArea(tx, projectId, reader.userId)
  const own = area ? await knowledgeReadScopes(tx, asked.viewerId, area.id) : null
  return own?.projectId ? [...places, { org: false, projectId: own.projectId, isPrivate: true }] : places
}

export function searchKnowledgeEverywhere(tx: OrgTx, asked: EverywhereAsked): Promise<EverywhereFound> {
  const reader = readerOfCaller(asked.viewerId)
  return tx.readFilesAs(reader, async () => {
    const places = await placesOf(tx, asked)
    if (places.length === 0) return NOTHING_FOUND
    const aside: SetAside[] = [...(withdrawalsOn(tx.orgId) ? ['withdrawn' as const] : []), ...(copiesOn(tx.orgId) ? ['replaced' as const] : [])]
    const { questions, languages } = asked
    const read = async (limit: number, offset: number) => (await tx.named('knowledge.search_places')<{ found: { count: number; named: string[]; stale: Record<string, number>; hits: Row[] } }>`
      select knowledge_search_places(
        ${questions.english}::tsquery, ${languages ? questions.configs : null}::text[], ${languages ? questions.queries : null}::text[]::tsquery[], ${asked.exact}::tsquery,
        ${`{${places.map((p) => p.org).join(',')}}`}::boolean[], ${`{${places.map((p) => p.projectId ?? 'null').join(',')}}`}::uuid[], ${textArray(aside)}::text[],
        ${validityOn(tx.orgId) ? todaySql(tx) : tx.fragment`null`}::date, ${asked.since}::timestamptz, ${textArray(asked.named)}::uuid[], ${CHECKED_FOR_MINUTES},
        ${HITS_PER_FILE}, ${limit}, ${offset}
      ) as found`)[0]!.found
    const found = await read(asked.limit, asked.offset)
    const kept = (await keepsAny(tx)) ? await keptAmong(tx, (await tx.readForModel(null, () => read(MAX_SEARCH_LIMIT, 0))).hits.map((h) => h.fileId)) : []
    const late = await unchecked(tx, reader, [...new Set([...found.hits.map((h) => h.fileId), ...Object.keys(found.stale)])])
    const rows = found.hits.filter((h) => !late.has(h.fileId))
    const count = found.count - Object.entries(found.stale).reduce((sum, [id, n]) => sum + (late.has(id) ? n : 0), 0)
    // KNW-3: who is shown words of a file has opened it
    await noteFilesOpened(tx, typeof reader === 'string' ? null : reader.userId, [...new Set(rows.map((r) => r.fileId))])
    const own = new Set(places.filter((p) => p.isPrivate).map((p) => p.projectId))
    const replacements: Map<string, KnowledgeFileRef> = aside.includes('replaced') ? await replacementsOf(tx, rows.filter((r) => r.isPast).map((r) => r.fileId)) : new Map()
    const hits = await knowledgeHitsOf(tx, rows, { query: asked.query, each: asked.snippetChars, replacements, isPrivate: (r) => own.has(r.projectId) })
    return {
      count: Math.max(count, hits.length),
      named: found.named.filter((id) => !late.has(id)),
      hits: hits.map((hit, i) => {
        const { id, changedAt, passages, isPast, exactHit, isNamed } = rows[i]!
        return { hit: { ...hit, passage: id }, changedAt: new Date(changedAt), passages, isPast, isExact: exactHit, isNamed }
      }),
      notChecked: [...new Set(late.values())].filter((source) => source !== null).toSorted(compareNames),
      kept,
    }
  })
}

/**
 * What the retriever finds in the project by meaning beside `found`, for the room that is left on its first page; none where no model reads
 * questions. The counts of a search go on with these, whichever tab is open.
 */
export async function nearInMeaning(tx: OrgTx, retriever: KnowledgeRetriever, asked: EverywhereAsked, found: EverywhereFound): Promise<EverywhereHit[]> {
  const [projectId] = asked.projectIds
  if (!asked.inProject || !projectId || asked.since !== null || found.count >= MAX_SEARCH_LIMIT) return []
  const { hits } = await retriever.answer(tx, { projectId, viewerId: asked.viewerId, query: asked.query, limit: MAX_SEARCH_LIMIT, maxChars: asked.snippetChars * MAX_SEARCH_LIMIT })
  const near = hits.filter((h) => h.match === 'meaning')
  if (near.length === 0) return []
  const rows = await tx.readFilesAs(readerOfCaller(asked.viewerId), () => tx.named('knowledge.search_places.dates')<{ id: string; changedAt: Date }>`
    select f.id, coalesce(v.source_modified_at, v.uploaded_at, f.updated_at) as "changedAt" from knowledge_files f
    left join knowledge_versions v on v.org_id = f.org_id and v.file_id = f.id and v.version = f.current_version
    where f.org_id = ${tx.orgId} and f.id = any(${textArray([...new Set(near.map((h) => h.fileId))])}::uuid[])`)
  const dates = new Map(rows.map((r) => [r.id, r.changedAt]))
  return near.flatMap((hit) => {
    const changedAt = dates.get(hit.fileId)
    const isPast = Boolean(hit.replacedBy ?? hit.withdrawn) || (hit.validity !== undefined && hit.validity.holds !== 'now')
    return changedAt ? [{ hit, changedAt, passages: 1, isPast, isExact: false, isNamed: false }] : []
  })
}

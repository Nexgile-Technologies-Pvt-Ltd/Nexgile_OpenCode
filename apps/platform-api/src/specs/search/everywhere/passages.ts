/**
 * EAS-5: the passages of the search in Specs by tab (`spec_search_everywhere`, migration 0631): how many each kind has, and the best of
 * each or a page of one. The same chunks, words and rights as `searchSpecs` (query.ts); messages of Feedback are among them.
 */
import type { OrgTx } from '@nexgile/db'
import { SEARCH_TABS, type SearchTab, type SpecsSearchFilters, type SpecsSearchObjectType } from '@nexgile/platform-client'
import type { QuestionQueries } from '../../../text-search/store.ts'
import { documentKindsOf, texts, uuids, type HitRow } from '../query.ts'

export interface PassagesAsked {
  questions: QuestionQueries
  /** The words as they were typed, for a vector with weights (`exactWords`). */
  exact: string | null
  languages: boolean
  /** The question asks for runs of Chinese, Japanese, Korean or Thai: a snippet is marked here, not by PostgreSQL. */
  runs: boolean
  projectIds: readonly string[]
  /** The projects whose messages of Feedback are searched. */
  feedbackIds: readonly string[]
  types: ReadonlyArray<SpecsSearchObjectType | 'feedback'>
  filters: SpecsSearchFilters
  specIds: readonly string[] | null
  assignee: string | null
  key: string | null
  slugSpecs: readonly string[] | null
  since: Date | null
  named: readonly string[]
  tab: SearchTab | null
  limit: number
  offset: number
}

/** A passage; `tab` is the kind it belongs to. */
export interface PassageRow extends Omit<HitRow, 'objectType'> {
  tab: SearchTab
  objectType: SpecsSearchObjectType | 'feedback'
  isNamed: boolean
  isPast: boolean
  exactHit: boolean
  titleHit: boolean
}

export interface PassagesFound {
  counts: Partial<Record<SearchTab, number>>
  /** Those of `named` that have a passage with the words. */
  named: string[]
  /** By tab, in the order of each. */
  hits: PassageRow[]
}

export const NO_PASSAGES: PassagesFound = { counts: {}, named: [], hits: [] }

const orNull = <T,>(values: readonly T[] | null | undefined, write: (values: readonly T[]) => string): string | null => (values ? write(values) : null)

export async function searchByTab(tx: OrgTx, asked: PassagesAsked): Promise<PassagesFound> {
  if (asked.projectIds.length === 0 || asked.types.length === 0) return NO_PASSAGES
  const { questions, filters, languages } = asked
  const resolved = filters.threadStates?.length === 1 ? filters.threadStates[0] === 'resolved' : null
  const [row] = await tx.named('specs.search.everywhere')<{ found: PassagesFound }>`
    select spec_search_everywhere(
      ${questions.english}::tsquery, ${languages ? questions.configs : null}::text[], ${languages ? questions.queries : null}::text[]::tsquery[], ${asked.exact}::tsquery, ${asked.runs},
      ${uuids(asked.projectIds)}::uuid[], ${uuids(asked.feedbackIds)}::uuid[], ${texts(asked.types)}::text[], ${orNull(asked.specIds, uuids)}::uuid[],
      ${filters.kinds ? texts(documentKindsOf(filters.kinds)) : null}::text[], ${orNull(filters.statuses, texts)}::text[], ${asked.assignee}::uuid, ${resolved}::boolean,
      ${asked.key}::text, ${orNull(asked.slugSpecs, uuids)}::uuid[], ${asked.since}::timestamptz, ${uuids(asked.named)}::uuid[], ${asked.tab}::text, ${asked.limit}, ${asked.offset}
    ) as found`
  const found = row!.found
  return { ...found, hits: found.hits.map((h) => ({ ...h, updatedAt: new Date(h.updatedAt) })) }
}

/** The kinds that these passages belong to: what is missing when their index does not answer. */
export const PASSAGE_TABS: readonly SearchTab[] = SEARCH_TABS.filter((tab) => tab !== 'knowledge' && tab !== 'code')

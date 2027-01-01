/**
 * The words, things and numbers of the company map for the open documents of a project (USE-5, docs/specs/terms.md#words-of-the-company-map): the marks of the reading view (`useTermMeanings.ts`)
 * and the checks (`checks/runner.ts`) use them like the project's own terms. Asked only while the map is switched on for the organisation, and each person gets what they may see of it.
 */
import type { SpecMapWord } from '@nexgile/platform-client'
import { termsOfMap } from '@nexgile/spec-model/map-words'
import { entryOfTerm, type Term, type TermLanguage } from '@nexgile/spec-model/terms'
import { keptList } from './kept-list'

const REFRESH_MS = 30_000

export interface ProjectMapWords {
  items: readonly SpecMapWord[]
  /** In which the project's documents are written. */
  language: TermLanguage
  /** Whoever reads may look at the entry on the page of the map. */
  opens: boolean
}
export const NO_MAP_WORDS: ProjectMapWords = Object.freeze({ items: [], language: 'en', opens: false })

const kept = keptList(NO_MAP_WORDS, REFRESH_MS, async (api, params): Promise<ProjectMapWords> => api.call('specs.mapWords.list', { params }))
export const forgetMapWords = kept.forget
/** Never throws. For whoever calls it only while `cloud.company_map` is on. */
export const projectMapWords = kept.read

/** What a document marks: the project's own words first, and then those of the map that the project does not define itself. */
export function withMapWords(own: readonly Term[], map: ProjectMapWords): readonly Term[] {
  return map.items.length === 0 ? own : [...own, ...termsOfMap(map.items, own, map.language)]
}

/** The entry of the map behind a marked word: an own one that says what the map says has one too. */
export function wordOfTerm(term: Term, map: ProjectMapWords): SpecMapWord | null {
  let words = byName.get(map)
  if (!words) byName.set(map, (words = new Map(map.items.map((word) => [word.entry, word]))))
  return words.get(term.entry ?? entryOfTerm(term.id) ?? '') ?? null
}
const byName = new WeakMap<ProjectMapWords, ReadonlyMap<string, SpecMapWord>>()

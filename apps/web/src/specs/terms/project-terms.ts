/**
 * The terms agreed for a project (DSI-4, docs/specs/terms.md) as its open documents use them: the checks' hints
 * (`checks/runner.ts`) and the thin underline of the reading view (`useTermMeanings.ts`). One read serves both, kept
 * for {@link TERMS_REFRESH_MS}; a change made in the Terms tab of the project's settings is read again at once
 * (`forgetProjectTerms`).
 *
 * Nobody waits on a list that cannot be read: a refusal (no right to read the project, the kill switch off) is an
 * empty list, and any other failure keeps the last one.
 */
import type { SpecTerm } from '@nexgile/platform-client'
import { effectiveTerms, type Term } from '@nexgile/spec-model/terms'
import { keptList } from './kept-list'
import { keptMapWords, NO_MAP_WORDS, type ProjectMapWords } from './map-words'

/** A project's terms are read again when a document needs them and this much time has passed. */
export const TERMS_REFRESH_MS = 30_000

/** The list the server answered: what the checks and the underline use, the project's own words first. */
export function agreedTerms(items: readonly SpecTerm[]): Term[] {
  const agreed = items.filter((item) => item.state === 'agreed')
  const own = agreed.filter((item) => item.scope === 'project')
  const base = agreed.filter((item) => item.scope === 'organisation')
  // USE-5: one that says what the company map says belongs to its entry, so that the card shows what the map knows about it
  return effectiveTerms(base, own).map(({ id, term, meaning, allowed, avoid, exceptions, codeName, language, map }) => ({
    id, term, meaning, allowed, avoid, exceptions, codeName, language, ...((map?.state === 'taken_over' || map?.state === 'same') && { entry: map.entry }),
  }))
}

interface KeptTerms { own: readonly Term[]; /** The company map has words for this reader. */ hasMap: boolean }
const NONE: KeptTerms = Object.freeze({ own: Object.freeze([]), hasMap: false })
const kept = keptList(NONE, TERMS_REFRESH_MS, async (api, params): Promise<KeptTerms> => {
  const answer = await api.call('specs.terms.list', { params })
  return answer.enabled ? { own: agreedTerms(answer.items), hasMap: answer.mapWords === true } : NONE
})
type Ask = Parameters<typeof kept.read>

/** The project's agreed terms, read again when the last read is older than `refreshMs`. Never throws. */
export const projectTerms = async (...ask: Ask): Promise<readonly Term[]> => (await kept.read(...ask)).own
/** USE-5: the words of the company map for this reader, asked for only where the list of terms says that there are some. Never throws. */
export const projectMapWords = async (...ask: Ask): Promise<ProjectMapWords> => ((await kept.read(...ask)).hasMap ? keptMapWords.read(...ask) : NO_MAP_WORDS)

/** The next document that needs a list reads it again: a term was added, changed or deleted here. */
export function forgetProjectTerms(): void {
  kept.forget()
  keptMapWords.forget()
}

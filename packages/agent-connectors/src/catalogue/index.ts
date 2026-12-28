/**
 * The catalogue of ready connections. `SUMMARIES` is small and has all of them, for a list and the search. What one system says in full is
 * loaded when somebody needs it, so that a page does not bring forty of them. `@nexgile/agent-connectors/all` has all in full, for a program, and
 * `@nexgile/agent-connectors/late` has nothing at once, for a page that has to be small.
 */
import type { AppCatalogue } from '@nexgile/agent-spec/apps'
import { factsOf } from './facts.ts'
import { loadApp } from '../late/index.ts'
import type { AppSummary } from './summary.ts'
import SUMMARIES_FILE from './files/summaries.ts'

export * from './summary.ts'
export * from './example.ts'
export * from './facts.ts'
export { loadApp, loadExamples } from '../late/index.ts'

export const SUMMARIES: readonly AppSummary[] = SUMMARIES_FILE
export const APP_IDS: readonly string[] = SUMMARIES.map(({ id }) => id)

/** What `checkPackage` has to know about these systems. One that the catalogue does not have is not in the answer, and the check says so. */
export async function factsFor(ids: Iterable<string>): Promise<AppCatalogue> {
  const apps = await Promise.all([...new Set(ids)].map(async (id) => [id, await loadApp(id)] as const))
  return Object.fromEntries(apps.flatMap(([id, app]) => (app ? [[id, factsOf(app)]] : [])))
}

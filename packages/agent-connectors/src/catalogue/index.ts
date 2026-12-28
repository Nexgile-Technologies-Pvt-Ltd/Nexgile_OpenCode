/**
 * The catalogue of ready connections. `SUMMARIES` is small and has all of them, for a list and the search. What one system says in full is
 * loaded when somebody needs it, so that a page does not bring forty of them. `@nexgile/agent-connectors/all` has all in full, for a program.
 */
import type { AppCatalogue } from '@nexgile/agent-spec/apps'
import type { AppDescription } from '../schema/index.ts'
import { factsOf } from './facts.ts'
import type { ShownExamples } from './example.ts'
import { APP_FILES, EXAMPLE_FILES } from './files/index.ts'
import type { AppSummary } from './summary.ts'
import SUMMARIES_FILE from './files/summaries.ts'

export * from './summary.ts'
export * from './example.ts'
export * from './facts.ts'

export const SUMMARIES: readonly AppSummary[] = SUMMARIES_FILE
export const APP_IDS: readonly string[] = SUMMARIES.map(({ id }) => id)

/** The whole description of a system, or null when the catalogue has none of this name. */
export async function loadApp(id: string): Promise<AppDescription | null> {
  return Object.hasOwn(APP_FILES, id) ? (await APP_FILES[id]!()).default : null
}

/** What each action and each start looks like with made-up data. */
export async function loadExamples(id: string): Promise<ShownExamples | null> {
  return Object.hasOwn(EXAMPLE_FILES, id) ? (await EXAMPLE_FILES[id]!()).default : null
}

/** What `checkPackage` has to know about these systems. One that the catalogue does not have is not in the answer, and the check says so. */
export async function factsFor(ids: Iterable<string>): Promise<AppCatalogue> {
  const apps = await Promise.all([...new Set(ids)].map(async (id) => [id, await loadApp(id)] as const))
  return Object.fromEntries(apps.flatMap(([id, app]) => (app ? [[id, factsOf(app)]] : [])))
}

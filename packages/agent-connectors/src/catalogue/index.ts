/**
 * The catalogue of ready connections. `SUMMARIES` is small and has all of them, for a list and the search. What one system says in full is
 * loaded when somebody needs it, so that a page does not bring forty of them. `src/catalogue/all.ts` has all in full, for a program.
 */
import type { AppDescription } from '../schema/index.ts'
import { APP_FILES } from './files/index.ts'
import type { AppSummary } from './summary.ts'
import SUMMARIES_FILE from './files/summaries.ts'

export * from './summary.ts'
export * from './facts.ts'

export const SUMMARIES: readonly AppSummary[] = SUMMARIES_FILE
export const APP_IDS: readonly string[] = SUMMARIES.map(({ id }) => id)

/** The whole description of a system, or null when the catalogue has none of this name. */
export async function loadApp(id: string): Promise<AppDescription | null> {
  return Object.hasOwn(APP_FILES, id) ? (await APP_FILES[id]!()).default : null
}

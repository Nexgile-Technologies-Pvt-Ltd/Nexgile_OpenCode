/**
 * The catalogue for a page: nothing of it comes along with this file. A page loads the short list of all systems, or what one of them says in
 * full, at the moment when somebody needs it. The list grows with each system, so no page may have it in its own code.
 */
import type { ShownExamples } from '../catalogue/example.ts'
import { APP_FILES, EXAMPLE_FILES } from '../catalogue/files/index.ts'
import type { AppSummary, SystemSummary } from '../catalogue/summary.ts'
import type { AppDescription } from '../schema/index.ts'

export type { ShownExample, ShownExamples } from '../catalogue/example.ts'
export { type ActionSummary, type AppSummary, type StartSummary, summaryOf, type SystemSummary } from '../catalogue/summary.ts'

export const hasApp = (id: string): boolean => Object.hasOwn(APP_FILES, id)

/** The whole description of a system, or null when the catalogue has none of this name. */
export async function loadApp(id: string): Promise<AppDescription | null> {
  return hasApp(id) ? (await APP_FILES[id]!()).default : null
}

/** What each action and each start looks like with made-up data. */
export async function loadExamples(id: string): Promise<ShownExamples | null> {
  return Object.hasOwn(EXAMPLE_FILES, id) ? (await EXAMPLE_FILES[id]!()).default : null
}

/** All systems, each with what a list shows of it. Its actions are many times as much: `loadSummaries` has them. */
export const loadSystems = async (): Promise<readonly SystemSummary[]> => (await import('../catalogue/files/systems.ts')).default

/** All systems with all that they can do, for the search by a task. */
export const loadSummaries = async (): Promise<readonly AppSummary[]> => (await import('../catalogue/files/summaries.ts')).default

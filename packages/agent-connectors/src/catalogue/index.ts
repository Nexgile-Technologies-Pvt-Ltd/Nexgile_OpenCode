/**
 * The catalogue of ready connections. `SUMMARIES` is small and has all of them, for a list and the search. What one system says in full is
 * loaded when somebody needs it, so that a page does not bring forty of them. `@nexgile/agent-connectors/all` has all in full, for a program, and
 * `@nexgile/agent-connectors/late` has nothing at once, for a page that has to be small.
 */
import type { AppSummary } from './summary.ts'
import SUMMARIES_FILE from './files/summaries.ts'

export * from './summary.ts'
export * from './example.ts'
export * from './facts.ts'
export { factsFor, loadApp, loadExamples } from '../late/index.ts'

export const SUMMARIES: readonly AppSummary[] = SUMMARIES_FILE
export const APP_IDS: readonly string[] = SUMMARIES.map(({ id }) => id)

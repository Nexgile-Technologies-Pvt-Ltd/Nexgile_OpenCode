/**
 * In what a real system is not as our copy, and why that may stay so. The check no longer tells it then, and the test that it wrote for the difference
 * passes. Wherever it can be done, make the copy as strict as the real system in place of a line here (docs/agents/check-a-connection.md).
 */
import type { Difference } from './results.ts'

export interface KnownDifference extends Pick<Difference, 'what'> {
  /** The action or start. Without it, in all of them. */
  name?: string
  line?: string
  at?: string
  why: string
}

export const KNOWN: Readonly<Record<string, readonly KnownDifference[]>> = {}

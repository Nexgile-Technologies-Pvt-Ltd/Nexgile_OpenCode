/**
 * What the checks of one call said, as a file for a project of Studio (#1460). It names an entry by the digest of what was checked, so nobody
 * can put a result beside an entry that says something else by now.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import type { CheckResult } from '../entry/entry.ts'
import type { Looks } from './run.ts'

/** The name and the number of the format, at the beginning of each file. */
export const RESULTS_FORMAT = 'nexgile.map-checks/1'

/** As `STUDIO_MAP_LIMITS.checkNote` of the platform: a longer note is cut, and not a reason to refuse 400 results. */
const LONGEST_NOTE = 2_000
const cut = (note: string): string => (note.length <= LONGEST_NOTE ? note : `${startOf(note, LONGEST_NOTE - 1)}…`)

export interface ResultsFile {
  format: typeof RESULTS_FORMAT
  /** The program that checked, in small letters: `map-check`. */
  from: string
  /** When. */
  at: string
  entries: Array<{ kind: string; id: string; digest: string; results: CheckResult[] }>
}

export const resultsFile = (looks: Looks, from: string, at: string): ResultsFile => ({
  format: RESULTS_FORMAT, from, at,
  entries: [...looks].map(([key, { digest, results }]) => {
    const slash = key.indexOf('/')
    return { kind: key.slice(0, slash), id: key.slice(slash + 1), digest, results: results.map(({ name, outcome, note }) => ({ name, outcome, ...(note !== undefined && { note: cut(note) }) })) }
  }),
})

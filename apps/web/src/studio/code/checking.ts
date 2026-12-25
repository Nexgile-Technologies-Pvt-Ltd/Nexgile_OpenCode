/** The check that runs beside the page (STU-6): the one that a release has to pass, for the files as they stand in the editor. */
import { checkPackage, type Finding } from '@nexgile/agent-spec/check'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import type { CedarEngine } from '@nexgile/agent-spec/policy'

/** More than anybody reads, so that the last file of a package with many mistakes still shows its own. */
export const MOST_ANSWERED = 5_000

export interface CheckAnswer {
  /** Sorted by file and line. At most `MOST_ANSWERED`: `errors` and `warnings` count those too that are left out. */
  findings: readonly Finding[]
  errors: number
  warnings: number
}

export function answerFor(files: PackageFiles, cedar: CedarEngine | null): CheckAnswer {
  const { findings, errors, warnings } = checkPackage(files, { cedar, most: MOST_ANSWERED })
  return { findings, errors, warnings }
}

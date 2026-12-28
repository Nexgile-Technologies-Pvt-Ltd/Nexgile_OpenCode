/** The check that runs beside the page (STU-6): the one that a release has to pass, for the files as they stand in the editor. */
import type { AppCatalogue } from '@nexgile/agent-spec/apps'
import { checkPackage, type Finding } from '@nexgile/agent-spec/check'
import type { PackageFiles, PackageMemory, ReadResult } from '@nexgile/agent-spec/files'
import type { CedarEngine } from '@nexgile/agent-spec/policy'

/** More than anybody reads, so that the last file of a package with many mistakes still shows its own. */
export const MOST_ANSWERED = 5_000

export interface CheckAnswer {
  /** Sorted by file and line. At most `MOST_ANSWERED`: `errors` and `warnings` count those too that are left out. */
  findings: readonly Finding[]
  errors: number
  warnings: number
}

/** What the catalogue says about the ready connections of a package. Null: it did not come yet, or could not be loaded. */
export type KnownApps = AppCatalogue | null

const isAboutApp = ({ code, file, path }: Finding): boolean => code === 'UNKNOWN_NAME' && file === 'connections.yaml' && path.length === 3 && path[2] === 'app'

/** While nobody knows the systems, nothing is said about them: "there is no such system" would be wrong, and the server checks each release. */
export function answerFor(files: PackageFiles | ReadResult, cedar: CedarEngine | null, apps: KnownApps, memory?: PackageMemory): CheckAnswer {
  const { findings, errors, warnings } = checkPackage(files, { cedar, most: MOST_ANSWERED, ...(apps && { apps }), ...(memory && { memory }) })
  if (apps) return { findings, errors, warnings }
  const left = findings.filter((finding) => !isAboutApp(finding))
  return { findings: left, errors: errors - (findings.length - left.length), warnings }
}

/** The files that a program beside the systems of a company writes for the map: drafts (ONT-6), and what the checks said (#1460). */
import { StudioMapChecks, StudioMapDrafts } from '@nexgile/platform-client'

export type MapFile = { kind: 'drafts'; body: StudioMapDrafts } | { kind: 'checks'; body: StudioMapChecks }

/** As `RESULTS_FORMAT` of `@nexgile/agent-ontology/checks`, whose code is nothing for a browser. */
export const RESULTS_FORMAT = 'nexgile.map-checks/1'

type Group = Record<string, unknown>
const isGroup = (value: unknown): value is Group => typeof value === 'object' && value !== null && !Array.isArray(value)

/** What is in the file. Null: it is none of these files, or there are too many or too long entries in it. */
export function readMapFile(text: string): MapFile | null {
  let file: unknown
  try {
    file = JSON.parse(text)
  } catch {
    return null
  }
  if (!isGroup(file) || !Array.isArray(file.entries)) return null
  if (file.format === undefined) return draftsOf(file.entries)
  const { format, ...rest } = file
  const { success, data } = StudioMapChecks.safeParse(rest)
  return success && format === RESULTS_FORMAT ? { kind: 'checks', body: data } : null
}

function draftsOf(found: readonly unknown[]): MapFile | null {
  const programs = new Set<string>()
  const entries = found.map((entry) => {
    const { kind, content, open, writtenBy } = isGroup(entry) ? entry : ({} as Group)
    if (isGroup(writtenBy) && writtenBy.kind === 'program' && typeof writtenBy.name === 'string') programs.add(writtenBy.name)
    return { kind, content, ...(open !== undefined && { open }) }
  })
  // the name of the program that found them, and of the command when there were several
  const [from = 'draft-map', ...others] = programs
  const { success, data } = StudioMapDrafts.safeParse({ from: others.length > 0 ? 'draft-map' : from, entries })
  return success ? { kind: 'drafts', body: data } : null
}

/**
 * The files the code index did not take, as the agent's tools say them (CIX-1): `get_code_coverage` counts them in the
 * repository's tree, `get_code_index_status` answers the runner's own counts. One sentence, the most files first, each
 * row with its extension or folder as a code span (they come from the repository). A type the index does not read and
 * the code graph does is named with its language, so the agent asks the graph before it reads such files one by one.
 */
import type { CoverageLeftOutReason } from '@nexgile/platform-client'
import { fileTypeOf, INDEXED_FILE_MAX_BYTES } from '@nexgile/shared/codebase-index/file-rules'
import { codeSpan } from './code-span.ts'

/** Rows named in the text (the structured result has every one). */
const TEXT_ROWS = 12

export interface LeftOutRow {
  reason: CoverageLeftOutReason
  label: string | null
  files: number
}

const number = (n: number) => n.toLocaleString('en-US')

function unknownType(label: string | null): string {
  if (label === null) return 'of other types it does not read'
  if (label === '') return 'without an extension (unknown type)'
  const type = fileTypeOf('', label.slice(1))
  if (type?.graph) return `${codeSpan(label)} (${type.language}: the code graph reads it, the search does not)`
  return `${codeSpan(label)} (unknown type)`
}

const inFolder = (label: string | null, what: string, rest: string) => (label ? `in ${codeSpan(label)} (${what})` : rest)

/** What one row says after its number of files. */
function rowText(row: LeftOutRow): string {
  switch (row.reason) {
    case 'unknown_type':
      return unknownType(row.label)
    case 'dependency':
      return inFolder(row.label, 'downloaded libraries', 'in other folders of downloaded libraries')
    case 'generated':
      return inFolder(row.label, 'generated', 'generated (minified, maps, snapshots)')
    case 'ignored':
      return inFolder(row.label, "a tool's folder", 'ignored (settings of tools, keys and ignore files)')
    case 'binary':
      return 'binary (pictures, fonts, archives, office files)'
    case 'lock_file':
      return row.files === 1 ? 'lock file' : 'lock files'
    case 'too_large':
      return `over ${INDEXED_FILE_MAX_BYTES / 1024} KB`
    case 'over_limit':
      return 'over the 20,000 files it takes'
    case 'project_document':
      return "of the project's own documents"
  }
}

/** "412 files are not counted: 300 `.xyz` (unknown type), …"; empty when nothing was left out. */
export function leftOutText(leftOut: { files: number; groups: readonly LeftOutRow[] } | null, verb: 'counted' | 'indexed'): string {
  if (!leftOut || leftOut.files === 0) return ''
  const named = leftOut.groups.slice(0, TEXT_ROWS)
  const rest = leftOut.files - named.reduce((n, g) => n + g.files, 0)
  const rows = named.map((g) => `${number(g.files)} ${rowText(g)}`)
  if (rest > 0) rows.push(`${number(rest)} more in the structured result`)
  return `${number(leftOut.files)} ${leftOut.files === 1 ? 'file is' : 'files are'} not ${verb}: ${rows.join(', ')}.`
}

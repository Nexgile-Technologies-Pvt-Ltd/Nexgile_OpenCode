/**
 * The files the code index did not take, as the agent's tools say them (CIX-1): `get_code_coverage` counts them in the
 * repository's tree, `get_code_index_status` answers the runner's own counts. One sentence, the most files first, each
 * row with its extension or folder as a code span (they come from the repository). A type the index does not read and
 * the code graph does is named with its language, so the agent asks the graph before it reads such files one by one.
 */
import type { CoverageLeftOutReason } from '@nexgile/platform-client'
import { fileTypeOf, INDEXED_FILE_MAX_BYTES, METADATA_LABEL, NAMES_ONLY_LABEL, SOURCE_FILE_MAX_BYTES } from '@nexgile/shared/codebase-index/file-rules'
import { ATTRIBUTES_FILE, IGNORE_FILE, LFS_LABEL, WRAPPED_LABEL } from '@nexgile/shared/codebase-index/repository-rules'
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
    // CIX-5: the repository's own rule files and the project's setting are named, so that the agent can say where to change it
    case 'dependency':
      if (row.label === ATTRIBUTES_FILE) return `copied libraries (${codeSpan(ATTRIBUTES_FILE)} says so)`
      return inFolder(row.label, 'copied or downloaded libraries', 'in other folders of copied or downloaded libraries')
    case 'generated':
      if (row.label === ATTRIBUTES_FILE) return `generated (${codeSpan(ATTRIBUTES_FILE)} says so)`
      // CIX-4: reading such a file would show letters only
      if (row.label === WRAPPED_LABEL) return 'encoded by Oracle (wrapped PL/SQL: only the name of the package can be read, its code cannot)'
      return inFolder(row.label, 'generated', 'generated (by their name or first lines)')
    case 'setting':
      return inFolder(row.label, "left out by the project's settings", "left out by the project's settings")
    case 'ignored':
      if (row.label === IGNORE_FILE) return `left out by ${codeSpan(IGNORE_FILE)}`
      // CIX-7: nothing to read for a rule there
      if (row.label === METADATA_LABEL) return 'of Salesforce metadata without rules (page layouts, translations, and the version file beside each class)'
      return inFolder(row.label, "a tool's folder", 'ignored (settings of tools and keys)')
    case 'binary':
      return 'binary (pictures, fonts, archives, office files)'
    case 'lock_file':
      return row.files === 1 ? 'lock file' : 'lock files'
    case 'too_large':
      // RPO-11: what is in the repository is a pointer of three lines
      if (row.label === LFS_LABEL) return `kept in Git LFS: large ${row.files === 1 ? 'file' : 'files'}, not read (fetch_large_file gets one, where that tool is offered)`
      return `over the size limit (${SOURCE_FILE_MAX_BYTES / 1024 ** 2} MB for source code, ${INDEXED_FILE_MAX_BYTES / 1024} KB for other files)`
    case 'over_limit':
      return 'more than there is room for'
    case 'project_document':
      return "of the project's own documents"
    case 'tests':
      return row.files === 1 ? 'test' : 'tests (documents describe the code they check)'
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

/**
 * The files that are searched as plain text because the reader of their type could not read them (CIX-8), so that the
 * agent does not take a process or a decision table for read, and those of which only the names are read (assembler,
 * CIX-6); '' without any.
 */
export function asTextText(leftOut: { asText: ReadonlyArray<{ label: string; files: number }> } | null): string {
  const byNames = leftOut?.asText.find((r) => r.label === NAMES_ONLY_LABEL)
  const names = byNames ? `${number(byNames.files)} ${codeSpan(byNames.label)} ${byNames.files === 1 ? 'file is' : 'files are'} found by the names in ${byNames.files === 1 ? 'it' : 'them'} (sections, entries, macros and labels), and no code graph reads ${byNames.files === 1 ? 'it' : 'them'}: read the lines yourself before you say what ${byNames.files === 1 ? 'it does' : 'they do'}.` : ''
  return [damagedText(leftOut?.asText.filter((r) => r !== byNames) ?? []), names].filter(Boolean).join(' ')
}

function damagedText(asText: ReadonlyArray<{ label: string; files: number }>): string {
  if (asText.length === 0) return ''
  const total = asText.reduce((n, r) => n + r.files, 0)
  const rows = asText.map((r) => `${number(r.files)} ${codeSpan(r.label)}`)
  return `${number(total)} ${total === 1 ? 'file is' : 'files are'} searched as plain text only, because ${total === 1 ? 'it is' : 'they are'} damaged or ${total === 1 ? 'names' : 'name'} other documents: ${rows.join(', ')}. No rule was read in ${total === 1 ? 'it' : 'them'}: say so in your answer.`
}

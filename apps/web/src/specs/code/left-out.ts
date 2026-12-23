/**
 * The words of what the code index left out (CIX-1), for the Design page's Code coverage panel and the workspaces' Code
 * index dialog: one phrase per row of `leftOut.groups`, such as "300 .xyz (unknown type)" or "100 in node_modules
 * (downloaded libraries)". A repository's own rule file (CIX-5: `.gitattributes`, `.nexgileignore`) is named as what
 * left the files out, and so is Oracle where its `wrap` encoded them (CIX-4) and Git LFS where it keeps them (RPO-11). The configuration of a platform that holds no rule
 * (CIX-7) has a phrase of its own. The rows of `leftOut.asText` (CIX-8: indexed as plain text only) are shown the same way,
 * under a sentence of their own (`asTextRows`). Extensions and folder names come from the repository: they are React text, never HTML.
 */
import type { CoverageLeftOutRow } from '@nexgile/platform-client'
import { METADATA_LABEL } from '@nexgile/shared/codebase-index/file-rules'
import { ATTRIBUTES_FILE, IGNORE_FILE, LFS_LABEL, WRAPPED_LABEL } from '@nexgile/shared/codebase-index/repository-rules'
import { formatNumber } from '../../format'

export interface LeftOutRow {
  reason: CoverageLeftOutRow['reason']
  /** An extension with its dot ('' for none), a folder's name or a rule file's; null for the rest of the reason. */
  label: string | null
  files: number
}

/** Rows shown before **Show all reasons**. */
export const LEFT_OUT_ROWS = 6

/** The phrase of a row: a string's key with its values (`count` picks the plural). */
export function leftOutPhrase(row: LeftOutRow): { key: string; values: Record<string, string | number> } {
  const values = { count: row.files, files: formatNumber(row.files), label: row.label ?? '' }
  return { key: keyOf(row), values }
}

function keyOf({ reason, label }: LeftOutRow): string {
  switch (reason) {
    case 'unknown_type':
      if (label === null) return 'specs.leftOut.otherTypes'
      return label === '' ? 'specs.leftOut.noExtension' : 'specs.leftOut.unknownType'
    case 'dependency':
      if (label === ATTRIBUTES_FILE) return 'specs.leftOut.dependencyBy'
      return label ? 'specs.leftOut.dependencyIn' : 'specs.leftOut.dependency'
    case 'generated':
      if (label === ATTRIBUTES_FILE) return 'specs.leftOut.generatedBy'
      if (label === WRAPPED_LABEL) return 'specs.leftOut.encoded'
      return label ? 'specs.leftOut.generatedIn' : 'specs.leftOut.generated'
    case 'setting':
      return label ? 'specs.leftOut.settingIn' : 'specs.leftOut.setting'
    case 'ignored':
      if (label === IGNORE_FILE) return 'specs.leftOut.ignoredBy'
      if (label === METADATA_LABEL) return 'specs.leftOut.metadata'
      return label ? 'specs.leftOut.ignoredIn' : 'specs.leftOut.ignored'
    case 'binary':
      return 'specs.leftOut.binary'
    case 'lock_file':
      return 'specs.leftOut.lockFile'
    case 'too_large':
      return label === LFS_LABEL ? 'specs.leftOut.lfs' : 'specs.leftOut.tooLarge'
    case 'over_limit':
      return 'specs.leftOut.overLimit'
    case 'project_document':
      return 'specs.leftOut.projectDocument'
    case 'tests':
      return 'specs.leftOut.tests'
    case 'as_text':
      return 'specs.leftOut.asTextType'
  }
}

/** The rows of `leftOut.asText`: files that are in the index as plain text only, by their type. */
export const asTextRows = (asText: ReadonlyArray<{ label: string; files: number }>): LeftOutRow[] => asText.map(r => ({ reason: 'as_text', ...r }))

/** The files of unknown type among what was left out. */
export const unknownFiles = (groups: readonly LeftOutRow[]): number => groups.reduce((n, g) => (g.reason === 'unknown_type' ? n + g.files : n), 0)

/** A row's identity in a list (a reason has at most one row for each label). */
export const leftOutKey = (row: Pick<LeftOutRow, 'reason' | 'label'>): string => `${row.reason}:${row.label === null ? '' : `=${row.label}`}`

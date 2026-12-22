/**
 * The words of what the code index left out (CIX-1), for the Design page's Code coverage panel and the workspaces' Code
 * index dialog: one phrase per row of `leftOut.groups`, such as "300 .xyz (unknown type)" or "100 in node_modules
 * (downloaded libraries)". Extensions and folder names come from the repository: they are React text, never HTML.
 */
import type { CoverageLeftOutReason } from '@nexgile/platform-client'
import { formatNumber } from '../../format'

export interface LeftOutRow {
  reason: CoverageLeftOutReason
  /** An extension with its dot ('' for none), or a folder's name; null for the rest of the reason. */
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
      return label ? 'specs.leftOut.dependencyIn' : 'specs.leftOut.dependency'
    case 'generated':
      return label ? 'specs.leftOut.generatedIn' : 'specs.leftOut.generated'
    case 'ignored':
      return label ? 'specs.leftOut.ignoredIn' : 'specs.leftOut.ignored'
    case 'binary':
      return 'specs.leftOut.binary'
    case 'lock_file':
      return 'specs.leftOut.lockFile'
    case 'too_large':
      return 'specs.leftOut.tooLarge'
    case 'over_limit':
      return 'specs.leftOut.overLimit'
    case 'project_document':
      return 'specs.leftOut.projectDocument'
  }
}

/** The files of unknown type among what was left out. */
export const unknownFiles = (groups: readonly LeftOutRow[]): number => groups.reduce((n, g) => (g.reason === 'unknown_type' ? n + g.files : n), 0)

/** A row's identity in a list (a reason has at most one row for each label). */
export const leftOutKey = (row: Pick<LeftOutRow, 'reason' | 'label'>): string => `${row.reason}:${row.label === null ? '' : `=${row.label}`}`

/**
 * What the compare view shows (SPC-06 step 6), without React: the same `hunks` of `specs.versions.compare` as rendered
 * blocks (removed blocks, then added blocks, each marked) and as side-by-side Markdown lines (`sideBySideRows` of the
 * shared line diff), the stats line, and moving between changes.
 */
import { sideBySideRows, type SideBySideRow } from '@nexgile/shared/artifacts/version-diff'
import type { VersionCompare, VersionCompareHunk } from '@nexgile/platform-client'

export type CompareMode = 'rendered' | 'lines'

/** One block of the rendered view: a removed block of `from`, an added block of `to`, or lines between them that both have. */
export interface MarkedBlock {
  change: 'removed' | 'added' | 'same'
  /** The block's Markdown without the blank lines after it. */
  text: string
  /** The line it starts on in its own text; of lines that both have, the one in `to`. */
  line: number
}

/**
 * The rendered view of a hunk: its removed blocks, then its added blocks, with the line each starts on. A list or a table is
 * one block: when both sides have lines of it, only the lines that differ are marked, each in its place among the others.
 */
export function markedBlocks(hunk: VersionCompareHunk): MarkedBlock[] {
  if (hunk.lines.some((line) => line.kind === 'same' && line.text.trim() !== '')) return markedLines(hunk)
  const side = (blocks: readonly string[], start: number, change: MarkedBlock['change']) => {
    const out: MarkedBlock[] = []
    let line = start
    for (const block of blocks) {
      const text = block.replace(/\n+$/, '')
      if (text.trim() !== '') out.push({ change, text, line })
      line += (block.match(/\n/g) ?? []).length
    }
    return out
  }
  return [...side(hunk.from.blocks, hunk.from.startLine, 'removed'), ...side(hunk.to.blocks, hunk.to.startLine, 'added')]
}

function markedLines(hunk: VersionCompareHunk): MarkedBlock[] {
  const out: MarkedBlock[] = []
  for (const line of hunk.lines) {
    const last = out.at(-1)
    if (last?.change === line.kind) last.text += `\n${line.text}`
    else out.push({ change: line.kind, text: line.text, line: (line.kind === 'removed' ? line.oldNo : line.newNo) ?? 0 })
  }
  return out.map((block) => ({ ...block, text: block.text.replace(/\n+$/, '') })).filter((block) => block.text.trim() !== '')
}

/** The side-by-side rows of a hunk (a removed line and an added one at the same place share a row). */
export function hunkRows(hunk: VersionCompareHunk): SideBySideRow[] {
  return sideBySideRows(hunk.lines)
}

/** Unchanged lines that the changed blocks may show between the marked ones before the lines side by side say it better. */
const REPEATED_LINES_MAX = 5

/**
 * The view a file's texts open in: the changed blocks as written, or the lines side by side where the file has long blocks of
 * lines (a runbook, a log): there the numbers of the lines help to find the changed one.
 */
export function openingMode(hunks: readonly VersionCompareHunk[]): CompareMode {
  return hunks.some((hunk) => hunkRows(hunk).filter((row) => row.kind === 'same' && row.left?.text.trim()).length > REPEATED_LINES_MAX) ? 'lines' : 'rendered'
}

/**
 * The stats line's key and values ("Lines added: 3. Removed: 1. Changed: 2. Places changed: 2."); none when equal. The
 * places are the ones Previous and Next change go through, not the blocks inside them.
 */
export function statsLine(compare: Pick<VersionCompare, 'stats' | 'hunks'>): { key: string; values: Record<string, number> } {
  const { addedLines, removedLines, changedLines } = compare.stats
  if (compare.hunks.length === 0) return { key: 'specs.versions.compare.same', values: {} }
  return { key: 'specs.versions.compare.stats', values: { added: addedLines, removed: removedLines, changed: changedLines, blocks: compare.hunks.length } }
}

/** The change after (`1`) or before (`-1`) `current` (-1 when none is chosen yet), staying within the changes. */
export function stepChange(current: number, count: number, direction: 1 | -1): number {
  if (count === 0) return -1
  if (current < 0) return direction === 1 ? 0 : count - 1
  return Math.min(count - 1, Math.max(0, current + direction))
}

/** The gutter and the words read out for a line or block: `+` added, `-` removed, nothing for an unchanged one. */
export function gutterOf(change: 'same' | 'added' | 'removed' | 'changed', side: 'left' | 'right'): { mark: string; labelKey: string | null } {
  if (change === 'added') return { mark: '+', labelKey: 'specs.versions.compare.added' }
  if (change === 'removed') return { mark: '-', labelKey: 'specs.versions.compare.removed' }
  if (change === 'changed') return side === 'left' ? { mark: '-', labelKey: 'specs.versions.compare.removed' } : { mark: '+', labelKey: 'specs.versions.compare.added' }
  return { mark: ' ', labelKey: null }
}

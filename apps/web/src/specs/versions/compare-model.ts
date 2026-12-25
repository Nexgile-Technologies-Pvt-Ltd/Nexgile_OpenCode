/**
 * What the compare view shows (SPC-06 step 6), without React: the same `hunks` of `specs.versions.compare` as rendered
 * blocks (removed blocks, then added blocks, each marked) and as side-by-side Markdown lines (`sideBySideRows` of the
 * shared line diff), the stats line, and moving between changes.
 */
import { sideBySideRows, type SideBySideRow } from '@nexgile/shared/artifacts/version-diff'
import type { VersionCompare, VersionCompareHunk } from '@nexgile/platform-client'
import { wordings } from '../components/ChangedWords'
import type { WordsPart } from '../sources/model'

export type CompareMode = 'rendered' | 'lines'

/** One block of the rendered view: a removed block of `from`, an added block of `to`, or lines between them that both have. */
export interface MarkedBlock {
  change: 'removed' | 'added' | 'same'
  /** The block's Markdown without the blank lines after it. */
  text: string
  /** The line it starts on in its own text; of lines that both have, the one in `to`. */
  line: number
  /** The text in pieces, with the words marked that the block it became, or was before, does not have. */
  parts?: readonly WordsPart[]
}

/** Two texts that have less than this share of their words in common are two texts, not one that was changed. */
const SAME_TEXT_SHARE = 0.5
/** Pairs of words compared for one place; the rest of a longer one shows without marks, so that the page opens at once. */
const WORD_PAIRS_MAX = 4_000_000

const wordsIn = (text: string): string[] => text.match(/\S+/g) ?? []

/** The share of the words of two texts that both have, wherever they stand. */
function sharedWords(a: readonly string[], b: readonly string[]): number {
  if (a.length + b.length === 0) return 0
  const left = new Map<string, number>()
  for (const word of a) left.set(word, (left.get(word) ?? 0) + 1)
  let both = 0
  for (const word of b) {
    const n = left.get(word) ?? 0
    if (n > 0) both++
    left.set(word, n - 1)
  }
  return (2 * both) / (a.length + b.length)
}

/**
 * In a paragraph of ten lines one word differs, and nobody finds it: for each removed text the added one that it became,
 * later than the one before it, and in both the words that the other does not have. By the place of the text in its list;
 * a text that has no counterpart is left out, as all of it is new or gone.
 */
export function wordMarks(removed: readonly string[], added: readonly string[]): { removed: ReadonlyMap<number, readonly WordsPart[]>; added: ReadonlyMap<number, readonly WordsPart[]> } {
  const out = { removed: new Map<number, readonly WordsPart[]>(), added: new Map<number, readonly WordsPart[]>() }
  const [was, now] = [removed.map(wordsIn), added.map(wordsIn)]
  let next = 0
  let budget = WORD_PAIRS_MAX
  was.forEach((words, i) => {
    let best = -1
    let share = SAME_TEXT_SHARE
    for (let j = next; j < now.length && budget > 0; j++) {
      budget -= words.length + now[j]!.length
      const both = sharedWords(words, now[j]!)
      if (both > share || (best < 0 && both === share)) [best, share] = [j, both]
    }
    if (best < 0 || (budget -= words.length * now[best]!.length) < 0) return
    next = best + 1
    const marked = wordings(removed[i]!, added[best]!)
    out.removed.set(i, marked.before)
    out.added.set(best, marked.after)
  })
  return out
}

/**
 * The rendered view of a hunk: its removed blocks, then its added blocks, with the line each starts on. A list or a table is
 * one block: when both sides have lines of it, only the lines that differ are marked, each in its place among the others.
 */
export function markedBlocks(hunk: VersionCompareHunk): MarkedBlock[] {
  const blocks = blocksOf(hunk)
  const texts = (change: MarkedBlock['change']) => blocks.filter((block) => block.change === change).map((block) => block.text)
  const marks = wordMarks(texts('removed'), texts('added'))
  const seen = { removed: 0, added: 0 }
  return blocks.map((block) => {
    const parts = block.change === 'same' ? undefined : marks[block.change].get(seen[block.change]++)
    return parts ? { ...block, parts } : block
  })
}

function blocksOf(hunk: VersionCompareHunk): MarkedBlock[] {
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

/** The marked words of a hunk's lines, by the number of the line: of the older text on the left, of the newer on the right. */
export function lineMarks(hunk: VersionCompareHunk): { left: ReadonlyMap<number, readonly WordsPart[]>; right: ReadonlyMap<number, readonly WordsPart[]> } {
  const removed = hunk.lines.filter((line) => line.kind === 'removed')
  const added = hunk.lines.filter((line) => line.kind === 'added')
  const marks = wordMarks(removed.map((line) => line.text), added.map((line) => line.text))
  return {
    left: new Map([...marks.removed].map(([i, parts]) => [removed[i]!.oldNo ?? 0, parts])),
    right: new Map([...marks.added].map(([i, parts]) => [added[i]!.newNo ?? 0, parts])),
  }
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

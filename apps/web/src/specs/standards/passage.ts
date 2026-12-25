/** Where a passage that a check quoted from a design's Markdown stands in the design as the page shows it (DSI-2). */
import { findQuoteInDoc } from '@nexgile/spec-editor/collab/adapter'
import { isTableDelimiterRow } from '@nexgile/spec-editor/lines'
import { splitTableRow } from '@nexgile/spec-editor/tables'

type Doc = Parameters<typeof findQuoteInDoc>[0]

const BLOCK_MARK = /^\s*(?:[-*+]|\d+[.)]|#{1,6}|>)\s+/

/** Rows of a table as the page's text has them: each cell on a line of its own. Null without a pipe. */
function cellLines(rows: string): string | null {
  if (!/(?<!\\)\|/.test(rows)) return null
  return rows
    .split('\n')
    .filter((row) => row.trim() !== '' && !isTableDelimiterRow(row))
    .flatMap((row) => splitTableRow(row).map((cell) => cell.trim().replaceAll('\\|', '|')))
    .join('\n')
}

/** The range of `passage`; null when its words are not there exactly once. */
export function passageRange(doc: Doc, passage: string): { from: number; to: number } | null {
  // the words as the page shows them: the check quotes the design's Markdown
  const shown = passage.replace(/\*\*|__|`/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
  const lines = shown.split('\n')
  for (const form of new Set([passage, shown, cellLines(shown), ...lines, ...lines.map(cellLines)])) {
    const exact = form?.replace(BLOCK_MARK, '').trim() ?? ''
    if (exact.length < 3) continue
    const found = findQuoteInDoc(doc, { exact, prefix: '', suffix: '' })
    if (found.count === 1 && found.from !== undefined && found.to !== undefined) return { from: found.from, to: found.to }
  }
  return null
}

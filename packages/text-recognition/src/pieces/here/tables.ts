/** The cells of a table from the lines of text in it: lines beside each other are a row, and lines under each other a column. */
import type { Line } from './lines.ts'
import { heightOf, middleOf } from './shapes.ts'

export function rowsOf(lines: readonly Line[]): string[][] {
  if (lines.length === 0) return []
  const size = middleOf(lines.map(({ cut }) => cut.h))
  const rows: Line[][] = []
  for (const line of [...lines].sort((a, b) => a.cut.y - b.cut.y)) {
    const row = rows.at(-1)
    if (row && line.cut.y - row.reduce((sum, { cut }) => sum + cut.y, 0) / row.length < size * 0.62) row.push(line)
    else rows.push([line])
  }
  // where no line of any row stands, one column ends and the next one begins
  const spans: Array<[number, number]> = []
  for (const line of [...lines].filter((one) => heightOf(one) < size * 2.2).sort((a, b) => a.left - b.left)) {
    const last = spans.at(-1)
    if (last && line.left < last[1] - size * 0.2) last[1] = Math.max(last[1], line.right)
    else spans.push([line.left, line.right])
  }
  return rows.map((row) => {
    const cells = spans.map((): string[] => [])
    for (const line of row.sort((a, b) => a.left - b.left)) {
      const at = spans.findIndex(([from, to]) => line.cut.x >= from && line.cut.x <= to)
      cells[at < 0 ? spans.length - 1 : at]!.push(line.text)
    }
    return cells.map((cell) => cell.join(' '))
  })
}

/** The text of a document as its reader has written it, taken apart for a page: tables become tables, and all the rest stays the lines that an agent gets. */

export type Shown = { kind: 'text'; text: string } | { kind: 'table'; /** Null: the table has none. */ head: string[] | null; rows: string[][] }

/** Below the first line of a table in Markdown: `| --- | :-: |`. */
const isRule = (line: string): boolean => line.length < 2_000 && line.includes('|') && /^\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?$/.test(line.trim())
/** `Austria | 500 EUR`, `| 500 EUR` with nothing in its first column, and `| Austria | 500 EUR |` as Markdown writes it. */
const isInBars = (line: string): boolean => /^\|.*[^\\]\|$/.test(line.trim())
const isRow = (line: string): boolean => /(^| )\|( |$)/.test(line) || isInBars(line) || isRule(line)
/** A page with more columns than this shows none of them. */
const MOST_COLUMNS = 50

const cellsOf = (line: string, hasBars: boolean): string[] => {
  const cells = line.trim().split(/(?<!\\)\|/).map((cell) => cell.replaceAll('\\|', '|').trim())
  return hasBars ? cells.slice(1, -1) : cells
}
/** The values of a chart (`saidOf` of the Runtime) have no line that says what they are. */
const OF_CHART = /\| .*\[read from a picture\]$/
const tableOf = (all: string[][], hasHead = true): Shown => {
  const [head, rows] = hasHead ? [all[0] ?? [], all.slice(1)] : [null, all]
  const columns = Math.max(head?.length ?? 0, ...rows.map((row) => row.length))
  const filled = (row: string[]): string[] => [...row, ...Array.from({ length: columns - row.length }, () => '')]
  return { kind: 'table', head: head && filled(head), rows: rows.map(filled) }
}

/** `isRows`: the file is a table itself, so each line is a row of it, as in a CSV file. */
export function shownIn(text: string, isRows = false): Shown[] {
  const lines = text.split('\n')
  if (isRows) {
    const rows = separated(text)
    return rows && rows.length > 1 && rows[0]!.length > 1 && rows[0]!.length <= MOST_COLUMNS ? [tableOf(rows)] : [{ kind: 'text', text }]
  }
  const all: Shown[] = []
  let words: string[] = []
  const flush = (): void => {
    if (words.some((line) => line.trim() !== '')) all.push({ kind: 'text', text: words.join('\n').replace(/^\n+|\n+$/g, '') })
    words = []
  }
  for (let at = 0; at < lines.length; ) {
    let end = at
    while (end < lines.length && isRow(lines[end]!)) end++
    const block = lines.slice(at, end)
    const rows = block.filter((line) => !isRule(line))
    const hasBars = rows.every(isInBars)
    const cells = rows.map((line) => cellsOf(line, hasBars))
    // one line with a bar in it is a sentence
    if (rows.length < 2 || cells[0]!.length < 2 || cells[0]!.length > MOST_COLUMNS) {
      words.push(...lines.slice(at, Math.max(end, at + 1)))
      at = Math.max(end, at + 1)
      continue
    }
    flush()
    all.push(tableOf(cells, !OF_CHART.test(rows[0]!)))
    at = end
  }
  flush()
  return all
}

/** The rows of a file whose cells stand between commas, semicolons or tabs. Null: nobody knows which of them. */
function separated(text: string): string[][] | null {
  const first = text.split('\n', 1)[0]!
  const [sign, count] = [',', ';', '\t'].map((one) => [one, first.split(one).length - 1] as const).toSorted((a, b) => b[1] - a[1])[0]!
  if (count === 0) return null
  const rows: string[][] = [[]]
  let [cell, isQuoted] = ['', false]
  for (let at = 0; at <= text.length; at++) {
    const letter = text[at] ?? '\n'
    // a cell in quotes has everything in it, also line breaks, and two of them stand for one
    if (letter === '"' && (isQuoted || cell.trim() === '')) {
      if (isQuoted && text[at + 1] === '"') cell += text[at++]
      else isQuoted = !isQuoted
    } else if (at < text.length && (isQuoted || (letter !== sign && letter !== '\n'))) cell += letter
    else {
      rows.at(-1)!.push(cell.trim())
      cell = ''
      if (letter === '\n') rows.push([])
    }
  }
  return rows.filter((row) => row.some((one) => one !== ''))
}

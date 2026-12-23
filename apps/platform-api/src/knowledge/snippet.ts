/**
 * The words of a hit: a passage has up to 4,000 characters, and a hit shows some hundred of them.
 *
 * SRC-14 (#917): a passage that is a table holds some dozen rows, and the one that a person or an agent asked for can be the
 * last. So a hit in a table shows its heading row and the rows that hold the most words of the question, not the first rows. Where the
 * heading row alone is too long for that, each value of the row comes after its own heading.
 */
import { readQuestion } from '../text-search/words.ts'
import { tableStart } from './chunker.ts'

/** `text` cut to at most `max` characters, at a space when there is one near the end, with an ellipsis. */
export function cutSnippet(text: string, max: number): string {
  const flat = text.trim()
  if (flat.length <= max) return flat
  if (max <= 1) return flat.slice(0, Math.max(0, max))
  const room = flat.slice(0, max - 1)
  const space = room.lastIndexOf(' ')
  return `${space > room.length * 0.6 ? room.slice(0, space) : room}…`
}

const wordsIn = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []

/** How many words of a question a text holds. A long word also counts with another ending, as the search takes it: "limits", "limit". */
function counterOf(question: string): (text: string) => number {
  const { words, runs } = readQuestion(question).marks
  const wanted = [...new Set(words.flatMap(wordsIn))]
  return (text) => {
    const held = new Set(wordsIn(text))
    const holds = (word: string) => held.has(word) || (word.length >= 5 && [...held].some((other) => other.startsWith(word.slice(0, -2))))
    return wanted.filter(holds).length + runs.filter((run) => text.includes(run)).length
  }
}

/** The cells of a table's row; `\|` is a character of a cell. */
const cellsOf = (row: string): string[] =>
  row
    .trim()
    .replace(/^\||(?<!\\)\|$/g, '')
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim())

/** The passage `text` in at most `max` characters, for somebody who asked `question`. */
export function snippetOf(text: string, max: number, question: string): string {
  const cut = cutSnippet(text, max)
  const lines = text.trim().split('\n')
  const start = tableStart(lines)
  if (text.trim().length <= max || start === -1) return cut
  const after = lines.slice(start + 2)
  const end = after.findIndex((line) => !line.includes('|'))
  const rows = end === -1 ? after : after.slice(0, end)
  const count = counterOf(question)
  const held = rows.map(count)
  const most = Math.max(0, ...held)
  const best = held.indexOf(most)
  // What is shown anyway answers as well as any row: the text before the table, or a row near its start
  if (most === 0 || count(lines.slice(0, start).join('\n')) >= most) return cut
  if (lines.slice(0, start + 3 + best).join('\n').length < max) return cut

  const shown = lines.slice(start, start + 2)
  // room for the row, and for an ellipsis on a line of its own before and after it
  if ([...shown, rows[best]!].join('\n').length + 4 > max) {
    const headings = cellsOf(shown[0]!)
    return cutSnippet(cellsOf(rows[best]!).flatMap((cell, i) => (cell ? [`${headings[i] ?? ''}: ${cell}`] : [])).join('; '), max)
  }
  let last = -1
  for (const [i, row] of rows.entries()) {
    if (held[i] !== most) continue
    const next = [...(i > last + 1 ? ['…'] : []), row]
    if ([...shown, ...next].join('\n').length + 2 > max) break
    shown.push(...next)
    last = i
  }
  if (last < rows.length - 1) shown.push('…')
  return shown.join('\n')
}

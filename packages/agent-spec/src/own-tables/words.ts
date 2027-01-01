/** What is told about a file with tables: why it gives none, and what somebody should know about how it was read. Studio has these sentences in its own texts. */
import type { OddCell, TableNote, TableProblem } from './read.ts'

const count = (number: number): string => number.toLocaleString('en-US')
const quoted = (text: string): string => `"${text}"`
/** "3 values", with the word in its form for one and for several. */
const several = (number: number, one: string, more: string): string => `${count(number)} ${number === 1 ? one : more}`
const OTHERS: Readonly<Record<OddCell['others'], string>> = { whole: 'whole numbers', decimal: 'numbers', date: 'days', time: 'times', boolean: 'yes or no' }
const placeOf = ({ line, letter }: { line: number; letter: string }): string => `line ${count(line)}, column ${letter}`
const cellAt = ({ line, letter, heading }: OddCell): string => (letter === null ? `line ${count(line)}, ${quoted(heading ?? '')}` : `${placeOf({ line, letter })}${heading === null ? '' : ` (${heading})`}`)
const oddCells = (cells: readonly OddCell[], all: number): string =>
  `${cells.map((cell) => `${quoted(cell.shown)} in ${cellAt(cell)}`).join(', ')}${all > cells.length ? `, and ${several(all - cells.length, 'other', 'others')}` : ''}`

export function problemWords(problem: TableProblem): string {
  switch (problem.code) {
    case 'empty': return 'There is no table in it: it needs a line with the names of the columns, and at least one row below it.'
    case 'too_many_rows': return `It has more than ${count(problem.most)} rows. Split it, or connect the database that it comes from.`
    case 'too_many_columns': return `It has more than ${count(problem.most)} columns. Take out those that nobody asks about.`
    case 'broken_line': return `Line ${count(problem.line)} has ${several(problem.cells, 'value', 'values')}, and there are ${several(problem.columns, 'column', 'columns')}. Mostly a value has the sign in it that stands between the columns, and no quotation marks around it. Nothing of the file was taken.`
    case 'long_text': return `The text in ${placeOf(problem)} has more than ${count(problem.most)} characters. Mostly a quotation mark was opened there and never closed. Nothing of the file was taken.`
    case 'not_calculated': return `The formula in ${placeOf(problem)} has no result in the file. Open it in Excel, save it, and add it again. Nothing of the file was taken.`
    case 'odd': return `The others in the column are ${OTHERS[problem.cells[0]!.others]}, and this is not one: ${oddCells(problem.cells, problem.count)}. Nothing of the file was taken.`
    case 'broken_json': return `Line ${count(problem.line)} is no complete JSON: character ${count(problem.column)} of it does not fit. Nothing of the file was taken.`
    case 'too_deep': return `Line ${count(problem.line)} has more than ${count(problem.most)} levels inside of each other. Nothing of the file was taken.`
    case 'no_list': return 'There is no table in it: it needs a list of objects, or one object on each line.'
  }
}

export function noteWords(note: TableNote): string {
  switch (note.code) {
    case 'odd': return `A column holds texts, because not all of its values are ${OTHERS[note.cells[0]!.others]}: ${oddCells(note.cells, note.count)}. So nobody can add it up or compare it by size.`
    case 'guessed_point': return `${quoted(note.written)} in the column ${quoted(note.heading)} was read as ${note.read}. The file does not say whether its comma stands before the decimals.`
    case 'guessed_order': return `${quoted(note.written)} in the column ${quoted(note.heading)} was read as ${note.read}. The file does not say whether the day or the month comes first.`
    case 'errors': return `${several(note.count, 'cell holds an error', 'cells hold errors')} of the program, such as ${note.error} in ${placeOf(note)}. ${note.count === 1 ? 'It counts' : 'They count'} as empty.`
    case 'mixed_units': return `The column ${quoted(note.heading)} has amounts in ${note.units.join(' and ')}. Do not add them up.`
    case 'no_headings': return 'There is no line with the names of the columns, so they are called by their letters.'
    case 'total_left_out': return `Line ${count(note.line)} is a sum (${quoted(note.text)}) and was left out, so that nothing is counted twice.`
    case 'words_left_out': return note.from === note.to ? `Line ${count(note.from)} below the table holds words, and is no row of it.` : `Lines ${count(note.from)} to ${count(note.to)} below the table hold words, and are no rows of it.`
    case 'long_left_out': return `${note.headings.map(quoted).join(', ')} ${note.headings.length === 1 ? 'holds a text' : 'hold texts'} of more than ${count(note.most)} characters, and ${note.headings.length === 1 ? 'was' : 'were'} left out.`
  }
}

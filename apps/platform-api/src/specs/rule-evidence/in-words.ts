/**
 * CIX-8: evidence from a file of rules. An agent reads a process or a decision table in words
 * (`read_code_file_as_rules`), and so it copies a line of those as its quote: a row of a table, a condition of a
 * process, a computed column of a load or a report (CIX-10). `inWords` says whether such a line comes from the lines of the
 * file that the evidence names. What is kept are the file's own lines, as for all other code; those of a platform's export
 * are its words (DBR-9).
 */
import { readRules, type RulesText } from '@nexgile/shared/codebase-index/readers'
import { CODE_PLACES_MAX, codeFinder, type CodeRange } from '@nexgile/spec-model/code-evidence'

/** A file's rules in words; null for a file that has none, or that cannot be read as what it is. */
export function rulesInWords(path: string, text: string): RulesText | null {
  const read = readRules(path, text)
  return read && 'rules' in read ? read.rules : null
}

/** What the tool writes before each line: `41-52 rule: `. */
const PLACE = /^\s*\d{1,7}(?:-\d{1,7})?(?: rule)?: /
/** A cell of a table writes the sign between two of them with a backslash before it. */
const plain = (line: string): string => line.replaceAll('\\|', '|')

/** The lines of the file whose words in `rules` hold `quote`, first to last; [] when none do. */
export function placesInWords(rules: RulesText, quote: string): CodeRange[] {
  const words = quote.split(/\r\n|\r|\n/).map((line) => plain(line.replace(PLACE, '')))
  return codeFinder(rules.lines.map((line) => plain(line.text)))(words.join('\n'), CODE_PLACES_MAX).map(({ from, to }) => {
    const said = rules.lines.slice(from - 1, to)
    return { from: Math.min(...said.map((l) => l.from)), to: Math.max(...said.map((l) => l.to)) }
  })
}

export const overlaps = (a: CodeRange, b: CodeRange): boolean => a.from <= b.to && b.from <= a.to

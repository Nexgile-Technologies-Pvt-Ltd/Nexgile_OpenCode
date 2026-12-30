/** The list of the files of an area as a file with commas (CSV): for a program, or for a person in their language, as the reports of the use have it (../usage/csv.ts). */
import { type CsvLanguage, csvRow, separatorFor } from '../usage/csv.ts'

/** One file, as the list shows it. Every word of it can come from outside. */
export interface FileLine {
  id: string
  name: string | null
  type: string
  size: number
  /** What the case is called. Null: it has none, or nobody can read it any more. */
  case: string | null
  run: string | null
  package: string | null
  workflow: string | null
  origin: 'came' | 'written'
  /** A person, a program, a system, an agent or a step. */
  who: string | null
  addedAt: Date
  kept: { why: 'day'; at: Date } | { why: 'hold' | 'open' | 'base' | 'always' | 'deleting' }
  /** The kinds of personal data that the checks of the content found in it, such as `iban`. */
  personal: readonly string[]
  sameElsewhere: number
}

interface Words {
  origin: Record<FileLine['origin'], string>
  why: Record<Exclude<FileLine['kept']['why'], 'day'>, string>
}
const WORDS: Record<CsvLanguage, Words> = {
  en: {
    origin: { came: 'Came in', written: 'Written here' },
    why: { hold: 'Until the hold ends', open: 'The case is not over', base: 'In a knowledge base', always: 'As long as its record', deleting: 'Being deleted' },
  },
  de: {
    origin: { came: 'Hereingekommen', written: 'Hier geschrieben' },
    why: { hold: 'Bis die Sperre endet', open: 'Der Fall ist nicht vorbei', base: 'In einer Wissensbasis', always: 'So lange wie das Protokoll', deleting: 'Wird gelöscht' },
  },
}

interface Column {
  /** For a program. It never changes. */
  id: string
  en: string
  de: string
  cell(line: FileLine, form: Form): string | number
}
interface Form {
  /** Null: for a program. */
  words: Words | null
  time(at: Date): string
}

const COLUMNS: readonly Column[] = [
  { id: 'file', en: 'Number', de: 'Nummer', cell: ({ id }) => id },
  { id: 'name', en: 'Name', de: 'Name', cell: ({ name }) => name ?? '' },
  { id: 'type', en: 'Kind', de: 'Art', cell: ({ type }) => type },
  { id: 'bytes', en: 'Size in bytes', de: 'Größe in Bytes', cell: ({ size }) => size },
  { id: 'case', en: 'Case', de: 'Fall', cell: (line) => line.case ?? '' },
  { id: 'run', en: 'Run', de: 'Lauf', cell: ({ run }) => run ?? '' },
  { id: 'package', en: 'Package', de: 'Paket', cell: (line) => line.package ?? '' },
  { id: 'workflow', en: 'Workflow', de: 'Workflow', cell: ({ workflow }) => workflow ?? '' },
  { id: 'origin', en: 'Came in or written', de: 'Hereingekommen oder geschrieben', cell: ({ origin }, { words }) => (words ? words.origin[origin] : origin) },
  { id: 'who', en: 'Who', de: 'Wer', cell: ({ who }) => who ?? '' },
  { id: 'added_at', en: 'Since', de: 'Seit', cell: ({ addedAt }, { time }) => time(addedAt) },
  { id: 'kept_until', en: 'Kept until', de: 'Bleibt bis', cell: ({ kept }, { words, time }) => (kept.why === 'day' ? time(kept.at) : words ? words.why[kept.why] : '') },
  // a person reads it in the column before
  { id: 'kept_why', en: '', de: '', cell: ({ kept }) => kept.why },
  { id: 'personal_data', en: 'Personal data found in it', de: 'Darin gefundene persönliche Daten', cell: ({ personal }) => personal.join(' ') },
  { id: 'same_in_other_cases', en: 'Other cases with the same file', de: 'Andere Fälle mit derselben Datei', cell: ({ sameElsewhere }) => sameElsewhere },
]
export const FILE_COLUMNS: readonly string[] = COLUMNS.map(({ id }) => id)

/** The heading and the lines. `language` null: for a program, with times in UTC. A person reads those of the area. */
export function filesCsv(language: CsvLanguage | null, timeZone: string, separator = separatorFor(language)): { head: string; line(file: FileLine): string } {
  const columns = language === null ? COLUMNS : COLUMNS.filter((column) => column[language] !== '')
  // a spreadsheet takes `2026-12-28 14:05` for a time in every country
  const parts = new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  const form: Form = { words: language && WORDS[language], time: (at) => (language === null ? at.toISOString() : parts.format(at)) }
  return {
    // without this mark, Excel takes the letters of a file for those of its own country
    head: `${language === null ? '' : '\ufeff'}${csvRow(columns.map((column) => (language === null ? column.id : column[language])), separator)}`,
    line: (file) => csvRow(columns.map(({ cell }) => cell(file, form)), separator),
  }
}

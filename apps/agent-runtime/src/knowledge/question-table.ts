/**
 * Known questions of a knowledge base as a table (KBS-5): somebody brings the ones that they have in a spreadsheet, takes them out again, and
 * saves what a measurement has found, so that each number can be counted again by hand. docs/agents/knowledge-bases.md is the page. Pure.
 */
import { AMONG, type GivenQuestion, type MeasuredQuestion, type MeasurementView, type QuestionView } from '@nexgile/agent-runtime/knowledge-bases'
import type { OtherSettings } from '@nexgile/agent-runtime/store'
import type { CsvSeparator } from '@nexgile/agent-runtime/usage'
import { writeRows } from '@nexgile/agent-spec/file-templates'
import { readPastFile } from '@nexgile/agent-spec/make-tests'

export const TABLE_LANGUAGES = ['en', 'de'] as const
export type TableLanguage = (typeof TABLE_LANGUAGES)[number]
/** A question has a row for each place in which its answer stands. */
export const MOST_ROWS = 5_000

/** What the head of a column can say. The first one of each language is the one that we write. */
const COLUMNS = {
  question: { en: ['question', 'known question', 'query'], de: ['frage', 'bekannte frage'] },
  document: { en: ['document', 'file', 'source'], de: ['dokument', 'datei', 'quelle'] },
  text: { en: ['text', 'passage', 'answer'], de: ['textstelle', 'stelle', 'antwort'] },
  is: { en: ['right or wrong'], de: ['richtig oder falsch'] },
} as const
type Column = keyof typeof COLUMNS
const RIGHT = { en: 'right', de: 'richtig' }
const WRONG = { en: 'wrong', de: 'falsch' }

export interface RowProblem {
  /** Of the file, from 1. The head is one, too. */
  line: number
  why: 'broken' | 'not_right_or_wrong' | 'no_question' | 'too_long' | 'no_words' | 'no_document' | 'no_text' | 'too_many'
  /** The document that the row names. */
  document: string | null
}

export interface QuestionTable {
  /** One for each row that can be read. */
  given: GivenQuestion[]
  /** Of each of them. */
  lines: number[]
  problems: RowProblem[]
}

const plain = (text: string): string => text.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()
/** We write a sign in front of a text that a spreadsheet would calculate. Whoever brings the table again means the text. */
const asMeant = (text: string): string => text.replace(/^'(?=[=+\-@])/, '').trim()

/** CSV with any separator and in any usual set of characters, or JSON with the same names. A sentence: it is no such table. */
export function readQuestionTable(bytes: Uint8Array): QuestionTable | string {
  const read = readPastFile(bytes)
  if (read.file === null) return read.message
  const { columns, rows, unusable } = read.file
  const heads = columns.map(plain)
  const places = Object.fromEntries(Object.entries(COLUMNS).map(([name, { en, de }]) => [name, heads.findIndex((head) => [...en, ...de].includes(head as never))])) as Record<Column, number>
  if (places.question < 0) return 'The first line of the table has to name its columns, and none of them is called "question". The others are "document", "text" and "right or wrong", and they can be left out.'
  if (rows.length > MOST_ROWS) return `The table has more than ${MOST_ROWS.toLocaleString('en-US')} rows. Bring it in several parts.`
  const table: QuestionTable = { given: [], lines: [], problems: unusable.map(({ place }) => ({ line: place, why: 'broken', document: null })) }
  for (const { place, cells } of rows) {
    const [question, document, text, is] = (['question', 'document', 'text', 'is'] as const).map((name) => {
      const cell = places[name] < 0 ? null : cells[places[name]]
      return cell === null || cell === undefined ? '' : asMeant(typeof cell === 'string' ? cell : JSON.stringify(cell))
    }) as [string, string, string, string]
    // a line without anything is the end that a spreadsheet has saved along
    if (question === '' && document === '' && text === '') continue
    const isWrong = [WRONG.en, WRONG.de].includes(plain(is))
    if (!isWrong && ![RIGHT.en, RIGHT.de, ''].includes(plain(is))) table.problems.push({ line: place, why: 'not_right_or_wrong', document: document || null })
    else if (document === '' && text !== '') table.problems.push({ line: place, why: 'no_document', document: null })
    else {
      table.given.push({ question, right: document === '' ? [] : [{ document, text: text || null, ...(isWrong && { isWrong }) }] })
      table.lines.push(place)
    }
  }
  return table
}

/** Each question with its places. What this person may not read has no text. */
export function questionTable(questions: readonly QuestionView[], language: TableLanguage, separator?: CsvSeparator): Uint8Array {
  const rows = questions.flatMap(({ question, marks }) =>
    marks.length === 0 ? [{ question, document: '', text: '', is: '' }] : marks.map(({ name, passage, isRight }) => ({ question, document: name, text: passage ?? '', is: (isRight ? RIGHT : WRONG)[language] })),
  )
  return csv(rows, (['question', 'document', 'text', 'is'] as const).map((field) => ({ field, heading: capital(COLUMNS[field][language][0]) })), language, separator)
}

const HEADS = {
  en: { question: 'Question', right: 'Right documents', settings: 'Settings', counts: 'Counts', why: 'Why it does not count', place: 'Place of the right part', among: `Among the first ${AMONG}`, wrong: 'Place of a wrong part', lacks: 'What was missing', ms: 'Milliseconds', found: 'Found' },
  de: { question: 'Frage', right: 'Richtige Dokumente', settings: 'Einstellungen', counts: 'Zählt', why: 'Warum sie nicht zählt', place: 'Platz der richtigen Stelle', among: `Unter den ersten ${AMONG}`, wrong: 'Platz einer falschen Stelle', lacks: 'Was fehlte', ms: 'Millisekunden', found: 'Gefunden' },
} as const
const SAID = {
  en: { yes: 'yes', no: 'no', own: 'as the knowledge base', gone: 'its document is not in this version', text_gone: 'its text is not in this version', not_marked: 'nobody has marked a right part', deleted: '(deleted)', part: 'part' },
  de: { yes: 'ja', no: 'nein', own: 'wie die Wissensbasis', gone: 'ihr Dokument ist nicht in dieser Version', text_gone: 'ihr Text ist nicht in dieser Version', not_marked: 'niemand hat eine richtige Stelle markiert', deleted: '(gelöscht)', part: 'Stelle' },
} as const

/** `meaning=0.7, limit=5`, by the names that the settings have for programs. */
export const settingsText = (tries: OtherSettings): string => Object.entries(tries).map(([name, value]) => `${name}=${typeof value === 'object' ? JSON.stringify(value) : value}`).join(', ')

/** A row for each question in each of the settings. Whoever counts them gets the numbers of the page. */
export function measuredTable({ ways }: Pick<MeasurementView, 'ways'>, questions: readonly MeasuredQuestion[], language: TableLanguage, separator?: CsvSeparator): Uint8Array {
  const said = SAID[language]
  const heads = HEADS[language]
  const yes = (is: boolean): string => (is ? said.yes : said.no)
  const rows = questions.flatMap(({ question, right, ways: found }) =>
    ways.flatMap(({ tries }, way) => {
      const one = found[way]
      if (!one) return []
      return [{
        question, right: right.map(({ name }) => name).join('; '), settings: tries === null ? said.own : settingsText(tries), counts: yes(one.why === null), why: one.why === null ? '' : said[one.why],
        place: one.place === null ? '' : String(one.place), among: yes(one.place !== null && one.place <= AMONG), wrong: one.wrongPlace === null ? '' : String(one.wrongPlace), lacks: one.lacks ?? '', ms: String(one.ms),
        ...Object.fromEntries(one.found.map(({ name, part, score, is }, at) => [`found${at + 1}`, `${name ?? said.deleted}, ${said.part} ${part}, ${score}${is === null ? '' : `, ${(is === 'right' ? RIGHT : WRONG)[language]}`}`])),
      }]
    }),
  )
  const { found: head, ...others } = heads
  return csv(rows, [
    ...Object.entries(others).map(([field, heading]) => ({ field, heading })),
    ...Array.from({ length: AMONG }, (_, at) => ({ field: `found${at + 1}`, heading: `${head} ${at + 1}` })),
  ], language, separator)
}

const capital = (word: string): string => word[0]!.toUpperCase() + word.slice(1)
function csv(rows: Array<Record<string, string>>, fields: ReadonlyArray<{ field: string; heading: string }>, language: TableLanguage, separator?: CsvSeparator): Uint8Array {
  const written = writeRows('csv', { name: '', rows, fields: fields.map((one) => ({ ...one, type: { kind: 'text' } })) }, { language, timeZone: 'UTC', ...(separator && { between: separator === 'comma' ? ',' : ';' }) })
  if (!written.ok) throw new Error(written.message)
  return written.bytes
}

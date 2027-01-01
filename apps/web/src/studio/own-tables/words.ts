/** What the page says about a file with tables (DAT-6): why it gives none, and what somebody should know about how it was read. */
import type { TFunction } from 'i18next'
import type { OddCell, TableNote, TableProblem } from '@nexgile/agent-spec/own-tables'
import type { ColumnType } from '@nexgile/agent-spec/schema'
import { formatBytes, formatList, formatNumber } from '../../format'
import type { ColumnUse } from './take-in'
import { MOST_TABLE_BYTES, type WhyNoTableFile } from './use-table-file'

const number = (count: number) => ({ count, number: formatNumber(count) })
export const rowsWords = (t: TFunction, count: number): string => t('studio.ownTables.rows', number(count))
export const columnsWords = (t: TFunction, count: number): string => t('studio.ownTables.columns.count', number(count))

/** Whole keys: the build gives the pages of Studio only the texts that their code names (build/locale-split.ts). */
export const KIND_KEYS: Readonly<Record<ColumnType, string>> = {
  text: 'studio.ownTables.kind.text', whole: 'studio.ownTables.kind.whole', decimal: 'studio.ownTables.kind.decimal', date: 'studio.ownTables.kind.date', time: 'studio.ownTables.kind.time', boolean: 'studio.ownTables.kind.boolean',
}
const OTHERS_KEYS: Readonly<Record<OddCell['others'], string>> = {
  whole: 'studio.ownTables.others.whole', decimal: 'studio.ownTables.others.decimal', date: 'studio.ownTables.others.date', time: 'studio.ownTables.others.time', boolean: 'studio.ownTables.others.boolean',
}
export const USE_KEYS: Readonly<Record<ColumnUse, string>> = { asked: 'studio.ownTables.use.asked', person: 'studio.ownTables.use.person', closed: 'studio.ownTables.use.closed' }
const WHY_KEYS: Readonly<Record<WhyNoTableFile, string>> = {
  kind: 'studio.ownTables.why.kind', too_large: 'studio.ownTables.why.too_large', empty: 'studio.ownTables.why.empty', gone: 'studio.ownTables.why.gone', password: 'studio.ownTables.why.password', too_much: 'studio.ownTables.why.too_much',
  damaged: 'studio.ownTables.why.damaged', not_loaded: 'crash.partNotLoaded',
}
export const whyWords = (t: TFunction, { name, why }: { name: string; why: WhyNoTableFile }): string => t(WHY_KEYS[why], { name, max: formatBytes(MOST_TABLE_BYTES) })

function cellsWords(t: TFunction, cells: readonly OddCell[], count: number): string {
  const said = cells.map(({ shown, line, letter, heading }) => t(letter === null ? 'studio.ownTables.cellIn' : heading === null ? 'studio.ownTables.cell' : 'studio.ownTables.cellOf', { shown, line: formatNumber(line), letter, heading }))
  return [...said, ...(count > cells.length ? [t('studio.ownTables.otherCells', number(count - cells.length))] : [])].join(', ')
}

export function problemWords(t: TFunction, problem: TableProblem): string {
  switch (problem.code) {
    case 'empty': return t('studio.ownTables.problem.empty')
    case 'too_many_rows': return t('studio.ownTables.problem.rows', { max: formatNumber(problem.most) })
    case 'too_many_columns': return t('studio.ownTables.problem.columns', { max: formatNumber(problem.most) })
    case 'broken_line': return t('studio.ownTables.problem.broken', { line: formatNumber(problem.line), cells: formatNumber(problem.cells), columns: formatNumber(problem.columns) })
    case 'long_text': return t('studio.ownTables.problem.long', { line: formatNumber(problem.line), letter: problem.letter, max: formatNumber(problem.most) })
    case 'not_calculated': return t('studio.ownTables.problem.notCalculated', { line: formatNumber(problem.line), letter: problem.letter })
    case 'odd': return t('studio.ownTables.problem.odd', { others: t(OTHERS_KEYS[problem.cells[0]!.others]), cells: cellsWords(t, problem.cells, problem.count) })
    case 'broken_json': return t('studio.ownTables.problem.brokenJson', { line: formatNumber(problem.line), column: formatNumber(problem.column) })
    case 'too_deep': return t('studio.ownTables.problem.deep', { line: formatNumber(problem.line), max: formatNumber(problem.most) })
    case 'no_list': return t('studio.ownTables.problem.noList')
  }
}

export function noteWords(t: TFunction, note: TableNote): string {
  switch (note.code) {
    case 'odd': return t('studio.ownTables.note.odd', { others: t(OTHERS_KEYS[note.cells[0]!.others]), cells: cellsWords(t, note.cells, note.count) })
    case 'guessed_point': return t('studio.ownTables.note.point', note)
    case 'guessed_order': return t('studio.ownTables.note.order', note)
    case 'errors': return t('studio.ownTables.note.errors', { ...number(note.count), error: note.error, line: formatNumber(note.line), letter: note.letter })
    case 'mixed_units': return t('studio.ownTables.note.units', { heading: note.heading, units: note.units.join(', ') })
    case 'no_headings': return t('studio.ownTables.note.noHeadings')
    case 'total_left_out': return t('studio.ownTables.note.total', { line: formatNumber(note.line), text: note.text })
    case 'words_left_out': return t(note.from === note.to ? 'studio.ownTables.note.wordsLine' : 'studio.ownTables.note.wordsLines', { line: formatNumber(note.from), last: formatNumber(note.to) })
    case 'long_left_out': return t('studio.ownTables.note.long', { count: note.headings.length, columns: formatList(note.headings.map((one) => `"${one}"`)), max: formatNumber(note.most) })
  }
}

/** What `1,234` is with each of the two signs before the decimals. */
export const readWith = (written: string, point: '.' | ','): string => (point === '.' ? written.replaceAll(',', '') : written.replaceAll('.', '').replace(',', '.'))

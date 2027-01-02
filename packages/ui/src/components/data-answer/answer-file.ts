/**
 * What the file of an answer has (docs/cloud/data-questions.md, "The answer as a file"). A file goes to people who have never seen the card, so what stands there beside the number goes along: the
 * time, whether somebody has checked it, and everything that changes how the number is read.
 */
import type { AnswerCard } from '@nexgile/shared/databases/answer'
import { moreRowsThan, noteInWords } from '@nexgile/shared/databases/answer-notes'
import { restsInWords } from '@nexgile/shared/databases/missing'
import type { ExportColumn, SheetOfWords } from '../markdown/table-export'
import { checkOf, isSafe, notTakenInWords, numberInWords, olderInWords, otherOf, periodInWords, unitBeside, untilInWords } from './answer-format'

type Translate = (key: string, values?: Record<string, unknown>) => string

/** Rows without a name are numbers of nobody knows what: an approved one is called what the company calls it. */
export function nameOfRows({ counted, checkedNumber, unit }: Pick<AnswerCard, 'counted' | 'checkedNumber'> & { unit: string | null }): string | null {
  const approved = counted?.find((one) => one.kind === 'number' && one.id === checkedNumber)?.title
  return approved === undefined ? unit : unit === null || approved.toLowerCase().includes(unit.toLowerCase()) ? approved : `${approved} (${unit})`
}

/** Keys of a label that a spreadsheet would change without a word: `007` becomes 7, and of `4711000000000000123` the last digits are gone. */
const KEY_TAKEN = /^(?:0\d+|\d{16,}|\d+e\d+)$/i

/** What the file has: each row of the chart, or the one number. A number with more digits than a program keeps stays a text. */
export function rowsForFile(card: Pick<AnswerCard, 'points' | 'look' | 'unit' | 'value' | 'period' | 'counted' | 'checkedNumber'>, { isForCsv = false }: { /** There a cell cannot say that it is a text. */ isForCsv?: boolean } = {}): { columns: ExportColumn[]; rows: Array<Record<string, unknown>> } {
  const { points, look, value } = card
  const cell = (text: string | null) => (text === null ? null : isSafe(text) ? Number(text) : text)
  const name = nameOfRows(card) ?? look?.valueColumn ?? 'value'
  if (points === null) return { columns: [{ key: 'value', label: name, type: 'number' }], rows: [{ value: cell(value) }] }
  const series = points.series.map((one, at) => ({ key: `v${at}`, label: one.name || name, type: 'number', values: one.values }))
  const labelOf = (label: string) => (isForCsv && KEY_TAKEN.test(label.trim()) ? `'${label}` : label)
  return { columns: [{ key: 'label', label: look?.labelColumn ?? '', type: 'text' }, ...series.map(({ key, label, type }) => ({ key, label, type }))], rows: points.labels.map((label, at) => ({ label: labelOf(label), ...Object.fromEntries(series.map(({ key, values }) => [key, cell(values[at] ?? null)])) })) }
}

/** Everything that changes how the number or the rows are read: whoever has the file and not the card reads them wrongly without it. */
export function toReadWith(card: AnswerCard, language: string, t: Translate): string[] {
  const other = otherOf(card, language)
  return [
    ...(card.notOurs ? [t('dataAnswer.notOurs')] : []),
    ...(card.points?.isCut ? [noteInWords(moreRowsThan(card.points.labels.length), language, t)] : []),
    ...restsInWords({ missing: card.missing, says: card.says }, language, t).beside,
    ...(card.ownRows ? [t('dataAnswer.ownRows')] : []),
    ...(card.differs ?? []),
    ...(card.older ? [((older) => t(older.key, older.values))(olderInWords(card.older, language))] : []),
    ...(other ? [[t(other.key, other.values), card.check.because].filter(Boolean).join(' ')] : []),
  ]
}

/** The second sheet of the Excel file, in the language of whoever saves it. */
export function wordsForFile(card: AnswerCard, language: string, t: Translate): SheetOfWords {
  const beside = unitBeside(card.unit, language)
  const moment = (iso: string) => new Intl.DateTimeFormat(language, { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(new Date(iso)).replace(/\u202f/g, ' ')
  const check = checkOf(card.check, language)
  const { below, from } = restsInWords(card, language, t)
  const important = toReadWith(card, language, t)
  const about = (key: string, all: ReadonlyArray<string | null | undefined | false>): Array<readonly [string, string]> => all.flatMap((text) => (text ? [[key, text] as const] : []))
  return {
    names: { table: t('dataAnswer.file.table'), words: t('dataAnswer.file.words') }, isFirst: important.length > 0,
    lines: [
      ...about(t('dataAnswer.file.question'), [card.question]),
      ...about(t('dataAnswer.file.number'), [card.value !== null && [numberInWords(card.value, card.unit, language), beside].filter(Boolean).join(' ')]),
      ...about(t('dataAnswer.file.mind'), important),
      ...about(t('dataAnswer.file.time'), [card.period && periodInWords(card.period, language), card.dataUntil && t('dataAnswer.asOf', { time: untilInWords(card.dataUntil, language) })]),
      ...about(t('dataAnswer.file.asked'), [card.askedAt && moment(card.askedAt)]),
      ...about(t('dataAnswer.file.how'), [
        card.checkedNumber !== undefined && t('dataAnswer.checkedNumber'), card.outsideMap && t('dataAnswer.outsideMap'), card.notTaken && notTakenInWords(card.notTaken, language, t),
        !card.notOurs && !(card.checkedNumber !== undefined && card.check.state === 'none') && t(check.key, check.values), otherOf(card, language) === null && card.check.because,
      ]),
      ...about(t('dataAnswer.from.title'), from.length > 0 ? from.map(({ source, at, says }) => `${source}, ${moment(at)}: ${says}`) : [[card.connection, card.tables.join(', ')].filter(Boolean).join(': ')]),
      ...about(t('dataAnswer.file.also'), [...below, card.why, ...card.notes.map(({ about: of, note, by, entry }) => t(entry !== undefined ? 'dataAnswer.noteOfMap' : by === null ? 'dataAnswer.noteOfNobody' : 'dataAnswer.note', { about: of, note, name: by ?? '' }))]),
    ],
  }
}

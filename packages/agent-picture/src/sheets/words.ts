/** The words of what stands beside a chat. The pages around it have them in their own files for texts, in the language of the person. */
import type { Cell, ChartWords, SheetColumn } from '@nexgile/agent-spec/sheets'
import { cellText, type CellWords, titleOf } from '@nexgile/ui/figures'

/** Every sentence that the pane says. A test of each page holds its texts against this list. */
export const SHEET_SENTENCES = [
  'kind.page', 'kind.chart', 'kind.table', 'kind.document', 'kind.diagram', 'kind.picture', 'kind.code',
  'version', 'versionShort', 'earlier', 'later', 'byPerson', 'newer', 'toNewest',
  'compare', 'compareWith', 'compareEnd', 'compared', 'same', 'other', 'came', 'went', 'was', 'leftOut', 'more', 'newColumns', 'goneColumns', 'look.form', 'look.along', 'look.show', 'look.isStacked', 'look.colours', 'look.withNumbers', 'look.picture',
  'large', 'small', 'close', 'copy', 'copied', 'notCopied',
  'save', 'save.png', 'save.svg', 'save.pdf', 'save.docx', 'save.xlsx', 'save.csv', 'save.md', 'save.html', 'save.text', 'save.file', 'save.print', 'saving', 'saved', 'notSaved',
  'from', 'fromAt', 'typed', 'cut', 'legend', 'figure', 'unit', 'rest',
  'no.no_numbers', 'no.nothing_there', 'no.below_zero', 'no.no_axis', 'no.other_units', 'table', 'search', 'filter', 'filter.has', 'filter.from', 'filter.to', 'filter.clear', 'lines', 'linesOf', 'noLine', 'sort',
  'edit', 'edit.title', 'edit.text', 'edit.cell', 'edit.changed', 'edit.save', 'edit.cancel', 'edit.saved', 'edit.unsaved', 'edit.back', 'edit.hint', 'byHand', 'byHandCount',
  'why.too_long', 'why.too_many', 'why.no_such_cell', 'why.number', 'why.flag', 'why.day', 'why.week', 'why.month', 'why.quarter', 'why.year', 'why.time',
  'closed', 'refused', 'refused.script', 'refused.address', 'refused.form', 'refused.frame', 'refused.link', 'refused.style', 'refused.other', 'times', 'notDrawn', 'gone', 'text', 'pictureGone',
] as const
export type SheetSentence = (typeof SHEET_SENTENCES)[number]

export interface SheetWords extends CellWords {
  say(name: SheetSentence, values?: Readonly<Record<string, string | number>>): string
  /** A moment, in the time zone of the area. */
  moment(at: string): string
}

/** How a chart writes its cells and its axis in this language. */
export function chartWords(words: SheetWords): ChartWords {
  const whole = new Intl.NumberFormat(words.language, { maximumFractionDigits: 6 })
  const short = new Intl.NumberFormat(words.language, { notation: 'compact', maximumFractionDigits: 1 })
  return {
    cell: (cell, column, isShort) => cellText(cell, column, words, { isShort }),
    tick: (value, isLarge) => (isLarge ? short : whole).format(value),
    rest: words.say('rest'),
  }
}
export const nameOf = (title: string, words: SheetWords): string => words.text(titleOf({ title }))
/** `Turnover (EUR)` */
export const headed = ({ title, unit }: { title: string; unit?: string | null | undefined }, words: SheetWords): string => (unit ? words.say('unit', { title: nameOf(title, words), unit: words.text(unit) }) : nameOf(title, words))
/** A value as somebody reads it out: with its unit. */
export const valueOf = (cell: Cell, column: Pick<SheetColumn, 'kind' | 'unit'>, words: SheetWords): string => `${cellText(cell, column, words)}${cell === null || column.unit === undefined ? '' : ` ${words.text(column.unit)}`}`
export const titleOrKind = (title: string | null, kind: string, words: SheetWords): string => (title === null || title.trim() === '' ? words.say(`kind.${kind}` as SheetSentence) : words.text(title))
